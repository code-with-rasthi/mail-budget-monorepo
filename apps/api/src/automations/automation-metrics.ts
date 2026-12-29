import { Prisma } from '../generated/prisma/client.js';
import { resolveScheduleTimezone } from './workflow-schedule.js';
import type { WorkflowGraph, WorkflowStep } from './workflow.schemas.js';

type Tx = Prisma.TransactionClient;

export type RateUnavailableReason =
  | 'no_deliveries'
  | 'tracking_off'
  | 'tracking_interrupted'
  | 'tracking_unavailable';

export type MonthWindows = {
  timeZone: string;
  currentStart: Date;
  currentEnd: Date;
  previousStart: Date;
  previousEnd: Date;
};

export type RateSummary = {
  /** Distinct eligible delivered messages with the signal; null when delivered > 0 but tracking was off/interrupted. */
  count: number | null;
  eligibleDelivered: number;
  rate: number | null;
  rawRate: number | null;
  unavailableReason: RateUnavailableReason | null;
};

export type RunMetrics = {
  inside: number;
  drainingCount: number;
  completed: number;
  completedThisMonth: number;
  completedPreviousMonth: number;
  held: number;
  failed: number;
  failures: { reason: string | null; count: number }[];
  holdReason: string | null;
};

export type DeliveryTotals = {
  accepted: number;
  delivered: number;
  openEligible: number;
  opened: number;
  openUntracked: number;
  openIncomplete: number;
  clickEligible: number;
  clicked: number;
  clickUntracked: number;
  clickIncomplete: number;
};

export type StepRevisionStats = DeliveryTotals & {
  stepId: string;
  emailRevisionId: string | null;
  firstAcceptedAt: Date;
};

export type ComparableStep = {
  stepId: string;
  ordinal: number | null;
  subject: string;
  editable: boolean;
  openRate: number | null;
  rawOpenRate: number | null;
  openEligibleDelivered: number;
};

export type WeakestStep = {
  stepId: string;
  ordinal: number | null;
  subject: string;
  openRate: number;
};

const HOUR_MS = 3_600_000;
const PROBE_WINDOW_MS = 6 * HOUR_MS;
const MANUAL_OFF_REASONS = new Set(['manual_finish', 'manual_stop']);
const formatters = new Map<string, Intl.DateTimeFormat>();

type WallClock = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  millisecond: number;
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
    millisecond: ((utcMs % 1000) + 1000) % 1000,
  };
}

function utcOffsetMs(utcMs: number, timeZone: string): number {
  const p = getLocalParts(utcMs, timeZone);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(utcMs / 1000) * 1000;
}

const wallMatches = (a: WallClock, b: WallClock) =>
  a.year === b.year &&
  a.month === b.month &&
  a.day === b.day &&
  a.hour === b.hour &&
  a.minute === b.minute &&
  a.second === b.second;

/** First valid UTC instant for `wall` in `timeZone` (matches workflow-schedule.ts DST rules). */
function wallToUtcFirst(wall: WallClock, timeZone: string): Date {
  const targetAsUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second, wall.millisecond);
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

/** Rounds once to one decimal place, avoiding -0. */
export function roundRate(value: number): number {
  const rounded = Math.round(value * 10) / 10;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** Turning an automation off on purpose is not an error state that needs attention. */
export const attentionOffReason = (offReason: string | null) =>
  offReason !== null && !MANUAL_OFF_REASONS.has(offReason) ? offReason : null;

/**
 * Half-open publication-local month windows [start, end) for `asOf`:
 * - current: start of the current publication-local month through `asOf` (inclusive via +1ms on Timestamptz(3)).
 * - previous: start of the previous calendar month through the same local wall-clock instant,
 *   clamped to `currentStart` (full previous month) when `asOf`'s day exceeds the previous month's length.
 */
export function monthComparisonWindows(asOf: Date, publicationTimezone?: string | null): MonthWindows {
  if (!(asOf instanceof Date) || Number.isNaN(asOf.getTime())) {
    throw new RangeError('asOf must be a valid Date');
  }
  const { timeZone } = resolveScheduleTimezone({ publicationTimezone });
  const nowWall = getLocalParts(asOf.getTime(), timeZone);
  const currentStart = wallToUtcFirst(
    { year: nowWall.year, month: nowWall.month, day: 1, hour: 0, minute: 0, second: 0, millisecond: 0 },
    timeZone,
  );
  const currentEnd = new Date(asOf.getTime() + 1);

  const prevYear = nowWall.month === 1 ? nowWall.year - 1 : nowWall.year;
  const prevMonth = nowWall.month === 1 ? 12 : nowWall.month - 1;
  const previousStart = wallToUtcFirst(
    { year: prevYear, month: prevMonth, day: 1, hour: 0, minute: 0, second: 0, millisecond: 0 },
    timeZone,
  );
  const daysInPrevMonth = new Date(Date.UTC(prevYear, prevMonth, 0)).getUTCDate();

  let previousEnd: Date;
  if (nowWall.day > daysInPrevMonth) {
    previousEnd = currentStart;
  } else {
    const prevSameInstant = wallToUtcFirst(
      {
        year: prevYear,
        month: prevMonth,
        day: nowWall.day,
        hour: nowWall.hour,
        minute: nowWall.minute,
        second: nowWall.second,
        millisecond: nowWall.millisecond,
      },
      timeZone,
    );
    previousEnd = new Date(Math.min(currentStart.getTime(), prevSameInstant.getTime() + 1));
  }

  return { timeZone, currentStart, currentEnd, previousStart, previousEnd };
}

/** Computes a rate metric from confirmed-delivery counts, distinguishing measured zero from unavailable. */
export function computeRateMetric(input: {
  delivered: number;
  eligible: number;
  hit: number;
  untracked: number;
  incomplete: number;
  unknown?: number;
}): RateSummary {
  if (input.eligible > 0) {
    const rawRate = (100 * input.hit) / input.eligible;
    return {
      count: input.hit,
      eligibleDelivered: input.eligible,
      rate: roundRate(rawRate),
      rawRate,
      unavailableReason: null,
    };
  }
  if (input.delivered === 0) {
    return {
      count: 0,
      eligibleDelivered: 0,
      rate: null,
      rawRate: null,
      unavailableReason: 'no_deliveries',
    };
  }
  const unavailableReason: RateUnavailableReason =
    input.incomplete > 0
      ? 'tracking_interrupted'
      : input.untracked > 0
        ? 'tracking_off'
        : 'tracking_unavailable';
  return {
    count: null,
    eligibleDelivered: 0,
    rate: null,
    rawRate: null,
    unavailableReason,
  };
}

/** Reachable EMAIL step IDs from `graph.first`. */
export function reachableEmailStepIds(graph: WorkflowGraph): string[] {
  const byId = new Map<string, WorkflowStep>(graph.steps.map((s) => [s.id, s]));
  if (!graph.first || !byId.has(graph.first)) return [];
  const visited = new Set<string>([graph.first]);
  const queue = [graph.first];
  const emails: string[] = [];
  while (queue.length) {
    const step = byId.get(queue.shift()!)!;
    if (step.type === 'EMAIL') emails.push(step.id);
    const nextIds = step.type === 'END' ? [] : step.type === 'CHECK' ? [step.yes, step.no] : [step.next];
    for (const next of nextIds) {
      if (next && byId.has(next) && !visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }
  return emails;
}

/**
 * Weakest comparable editable step by unrounded open rate.
 * Requires at least two editable tracked steps with confirmed deliveries, and a real difference
 * between the lowest and highest rates so equal steps are not singled out arbitrarily.
 */
export function pickWeakestStep(steps: readonly ComparableStep[]): {
  weakestStep: WeakestStep | null;
  reason: 'not_enough_comparable_steps' | 'no_difference' | null;
} {
  const comparable = steps.filter(
    (step) => step.editable && step.openEligibleDelivered > 0 && step.rawOpenRate !== null && step.openRate !== null,
  );
  if (comparable.length < 2) {
    return { weakestStep: null, reason: 'not_enough_comparable_steps' };
  }
  const sorted = comparable.toSorted((a, b) => {
    const diff = a.rawOpenRate! - b.rawOpenRate!;
    if (diff !== 0) return diff;
    const ordDiff = (a.ordinal ?? Number.MAX_SAFE_INTEGER) - (b.ordinal ?? Number.MAX_SAFE_INTEGER);
    if (ordDiff !== 0) return ordDiff;
    return a.stepId.localeCompare(b.stepId);
  });
  const lowest = sorted[0];
  const highest = sorted[sorted.length - 1];
  if (lowest.rawOpenRate === highest.rawOpenRate) {
    return { weakestStep: null, reason: 'no_difference' };
  }
  return {
    weakestStep: {
      stepId: lowest.stepId,
      ordinal: lowest.ordinal,
      subject: lowest.subject,
      openRate: lowest.openRate!,
    },
    reason: null,
  };
}

export function emptyDeliveryTotals(): DeliveryTotals {
  return {
    accepted: 0,
    delivered: 0,
    openEligible: 0,
    opened: 0,
    openUntracked: 0,
    openIncomplete: 0,
    clickEligible: 0,
    clicked: 0,
    clickUntracked: 0,
    clickIncomplete: 0,
  };
}

export function addDeliveryTotals(target: DeliveryTotals, part: DeliveryTotals) {
  target.accepted += part.accepted;
  target.delivered += part.delivered;
  target.openEligible += part.openEligible;
  target.opened += part.opened;
  target.openUntracked += part.openUntracked;
  target.openIncomplete += part.openIncomplete;
  target.clickEligible += part.clickEligible;
  target.clicked += part.clicked;
  target.clickUntracked += part.clickUntracked;
  target.clickIncomplete += part.clickIncomplete;
}

/**
 * Shared enrollment count query used by GET /, GET A, and GET A/results.
 * Splits RUNNING (needs generation + subscriber consent check) from COMPLETED/FAILED
 * (no subscriber/generation join needed) so historical completed runs stay fast.
 */
export async function loadRunCounts(
  db: Tx,
  publicationId: string,
  options?: { automationId?: string; monthWindow?: MonthWindows },
) {
  const autoFilter = options?.automationId
    ? Prisma.sql`AND e.automation_id = ${options.automationId}::uuid`
    : Prisma.empty;
  const mw = options?.monthWindow;
  const monthCols = mw
    ? Prisma.sql`
        count(*) FILTER (
          WHERE e.status = 'COMPLETED'::"AutomationEnrollmentStatus"
            AND e.ended_at >= ${mw.currentStart}
            AND e.ended_at < ${mw.currentEnd}
        )::int AS "completedThisMonth",
        count(*) FILTER (
          WHERE e.status = 'COMPLETED'::"AutomationEnrollmentStatus"
            AND e.ended_at >= ${mw.previousStart}
            AND e.ended_at < ${mw.previousEnd}
        )::int AS "completedPreviousMonth"`
    : Prisma.sql`0::int AS "completedThisMonth", 0::int AS "completedPreviousMonth"`;

  const groups = await db.$queryRaw<
    {
      automationId: string;
      status: string;
      reason: string | null;
      draining: boolean;
      count: number;
      completedThisMonth: number;
      completedPreviousMonth: number;
    }[]
  >`
    SELECT e.automation_id AS "automationId",
           'RUNNING'::text AS status,
           e.hold_reason AS reason,
           g.draining AS draining,
           count(*)::int AS count,
           0::int AS "completedThisMonth",
           0::int AS "completedPreviousMonth"
    FROM automation_enrollments e
    JOIN automations a ON a.publication_id = e.publication_id AND a.id = e.automation_id AND a.deleted_at IS NULL
    JOIN automation_activation_generations g ON g.id = e.generation_id
    JOIN subscribers s ON s.id = e.subscriber_id
    WHERE e.publication_id = ${publicationId}::uuid
      ${autoFilter}
      AND e.status = 'RUNNING'::"AutomationEnrollmentStatus"
      AND NOT g.canceled
      AND g.pending_cancel_until IS NULL
      AND s.status = 'ACTIVE'::"SubscriberStatus"
      AND s.automation_consent_epoch = e.consent_epoch
    GROUP BY 1, 3, 4
    UNION ALL
    SELECT e.automation_id AS "automationId",
           e.status::text AS status,
           CASE WHEN e.status = 'FAILED'::"AutomationEnrollmentStatus" THEN e.reason ELSE NULL END AS reason,
           false AS draining,
           count(*)::int AS count,
           ${monthCols}
    FROM automation_enrollments e
    JOIN automations a ON a.publication_id = e.publication_id AND a.id = e.automation_id AND a.deleted_at IS NULL
    WHERE e.publication_id = ${publicationId}::uuid
      ${autoFilter}
      AND e.status IN ('COMPLETED'::"AutomationEnrollmentStatus", 'FAILED'::"AutomationEnrollmentStatus")
    GROUP BY 1, 2, 3`;

  return (id?: string): RunMetrics => {
    const own = id ? groups.filter((g) => g.automationId === id) : groups;
    const sum = (some: typeof own, pick: (g: (typeof own)[number]) => number) =>
      some.reduce((acc, g) => acc + pick(g), 0);
    const running = own.filter((g) => g.status === 'RUNNING');
    const completed = own.filter((g) => g.status === 'COMPLETED');
    const heldByReason = new Map<string, number>();
    for (const g of running) {
      if (g.reason) heldByReason.set(g.reason, (heldByReason.get(g.reason) ?? 0) + g.count);
    }
    const held = [...heldByReason.entries()].toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const failed = own
      .filter((g) => g.status === 'FAILED')
      .toSorted((a, b) => b.count - a.count || (a.reason ?? '').localeCompare(b.reason ?? ''));

    return {
      inside: sum(running, (g) => g.count),
      drainingCount: sum(running.filter((g) => g.draining), (g) => g.count),
      completed: sum(completed, (g) => g.count),
      completedThisMonth: sum(completed, (g) => g.completedThisMonth),
      completedPreviousMonth: sum(completed, (g) => g.completedPreviousMonth),
      held: held.reduce((acc, [, count]) => acc + count, 0),
      failed: sum(failed, (g) => g.count),
      failures: failed.map(({ reason, count }) => ({ reason, count })),
      holdReason: held[0]?.[0] ?? null,
    };
  };
}

/**
 * Publication-wide automation delivery stats for the current publication-local month and
 * the same elapsed period of last month, bounded to non-deleted automations.
 */
export async function loadPublicationMonthlyMetrics(
  db: Tx,
  publicationId: string,
  windows: MonthWindows,
) {
  const [row] = await db.$queryRaw<
    {
      sent: number;
      sentPrevious: number;
      delivered: number;
      openEligible: number;
      opened: number;
      openUntracked: number;
      openIncomplete: number;
      prevDelivered: number;
      prevOpenEligible: number;
      prevOpened: number;
      prevOpenUntracked: number;
      prevOpenIncomplete: number;
    }[]
  >`
    SELECT
      count(*) FILTER (WHERE d.accepted_at >= ${windows.currentStart} AND d.accepted_at < ${windows.currentEnd})::int AS sent,
      count(*) FILTER (WHERE d.accepted_at >= ${windows.previousStart} AND d.accepted_at < ${windows.previousEnd})::int AS "sentPrevious",
      count(*) FILTER (
        WHERE d.accepted_at >= ${windows.currentStart} AND d.accepted_at < ${windows.currentEnd}
          AND d.delivered_at IS NOT NULL
      )::int AS delivered,
      count(*) FILTER (
        WHERE d.accepted_at >= ${windows.currentStart} AND d.accepted_at < ${windows.currentEnd}
          AND d.delivered_at IS NOT NULL AND d.track_opens IS TRUE AND NOT d.opens_incomplete
      )::int AS "openEligible",
      count(*) FILTER (
        WHERE d.accepted_at >= ${windows.currentStart} AND d.accepted_at < ${windows.currentEnd}
          AND d.delivered_at IS NOT NULL AND d.track_opens IS TRUE AND NOT d.opens_incomplete
          AND d.opened_at IS NOT NULL
      )::int AS opened,
      count(*) FILTER (
        WHERE d.accepted_at >= ${windows.currentStart} AND d.accepted_at < ${windows.currentEnd}
          AND d.delivered_at IS NOT NULL AND NOT d.track_opens
      )::int AS "openUntracked",
      count(*) FILTER (
        WHERE d.accepted_at >= ${windows.currentStart} AND d.accepted_at < ${windows.currentEnd}
          AND d.delivered_at IS NOT NULL AND d.track_opens IS TRUE AND d.opens_incomplete
      )::int AS "openIncomplete",
      count(*) FILTER (
        WHERE d.accepted_at >= ${windows.previousStart} AND d.accepted_at < ${windows.previousEnd}
          AND d.delivered_at IS NOT NULL
      )::int AS "prevDelivered",
      count(*) FILTER (
        WHERE d.accepted_at >= ${windows.previousStart} AND d.accepted_at < ${windows.previousEnd}
          AND d.delivered_at IS NOT NULL AND d.track_opens IS TRUE AND NOT d.opens_incomplete
      )::int AS "prevOpenEligible",
      count(*) FILTER (
        WHERE d.accepted_at >= ${windows.previousStart} AND d.accepted_at < ${windows.previousEnd}
          AND d.delivered_at IS NOT NULL AND d.track_opens IS TRUE AND NOT d.opens_incomplete
          AND d.opened_at IS NOT NULL
      )::int AS "prevOpened",
      count(*) FILTER (
        WHERE d.accepted_at >= ${windows.previousStart} AND d.accepted_at < ${windows.previousEnd}
          AND d.delivered_at IS NOT NULL AND NOT d.track_opens
      )::int AS "prevOpenUntracked",
      count(*) FILTER (
        WHERE d.accepted_at >= ${windows.previousStart} AND d.accepted_at < ${windows.previousEnd}
          AND d.delivered_at IS NOT NULL AND d.track_opens IS TRUE AND d.opens_incomplete
      )::int AS "prevOpenIncomplete"
    FROM automation_deliveries d
    JOIN automations a ON a.publication_id = d.publication_id AND a.id = d.automation_id AND a.deleted_at IS NULL
    WHERE d.publication_id = ${publicationId}::uuid
      AND d.state = 'ACCEPTED'::"AutomationDeliveryState"
      AND d.accepted_at >= ${windows.previousStart}
      AND d.accepted_at < ${windows.currentEnd}`;

  const currentOpen = computeRateMetric({
    delivered: row?.delivered ?? 0,
    eligible: row?.openEligible ?? 0,
    hit: row?.opened ?? 0,
    untracked: row?.openUntracked ?? 0,
    incomplete: row?.openIncomplete ?? 0,
  });
  const previousOpen = computeRateMetric({
    delivered: row?.prevDelivered ?? 0,
    eligible: row?.prevOpenEligible ?? 0,
    hit: row?.prevOpened ?? 0,
    untracked: row?.prevOpenUntracked ?? 0,
    incomplete: row?.prevOpenIncomplete ?? 0,
  });

  const sent = row?.sent ?? 0;
  const sentPrevious = row?.sentPrevious ?? 0;
  const sentDelta = sent - sentPrevious;
  const sentDeltaPercent = sentPrevious > 0 ? roundRate((100 * sentDelta) / sentPrevious) : null;
  const openedDeltaPp =
    currentOpen.rawRate !== null && previousOpen.rawRate !== null
      ? roundRate(currentOpen.rawRate - previousOpen.rawRate)
      : null;

  return {
    sent,
    sentPrevious,
    sentDelta,
    sentDeltaPercent,
    currentOpen,
    previousOpen,
    openedDeltaPp,
  };
}

/** Lifetime open-rate stats per automation for a page of list rows. */
export async function loadAutomationLifetimeOpenStats(
  db: Tx,
  publicationId: string,
  automationIds: readonly string[],
  currentEnd: Date,
): Promise<Map<string, RateSummary>> {
  const out = new Map<string, RateSummary>();
  if (!automationIds.length) return out;
  const rows = await db.$queryRaw<
    {
      automationId: string;
      delivered: number;
      openEligible: number;
      opened: number;
      openUntracked: number;
      openIncomplete: number;
    }[]
  >`
    SELECT
      d.automation_id AS "automationId",
      count(*) FILTER (WHERE d.delivered_at IS NOT NULL)::int AS delivered,
      count(*) FILTER (
        WHERE d.delivered_at IS NOT NULL AND d.track_opens IS TRUE AND NOT d.opens_incomplete
      )::int AS "openEligible",
      count(*) FILTER (
        WHERE d.delivered_at IS NOT NULL AND d.track_opens IS TRUE AND NOT d.opens_incomplete
          AND d.opened_at IS NOT NULL
      )::int AS opened,
      count(*) FILTER (WHERE d.delivered_at IS NOT NULL AND NOT d.track_opens)::int AS "openUntracked",
      count(*) FILTER (
        WHERE d.delivered_at IS NOT NULL AND d.track_opens IS TRUE AND d.opens_incomplete
      )::int AS "openIncomplete"
    FROM automation_deliveries d
    WHERE d.publication_id = ${publicationId}::uuid
      AND d.automation_id = ANY(${[...automationIds]}::uuid[])
      AND d.state = 'ACCEPTED'::"AutomationDeliveryState"
      AND d.accepted_at IS NOT NULL
      AND d.accepted_at < ${currentEnd}
    GROUP BY d.automation_id`;

  for (const row of rows) {
    out.set(
      row.automationId,
      computeRateMetric({
        delivered: row.delivered,
        eligible: row.openEligible,
        hit: row.opened,
        untracked: row.openUntracked,
        incomplete: row.openIncomplete,
      }),
    );
  }
  return out;
}

/** Per-step, per-revision delivery totals for one automation. */
export async function loadAutomationPerEmailStats(
  db: Tx,
  publicationId: string,
  automationId: string,
  currentEnd: Date,
): Promise<StepRevisionStats[]> {
  return db.$queryRaw<StepRevisionStats[]>`
    SELECT
      d.step_id AS "stepId",
      d.email_revision_id AS "emailRevisionId",
      min(d.accepted_at) AS "firstAcceptedAt",
      count(*)::int AS accepted,
      count(*) FILTER (WHERE d.delivered_at IS NOT NULL)::int AS delivered,
      count(*) FILTER (
        WHERE d.delivered_at IS NOT NULL AND d.track_opens IS TRUE AND NOT d.opens_incomplete
      )::int AS "openEligible",
      count(*) FILTER (
        WHERE d.delivered_at IS NOT NULL AND d.track_opens IS TRUE AND NOT d.opens_incomplete
          AND d.opened_at IS NOT NULL
      )::int AS opened,
      count(*) FILTER (WHERE d.delivered_at IS NOT NULL AND NOT d.track_opens)::int AS "openUntracked",
      count(*) FILTER (
        WHERE d.delivered_at IS NOT NULL AND d.track_opens IS TRUE AND d.opens_incomplete
      )::int AS "openIncomplete",
      count(*) FILTER (
        WHERE d.delivered_at IS NOT NULL AND d.track_clicks IS TRUE AND NOT d.clicks_incomplete
      )::int AS "clickEligible",
      count(*) FILTER (
        WHERE d.delivered_at IS NOT NULL AND d.track_clicks IS TRUE AND NOT d.clicks_incomplete
          AND d.clicked_at IS NOT NULL
      )::int AS clicked,
      count(*) FILTER (WHERE d.delivered_at IS NOT NULL AND NOT d.track_clicks)::int AS "clickUntracked",
      count(*) FILTER (
        WHERE d.delivered_at IS NOT NULL AND d.track_clicks IS TRUE AND d.clicks_incomplete
      )::int AS "clickIncomplete"
    FROM automation_deliveries d
    WHERE d.publication_id = ${publicationId}::uuid
      AND d.automation_id = ${automationId}::uuid
      AND d.state = 'ACCEPTED'::"AutomationDeliveryState"
      AND d.accepted_at IS NOT NULL
      AND d.accepted_at < ${currentEnd}
    GROUP BY d.step_id, d.email_revision_id`;
}

/**
 * Completed enrollments that received an accepted delivery for every reachable EMAIL step
 * in their pinned version's graph (distinct from `completed` on conditional paths).
 */
export async function loadAllEmailsFinishedCount(
  db: Tx,
  publicationId: string,
  automationId: string,
  versionEmailSets: readonly { versionId: string; stepIds: string[]; stepCount: number }[],
): Promise<number> {
  const nonEmpty = versionEmailSets.filter((v) => v.stepCount > 0);
  if (!nonEmpty.length) return 0;
  const [row] = await db.$queryRaw<{ count: number }[]>`
    WITH version_emails AS (
      SELECT *
      FROM jsonb_to_recordset(${JSON.stringify(nonEmpty)}::jsonb)
        AS v("versionId" uuid, "stepIds" text[], "stepCount" int)
    ),
    finished AS (
      SELECT d.enrollment_id
      FROM automation_deliveries d
      JOIN automation_enrollments e ON e.id = d.enrollment_id
      JOIN version_emails v ON v."versionId" = e.version_id
      WHERE d.publication_id = ${publicationId}::uuid
        AND d.automation_id = ${automationId}::uuid
        AND d.state = 'ACCEPTED'::"AutomationDeliveryState"
        AND d.accepted_at IS NOT NULL
        AND e.publication_id = ${publicationId}::uuid
        AND e.automation_id = ${automationId}::uuid
        AND e.status = 'COMPLETED'::"AutomationEnrollmentStatus"
        AND d.step_id = ANY(v."stepIds")
      GROUP BY d.enrollment_id, v."stepCount"
      HAVING count(*) = v."stepCount"
    )
    SELECT count(*)::int AS count FROM finished`;
  return row?.count ?? 0;
}

/**
 * Delivery-level ordinary newsletter benchmark over an exact half-open period [from, to) on
 * `email_deliveries.sent_at`. Never reads rolled-up lifetime counters on `email_sends`.
 * Each row in `email_deliveries` is already unique per `(send_id, subscriber_id)`.
 */
export async function loadNewsletterBenchmark(
  db: Tx,
  publicationId: string,
  period: { from: Date; to: Date },
): Promise<{ open: RateSummary; click: RateSummary }> {
  if (period.from >= period.to) {
    const empty = computeRateMetric({ delivered: 0, eligible: 0, hit: 0, untracked: 0, incomplete: 0 });
    return { open: empty, click: empty };
  }
  const [row] = await db.$queryRaw<
    {
      delivered: number;
      openEligible: number;
      opened: number;
      openUntracked: number;
      openIncomplete: number;
      openUnknown: number;
      clickEligible: number;
      clicked: number;
      clickUntracked: number;
      clickIncomplete: number;
      clickUnknown: number;
    }[]
  >`
    SELECT
      count(*) FILTER (WHERE d.delivered_at IS NOT NULL)::int AS delivered,
      count(*) FILTER (
        WHERE d.delivered_at IS NOT NULL AND s.track_opens IS TRUE AND NOT s.opens_incomplete
      )::int AS "openEligible",
      count(*) FILTER (
        WHERE d.delivered_at IS NOT NULL AND s.track_opens IS TRUE AND NOT s.opens_incomplete
          AND d.opened_at IS NOT NULL
      )::int AS opened,
      count(*) FILTER (WHERE d.delivered_at IS NOT NULL AND s.track_opens IS FALSE)::int AS "openUntracked",
      count(*) FILTER (
        WHERE d.delivered_at IS NOT NULL AND s.track_opens IS TRUE AND s.opens_incomplete
      )::int AS "openIncomplete",
      count(*) FILTER (WHERE d.delivered_at IS NOT NULL AND s.track_opens IS NULL)::int AS "openUnknown",
      count(*) FILTER (
        WHERE d.delivered_at IS NOT NULL AND s.track_clicks IS TRUE AND NOT s.clicks_incomplete
      )::int AS "clickEligible",
      count(*) FILTER (
        WHERE d.delivered_at IS NOT NULL AND s.track_clicks IS TRUE AND NOT s.clicks_incomplete
          AND d.clicked_at IS NOT NULL
      )::int AS clicked,
      count(*) FILTER (WHERE d.delivered_at IS NOT NULL AND s.track_clicks IS FALSE)::int AS "clickUntracked",
      count(*) FILTER (
        WHERE d.delivered_at IS NOT NULL AND s.track_clicks IS TRUE AND s.clicks_incomplete
      )::int AS "clickIncomplete",
      count(*) FILTER (WHERE d.delivered_at IS NOT NULL AND s.track_clicks IS NULL)::int AS "clickUnknown"
    FROM email_deliveries d
    JOIN email_sends s ON s.id = d.send_id
    WHERE s.publication_id = ${publicationId}::uuid
      AND d.sent_at >= ${period.from}
      AND d.sent_at < ${period.to}`;

  return {
    open: computeRateMetric({
      delivered: row?.delivered ?? 0,
      eligible: row?.openEligible ?? 0,
      hit: row?.opened ?? 0,
      untracked: row?.openUntracked ?? 0,
      incomplete: row?.openIncomplete ?? 0,
      unknown: row?.openUnknown ?? 0,
    }),
    click: computeRateMetric({
      delivered: row?.delivered ?? 0,
      eligible: row?.clickEligible ?? 0,
      hit: row?.clicked ?? 0,
      untracked: row?.clickUntracked ?? 0,
      incomplete: row?.clickIncomplete ?? 0,
      unknown: row?.clickUnknown ?? 0,
    }),
  };
}
