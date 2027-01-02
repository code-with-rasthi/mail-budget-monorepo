import {
  MAX_WORKFLOW_STEPS,
  type WaitStep,
  type WorkflowGraph,
  type WorkflowStep,
} from './workflow.schemas.js';

type TimezoneSource = 'reader' | 'publication' | 'utc';
type WallClock = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  millisecond: number;
};
type BranchCondition = { checkStepId: string; branch: 'yes' | 'no' };

type DerivedEmailBase = {
  stepId: string;
  ordinal: number;
  hasCalendarRules: boolean;
  ambiguousOffset: boolean;
  conditional: boolean;
  branchPath: BranchCondition[];
  waits: string[];
};

export type DerivedEmailSchedule =
  | (DerivedEmailBase & { offsetMode: 'nominal'; offsetDays: number | null; offsetHours: number | null; scheduledAt: null })
  | (DerivedEmailBase & { offsetMode: 'resolved'; offsetDays: number | null; offsetHours: number | null; scheduledAt: Date | null });

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const PROBE_WINDOW_MS = 6 * HOUR_MS;
const LOCAL_TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let fmt = formatters.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    formatters.set(timeZone, fmt);
  }
  return fmt;
}

function isValidTimeZone(tz: string | null | undefined): tz is string {
  if (!tz || typeof tz !== 'string') return false;
  try {
    formatterFor(tz);
    return true;
  } catch {
    return false;
  }
}

/** Reader timezone (when enabled and known) -> publication timezone -> UTC. Never infers from country. */
export function resolveScheduleTimezone(input: {
  useReaderTimezone?: boolean;
  readerTimezone?: string | null;
  publicationTimezone?: string | null;
}): { timeZone: string; source: TimezoneSource } {
  if (input.useReaderTimezone && isValidTimeZone(input.readerTimezone)) {
    return { timeZone: input.readerTimezone, source: 'reader' };
  }
  if (isValidTimeZone(input.publicationTimezone)) {
    return { timeZone: input.publicationTimezone, source: 'publication' };
  }
  return { timeZone: 'UTC', source: 'utc' };
}

function assertValidDate(date: Date, label: string): void {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new RangeError(`${label} must be a valid Date`);
  }
}

function parseLocalTime(value: string) {
  const match = LOCAL_TIME_RE.exec(value);
  if (!match) throw new RangeError(`Invalid local time "${value}"`);
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

export function getLocalParts(utcMs: number, timeZone: string): WallClock {
  const parts = Object.fromEntries(
    formatterFor(timeZone).formatToParts(new Date(utcMs)).map((p) => [p.type, p.value]),
  );
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
    second: Number(parts.second),
    millisecond: ((utcMs % 1000) + 1000) % 1000,
  };
}

function utcOffsetMs(utcMs: number, timeZone: string): number {
  const p = getLocalParts(utcMs, timeZone);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(utcMs / 1000) * 1000;
}

const wallMatches = (a: WallClock, b: WallClock) =>
  a.year === b.year && a.month === b.month && a.day === b.day && a.hour === b.hour && a.minute === b.minute && a.second === b.second;

/** Valid UTC instants for `wall` ascending: normal [t], DST repeat [t1, t2], DST gap [firstValidAfterGap]. */
export function zonedWallTimeCandidates(wall: WallClock, timeZone: string) {
  const targetAsUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second, wall.millisecond);
  if (timeZone === 'UTC') return { candidates: [targetAsUtc], adjustedForDstGap: false };

  const guess = targetAsUtc - utcOffsetMs(targetAsUtc, timeZone);
  const c1 = targetAsUtc - utcOffsetMs(guess - PROBE_WINDOW_MS, timeZone);
  const c2 = targetAsUtc - utcOffsetMs(guess + PROBE_WINDOW_MS, timeZone);
  const [early, late] = c1 <= c2 ? [c1, c2] : [c2, c1];

  const matches: number[] = [];
  if (wallMatches(getLocalParts(early, timeZone), wall)) matches.push(early);
  if (late !== early && wallMatches(getLocalParts(late, timeZone), wall)) matches.push(late);
  if (matches.length) return { candidates: matches, adjustedForDstGap: false };

  let lo = Math.floor(early / 1000) * 1000;
  let hi = Math.ceil(late / 1000) * 1000;
  const loOffset = utcOffsetMs(lo, timeZone);
  while (hi - lo > 1000) {
    const mid = Math.floor((lo + hi) / 2000) * 1000;
    if (utcOffsetMs(mid, timeZone) === loOffset) lo = mid;
    else hi = mid;
  }
  return { candidates: [hi], adjustedForDstGap: true };
}

function addCalendarDays(year: number, month: number, day: number, days: number) {
  const d = new Date(Date.UTC(year, month - 1, day + days));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

function shiftWeekendToMonday(wall: WallClock) {
  const dow = new Date(Date.UTC(wall.year, wall.month - 1, wall.day)).getUTCDay();
  if (dow !== 0 && dow !== 6) return { wall, shifted: false };
  return { wall: { ...wall, ...addCalendarDays(wall.year, wall.month, wall.day, dow === 6 ? 2 : 1) }, shifted: true };
}

const isLeapYear = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

function localCalendarDayDiff(start: Date, end: Date, timeZone: string) {
  const a = getLocalParts(start.getTime(), timeZone);
  const b = getLocalParts(end.getTime(), timeZone);
  return Math.round((Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / DAY_MS);
}

/** First instant of the current calendar month in `publicationTimezone` (fallback UTC). */
export function startOfLocalMonth(asOf: Date, publicationTimezone?: string | null): Date {
  assertValidDate(asOf, 'asOf');
  const { timeZone } = resolveScheduleTimezone({ publicationTimezone });
  const p = getLocalParts(asOf.getTime(), timeZone);
  return new Date(zonedWallTimeCandidates({ year: p.year, month: p.month, day: 1, hour: 0, minute: 0, second: 0, millisecond: 0 }, timeZone).candidates[0]);
}

/** Pure wait scheduling function reused by preview, tests and execution (§7 worker item 2). */
export function computeWaitDueAt(input: {
  from: Date;
  wait: Pick<WaitStep, 'amount' | 'unit' | 'localTime' | 'useReaderTimezone' | 'skipWeekends'>;
  publicationTimezone?: string | null;
  readerTimezone?: string | null;
}) {
  assertValidDate(input.from, 'from');
  const { wait } = input;
  if (!Number.isInteger(wait.amount) || wait.amount < 1) throw new RangeError('Wait amount must be a positive integer');
  const { timeZone, source: timeZoneSource } = resolveScheduleTimezone({
    useReaderTimezone: wait.useReaderTimezone,
    readerTimezone: input.readerTimezone,
    publicationTimezone: input.publicationTimezone,
  });
  const fixedTime = wait.localTime ? parseLocalTime(wait.localTime) : null;

  if (wait.unit === 'HOUR') {
    const elapsedMs = input.from.getTime() + wait.amount * HOUR_MS;
    if (!fixedTime && !wait.skipWeekends) {
      return { dueAt: new Date(elapsedMs), timeZone, timeZoneSource, adjustedForDstGap: false, adjustedForWeekend: false };
    }
    const elapsedWall = getLocalParts(elapsedMs, timeZone);
    if (!fixedTime) {
      const weekend = shiftWeekendToMonday(elapsedWall);
      if (!weekend.shifted) {
        return { dueAt: new Date(elapsedMs), timeZone, timeZoneSource, adjustedForDstGap: false, adjustedForWeekend: false };
      }
      const { candidates, adjustedForDstGap } = zonedWallTimeCandidates(weekend.wall, timeZone);
      return { dueAt: new Date(candidates[0]), timeZone, timeZoneSource, adjustedForDstGap, adjustedForWeekend: true };
    }

    let date = { year: elapsedWall.year, month: elapsedWall.month, day: elapsedWall.day };
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const baseWall: WallClock = { ...date, hour: fixedTime.hour, minute: fixedTime.minute, second: 0, millisecond: 0 };
      const weekend = wait.skipWeekends ? shiftWeekendToMonday(baseWall) : { wall: baseWall, shifted: false };
      const { candidates, adjustedForDstGap } = zonedWallTimeCandidates(weekend.wall, timeZone);
      const valid = candidates.find((ms) => ms >= elapsedMs);
      if (valid !== undefined) {
        return { dueAt: new Date(valid), timeZone, timeZoneSource, adjustedForDstGap, adjustedForWeekend: weekend.shifted };
      }
      date = addCalendarDays(date.year, date.month, date.day, 1);
    }
  }

  const startWall = getLocalParts(input.from.getTime(), timeZone);
  const targetDate = addCalendarDays(startWall.year, startWall.month, startWall.day, wait.unit === 'WEEK' ? wait.amount * 7 : wait.amount);
  const baseWall: WallClock = fixedTime
    ? { ...targetDate, hour: fixedTime.hour, minute: fixedTime.minute, second: 0, millisecond: 0 }
    : { ...targetDate, hour: startWall.hour, minute: startWall.minute, second: startWall.second, millisecond: startWall.millisecond };
  const weekend = wait.skipWeekends ? shiftWeekendToMonday(baseWall) : { wall: baseWall, shifted: false };
  const { candidates, adjustedForDstGap } = zonedWallTimeCandidates(weekend.wall, timeZone);
  return { dueAt: new Date(candidates[0]), timeZone, timeZoneSource, adjustedForDstGap, adjustedForWeekend: weekend.shifted };
}

/** First signup anniversary only (§6): clamps Feb 29 -> Feb 28 in non-leap years; returns null once passed. */
export function computeAnniversaryDate(input: {
  subscribedAt: Date;
  after: Date;
  publicationTimezone?: string | null;
  readerTimezone?: string | null;
  useReaderTimezone?: boolean;
  localTime?: string | null;
}) {
  assertValidDate(input.subscribedAt, 'subscribedAt');
  assertValidDate(input.after, 'after');
  const { timeZone, source: timeZoneSource } = resolveScheduleTimezone({
    useReaderTimezone: input.useReaderTimezone,
    readerTimezone: input.readerTimezone,
    publicationTimezone: input.publicationTimezone,
  });
  const signed = getLocalParts(input.subscribedAt.getTime(), timeZone);
  const clock = input.localTime ? { ...parseLocalTime(input.localTime), second: 0, millisecond: 0 } : { hour: 9, minute: 0, second: 0, millisecond: 0 };
  const year = signed.year + 1;
  const clampedFromLeapDay = signed.month === 2 && signed.day === 29 && !isLeapYear(year);
  const day = clampedFromLeapDay ? 28 : signed.day;
  const { candidates } = zonedWallTimeCandidates({ year, month: signed.month, day, ...clock }, timeZone);
  if (candidates[0] < input.after.getTime()) return null;
  return {
    dueAt: new Date(candidates[0]),
    localDate: `${year}-${String(signed.month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    timeZone,
    timeZoneSource,
    clampedFromLeapDay,
  };
}

type PathState = {
  ambiguous: boolean;
  waitIds: string[];
  waitSignature: string;
  nominalDays: number | null;
  nominalHours: number;
  hasCalendarRules: boolean;
  scheduledAt: Date | null;
  resolvedZone: string;
  branchPath: BranchCondition[];
};

const waitSig = (w: WaitStep) => `${w.amount}:${w.unit}:${w.localTime ?? ''}:${w.skipWeekends ? 1 : 0}:${w.useReaderTimezone ? 1 : 0}`;

function mergeIncomingStates(states: PathState[], anchored: boolean): PathState {
  return states.slice(1).reduce((acc, next) => {
    const sameTiming = anchored
      ? !acc.ambiguous &&
        !next.ambiguous &&
        acc.scheduledAt !== null &&
        next.scheduledAt !== null &&
        acc.scheduledAt.getTime() === next.scheduledAt.getTime()
      : !acc.ambiguous && !next.ambiguous && acc.waitSignature === next.waitSignature;
    const nextWaitIds = new Set(next.waitIds);
    const nextBranches = new Set(next.branchPath.map((c) => `${c.checkStepId}:${c.branch}`));
    return {
      ambiguous: !sameTiming,
      waitIds: acc.waitIds.filter((id) => nextWaitIds.has(id)),
      waitSignature: sameTiming ? acc.waitSignature : '',
      nominalDays: sameTiming ? acc.nominalDays : null,
      nominalHours: sameTiming ? acc.nominalHours : 0,
      hasCalendarRules: acc.hasCalendarRules || next.hasCalendarRules,
      scheduledAt: sameTiming ? acc.scheduledAt : null,
      resolvedZone: acc.resolvedZone,
      branchPath: acc.branchPath.filter((c) => nextBranches.has(`${c.checkStepId}:${c.branch}`)),
    };
  }, states[0]);
}

function outgoingTargets(step: WorkflowStep): { target: string; branch?: BranchCondition }[] {
  if (step.type === 'END') return [];
  if (step.type === 'CHECK') {
    const out: { target: string; branch: BranchCondition }[] = [];
    if (step.yes) out.push({ target: step.yes, branch: { checkStepId: step.id, branch: 'yes' } });
    if (step.no) out.push({ target: step.no, branch: { checkStepId: step.id, branch: 'no' } });
    return out;
  }
  return step.next ? [{ target: step.next }] : [];
}

function canReachExitWithout(first: string, byId: Map<string, WorkflowStep>, blockedId: string): boolean {
  if (first === blockedId) return false;
  const visited = new Set([first]);
  const queue = [first];
  while (queue.length) {
    const step = byId.get(queue.shift()!);
    if (!step || step.type === 'END') return true;
    for (const target of step.type === 'CHECK' ? [step.yes, step.no] : [step.next]) {
      if (target === null || !byId.has(target)) return true;
      if (target === blockedId || visited.has(target)) continue;
      visited.add(target);
      queue.push(target);
    }
  }
  return false;
}

/** Derives email ordinals, offsets and scheduled dates in O(V+E) topological order (§4). */
export function deriveWorkflowSchedule(
  graph: WorkflowGraph,
  options: { startAt?: Date; publicationTimezone?: string | null; readerTimezone?: string | null } = {},
) {
  if (graph.steps.length > MAX_WORKFLOW_STEPS) throw new RangeError(`Workflow exceeds maximum of ${MAX_WORKFLOW_STEPS} steps`);
  if (options.startAt) assertValidDate(options.startAt, 'startAt');
  const startAt = options.startAt ?? null;
  const offsetMode = startAt ? ('resolved' as const) : ('nominal' as const);
  const { timeZone, source: timeZoneSource } = resolveScheduleTimezone({
    publicationTimezone: options.publicationTimezone,
    readerTimezone: options.readerTimezone,
  });

  const byId = new Map(graph.steps.map((s) => [s.id, s]));
  if (!graph.first || !byId.has(graph.first)) {
    return { offsetMode, timeZone, timeZoneSource, emailCount: 0, emails: [] as DerivedEmailSchedule[] };
  }

  const reachable = new Set([graph.first]);
  const bfs = [graph.first];
  while (bfs.length) {
    for (const { target } of outgoingTargets(byId.get(bfs.shift()!)!)) {
      if (byId.has(target) && !reachable.has(target)) {
        reachable.add(target);
        bfs.push(target);
      }
    }
  }

  const inDegree = new Map<string, number>();
  const incoming = new Map<string, { from: string; branch?: BranchCondition }[]>();
  for (const id of reachable) {
    inDegree.set(id, 0);
    incoming.set(id, []);
  }
  for (const id of reachable) {
    const seen = new Set<string>();
    for (const { target, branch } of outgoingTargets(byId.get(id)!)) {
      if (!reachable.has(target)) continue;
      incoming.get(target)!.push({ from: id, branch });
      if (!seen.has(target)) {
        seen.add(target);
        inDegree.set(target, inDegree.get(target)! + 1);
      }
    }
  }

  const stateOut = new Map<string, PathState>();
  const ready = inDegree.get(graph.first) === 0 ? [graph.first] : [];
  const emails: DerivedEmailSchedule[] = [];

  while (ready.length) {
    const id = ready.pop()!;
    const step = byId.get(id)!;
    const preds = incoming.get(id)!;
    const merged: PathState = preds.length
      ? mergeIncomingStates(
          preds.map(({ from, branch }) => {
            const prev = stateOut.get(from)!;
            return branch ? { ...prev, branchPath: [...prev.branchPath, branch] } : prev;
          }),
          startAt !== null,
        )
      : {
          ambiguous: false,
          waitIds: [],
          waitSignature: '',
          nominalDays: 0,
          nominalHours: 0,
          hasCalendarRules: false,
          scheduledAt: startAt,
          resolvedZone: timeZone,
          branchPath: [],
        };

    if (step.type === 'EMAIL') {
      const base: DerivedEmailBase = {
        stepId: step.id,
        ordinal: emails.length + 1,
        hasCalendarRules: merged.hasCalendarRules,
        ambiguousOffset: merged.ambiguous,
        conditional: canReachExitWithout(graph.first, byId, step.id),
        branchPath: merged.branchPath,
        waits: merged.waitIds,
      };
      if (startAt) {
        const at = !merged.ambiguous ? merged.scheduledAt : null;
        emails.push({
          ...base,
          offsetMode: 'resolved',
          scheduledAt: at,
          offsetDays: at ? localCalendarDayDiff(startAt, at, merged.resolvedZone) : null,
          offsetHours: at ? Math.round(((at.getTime() - startAt.getTime()) / HOUR_MS) * 100) / 100 : null,
        });
      } else {
        emails.push({
          ...base,
          offsetMode: 'nominal',
          scheduledAt: null,
          offsetDays: merged.ambiguous ? null : merged.nominalDays,
          offsetHours: merged.ambiguous ? null : merged.nominalHours,
        });
      }
      stateOut.set(id, merged);
    } else if (step.type === 'WAIT') {
      const hasCal = merged.hasCalendarRules || Boolean(step.skipWeekends || step.localTime || step.useReaderTimezone);
      if (merged.ambiguous) {
        stateOut.set(id, { ...merged, waitIds: [...merged.waitIds, step.id], hasCalendarRules: hasCal });
      } else {
        const res = merged.scheduledAt
          ? computeWaitDueAt({
              from: merged.scheduledAt,
              wait: step,
              publicationTimezone: options.publicationTimezone,
              readerTimezone: options.readerTimezone,
            })
          : null;
        const addedDays = step.unit === 'WEEK' ? step.amount * 7 : step.unit === 'DAY' ? step.amount : null;
        const addedHours = step.unit === 'WEEK' ? step.amount * 168 : step.unit === 'DAY' ? step.amount * 24 : step.amount;
        stateOut.set(id, {
          ...merged,
          waitIds: [...merged.waitIds, step.id],
          waitSignature: merged.waitSignature ? `${merged.waitSignature}|${waitSig(step)}` : waitSig(step),
          nominalDays: merged.nominalDays !== null && addedDays !== null ? merged.nominalDays + addedDays : null,
          nominalHours: merged.nominalHours + addedHours,
          hasCalendarRules: hasCal,
          scheduledAt: res ? res.dueAt : null,
          resolvedZone: res ? res.timeZone : merged.resolvedZone,
        });
      }
    } else {
      stateOut.set(id, merged);
    }

    const nextReady: string[] = [];
    const seen = new Set<string>();
    for (const { target } of outgoingTargets(step)) {
      if (!reachable.has(target) || seen.has(target)) continue;
      seen.add(target);
      const deg = inDegree.get(target)! - 1;
      inDegree.set(target, deg);
      if (deg === 0) nextReady.push(target);
    }
    for (let i = nextReady.length - 1; i >= 0; i -= 1) ready.push(nextReady[i]);
  }

  return { offsetMode, timeZone, timeZoneSource, emailCount: emails.length, emails };
}

/**
 * When a test sends each email: once, in path order (yes before no), and timed along the first path
 * that leads to it.
 */
export function testSchedule(
  graph: WorkflowGraph,
  startAt: Date,
  { skipWaits, publicationTimezone }: { skipWaits: boolean; publicationTimezone: string | null },
) {
  const byId = new Map(graph.steps.map((step) => [step.id, step]));
  const seen = new Set<string>();
  const emails: { stepId: string; emailRevisionId: string | null; dueAt: Date }[] = [];
  const visit = (id: string, at: Date) => {
    const step = byId.get(id);
    if (!step || seen.has(id)) return;
    seen.add(id);
    if (step.type === 'EMAIL') emails.push({ stepId: id, emailRevisionId: step.emailRevisionId, dueAt: at });
    const after = step.type === 'WAIT' && !skipWaits ? computeWaitDueAt({ from: at, wait: step, publicationTimezone }).dueAt : at;
    for (const { target } of outgoingTargets(step)) visit(target, after);
  };
  if (graph.first) visit(graph.first, startAt);
  return emails;
}
