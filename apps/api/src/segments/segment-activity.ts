import { Prisma } from '../generated/prisma/client.js';
import type { Condition, SegmentRules } from './segments.schemas.js';

const { sql } = Prisma;

export function since(days: number, asOf: Date) {
  return new Date(asOf.getTime() - days * 86_400_000);
}

// Profile fields have no dependency on newsletter history.
const activityFields = new Set<Condition['field']>([
  'postOpened',
  'postClicked',
  'lastOpened',
  'opensLastFive',
  'opens',
  'clicks',
  'delivered',
  'complaints',
  'bounces',
  'openRate',
  'clickRate',
  'clickToOpenRate',
]);

// Restrict history to the union of all request windows and posts. The
// individual metrics still enforce their own windows and tracking policies.
export function activityScope(rules: SegmentRules, asOf: Date) {
  const conditions = [
    ...rules.conditions,
    ...rules.groups.flatMap((g) => g.conditions),
  ].filter((c) => activityFields.has(c.field));
  if (!conditions.length) return null;
  const posts = new Set<string>();
  let days = 0;
  let unlimited = false;
  for (const c of conditions) {
    if (c.field === 'postOpened' || c.field === 'postClicked')
      posts.add(c.value);
    else if ('windowDays' in c && c.windowDays)
      days = Math.max(days, c.windowDays);
    else unlimited = true;
  }
  const filters: Prisma.Sql[] = [];
  if (days) filters.push(sql`d.sent_at > ${since(days, asOf)}`);
  if (posts.size)
    filters.push(
      sql`m.post_id IN (${Prisma.join([...posts].map((id) => sql`${id}::uuid`))})`,
    );
  return {
    conditions,
    filter: unlimited
      ? Prisma.empty
      : sql`AND (${Prisma.join(filters, ' OR ')})`,
  };
}

// The delivery projection is maintained transactionally by delivery_signals.
// Confirmed observations survive missing snapshots and interrupted tracking.
// A negative observation requires a complete tracking period.
export function activityQuery(
  publicationId: string,
  asOf: Date,
  filter: Prisma.Sql,
) {
  return sql`
    SELECT d.subscriber_id, d.send_id, d.sent_at, m.post_id,
      (d.delivered_at <= ${asOf} OR d.opened_at <= ${asOf} AND m.track_opens IS NOT FALSE
        OR d.clicked_at <= ${asOf} AND m.track_clicks IS NOT FALSE) IS TRUE AS reached,
      d.bounced_at <= ${asOf} AS bounced, d.complained_at <= ${asOf} AS complained,
      m.track_opens IS TRUE AND NOT m.opens_incomplete AS open_known,
      m.track_clicks IS TRUE AND NOT m.clicks_incomplete AS click_known,
      (m.track_opens IS NULL OR m.opens_incomplete) AS open_gap,
      (m.track_clicks IS NULL OR m.clicks_incomplete) AS click_gap,
      CASE WHEN m.track_opens IS NOT FALSE AND d.opened_at <= ${asOf}
        THEN CASE WHEN d.last_opened_at <= ${asOf} THEN d.last_opened_at ELSE d.opened_at END END AS opened_at,
      (d.clicked_at <= ${asOf} AND m.track_clicks IS NOT FALSE) IS TRUE AS clicked
    FROM email_sends m JOIN email_deliveries d ON d.send_id=m.id
    WHERE m.publication_id=${publicationId}::uuid AND d.sent_at <= ${asOf} ${filter}
  `;
}

function count(where: Prisma.Sql) {
  return sql`count(*) FILTER (WHERE ${where})`;
}

function observed(period: Prisma.Sql, open: boolean) {
  const event = open ? sql`a.opened_at IS NOT NULL` : sql`a.clicked`;
  const known = open ? sql`a.open_known` : sql`a.click_known`;
  const gap = open ? sql`a.open_gap` : sql`a.click_gap`;
  const positive = count(sql`${period} AND ${event}`);
  return sql`CASE WHEN ${positive}>0 THEN ${positive}
    WHEN bool_or(${period} AND a.reached AND ${known})
      AND NOT bool_or(${period} AND a.reached AND ${gap}) THEN 0 END`;
}

export const sampleClicks = observed(sql`TRUE`, false);

const opened = sql`a.opened_at IS NOT NULL`;
const rates = {
  openRate: {
    eligible: sql`a.open_known`,
    gap: sql`a.open_gap`,
    event: opened,
  },
  clickRate: {
    eligible: sql`a.click_known`,
    gap: sql`a.click_gap`,
    event: sql`a.clicked`,
  },
  clickToOpenRate: {
    eligible: sql`a.open_known AND a.click_known AND ${opened}`,
    gap: sql`a.open_gap OR a.click_gap`,
    event: sql`a.clicked`,
  },
};

export type RateField = keyof typeof rates;

function rateParts(field: RateField, period: Prisma.Sql) {
  const { eligible, gap, event } = rates[field];
  const sample = sql`${period} AND a.reached AND ${eligible}`;
  return {
    reliable: sql`NOT bool_or(${period} AND a.reached AND (${gap}))`,
    hits: count(sql`${sample} AND ${event}`),
    sample: count(sample),
  };
}

function rate(field: RateField, period: Prisma.Sql) {
  const { reliable, hits, sample } = rateParts(field, period);
  return sql`CASE WHEN ${reliable}
    THEN 100.0 * ${hits} / NULLIF(${sample},0) END`;
}

/**
 * What one reader adds to a lifetime rate across readers. Both parts are null
 * when a gap makes this reader's history unreliable, so sums leave them out.
 */
export function rateContribution(field: RateField) {
  const { reliable, hits, sample } = rateParts(field, sql`TRUE`);
  return {
    hits: sql`CASE WHEN ${reliable} THEN ${hits} END`,
    sample: sql`CASE WHEN ${reliable} THEN ${sample} END`,
  };
}

// Returns a nullable observation per reader, before any comparison. The same
// value drives both the rule and its coverage, including mixed window sizes.
export function metric(rule: Condition, asOf: Date): Prisma.Sql {
  const period =
    'windowDays' in rule && rule.windowDays
      ? sql`a.sent_at > ${since(rule.windowDays, asOf)}`
      : sql`TRUE`;
  switch (rule.field) {
    case 'opens':
      return observed(period, true);
    case 'clicks':
      return observed(period, false);
    case 'delivered':
    case 'bounces':
    case 'complaints': {
      const event = {
        delivered: sql`a.reached`,
        bounces: sql`a.bounced`,
        complaints: sql`a.complained`,
      }[rule.field];
      // No history still compares as zero, but does not establish coverage.
      return sql`CASE WHEN bool_or(${period} AND (a.reached OR a.bounced OR a.complained))
        THEN ${count(sql`${period} AND ${event}`)} END`;
    }
    case 'openRate':
    case 'clickRate':
    case 'clickToOpenRate':
      return rate(rule.field, period);
    case 'postOpened':
    case 'postClicked': {
      const result = observed(
        sql`a.post_id = ${rule.value}::uuid`,
        rule.field === 'postOpened',
      );
      return sql`(${result}) > 0`;
    }
    case 'lastOpened': {
      const last = sql`max(a.opened_at)`;
      const boundary = since(rule.value, asOf);
      if (rule.operator === 'outsideDays')
        return sql`CASE WHEN NOT bool_or(a.reached AND a.open_gap) THEN ${last} <= ${boundary} END`;
      return sql`CASE WHEN ${last} > ${boundary} THEN true
        WHEN bool_or(a.reached AND a.open_known) AND NOT bool_or(a.reached AND a.open_gap) THEN false END`;
    }
    case 'opensLastFive': {
      const tracked = sql`a.reached AND a.open_known`;
      return sql`CASE WHEN ${count(tracked)} >= 5 THEN
        cardinality(array_positions((array_agg(${opened} ORDER BY a.sent_at DESC,a.send_id DESC)
          FILTER (WHERE ${tracked}))[1:5],true)) END`;
    }
    default:
      throw new Error('Expected an engagement condition');
  }
}
