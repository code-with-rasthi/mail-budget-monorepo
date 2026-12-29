import type { Prisma } from '../generated/prisma/client.js';
import { computeWaitDueAt } from './workflow-schedule.js';
import type { WorkflowGraph, WorkflowStep } from './workflow.schemas.js';

type Tx = Prisma.TransactionClient;

/** Max individual anchors loaded when a non-monotonic skipWeekends wait lies ahead. */
const MAX_INDIVIDUAL_CALENDAR_RUNS = 1000;

export type DrainEstimateResult = {
  insideCount: number;
  estimatedLastDueAt: string | null;
  estimatedLastDueAtUnavailableReason: string | null;
};

type SimResult =
  | { predictable: true; finishAt: Date }
  | { predictable: false; reason: string };

/**
 * Walks the remaining workflow graph from `startStepId` at `from`, reusing `computeWaitDueAt`.
 * Returns a predictable finish instant when every path from `startStepId` ends at the same time;
 * otherwise returns `predictable: false` with a plain reason.
 */
export function simulateRemainingFinish(
  graph: WorkflowGraph,
  startStepId: string | null,
  from: Date,
  publicationTimezone: string | null | undefined,
  floorNow?: Date,
): SimResult {
  const byId = new Map(graph.steps.map((s) => [s.id, s]));

  const walk = (stepId: string | null, at: Date, seen: Set<string>): SimResult => {
    let curId = stepId;
    let curAt = at;
    while (curId !== null) {
      if (seen.has(curId)) return { predictable: false, reason: 'workflow_cycle' };
      const step = byId.get(curId);
      if (!step) return { predictable: false, reason: 'step_not_found' };
      seen.add(curId);
      switch (step.type) {
        case 'END':
          return { predictable: true, finishAt: floorNow && curAt < floorNow ? floorNow : curAt };
        case 'EMAIL':
        case 'ADD_TAG':
          if (floorNow && curAt < floorNow) curAt = floorNow;
          curId = step.next;
          break;
        case 'WAIT': {
          const { dueAt } = computeWaitDueAt({ from: curAt, wait: step, publicationTimezone });
          curAt = floorNow && dueAt < floorNow ? floorNow : dueAt;
          curId = step.next;
          break;
        }
        case 'CHECK': {
          if (floorNow && curAt < floorNow) curAt = floorNow;
          const yes = walk(step.yes, curAt, new Set(seen));
          if (!yes.predictable) return yes;
          const no = walk(step.no, curAt, new Set(seen));
          if (!no.predictable) return no;
          if (yes.finishAt.getTime() !== no.finishAt.getTime())
            return { predictable: false, reason: 'conditional_branches' };
          return yes;
        }
      }
    }
    return { predictable: true, finishAt: floorNow && curAt < floorNow ? floorNow : curAt };
  };

  return walk(startStepId, from, new Set());
}

/** True if any reachable WAIT from `startStepId` skips weekends without a fixed localTime (non-monotonic). */
function hasNonMonotonicWeekendWait(graph: WorkflowGraph, startStepId: string | null): boolean {
  if (!startStepId) return false;
  const byId = new Map<string, WorkflowStep>(graph.steps.map((s) => [s.id, s]));
  const seen = new Set<string>();
  const stack = [startStepId];
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const step = byId.get(id);
    if (!step || step.type === 'END') continue;
    if (step.type === 'WAIT' && step.skipWeekends && !step.localTime) return true;
    if (step.type === 'CHECK') {
      if (step.yes) stack.push(step.yes);
      if (step.no) stack.push(step.no);
    } else if (step.next) {
      stack.push(step.next);
    }
  }
  return false;
}

type RunGroup = {
  versionId: string;
  currentStepId: string | null;
  waitStarted: boolean;
  count: number;
  hasHeld: boolean;
  maxAnchor: Date;
  maxWaitOrigin: Date;
};

/**
 * Estimates the latest due date for all active (consent-valid, unfenced) RUNNING enrollments
 * of an automation when turning it off with FINISH. Uses a single grouped SQL query per
 * `(version_id, current_step_id, wait_started)` so even 50,000 runs finish in milliseconds.
 */
export async function estimateDrainLastDueAt(
  tx: Tx,
  publicationId: string,
  automationId: string,
  publicationTimezone: string | null | undefined,
  now: Date,
): Promise<DrainEstimateResult> {
  const groups = await tx.$queryRaw<RunGroup[]>`
    SELECT e.version_id AS "versionId",
           e.current_step_id AS "currentStepId",
           (x.step_type = 'WAIT' AND x.due_at IS NOT NULL) AS "waitStarted",
           count(*)::int AS count,
           bool_or(e.hold_reason IS NOT NULL) AS "hasHeld",
           max(
             GREATEST(
               CASE
                 WHEN x.step_type = 'EMAIL' THEN COALESCE(d.next_attempt_at, e.next_run_at, ${now})
                 ELSE COALESCE(x.due_at, e.next_run_at, ${now})
               END,
               ${now}
             )
           ) AS "maxAnchor",
           max(COALESCE(prev.completed_at, e.entered_at)) AS "maxWaitOrigin"
    FROM automation_enrollments e
    JOIN automation_activation_generations g ON g.id = e.generation_id
    JOIN subscribers s ON s.id = e.subscriber_id
    LEFT JOIN automation_step_executions x ON x.enrollment_id = e.id AND x.step_id = e.current_step_id
    LEFT JOIN automation_deliveries d ON d.execution_id = x.id AND d.state = 'QUEUED'::"AutomationDeliveryState"
    LEFT JOIN LATERAL (
      SELECT max(px.completed_at) AS completed_at
      FROM automation_step_executions px
      WHERE px.enrollment_id = e.id
        AND px.state = 'COMPLETED'::"AutomationStepExecutionState"
    ) prev ON true
    WHERE e.publication_id = ${publicationId}::uuid
      AND e.automation_id = ${automationId}::uuid
      AND e.status = 'RUNNING'::"AutomationEnrollmentStatus"
      AND NOT g.canceled
      AND g.pending_cancel_until IS NULL
      AND s.status = 'ACTIVE'::"SubscriberStatus"
      AND s.automation_consent_epoch = e.consent_epoch
    GROUP BY 1, 2, 3`;

  const insideCount = groups.reduce((sum, g) => sum + g.count, 0);
  if (insideCount === 0)
    return { insideCount: 0, estimatedLastDueAt: null, estimatedLastDueAtUnavailableReason: 'no_readers_inside' };
  if (groups.some((g) => g.hasHeld))
    return { insideCount, estimatedLastDueAt: null, estimatedLastDueAtUnavailableReason: 'held_runs' };

  const versionIds = [...new Set(groups.map((g) => g.versionId))];
  const versions = await tx.automationVersion.findMany({
    where: { publicationId, automationId, id: { in: versionIds } },
    select: { id: true, graph: true },
  });
  const graphByVersion = new Map(versions.map((v) => [v.id, v.graph as unknown as WorkflowGraph]));

  let latest: Date | null = null;
  const consider = (date: Date) => {
    if (!latest || date.getTime() > latest.getTime()) latest = date;
  };

  for (const group of groups) {
    const graph = graphByVersion.get(group.versionId);
    if (!graph)
      return { insideCount, estimatedLastDueAt: null, estimatedLastDueAtUnavailableReason: 'version_not_found' };

    let startStepId: string | null = group.currentStepId;
    let isUnstartedWait = false;
    if (startStepId !== null) {
      const step = graph.steps.find((s) => s.id === startStepId);
      if (!step)
        return { insideCount, estimatedLastDueAt: null, estimatedLastDueAtUnavailableReason: 'step_not_found' };
      if ((step.type === 'WAIT' && group.waitStarted) || step.type === 'EMAIL') startStepId = step.next;
      else if (step.type === 'WAIT' && !group.waitStarted) isUnstartedWait = true;
    }

    if (group.count > 1 && hasNonMonotonicWeekendWait(graph, startStepId)) {
      if (group.count > MAX_INDIVIDUAL_CALENDAR_RUNS)
        return { insideCount, estimatedLastDueAt: null, estimatedLastDueAtUnavailableReason: 'calendar_rules_unbounded' };
      const rows = await tx.$queryRaw<{ anchor: Date; waitOrigin: Date }[]>`
        SELECT GREATEST(
                 CASE
                   WHEN x.step_type = 'EMAIL' THEN COALESCE(d.next_attempt_at, e.next_run_at, ${now})
                   ELSE COALESCE(x.due_at, e.next_run_at, ${now})
                 END,
                 ${now}
               ) AS anchor,
               COALESCE(prev.completed_at, e.entered_at) AS "waitOrigin"
        FROM automation_enrollments e
        JOIN automation_activation_generations g ON g.id = e.generation_id
        JOIN subscribers s ON s.id = e.subscriber_id
        LEFT JOIN automation_step_executions x ON x.enrollment_id = e.id AND x.step_id = e.current_step_id
        LEFT JOIN automation_deliveries d ON d.execution_id = x.id AND d.state = 'QUEUED'::"AutomationDeliveryState"
        LEFT JOIN LATERAL (
          SELECT max(px.completed_at) AS completed_at
          FROM automation_step_executions px
          WHERE px.enrollment_id = e.id
            AND px.state = 'COMPLETED'::"AutomationStepExecutionState"
        ) prev ON true
        WHERE e.publication_id = ${publicationId}::uuid
          AND e.automation_id = ${automationId}::uuid
          AND e.version_id = ${group.versionId}::uuid
          AND e.current_step_id IS NOT DISTINCT FROM ${group.currentStepId}
          AND (x.step_type = 'WAIT' AND x.due_at IS NOT NULL) = ${group.waitStarted}
          AND e.status = 'RUNNING'::"AutomationEnrollmentStatus"
          AND NOT g.canceled
          AND g.pending_cancel_until IS NULL
          AND s.status = 'ACTIVE'::"SubscriberStatus"
          AND s.automation_consent_epoch = e.consent_epoch`;
      for (const row of rows) {
        const origin = isUnstartedWait ? row.waitOrigin : row.anchor;
        const sim = simulateRemainingFinish(graph, startStepId, origin, publicationTimezone, now);
        if (!sim.predictable)
          return { insideCount, estimatedLastDueAt: null, estimatedLastDueAtUnavailableReason: sim.reason };
        consider(sim.finishAt);
      }
      continue;
    }

    const origin = isUnstartedWait ? group.maxWaitOrigin : group.maxAnchor;
    const sim = simulateRemainingFinish(graph, startStepId, origin, publicationTimezone, now);
    if (!sim.predictable)
      return { insideCount, estimatedLastDueAt: null, estimatedLastDueAtUnavailableReason: sim.reason };
    consider(sim.finishAt);
  }

  return {
    insideCount,
    estimatedLastDueAt: latest ? (latest as Date).toISOString() : null,
    estimatedLastDueAtUnavailableReason: null,
  };
}
