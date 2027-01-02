import { Prisma } from '../generated/prisma/client.js';
import { getLocalParts, resolveScheduleTimezone, startOfLocalMonth, zonedWallTimeCandidates } from './workflow-schedule.js';

type Tx = Prisma.TransactionClient;
type Period = { from: Date; to: Date };

/** One decimal, and never -0. */
export const roundRate = (value: number) => Math.round(value * 10) / 10 || 0;

/**
 * This month so far and the same part of last month, in the publication's time zone and half-open.
 * Both include the moment itself, so they end one millisecond (the database's precision) after it.
 * A day last month didn't have means all of last month.
 */
export function monthComparisonWindows(asOf: Date, publicationTimezone?: string | null) {
  const { timeZone } = resolveScheduleTimezone({ publicationTimezone });
  const currentStart = startOfLocalMonth(asOf, timeZone);
  const previousStart = startOfLocalMonth(new Date(currentStart.getTime() - 1), timeZone);
  const wall = getLocalParts(asOf.getTime(), timeZone);
  const { year, month } = getLocalParts(previousStart.getTime(), timeZone);
  const daysInPrevious = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const sameMoment =
    wall.day > daysInPrevious ? Infinity : zonedWallTimeCandidates({ ...wall, year, month }, timeZone).candidates[0] + 1;
  return {
    timeZone,
    current: { from: currentStart, to: new Date(asOf.getTime() + 1) },
    previous: { from: previousStart, to: new Date(Math.min(currentStart.getTime(), sameMoment)) },
  };
}
export type MonthWindows = ReturnType<typeof monthComparisonWindows>;

export const monthPeriodView = ({ timeZone, current, previous }: MonthWindows) => ({
  timeZone,
  from: current.from.toISOString(),
  to: current.to.toISOString(),
  previousFrom: previous.from.toISOString(),
  previousTo: previous.to.toISOString(),
});

const NO_DELIVERIES = {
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
export type DeliveryTotals = typeof NO_DELIVERIES;

export function sumTotals(parts: readonly DeliveryTotals[]): DeliveryTotals {
  const sum = { ...NO_DELIVERIES };
  for (const part of parts) for (const key of Object.keys(sum) as (keyof DeliveryTotals)[]) sum[key] += part[key];
  return sum;
}

/**
 * Of confirmed deliveries whose tracking was on and stayed on, how many were opened or clicked.
 * Without any there is no rate, and unless nothing was delivered no count either.
 */
export function rateOf(totals: DeliveryTotals, signal: 'open' | 'click') {
  const [eligible, count, untracked, incomplete] =
    signal === 'open'
      ? [totals.openEligible, totals.opened, totals.openUntracked, totals.openIncomplete]
      : [totals.clickEligible, totals.clicked, totals.clickUntracked, totals.clickIncomplete];
  if (eligible > 0) {
    const exact = (100 * count) / eligible;
    return { count, eligible, exact, rate: roundRate(exact), reason: null };
  }
  const reason = !totals.delivered
    ? ('no_deliveries' as const)
    : incomplete
      ? ('tracking_interrupted' as const)
      : untracked
        ? ('tracking_off' as const)
        : ('tracking_unknown' as const); // old newsletters
  return { count: totals.delivered ? null : 0, eligible, exact: null, rate: null, reason };
}

/** The totals as the results show them, for the whole automation, an email or one revision of it. */
export function totalsView(totals: DeliveryTotals) {
  const open = rateOf(totals, 'open');
  const click = rateOf(totals, 'click');
  return {
    accepted: totals.accepted,
    delivered: totals.delivered,
    opened: open.count,
    openEligibleDelivered: open.eligible,
    openRate: open.rate,
    openRateUnavailableReason: open.reason,
    clicked: click.count,
    clickEligibleDelivered: click.eligible,
    clickRate: click.rate,
    clickRateUnavailableReason: click.reason,
  };
}

/** Totals of deliveries `d`. `t` has the tracking settings they were sent with. */
function totalsSql(t: Prisma.Sql) {
  const when = (condition: Prisma.Sql) => Prisma.sql`(count(*) FILTER (WHERE d.delivered_at IS NOT NULL AND ${condition}))::int`;
  return Prisma.sql`
    count(*)::int AS accepted,
    count(d.delivered_at)::int AS delivered,
    ${when(Prisma.sql`${t}.track_opens AND NOT ${t}.opens_incomplete`)} AS "openEligible",
    ${when(Prisma.sql`${t}.track_opens AND NOT ${t}.opens_incomplete AND d.opened_at IS NOT NULL`)} AS opened,
    ${when(Prisma.sql`NOT ${t}.track_opens`)} AS "openUntracked",
    ${when(Prisma.sql`${t}.track_opens AND ${t}.opens_incomplete`)} AS "openIncomplete",
    ${when(Prisma.sql`${t}.track_clicks AND NOT ${t}.clicks_incomplete`)} AS "clickEligible",
    ${when(Prisma.sql`${t}.track_clicks AND NOT ${t}.clicks_incomplete AND d.clicked_at IS NOT NULL`)} AS clicked,
    ${when(Prisma.sql`NOT ${t}.track_clicks`)} AS "clickUntracked",
    ${when(Prisma.sql`${t}.track_clicks AND ${t}.clicks_incomplete`)} AS "clickIncomplete"`;
}
const OWN_TRACKING = Prisma.raw('d');
const SEND_TRACKING = Prisma.raw('s');

/**
 * The one definition of "inside now", of run `e` with its generation `g` and subscriber `s`. A run
 * whose reader left, or left and came back, or whose generation is canceled or reversibly fenced is
 * out at once, even before the worker ends it.
 */
export const INSIDE_NOW = Prisma.sql`(
  e.status = 'RUNNING'
  AND NOT g.canceled
  AND g.pending_cancel_until IS NULL
  AND s.status = 'ACTIVE'
  AND s.automation_consent_epoch = e.consent_epoch)`;

/**
 * Readers inside, draining, held and finished per automation, over all its versions. The
 * subscriber is joined by id alone (the foreign key ties the publication): with both, PostgreSQL
 * may scan every subscriber per run while new rows have no statistics.
 */
export async function loadRunCounts(
  db: Tx,
  publicationId: string,
  { automationId, months }: { automationId?: string; months?: MonthWindows } = {},
) {
  const own = automationId ? Prisma.sql`AND e.automation_id = ${automationId}::uuid` : Prisma.empty;
  const completedIn = (period?: Period) =>
    period
      ? Prisma.sql`(count(*) FILTER (WHERE e.status = 'COMPLETED' AND e.ended_at >= ${period.from} AND e.ended_at < ${period.to}))::int`
      : Prisma.sql`0`;
  const groups = await db.$queryRaw<
    {
      automationId: string;
      status: string;
      reason: string | null;
      draining: boolean;
      count: number;
      thisMonth: number;
      previousMonth: number;
    }[]
  >`
    SELECT e.automation_id AS "automationId", 'RUNNING' AS status, e.hold_reason AS reason, g.draining,
           count(*)::int AS count, 0 AS "thisMonth", 0 AS "previousMonth"
    FROM automation_enrollments e
    JOIN automations a ON a.publication_id = e.publication_id AND a.id = e.automation_id AND a.deleted_at IS NULL
    JOIN automation_activation_generations g ON g.id = e.generation_id
    JOIN subscribers s ON s.id = e.subscriber_id
    WHERE e.publication_id = ${publicationId}::uuid ${own}
      AND ${INSIDE_NOW}
    GROUP BY 1, 3, 4
    UNION ALL
    SELECT e.automation_id, e.status::text, CASE WHEN e.status = 'FAILED' THEN e.reason END, false,
           count(*)::int, ${completedIn(months?.current)}, ${completedIn(months?.previous)}
    FROM automation_enrollments e
    JOIN automations a ON a.publication_id = e.publication_id AND a.id = e.automation_id AND a.deleted_at IS NULL
    WHERE e.publication_id = ${publicationId}::uuid ${own}
      AND e.status IN ('COMPLETED', 'FAILED')
    GROUP BY 1, 2, 3`;
  /** Of one automation, or of all. */
  return (id?: string) => {
    const some = groups.filter((g) => !id || g.automationId === id);
    const total = (list: typeof some, key: 'count' | 'thisMonth' | 'previousMonth' = 'count') =>
      list.reduce((sum, g) => sum + g[key], 0);
    const running = some.filter((g) => g.status === 'RUNNING');
    const completed = some.filter((g) => g.status === 'COMPLETED');
    const failed = some.filter((g) => g.status === 'FAILED').toSorted((a, b) => b.count - a.count);
    const heldByReason = new Map<string, number>();
    for (const g of running) if (g.reason) heldByReason.set(g.reason, (heldByReason.get(g.reason) ?? 0) + g.count);
    const held = [...heldByReason].toSorted((a, b) => b[1] - a[1]);
    return {
      inside: total(running),
      drainingCount: total(running.filter((g) => g.draining)),
      completed: total(completed),
      completedThisMonth: total(completed, 'thisMonth'),
      completedPreviousMonth: total(completed, 'previousMonth'),
      held: held.reduce((sum, [, count]) => sum + count, 0),
      holds: held.map(([reason, count]) => ({ reason, count })),
      failed: total(failed),
      failures: failed.map(({ reason, count }) => ({ reason, count })),
    };
  };
}

/**
 * What the whole publication's automations sent this month and in the same part of last month,
 * by when it was accepted. Emails of an automation that was deleted since were sent too.
 */
export async function loadMonthlyTotals(db: Tx, publicationId: string, { current, previous }: MonthWindows) {
  const rows = await db.$queryRaw<(DeliveryTotals & { isCurrent: boolean })[]>`
    SELECT d.accepted_at >= ${current.from} AS "isCurrent", ${totalsSql(OWN_TRACKING)}
    FROM automation_deliveries d
    WHERE d.publication_id = ${publicationId}::uuid
      AND d.state = 'ACCEPTED'
      AND ((d.accepted_at >= ${previous.from} AND d.accepted_at < ${previous.to})
        OR (d.accepted_at >= ${current.from} AND d.accepted_at < ${current.to}))
    GROUP BY 1`;
  const of = (isCurrent: boolean) => rows.find((row) => row.isCurrent === isCurrent) ?? NO_DELIVERIES;
  return { current: of(true), previous: of(false) };
}

/** Lifetime totals of the automations on a page of the list. */
export async function loadAutomationTotals(db: Tx, publicationId: string, automationIds: string[]) {
  const rows = automationIds.length
    ? await db.$queryRaw<(DeliveryTotals & { automationId: string })[]>`
        SELECT d.automation_id AS "automationId", ${totalsSql(OWN_TRACKING)}
        FROM automation_deliveries d
        WHERE d.publication_id = ${publicationId}::uuid
          AND d.automation_id = ANY(${automationIds}::uuid[])
          AND d.state = 'ACCEPTED'
        GROUP BY 1`
    : [];
  const byId = new Map(rows.map((row) => [row.automationId, row]));
  return (id: string): DeliveryTotals => byId.get(id) ?? NO_DELIVERIES;
}

/** Totals of single runs, for the readers list. */
export async function loadRunTotals(db: Tx, publicationId: string, enrollmentIds: string[]) {
  const rows = await db.$queryRaw<(DeliveryTotals & { enrollmentId: string })[]>`
    SELECT d.enrollment_id AS "enrollmentId", ${totalsSql(OWN_TRACKING)}
    FROM automation_deliveries d
    WHERE d.publication_id = ${publicationId}::uuid
      AND d.enrollment_id = ANY(${enrollmentIds}::uuid[])
      AND d.state = 'ACCEPTED'
    GROUP BY 1`;
  const byId = new Map(rows.map((row) => [row.enrollmentId, row]));
  return (id: string): DeliveryTotals => byId.get(id) ?? NO_DELIVERIES;
}

/** Lifetime totals of one automation per email step and the revision that was sent. */
export function loadEmailTotals(db: Tx, publicationId: string, automationId: string) {
  return db.$queryRaw<(DeliveryTotals & { stepId: string; emailRevisionId: string | null; firstAcceptedAt: Date })[]>`
    SELECT d.step_id AS "stepId", d.email_revision_id AS "emailRevisionId", min(d.accepted_at) AS "firstAcceptedAt",
           ${totalsSql(OWN_TRACKING)}
    FROM automation_deliveries d
    WHERE d.publication_id = ${publicationId}::uuid
      AND d.automation_id = ${automationId}::uuid
      AND d.state = 'ACCEPTED'
    GROUP BY 1, 2`;
}

/** Finished runs that were sent every email of the version they were on. */
export async function countAllEmailsFinished(
  db: Tx,
  publicationId: string,
  automationId: string,
  versions: { versionId: string; stepIds: string[] }[],
) {
  const withEmails = versions.filter(({ stepIds }) => stepIds.length);
  if (!withEmails.length) return 0;
  const [{ count }] = await db.$queryRaw<{ count: number }[]>`
    SELECT count(*)::int AS count
    FROM (
      SELECT 1
      FROM jsonb_to_recordset(${JSON.stringify(withEmails)}::jsonb) AS v("versionId" uuid, "stepIds" text[])
      JOIN automation_enrollments e ON e.version_id = v."versionId"
      JOIN automation_deliveries d ON d.enrollment_id = e.id
      WHERE e.publication_id = ${publicationId}::uuid
        AND e.automation_id = ${automationId}::uuid
        AND e.status = 'COMPLETED'
        AND d.publication_id = ${publicationId}::uuid
        AND d.automation_id = ${automationId}::uuid
        AND d.state = 'ACCEPTED'
        AND d.step_id = ANY(v."stepIds")
      GROUP BY e.id, v."stepIds"
      HAVING count(*) = cardinality(v."stepIds")
    ) finished`;
  return count;
}

/**
 * Ordinary newsletters in a period, one row per send and reader, by when each was sent. The
 * counters on a send can't be used: they cover its whole life and events that no longer count.
 */
export async function loadNewsletterTotals(db: Tx, publicationId: string, { from, to }: Period) {
  const [totals] = await db.$queryRaw<DeliveryTotals[]>`
    SELECT ${totalsSql(SEND_TRACKING)}
    FROM email_deliveries d
    JOIN email_sends s ON s.id = d.send_id
    WHERE s.publication_id = ${publicationId}::uuid
      AND d.sent_at >= ${from}
      AND d.sent_at < ${to}`;
  return totals;
}

/**
 * The email with the lowest open rate, compared before rounding. Only emails that can still be
 * edited are compared, at least two of them, and only a real difference counts.
 */
export function pickWeakestStep(
  steps: readonly { stepId: string; ordinal: number | null; subject: string; editable: boolean; totals: DeliveryTotals }[],
) {
  const comparable = steps
    .flatMap(({ stepId, ordinal, subject, editable, totals }) => {
      const { exact, rate } = rateOf(totals, 'open');
      return editable && exact !== null ? [{ stepId, ordinal, subject, openRate: rate, exact }] : [];
    })
    .toSorted((a, b) => a.exact - b.exact);
  if (comparable.length < 2) return { weakestStep: null, reason: 'not_enough_comparable_steps' as const };
  const { exact, ...weakestStep } = comparable[0];
  if (exact === comparable.at(-1)!.exact) return { weakestStep: null, reason: 'no_difference' as const };
  return { weakestStep, reason: null };
}
