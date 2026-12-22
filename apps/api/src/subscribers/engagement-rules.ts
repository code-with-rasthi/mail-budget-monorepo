import { z } from 'zod';
import { Prisma } from '../generated/prisma/client.js';

export const sources = z.enum(['LIVE', 'SIMULATED']);
export const metrics = z.enum([
  'sends',
  'delivered',
  'opens',
  'openRate',
  'clicks',
  'verifiedClicks',
  'ctor',
  'verifiedCtor',
  'bounces',
  'deferrals',
  'currentlyDeferred',
]);
export const operators = z.enum(['eq', 'gte', 'lte', 'gt', 'lt']);
const rateMetrics = new Set<z.infer<typeof metrics>>([
  'openRate',
  'ctor',
  'verifiedCtor',
]);
const rule = z
  .strictObject({
    metric: metrics,
    operator: operators,
    value: z.number().min(0).max(100_000),
  })
  .refine(
    ({ metric, value }) =>
      rateMetrics.has(metric) ? value <= 100 : Number.isInteger(value),
    {
      message:
        'Use a percentage from 0 to 100 for rates and a whole number for counts.',
    },
  );

export const definitionSchema = z.strictObject({
  days: z.union([z.literal(7), z.literal(30), z.literal(90)]),
  match: z.enum(['all', 'any']),
  rules: z.array(rule).min(1).max(8),
});
export const previewSchema = z.strictObject({
  source: sources,
  definition: definitionSchema,
});
export const saveSchema = previewSchema.extend({
  name: z.string().trim().min(1).max(80),
});
export const updateSchema = saveSchema.extend({
  version: z.number().int().min(1).max(2_147_483_646),
});
export const pageSchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});
export type Definition = z.infer<typeof definitionSchema>;

const metricColumn = {
  sends: Prisma.sql`m.sends`,
  delivered: Prisma.sql`m.delivered`,
  opens: Prisma.sql`m.opens`,
  openRate: Prisma.sql`m.open_rate`,
  clicks: Prisma.sql`m.clicks`,
  verifiedClicks: Prisma.sql`m.verified_clicks`,
  ctor: Prisma.sql`m.ctor`,
  verifiedCtor: Prisma.sql`m.verified_ctor`,
  bounces: Prisma.sql`m.bounces`,
  deferrals: Prisma.sql`m.deferrals`,
  currentlyDeferred: Prisma.sql`m.currently_deferred`,
} satisfies Record<z.infer<typeof metrics>, Prisma.Sql>;

const comparison = {
  eq: Prisma.sql`=`,
  gte: Prisma.sql`>=`,
  lte: Prisma.sql`<=`,
  gt: Prisma.sql`>`,
  lt: Prisma.sql`<`,
} satisfies Record<z.infer<typeof operators>, Prisma.Sql>;

// Only these fixed identifiers/operators enter the SQL. Values are bound parameters.
export function engagementPredicate(definition: Definition) {
  return Prisma.join(
    definition.rules.map(
      ({ metric, operator, value }) =>
        Prisma.sql`(${metricColumn[metric]} ${comparison[operator]} ${value})`,
    ),
    definition.match === 'all' ? ' AND ' : ' OR ',
  );
}

export function engagementQuery(
  publicationId: string,
  source: z.infer<typeof sources>,
  definition: Definition,
  asOf: Date,
) {
  const since = new Date(asOf.getTime() - definition.days * 86_400_000);
  return Prisma.sql`
    WITH delivery AS (
      SELECT d.id, d.subscriber_id, d.open_tracking, d.click_tracking, d.verified_tracking,
        COALESCE(bool_or(e.kind = 'DELIVERED'), false) AS delivered,
        COALESCE(bool_or(e.kind = 'OPENED'), false) AS opened,
        COALESCE(bool_or(e.kind IN ('CLICKED', 'VERIFIED_CLICKED')), false) AS clicked,
        COALESCE(bool_or(e.kind = 'VERIFIED_CLICKED'), false) AS verified,
        COALESCE(bool_or(e.kind = 'BOUNCED'), false) AS bounced,
        COALESCE(bool_or(e.kind = 'DEFERRED'), false) AS deferred,
        COALESCE(bool_or(e.kind IN ('FAILED', 'COMPLAINED')), false) AS terminal
      FROM engagement_deliveries d
      JOIN subscribers s ON s.publication_id = d.publication_id AND s.id = d.subscriber_id
      LEFT JOIN engagement_delivery_events e ON e.delivery_id = d.id AND e.occurred_at <= ${asOf}
      WHERE d.publication_id = ${publicationId}::uuid
        AND d.source = ${source}::"EngagementSource"
        AND d.sent_at >= ${since} AND d.sent_at <= ${asOf}
        AND (${source} <> 'SIMULATED' OR s.email LIKE '%.test')
      GROUP BY d.id
    ), counts AS (
      SELECT subscriber_id,
        count(*)::int AS sends,
        count(*) FILTER (WHERE delivered)::int AS delivered,
        count(*) FILTER (WHERE delivered AND open_tracking)::int AS open_denominator,
        count(*) FILTER (WHERE delivered AND click_tracking)::int AS click_denominator,
        count(*) FILTER (WHERE delivered AND click_tracking AND verified_tracking)::int AS verified_denominator,
        count(*) FILTER (WHERE delivered AND open_tracking AND opened)::int AS opens,
        count(*) FILTER (WHERE delivered AND click_tracking AND clicked)::int AS clicks,
        count(*) FILTER (WHERE delivered AND click_tracking AND verified_tracking AND verified)::int AS verified_clicks,
        count(*) FILTER (WHERE delivered AND open_tracking AND click_tracking AND opened)::int AS ctor_denominator,
        count(*) FILTER (WHERE delivered AND open_tracking AND click_tracking AND opened AND clicked)::int AS ctor_numerator,
        count(*) FILTER (WHERE delivered AND open_tracking AND click_tracking AND verified_tracking AND opened)::int AS verified_ctor_denominator,
        count(*) FILTER (WHERE delivered AND open_tracking AND click_tracking AND verified_tracking AND opened AND verified)::int AS verified_ctor_numerator,
        count(*) FILTER (WHERE bounced)::int AS bounces,
        count(*) FILTER (WHERE deferred)::int AS deferrals,
        count(*) FILTER (WHERE deferred AND NOT delivered AND NOT bounced AND NOT terminal)::int AS currently_deferred
      FROM delivery GROUP BY subscriber_id
    ), metrics AS (
      SELECT subscriber_id, sends, delivered, bounces, deferrals, currently_deferred,
        CASE WHEN open_denominator > 0 THEN opens END AS opens,
        CASE WHEN click_denominator > 0 THEN clicks END AS clicks,
        CASE WHEN verified_denominator > 0 THEN verified_clicks END AS verified_clicks,
        100.0 * opens / NULLIF(open_denominator, 0) AS open_rate,
        100.0 * ctor_numerator / NULLIF(ctor_denominator, 0) AS ctor,
        100.0 * verified_ctor_numerator / NULLIF(verified_ctor_denominator, 0) AS verified_ctor
      FROM counts
    ), matches AS (
      SELECT s.id, s.email, s.name, s.status, s.tier, m.sends, m.delivered, m.opens, m.clicks,
        m.verified_clicks AS "verifiedClicks", m.open_rate::float AS "openRate",
        m.ctor::float AS ctor, m.verified_ctor::float AS "verifiedCtor",
        m.bounces, m.deferrals, m.currently_deferred AS "currentlyDeferred"
      FROM metrics m JOIN subscribers s ON s.id = m.subscriber_id AND s.publication_id = ${publicationId}::uuid
      WHERE (${engagementPredicate(definition)})
    )
  `;
}
