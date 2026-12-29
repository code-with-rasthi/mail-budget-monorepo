import { apiError } from '../common/errors.js';
import { Prisma } from '../generated/prisma/client.js';
import { canonical } from '../templates/template-design.js';
import type { WorkflowGraph, WorkflowStep } from './workflow.schemas.js';

type Tx = Prisma.TransactionClient;
type EmailStep = Extract<WorkflowStep, { type: 'EMAIL' }>;
type AutomationKey = { publicationId: string; automationId: string };
type Override = { versionId: string; stepId: string; emailRevisionId: string };

const shape = (graph: WorkflowGraph) =>
  canonical({
    ...graph,
    steps: graph.steps.toSorted((a, b) => a.id.localeCompare(b.id)).map((step) =>
      step.type === 'EMAIL' ? { ...step, emailRevisionId: null } : step,
    ),
  });

const emailSteps = (graph: WorkflowGraph) => graph.steps.filter((step): step is EmailStep => step.type === 'EMAIL');
const pair = ({ versionId, stepId }: { versionId: string; stepId: string }) => `${versionId}:${stepId}`;

export function checksWelcomeConflict(live: WorkflowGraph | null, draft: WorkflowGraph) {
  const routing = ({ trigger, audience, reEntry }: WorkflowGraph) => canonical({ trigger, audience, reEntry });
  return draft.trigger.type === 'SIGNUP' && (!live || routing(live) !== routing(draft));
}

export function compareLiveDraft(live: WorkflowGraph, draft: WorkflowGraph) {
  const published = new Map(emailSteps(live).map((step) => [step.id, step.emailRevisionId]));
  const edits = emailSteps(draft).flatMap(({ id, emailRevisionId }) =>
    emailRevisionId && published.get(id) !== emailRevisionId ? [{ stepId: id, emailRevisionId }] : [],
  );
  const hasChanges = canonical(live) !== canonical(draft);
  const structure = shape(live);
  return {
    hasChanges,
    structure,
    edits,
    unsentUnavailableReason: shape(draft) !== structure ? 'structure_changed' : edits.length === 0 ? 'no_email_content_changes' : null,
  };
}

export function requirePublishState(state: string, changes: boolean) {
  if (!changes && state === 'ON') throw apiError(409, 'already_on', 'This automation is already on');
  if (changes && state !== 'ON') throw apiError(409, 'not_on', 'Turn this automation on before publishing changes');
}

export async function previewLiveChanges(tx: Tx, where: AutomationKey, live: WorkflowGraph, draft: WorkflowGraph) {
  const delta = compareLiveDraft(live, draft);
  const plan = delta.unsentUnavailableReason ? { impactedCount: 0 } : await planContentChanges(tx, where, draft, delta);
  return {
    NEW_ONLY: {
      available: delta.hasChanges,
      reason: delta.hasChanges ? null : 'no_unpublished_changes',
      impactedCount: 0,
    },
    UNSENT_AND_NEW: {
      available: !delta.unsentUnavailableReason,
      reason: delta.unsentUnavailableReason,
      impactedCount: plan.impactedCount,
    },
  };
}

/** Only authored edits apply, and only to versions with the same workflow structure. */
export async function planContentChanges(
  tx: Tx,
  where: AutomationKey,
  graph: WorkflowGraph,
  delta: ReturnType<typeof compareLiveDraft>,
) {
  const versions = await tx.automationVersion.findMany({
    where: {
      ...where,
      OR: [
        { enrollments: { some: { status: 'RUNNING' } } },
        { activationGenerations: { some: { canceled: false, OR: [{ closedAt: null }, { acceptsPinnedAdmissions: true }] } } },
      ],
    },
    select: { id: true, graph: true },
  });
  const compatible = versions.filter((version) => shape(version.graph as unknown as WorkflowGraph) === delta.structure);
  const previous = await tx.automationEmailOverride.findMany({
    where,
    orderBy: { publishRevision: 'asc' },
    select: { versionId: true, stepId: true, emailRevisionId: true },
  });
  const latest = new Map(previous.map((row) => [pair(row), row.emailRevisionId]));
  const overrides = compatible.flatMap(({ id, graph: saved }) => {
    const original = new Map(emailSteps(saved as unknown as WorkflowGraph).map((step) => [step.id, step.emailRevisionId]));
    return delta.edits.flatMap((edit) => {
      const override = { versionId: id, ...edit };
      return (latest.get(pair(override)) ?? original.get(edit.stepId)) === edit.emailRevisionId ? [] : [override];
    });
  });
  if (!overrides.length) return { overrides, impactedCount: 0 };

  // Work out which cursors can still reach an edited email. A decided branch is behind the
  // cursor. At an in-flight email only changes later on the path can affect this reader.
  const byId = new Map(graph.steps.map((step) => [step.id, step]));
  const cursors = [...Map.groupBy(overrides, (override) => override.versionId)].flatMap(([versionId, edits]) => {
    const changed = new Set(edits.map((edit) => edit.stepId));
    const reachable = new Map<string, boolean>();
    function reachesChange(id: string | null): boolean {
      if (id === null) return false;
      const cached = reachable.get(id);
      if (cached !== undefined) return cached;
      const found = changed.has(id) || hasLater(byId.get(id)!);
      reachable.set(id, found);
      return found;
    }
    function hasLater(step: WorkflowStep): boolean {
      if (step.type === 'END') return false;
      if (step.type === 'CHECK') return reachesChange(step.yes) || reachesChange(step.no);
      return reachesChange(step.next);
    }
    return graph.steps.flatMap((step) => {
      const later = hasLater(step);
      return later || changed.has(step.id) ? [{ versionId, stepId: step.id, later }] : [];
    });
  });
  const [{ count: impactedCount }] = await tx.$queryRaw<{ count: number }[]>`
    SELECT count(*)::int AS count
    FROM jsonb_to_recordset(${JSON.stringify(cursors)}::jsonb) AS c("versionId" uuid, "stepId" text, later boolean)
    JOIN automation_enrollments e ON e.version_id = c."versionId" AND e.current_step_id = c."stepId"
    JOIN automation_activation_generations g ON g.id = e.generation_id
    JOIN subscribers s ON s.id = e.subscriber_id
    LEFT JOIN automation_deliveries d ON d.enrollment_id = e.id AND d.step_id = e.current_step_id
    WHERE e.publication_id = ${where.publicationId}::uuid AND e.automation_id = ${where.automationId}::uuid
      AND e.status = 'RUNNING' AND NOT g.canceled AND g.pending_cancel_until IS NULL
      AND s.status = 'ACTIVE' AND s.automation_consent_epoch = e.consent_epoch
      AND (c.later OR d.id IS NULL OR (d.state = 'QUEUED' AND d.email_revision_id IS NULL AND
           NOT EXISTS (SELECT 1 FROM automation_unmatched_events u WHERE u.delivery_id = d.id)))`;
  return { overrides, impactedCount };
}

/** Effective email revision for one version's step, applying the latest live override if any. */
export async function resolveEmailRevisionId(
  tx: Tx,
  key: AutomationKey & { versionId: string; stepId: string; fallbackRevisionId: string | null },
): Promise<string | null> {
  const override = await tx.automationEmailOverride.findFirst({
    where: {
      publicationId: key.publicationId,
      automationId: key.automationId,
      versionId: key.versionId,
      stepId: key.stepId,
    },
    orderBy: { publishRevision: 'desc' },
    select: { emailRevisionId: true },
  });
  return override?.emailRevisionId ?? key.fallbackRevisionId;
}

/**
 * Batch version of `resolveEmailRevisionId`: resolves the effective email revision for a whole
 * page of `(versionId, stepId)` pairs in one query, keyed by `${versionId}:${stepId}`.
 */
export async function resolveEmailRevisionIds(
  tx: Tx,
  where: AutomationKey,
  keys: readonly { versionId: string; stepId: string; fallbackRevisionId: string | null }[],
): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  if (!keys.length) return out;
  const versionIds = [...new Set(keys.map((k) => k.versionId))];
  const stepIds = [...new Set(keys.map((k) => k.stepId))];
  const rows = await tx.automationEmailOverride.findMany({
    where: {
      publicationId: where.publicationId,
      automationId: where.automationId,
      versionId: { in: versionIds },
      stepId: { in: stepIds },
    },
    orderBy: { publishRevision: 'desc' },
    select: { versionId: true, stepId: true, emailRevisionId: true },
  });
  const latest = new Map<string, string>();
  for (const row of rows) {
    const k = pair(row);
    if (!latest.has(k)) latest.set(k, row.emailRevisionId);
  }
  for (const key of keys) {
    const k = pair(key);
    out.set(k, latest.get(k) ?? key.fallbackRevisionId);
  }
  return out;
}

/** Call with the exclusive registry and publication locks. The gate owns SENDING rows. */
export async function refreshQueuedContent(tx: Tx, where: AutomationKey, overrides: Override[], now: Date) {
  if (!overrides.length) return;
  const versionIds = [...new Set(overrides.map((override) => override.versionId))];
  const versions = await tx.automationVersion.findMany({
    where: { ...where, id: { in: versionIds } },
    select: { id: true, graph: true },
  });
  const versionById = new Map(versions.map((v) => [v.id, v.graph as unknown as WorkflowGraph]));
  const targets: { versionId: string; stepId: string; emailRevisionId: string | null }[] = [];
  const seen = new Set<string>();
  for (const override of overrides) {
    const key = pair(override);
    if (seen.has(key)) continue;
    seen.add(key);
    const graph = versionById.get(override.versionId);
    const step = graph?.steps.find((s) => s.id === override.stepId);
    const fallbackRevisionId = step?.type === 'EMAIL' ? step.emailRevisionId : null;
    const emailRevisionId = await resolveEmailRevisionId(tx, {
      ...where,
      versionId: override.versionId,
      stepId: override.stepId,
      fallbackRevisionId,
    });
    targets.push({ versionId: override.versionId, stepId: override.stepId, emailRevisionId });
  }
  const contentHolds = ['render_unavailable', 'address_not_in_email', 'unsubscribe_link_missing'];
  const held = await tx.$queryRaw<{ id: string }[]>`
    UPDATE automation_enrollments e
    SET hold_reason = NULL, held_at = NULL, revision = revision + 1, updated_at = ${now}
    FROM jsonb_to_recordset(${JSON.stringify(overrides)}::jsonb) AS c("versionId" uuid, "stepId" text)
    WHERE e.publication_id = ${where.publicationId}::uuid AND e.automation_id = ${where.automationId}::uuid
      AND e.version_id = c."versionId" AND e.current_step_id = c."stepId" AND e.status = 'RUNNING'
      AND e.hold_reason = ANY(${contentHolds}::text[])
      AND EXISTS (SELECT 1 FROM automation_deliveries d
                  WHERE d.enrollment_id = e.id AND d.step_id = c."stepId"
                    AND d.state = 'QUEUED' AND d.email_revision_id IS NULL)
    RETURNING e.id`;
  const woken = held.map(({ id }) => id);
  // Keep queued step executions pointing at the current effective email revision.
  await tx.$executeRaw`
    UPDATE automation_step_executions x
    SET resolved_email_revision_id = c."emailRevisionId"
    FROM automation_deliveries d,
         automation_enrollments e,
         jsonb_to_recordset(${JSON.stringify(targets)}::jsonb) AS c("versionId" uuid, "stepId" text, "emailRevisionId" uuid)
    WHERE d.execution_id = x.id
      AND d.enrollment_id = e.id
      AND e.version_id = c."versionId"
      AND d.step_id = c."stepId"
      AND d.publication_id = ${where.publicationId}::uuid
      AND d.automation_id = ${where.automationId}::uuid
      AND d.state = 'QUEUED'
      AND d.email_revision_id IS NULL
      AND x.resolved_email_revision_id IS DISTINCT FROM c."emailRevisionId"`;
  // Revoke any pre-gate claim so a stale render, including a failure, cannot settle the delivery.
  await tx.$executeRaw`
    UPDATE automation_deliveries d
    SET lease_token = NULL, leased_until = NULL,
        attempts = d.attempts - CASE WHEN d.lease_token IS NULL THEN 0 ELSE 1 END,
        next_attempt_at = CASE WHEN e.id = ANY(${woken}::uuid[]) THEN ${now} ELSE d.next_attempt_at END,
        updated_at = ${now}
    FROM automation_enrollments e,
         jsonb_to_recordset(${JSON.stringify(overrides)}::jsonb) AS c("versionId" uuid, "stepId" text)
    WHERE d.enrollment_id = e.id AND e.version_id = c."versionId" AND d.step_id = c."stepId"
      AND d.publication_id = ${where.publicationId}::uuid AND d.automation_id = ${where.automationId}::uuid
      AND d.state = 'QUEUED' AND d.email_revision_id IS NULL
      AND (d.lease_token IS NOT NULL OR e.id = ANY(${woken}::uuid[]))`;
}
