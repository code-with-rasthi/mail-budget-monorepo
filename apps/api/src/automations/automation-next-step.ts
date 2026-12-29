import { computeWaitDueAt, resolveScheduleTimezone } from './workflow-schedule.js';
import type { WaitStep, WorkflowGraph, WorkflowStep } from './workflow.schemas.js';

export type EmailStep = Extract<WorkflowStep, { type: 'EMAIL' }>;
export type CheckStep = Extract<WorkflowStep, { type: 'CHECK' }>;
export type AddTagStep = Extract<WorkflowStep, { type: 'ADD_TAG' }>;
export type EndStep = Extract<WorkflowStep, { type: 'END' }>;

export type NextStepInspection =
  | { kind: 'email'; waits: WaitStep[]; email: EmailStep; alreadyDue: boolean }
  | { kind: 'check'; waits: WaitStep[]; step: CheckStep }
  | { kind: 'tag'; waits: WaitStep[]; step: AddTagStep }
  | { kind: 'end'; waits: WaitStep[]; step: EndStep | null };

/**
 * Walks forward from `from` through any consecutive WAIT steps to the next actionable step.
 * Shared by both `send-next` and `GET /readers` so they never disagree about which email is next
 * or whether a check/tag comes before it. Never looks past an undecided CHECK.
 */
export function inspectNextStep(graph: WorkflowGraph, from: string | null): NextStepInspection {
  const byId = new Map(graph.steps.map((step) => [step.id, step]));
  const waits: WaitStep[] = [];
  const seen = new Set<string>();

  for (let id = from; id !== null; ) {
    if (seen.has(id)) return { kind: 'end', waits, step: null };
    seen.add(id);
    const step = byId.get(id);
    if (!step || step.type === 'END') return { kind: 'end', waits, step: step?.type === 'END' ? step : null };
    if (step.type === 'EMAIL') return { kind: 'email', waits, email: step, alreadyDue: waits.length === 0 };
    if (step.type === 'CHECK') return { kind: 'check', waits, step };
    if (step.type === 'ADD_TAG') return { kind: 'tag', waits, step };
    waits.push(step);
    id = step.next;
  }
  return { kind: 'end', waits, step: null };
}

type StoredWaitZone = { timeZone: string; timeZoneSource: 'reader' | 'publication' | 'utc' };

function zoneFromMetadata(metadata: unknown): StoredWaitZone | null {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null;
  const record = metadata as Record<string, unknown>;
  const tz = record.timeZone;
  const source = record.timeZoneSource;
  if (typeof tz !== 'string' || !tz) return null;
  if (source !== 'reader' && source !== 'publication' && source !== 'utc') return null;
  return { timeZone: tz, timeZoneSource: source };
}

/**
 * Computes the absolute due time and effective timezone across one or more consecutive WAIT steps,
 * reusing `computeWaitDueAt` and honoring an already-persisted first wait `dueAt` and timezone
 * metadata just as `AutomationExecutionService` and `AutomationReadersService.endWait` do.
 */
export function computeWaitChainDueAt(input: {
  waits: readonly WaitStep[];
  firstWaitExecution: { dueAt: Date | null; metadata: unknown } | null;
  lastCompletedAt: Date | null;
  enteredAt: Date;
  publicationTimezone: string | null | undefined;
}): { dueAt: Date; timeZone: string; timeZoneSource: 'reader' | 'publication' | 'utc' } | null {
  const [first, ...rest] = input.waits;
  if (!first) return null;

  let dueAt: Date;
  let timeZone: string;
  let timeZoneSource: 'reader' | 'publication' | 'utc';

  if (input.firstWaitExecution?.dueAt) {
    dueAt = input.firstWaitExecution.dueAt;
    const storedZone = zoneFromMetadata(input.firstWaitExecution.metadata);
    if (storedZone) {
      timeZone = storedZone.timeZone;
      timeZoneSource = storedZone.timeZoneSource;
    } else {
      const resolved = resolveScheduleTimezone({
        useReaderTimezone: first.useReaderTimezone,
        publicationTimezone: input.publicationTimezone,
      });
      timeZone = resolved.timeZone;
      timeZoneSource = resolved.source;
    }
  } else {
    const from = input.lastCompletedAt ?? input.enteredAt;
    const computed = computeWaitDueAt({
      from,
      wait: first,
      publicationTimezone: input.publicationTimezone,
    });
    dueAt = computed.dueAt;
    timeZone = computed.timeZone;
    timeZoneSource = computed.timeZoneSource;
  }

  for (const wait of rest) {
    const computed = computeWaitDueAt({
      from: dueAt,
      wait,
      publicationTimezone: input.publicationTimezone,
    });
    dueAt = computed.dueAt;
    timeZone = computed.timeZone;
    timeZoneSource = computed.timeZoneSource;
  }

  return { dueAt, timeZone, timeZoneSource };
}
