import { computeWaitDueAt, resolveScheduleTimezone } from './workflow-schedule.js';
import type { WaitStep, WorkflowGraph, WorkflowStep } from './workflow.schemas.js';

type EmailStep = Extract<WorkflowStep, { type: 'EMAIL' }>;
type CheckStep = Extract<WorkflowStep, { type: 'CHECK' }>;
type AddTagStep = Extract<WorkflowStep, { type: 'ADD_TAG' }>;
type EndStep = Extract<WorkflowStep, { type: 'END' }>;

/** `waits` and `tags` are what the reader passes on the way, in order, the current step included. */
export type NextStep = { waits: WaitStep[]; tags: AddTagStep[] } & (
  | { kind: 'email'; step: EmailStep }
  | { kind: 'check'; step: CheckStep }
  | { kind: 'end'; step: EndStep | null }
);

/**
 * The email, check or end that a reader at `from` reaches next. Never looks past a check, because
 * nobody knows yet which way it goes. Send next and the readers list both use it, so they agree.
 */
export function inspectNextStep(graph: WorkflowGraph, from: string | null): NextStep {
  const waits: WaitStep[] = [];
  const tags: AddTagStep[] = [];
  // A published graph has no cycles, so this ends.
  for (let id = from; id !== null; ) {
    const step = graph.steps.find((s) => s.id === id);
    if (!step) break;
    if (step.type === 'END') return { waits, tags, kind: 'end', step };
    if (step.type === 'EMAIL') return { waits, tags, kind: 'email', step };
    if (step.type === 'CHECK') return { waits, tags, kind: 'check', step };
    if (step.type === 'ADD_TAG') tags.push(step);
    else waits.push(step);
    id = step.next;
  }
  return { waits, tags, kind: 'end', step: null };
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
 * When the last of these waits ends, and in which time zone it was calculated. A wait that has
 * started keeps its saved time, as in AutomationExecutionService. The others are calculated with the
 * engine's function, each from the end of the one before it.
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
