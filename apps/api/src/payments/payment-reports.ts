import { Prisma, type BillingPeriod } from '../generated/prisma/client.js';
import type { PaymentHistoryQuery } from './payments.schemas.js';

const { sql } = Prisma;

export interface OverviewRow {
  month: string;
  paidReaders: number;
  atStart: number;
  during: number;
  cents: number;
  startCents: number;
  totalReaders: number;
  failed: number;
  nextAttemptAt: Date | null;
}

export function reportMonths(now: Date, timeZone: string) {
  const calendar = new Intl.DateTimeFormat('en', { timeZone, year: 'numeric', month: '2-digit' });
  const months = [];
  let asOf = now;
  while (months.length < 12) {
    const { year, month } = Object.fromEntries(
      calendar.formatToParts(asOf).map(({ type, value }) => [type, value]),
    );
    const utc = Date.UTC(Number(year), Number(month) - 1);
    // Find the first instant in this month even if local midnight repeats or is skipped.
    const target = calendar.format(asOf);
    let low = utc - 86_400_000;
    let high = utc + 86_400_000;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (calendar.format(mid) === target) high = mid;
      else low = mid + 1;
    }
    months.push({ month: `${year}-${month}`, start: new Date(low), asOf });
    asOf = new Date(low - 1);
  }
  return months.reverse();
}

export function overviewQuery(publicationId: string, now: Date, timeZone: string) {
  const months = reportMonths(now, timeZone).map(({ month, start, asOf }) =>
    sql`(${month}, ${start.toISOString()}::timestamptz, ${asOf.toISOString()}::timestamptz)`,
  );
  return sql`
    WITH months(month, starts, as_of) AS MATERIALIZED (
      VALUES ${Prisma.join(months)}
    ), counted AS (
      SELECT subscription_id, period_start, period_end,
        row_number() OVER (PARTITION BY subscription_id
          ORDER BY period_start DESC, period_end DESC, invoiced_at DESC, id DESC) AS position
      FROM reader_payments
      WHERE publication_id = ${publicationId}::uuid AND status = 'PAID'
        AND amount_cents > 0 AND refunded_cents < amount_cents
        AND period_start IS NOT NULL AND period_end IS NOT NULL
    ), coverage AS MATERIALIZED (
      SELECT s.id, coalesce(s.subscriber_id, s.id) AS reader,
        s.price_cents::bigint * CASE WHEN s.billing_period = 'YEARLY' THEN 1 ELSE 12 END AS annual,
        p.period_start AS starts,
        CASE
          -- Access continues through a late renewal or retries, until Stripe ends it.
          WHEN p.position = 1 AND s.ended_at IS NOT NULL THEN s.ended_at
          WHEN p.position = 1 AND s.status IN ('ACTIVE', 'PAST_DUE') THEN 'infinity'::timestamptz
          ELSE least(p.period_end, s.ended_at)
        END AS ends
      FROM counted p JOIN reader_subscriptions s ON s.id = p.subscription_id
      WHERE s.publication_id = ${publicationId}::uuid
        -- Only the last payment can cover time beyond its original end.
        AND (p.position = 1 OR p.period_end > (SELECT min(starts) FROM months))
    ), subscriptions AS (
      -- Overlapping invoices still earn just one subscription price.
      SELECT m.month, c.id, c.reader, c.annual,
        bool_or(c.starts <= m.starts) AS at_start,
        bool_or(c.ends > m.as_of) AS at_end
      FROM months m LEFT JOIN coverage c
        ON c.starts <= m.as_of AND c.ends > m.starts AND c.starts < c.ends
      GROUP BY m.month, c.id, c.reader, c.annual
    ), totals AS (
      SELECT month, count(DISTINCT reader)::int AS during,
        (count(DISTINCT reader) FILTER (WHERE at_start))::int AS "atStart",
        (count(DISTINCT reader) FILTER (WHERE at_end))::int AS "paidReaders",
        coalesce(round(sum(annual) FILTER (WHERE at_start) / 12), 0)::float8 AS "startCents",
        coalesce(round(sum(annual) FILTER (WHERE at_end) / 12), 0)::float8 AS cents
      FROM subscriptions GROUP BY month
    ), failures AS (
      SELECT count(DISTINCT coalesce(s.subscriber_id, s.id))::int AS failed,
        min(p.next_attempt_at) FILTER (WHERE p.next_attempt_at > ${now.toISOString()}::timestamptz)
          AT TIME ZONE 'UTC' AS "nextAttemptAt"
      FROM reader_payments p JOIN reader_subscriptions s ON s.id = p.subscription_id
      WHERE p.publication_id = ${publicationId}::uuid AND s.publication_id = ${publicationId}::uuid
        AND s.status = 'PAST_DUE' AND p.status = 'OPEN' AND p.attempt_count > 0
    )
    SELECT totals.*, failures.*,
      (SELECT count(*)::int FROM subscribers
       WHERE publication_id = ${publicationId}::uuid AND status = 'ACTIVE') AS "totalReaders"
    FROM totals CROSS JOIN failures ORDER BY month`;
}

export interface HistoryItem {
  id: string;
  reader: { id: string; name: string | null; email: string } | null;
  planName: string;
  billingPeriod: BillingPeriod;
  amountCents: number;
  refundedCents: number;
  currency: string;
  date: Date;
  status: NonNullable<PaymentHistoryQuery['status']>;
}

// Narrow the join to possible invoice statuses. The CASE below decides the displayed status.
function invoiceFilter(status: PaymentHistoryQuery['status']) {
  if (!status) return Prisma.empty;
  if (status === 'FAILED') return sql`AND p.status IN ('OPEN', 'UNCOLLECTIBLE')`;
  if (status === 'TRYING_AGAIN') return sql`AND p.status = 'OPEN'`;
  return sql`AND p.status = 'PAID'`;
}

export function historyQuery(publicationId: string, { after, limit, status }: PaymentHistoryQuery) {
  const cursor = after ? sql`AND (p.invoiced_at, p.id) < (
    SELECT invoiced_at, id FROM reader_payments
    WHERE publication_id = ${publicationId}::uuid AND id = ${after}::uuid
  )` : Prisma.empty;
  return sql`
    WITH invoices AS (
      SELECT p.id, p.invoiced_at, s.subscriber_id, s.plan_name AS "planName",
        p.billing_period AS "billingPeriod", p.amount_cents AS "amountCents",
        p.refunded_cents AS "refundedCents", p.currency, coalesce(p.paid_at, p.invoiced_at) AS date,
        CASE
          WHEN p.status = 'PAID' AND p.refunded_cents >= p.amount_cents THEN 'REFUNDED'
          WHEN p.status = 'PAID' AND p.refunded_cents > 0 THEN 'PARTLY_REFUNDED'
          WHEN p.status = 'PAID' THEN 'PAID'
          WHEN p.status = 'OPEN' AND p.attempt_count > 0 THEN
            CASE WHEN p.next_attempt_at IS NOT NULL OR s.status = 'PAST_DUE'
              THEN 'TRYING_AGAIN' ELSE 'FAILED' END
          WHEN p.status = 'UNCOLLECTIBLE' THEN 'FAILED'
        END AS status
      FROM reader_payments p JOIN reader_subscriptions s ON s.id = p.subscription_id
      WHERE p.publication_id = ${publicationId}::uuid AND s.publication_id = ${publicationId}::uuid
        AND p.amount_cents > 0 ${invoiceFilter(status)} ${cursor}
    ), page AS (
      SELECT * FROM invoices
      WHERE status ${status ? sql`= ${status}` : sql`IS NOT NULL`}
      ORDER BY invoiced_at DESC, id DESC LIMIT ${limit + 1}
    )
    SELECT p.id, p."planName", p."billingPeriod", p."amountCents", p."refundedCents",
      p.currency, p.date AT TIME ZONE 'UTC' AS date, p.status,
      CASE WHEN r.id IS NOT NULL THEN json_build_object('id', r.id, 'name', r.name, 'email', r.email) END AS reader
    FROM page p LEFT JOIN subscribers r ON r.id = p.subscriber_id AND r.publication_id = ${publicationId}::uuid
    ORDER BY p.invoiced_at DESC, p.id DESC`;
}
