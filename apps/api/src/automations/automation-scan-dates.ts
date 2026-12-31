import { resolveScheduleTimezone } from './workflow-schedule.js';

const HOUR_MS = 3_600_000;
const PROBE_WINDOW_MS = 6 * HOUR_MS;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const formatters = new Map<string, Intl.DateTimeFormat>();

type WallClock = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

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

function getLocalParts(utcMs: number, timeZone: string): WallClock {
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
  };
}

function utcOffsetMs(utcMs: number, timeZone: string): number {
  const p = getLocalParts(utcMs, timeZone);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(utcMs / 1000) * 1000;
}

const wallMatches = (a: WallClock, b: WallClock) =>
  a.year === b.year && a.month === b.month && a.day === b.day && a.hour === b.hour && a.minute === b.minute && a.second === b.second;

const isLeapYear = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

function formatDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function parseDateString(dateStr: string): { year: number; month: number; day: number } {
  const match = DATE_RE.exec(dateStr);
  if (!match) throw new RangeError(`Invalid calendar date "${dateStr}"`);
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

/** Resolves the effective timezone for a scan using the wait scheduler's fallback (publication -> UTC). */
export function resolveScanTimezone(publicationTimezone?: string | null): string {
  return resolveScheduleTimezone({ publicationTimezone }).timeZone;
}

/** Local calendar date YYYY-MM-DD of `instant` in `timeZone`. */
export function localDateString(instant: Date, timeZone: string): string {
  const p = getLocalParts(instant.getTime(), timeZone);
  return formatDate(p.year, p.month, p.day);
}

/** Pure calendar arithmetic on YYYY-MM-DD strings. */
export function addCalendarDaysToDate(dateStr: string, deltaDays: number): string {
  const { year, month, day } = parseDateString(dateStr);
  const d = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return formatDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

/**
 * First valid UTC instant of local calendar date `dateStr` in `timeZone`.
 * Matches workflow-schedule.ts DST rules: nonexistent midnight moves forward to the first
 * valid instant; repeated midnight chooses the first occurrence.
 */
export function startOfLocalDate(dateStr: string, timeZone: string): Date {
  const { year, month, day } = parseDateString(dateStr);
  const wall: WallClock = { year, month, day, hour: 0, minute: 0, second: 0 };
  const targetAsUtc = Date.UTC(year, month - 1, day, 0, 0, 0, 0);
  if (timeZone === 'UTC') return new Date(targetAsUtc);

  const guess = targetAsUtc - utcOffsetMs(targetAsUtc, timeZone);
  const c1 = targetAsUtc - utcOffsetMs(guess - PROBE_WINDOW_MS, timeZone);
  const c2 = targetAsUtc - utcOffsetMs(guess + PROBE_WINDOW_MS, timeZone);
  const [early, late] = c1 <= c2 ? [c1, c2] : [c2, c1];

  const matches: number[] = [];
  if (wallMatches(getLocalParts(early, timeZone), wall)) matches.push(early);
  if (late !== early && wallMatches(getLocalParts(late, timeZone), wall)) matches.push(late);
  if (matches.length) return new Date(matches[0]);

  let lo = Math.floor(early / 1000) * 1000;
  let hi = Math.ceil(late / 1000) * 1000;
  const loOffset = utcOffsetMs(lo, timeZone);
  while (hi - lo > 1000) {
    const mid = Math.floor((lo + hi) / 2000) * 1000;
    if (utcOffsetMs(mid, timeZone) === loOffset) lo = mid;
    else hi = mid;
  }
  return new Date(hi);
}

/** Last millisecond of local calendar date `dateStr` in `timeZone`. */
export function endOfLocalDate(dateStr: string, timeZone: string): Date {
  return new Date(startOfLocalDate(addCalendarDaysToDate(dateStr, 1), timeZone).getTime() - 1);
}

/**
 * Exact half-open UTC signup interval [from, to) whose readers have their FIRST signup
 * anniversary on local date `targetDateStr` in `timeZone`.
 * - Feb 29 signups count as Feb 28 in the following non-leap year.
 * - First anniversaries never fall on Feb 29 (returns null).
 */
export function anniversarySignupRange(
  targetDateStr: string,
  timeZone: string,
): { from: Date; to: Date } | null {
  const { year, month, day } = parseDateString(targetDateStr);
  if (month === 2 && day === 29) return null;
  const prevYear = year - 1;
  const fromDate = formatDate(prevYear, month, day);
  const toDate =
    month === 2 && day === 28 && isLeapYear(prevYear)
      ? formatDate(prevYear, 3, 1)
      : addCalendarDaysToDate(fromDate, 1);
  return {
    from: startOfLocalDate(fromDate, timeZone),
    to: startOfLocalDate(toDate, timeZone),
  };
}
