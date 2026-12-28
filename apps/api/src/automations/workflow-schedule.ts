import type {
  WaitStep,
  WorkflowGraph,
  WorkflowStep,
} from './workflow.schemas.js';

export type TimezoneSource = 'reader' | 'publication' | 'utc';

export interface ResolvedTimezone {
  timeZone: string;
  source: TimezoneSource;
}

export interface WaitScheduleInput {
  from: Date;
  wait: Pick<
    WaitStep,
    'amount' | 'unit' | 'localTime' | 'useReaderTimezone' | 'skipWeekends'
  >;
  publicationTimezone?: string | null;
  readerTimezone?: string | null;
}

export interface WaitScheduleResult {
  dueAt: Date;
  timeZone: string;
  timeZoneSource: TimezoneSource;
  adjustedForDstGap: boolean;
  adjustedForWeekend: boolean;
}

export interface AnniversaryResult {
  dueAt: Date;
  localDate: string;
  timeZone: string;
  timeZoneSource: TimezoneSource;
  clampedFromLeapDay: boolean;
}

export interface DerivedEmailSchedule {
  stepId: string;
  ordinal: number;
  offsetDays: number | null;
  offsetHours: number | null;
  scheduledAt: Date | null;
  hasCalendarRules: boolean;
  ambiguousOffset: boolean;
  conditional: boolean;
  branchPath: { checkStepId: string; branch: 'yes' | 'no' }[];
  waits: string[];
}

export interface DerivedWorkflowSchedule {
  timeZone: string;
  timeZoneSource: TimezoneSource;
  emailCount: number;
  emails: DerivedEmailSchedule[];
}

interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  millisecond: number;
}

const HOUR_MS = 3_600_000;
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

export function isValidTimeZone(tz: string | null | undefined): tz is string {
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
}): ResolvedTimezone {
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

function parseLocalTime(value: string): { hour: number; minute: number } {
  const match = LOCAL_TIME_RE.exec(value);
  if (!match) {
    throw new RangeError(`Invalid local time "${value}"`);
  }
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

function getLocalParts(utcMs: number, timeZone: string): WallClock {
  const parts = formatterFor(timeZone).formatToParts(new Date(utcMs));
  let year = 0,
    month = 0,
    day = 0,
    hour = 0,
    minute = 0,
    second = 0;
  for (const part of parts) {
    if (part.type === 'year') year = Number(part.value);
    else if (part.type === 'month') month = Number(part.value);
    else if (part.type === 'day') day = Number(part.value);
    else if (part.type === 'hour') hour = Number(part.value) % 24;
    else if (part.type === 'minute') minute = Number(part.value);
    else if (part.type === 'second') second = Number(part.value);
  }
  const millisecond = ((utcMs % 1000) + 1000) % 1000;
  return { year, month, day, hour, minute, second, millisecond };
}

function utcOffsetMs(utcMs: number, timeZone: string): number {
  const p = getLocalParts(utcMs, timeZone);
  const wholeSecUtc = Math.floor(utcMs / 1000) * 1000;
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - wholeSecUtc;
}

function wallMatches(a: WallClock, b: WallClock): boolean {
  return (
    a.year === b.year &&
    a.month === b.month &&
    a.day === b.day &&
    a.hour === b.hour &&
    a.minute === b.minute &&
    a.second === b.second
  );
}

/**
 * Resolves a local wall-clock timestamp in `timeZone` to a UTC instant:
 * - Normal time: exact match.
 * - DST repeat (fall back): first valid occurrence.
 * - DST gap (spring forward / nonexistent local time): moves forward to the first valid instant after the gap.
 */
function zonedWallTimeToUtc(
  wall: WallClock,
  timeZone: string,
): { utcMs: number; adjustedForDstGap: boolean } {
  const targetAsUtc = Date.UTC(
    wall.year,
    wall.month - 1,
    wall.day,
    wall.hour,
    wall.minute,
    wall.second,
    wall.millisecond,
  );
  if (timeZone === 'UTC') {
    return { utcMs: targetAsUtc, adjustedForDstGap: false };
  }
  const guess = targetAsUtc - utcOffsetMs(targetAsUtc, timeZone);
  const offBefore = utcOffsetMs(guess - PROBE_WINDOW_MS, timeZone);
  const offAfter = utcOffsetMs(guess + PROBE_WINDOW_MS, timeZone);
  const c1 = targetAsUtc - offBefore;
  const c2 = targetAsUtc - offAfter;
  const early = Math.min(c1, c2);
  const late = Math.max(c1, c2);

  if (wallMatches(getLocalParts(early, timeZone), wall)) {
    return { utcMs: early, adjustedForDstGap: false };
  }
  if (late !== early && wallMatches(getLocalParts(late, timeZone), wall)) {
    return { utcMs: late, adjustedForDstGap: false };
  }

  // Nonexistent local time (DST gap): binary search for the first valid instant after the transition.
  let lo = Math.floor(early / 1000) * 1000;
  let hi = Math.ceil(late / 1000) * 1000;
  const loOffset = utcOffsetMs(lo, timeZone);
  while (hi - lo > 1000) {
    const mid = Math.floor((lo + hi) / 2000) * 1000;
    if (utcOffsetMs(mid, timeZone) === loOffset) lo = mid;
    else hi = mid;
  }
  return { utcMs: hi, adjustedForDstGap: true };
}

function addCalendarDays(
  year: number,
  month: number,
  day: number,
  days: number,
): { year: number; month: number; day: number } {
  const d = new Date(Date.UTC(year, month - 1, day + days));
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
  };
}

function shiftWeekendToMonday(wall: WallClock): {
  wall: WallClock;
  shifted: boolean;
} {
  const dow = new Date(Date.UTC(wall.year, wall.month - 1, wall.day)).getUTCDay();
  if (dow !== 0 && dow !== 6) return { wall, shifted: false };
  const shiftedDate = addCalendarDays(
    wall.year,
    wall.month,
    wall.day,
    dow === 6 ? 2 : 1,
  );
  return { wall: { ...wall, ...shiftedDate }, shifted: true };
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/** First instant of the current calendar month in `publicationTimezone` (fallback UTC). */
export function startOfLocalMonth(
  asOf: Date,
  publicationTimezone?: string | null,
): Date {
  assertValidDate(asOf, 'asOf');
  const { timeZone } = resolveScheduleTimezone({ publicationTimezone });
  const parts = getLocalParts(asOf.getTime(), timeZone);
  const { utcMs } = zonedWallTimeToUtc(
    {
      year: parts.year,
      month: parts.month,
      day: 1,
      hour: 0,
      minute: 0,
      second: 0,
      millisecond: 0,
    },
    timeZone,
  );
  return new Date(utcMs);
}

/**
 * Pure wait scheduling function reused by preview, tests and execution (§7 worker item 2).
 * Hours use elapsed time; days and weeks use calendar arithmetic in the resolved zone.
 */
export function computeWaitDueAt(input: WaitScheduleInput): WaitScheduleResult {
  assertValidDate(input.from, 'from');
  const { wait } = input;
  if (!Number.isInteger(wait.amount) || wait.amount < 1) {
    throw new RangeError('Wait amount must be a positive integer');
  }
  const { timeZone, source: timeZoneSource } = resolveScheduleTimezone({
    useReaderTimezone: wait.useReaderTimezone,
    readerTimezone: input.readerTimezone,
    publicationTimezone: input.publicationTimezone,
  });
  const fixedTime = wait.localTime ? parseLocalTime(wait.localTime) : null;

  if (wait.unit === 'HOUR') {
    const elapsedMs = input.from.getTime() + wait.amount * HOUR_MS;
    if (!fixedTime && !wait.skipWeekends) {
      return {
        dueAt: new Date(elapsedMs),
        timeZone,
        timeZoneSource,
        adjustedForDstGap: false,
        adjustedForWeekend: false,
      };
    }
    let wall = getLocalParts(elapsedMs, timeZone);
    if (fixedTime) {
      const targetPassed =
        fixedTime.hour < wall.hour ||
        (fixedTime.hour === wall.hour &&
          (fixedTime.minute < wall.minute ||
            (fixedTime.minute === wall.minute &&
              (wall.second > 0 || wall.millisecond > 0))));
      const date = targetPassed
        ? addCalendarDays(wall.year, wall.month, wall.day, 1)
        : { year: wall.year, month: wall.month, day: wall.day };
      wall = {
        ...date,
        hour: fixedTime.hour,
        minute: fixedTime.minute,
        second: 0,
        millisecond: 0,
      };
    }
    const weekend = wait.skipWeekends
      ? shiftWeekendToMonday(wall)
      : { wall, shifted: false };
    if (!fixedTime && !weekend.shifted) {
      return {
        dueAt: new Date(elapsedMs),
        timeZone,
        timeZoneSource,
        adjustedForDstGap: false,
        adjustedForWeekend: false,
      };
    }
    const resolved = zonedWallTimeToUtc(weekend.wall, timeZone);
    return {
      dueAt: new Date(resolved.utcMs),
      timeZone,
      timeZoneSource,
      adjustedForDstGap: resolved.adjustedForDstGap,
      adjustedForWeekend: weekend.shifted,
    };
  }

  const startWall = getLocalParts(input.from.getTime(), timeZone);
  const deltaDays = wait.unit === 'WEEK' ? wait.amount * 7 : wait.amount;
  const targetDate = addCalendarDays(
    startWall.year,
    startWall.month,
    startWall.day,
    deltaDays,
  );
  const baseWall: WallClock = fixedTime
    ? {
        ...targetDate,
        hour: fixedTime.hour,
        minute: fixedTime.minute,
        second: 0,
        millisecond: 0,
      }
    : {
        ...targetDate,
        hour: startWall.hour,
        minute: startWall.minute,
        second: startWall.second,
        millisecond: startWall.millisecond,
      };
  const weekend = wait.skipWeekends
    ? shiftWeekendToMonday(baseWall)
    : { wall: baseWall, shifted: false };
  const resolved = zonedWallTimeToUtc(weekend.wall, timeZone);
  return {
    dueAt: new Date(resolved.utcMs),
    timeZone,
    timeZoneSource,
    adjustedForDstGap: resolved.adjustedForDstGap,
    adjustedForWeekend: weekend.shifted,
  };
}

/**
 * Computes the next signup anniversary on or after `after` in the resolved local calendar (§6).
 * Clamps Feb 29 signups to Feb 28 in non-leap years.
 */
export function computeAnniversaryDate(input: {
  subscribedAt: Date;
  after: Date;
  publicationTimezone?: string | null;
  readerTimezone?: string | null;
  useReaderTimezone?: boolean;
  localTime?: string | null;
}): AnniversaryResult {
  assertValidDate(input.subscribedAt, 'subscribedAt');
  assertValidDate(input.after, 'after');
  const { timeZone, source: timeZoneSource } = resolveScheduleTimezone({
    useReaderTimezone: input.useReaderTimezone,
    readerTimezone: input.readerTimezone,
    publicationTimezone: input.publicationTimezone,
  });
  const signed = getLocalParts(input.subscribedAt.getTime(), timeZone);
  const ref = getLocalParts(input.after.getTime(), timeZone);
  const clock = input.localTime
    ? { ...parseLocalTime(input.localTime), second: 0, millisecond: 0 }
    : { hour: 9, minute: 0, second: 0, millisecond: 0 };

  let year = Math.max(signed.year + 1, ref.year);
  while (true) {
    const clampedFromLeapDay =
      signed.month === 2 && signed.day === 29 && !isLeapYear(year);
    const day = clampedFromLeapDay ? 28 : signed.day;
    const resolved = zonedWallTimeToUtc(
      { year, month: signed.month, day, ...clock },
      timeZone,
    );
    if (resolved.utcMs >= input.after.getTime()) {
      const mm = String(signed.month).padStart(2, '0');
      const dd = String(day).padStart(2, '0');
      return {
        dueAt: new Date(resolved.utcMs),
        localDate: `${year}-${mm}-${dd}`,
        timeZone,
        timeZoneSource,
        clampedFromLeapDay,
      };
    }
    year += 1;
  }
}

function summarizeWaitChain(
  waits: WaitStep[],
  startAt: Date | null,
  publicationTimezone: string | null | undefined,
  readerTimezone: string | null | undefined,
): {
  offsetDays: number | null;
  offsetHours: number | null;
  scheduledAt: Date | null;
  hasCalendarRules: boolean;
} {
  let hasCalendarRules = false;
  let allCalendarDayBased = true;
  let totalDays = 0;
  let totalHours = 0;

  for (const w of waits) {
    if (w.skipWeekends || w.localTime || w.useReaderTimezone) {
      hasCalendarRules = true;
    }
    if (w.unit === 'HOUR') {
      allCalendarDayBased = false;
      totalHours += w.amount;
    } else if (w.unit === 'DAY') {
      totalDays += w.amount;
      totalHours += w.amount * 24;
    } else {
      totalDays += w.amount * 7;
      totalHours += w.amount * 7 * 24;
    }
  }

  let scheduledAt: Date | null = null;
  if (startAt) {
    let cursor = startAt;
    for (const w of waits) {
      cursor = computeWaitDueAt({
        from: cursor,
        wait: w,
        publicationTimezone,
        readerTimezone,
      }).dueAt;
    }
    scheduledAt = cursor;
  }

  return {
    offsetDays: allCalendarDayBased ? totalDays : null,
    offsetHours: totalHours,
    scheduledAt,
    hasCalendarRules,
  };
}

/**
 * Derives email ordinals, wait chains, day/hour offsets and concrete scheduled dates from a graph (§4).
 * Sequential waits (e.g. after removing email 2 between 2-day and 3-day waits) are evaluated in order.
 */
export function deriveWorkflowSchedule(
  graph: WorkflowGraph,
  options: {
    startAt?: Date;
    publicationTimezone?: string | null;
    readerTimezone?: string | null;
  } = {},
): DerivedWorkflowSchedule {
  if (options.startAt) assertValidDate(options.startAt, 'startAt');
  const { timeZone, source: timeZoneSource } = resolveScheduleTimezone({
    publicationTimezone: options.publicationTimezone,
    readerTimezone: options.readerTimezone,
  });
  const byId = new Map<string, WorkflowStep>(
    graph.steps.map((step) => [step.id, step]),
  );
  const emailsById = new Map<
    string,
    {
      entry: DerivedEmailSchedule;
      waitSignature: string;
    }
  >();
  const orderedIds: string[] = [];

  const walk = (
    stepId: string | null,
    waits: WaitStep[],
    branches: { checkStepId: string; branch: 'yes' | 'no' }[],
    stack: Set<string>,
  ): void => {
    if (!stepId || stack.has(stepId)) return;
    const step = byId.get(stepId);
    if (!step) return;
    stack.add(stepId);

    if (step.type === 'EMAIL') {
      const waitSignature = waits
        .map(
          (w) =>
            `${w.amount}:${w.unit}:${w.localTime ?? ''}:${w.skipWeekends ? 1 : 0}:${w.useReaderTimezone ? 1 : 0}`,
        )
        .join('|');
      const existing = emailsById.get(step.id);
      if (!existing) {
        orderedIds.push(step.id);
        const summary = summarizeWaitChain(
          waits,
          options.startAt ?? null,
          options.publicationTimezone,
          options.readerTimezone,
        );
        emailsById.set(step.id, {
          waitSignature,
          entry: {
            stepId: step.id,
            ordinal: orderedIds.length,
            offsetDays: summary.offsetDays,
            offsetHours: summary.offsetHours,
            scheduledAt: summary.scheduledAt,
            hasCalendarRules: summary.hasCalendarRules,
            ambiguousOffset: false,
            conditional: branches.length > 0,
            branchPath: [...branches],
            waits: waits.map((w) => w.id),
          },
        });
      } else if (existing.waitSignature !== waitSignature) {
        existing.entry.ambiguousOffset = true;
        existing.entry.offsetDays = null;
        existing.entry.offsetHours = null;
        existing.entry.scheduledAt = null;
      }
      walk(step.next, waits, branches, stack);
    } else if (step.type === 'WAIT') {
      walk(step.next, [...waits, step], branches, stack);
    } else if (step.type === 'CHECK') {
      walk(step.yes, waits, [...branches, { checkStepId: step.id, branch: 'yes' }], stack);
      walk(step.no, waits, [...branches, { checkStepId: step.id, branch: 'no' }], stack);
    } else if (step.type === 'ADD_TAG') {
      walk(step.next, waits, branches, stack);
    }

    stack.delete(stepId);
  };

  walk(graph.first, [], [], new Set());

  const emails = orderedIds.map((id) => emailsById.get(id)!.entry);
  return {
    timeZone,
    timeZoneSource,
    emailCount: emails.length,
    emails,
  };
}
