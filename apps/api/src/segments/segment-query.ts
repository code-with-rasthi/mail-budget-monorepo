import { Prisma } from '../generated/prisma/client.js';
import {
  activityQuery,
  activityScope,
  metric,
  sampleClicks,
  since,
} from './segment-activity.js';
import { matchingRatesQuery } from './segment-analytics-query.js';
import type {
  Condition,
  PreviewQuery,
  SegmentRules,
} from './segments.schemas.js';

const { sql } = Prisma;
const textColumns = {
  acquisition: sql`NULLIF(btrim(s.acquisition_channel),'')`,
  email: sql`s.email`,
  name: sql`NULLIF(s.name,'')`,
  region: sql`NULLIF(s.region,'')`,
  city: sql`NULLIF(s.city,'')`,
};

const comparisons = {
  eq: sql`=`,
  gt: sql`>`,
  gte: sql`>=`,
  lt: sql`<`,
  lte: sql`<=`,
};

// The picker submits ISO codes, while free-text rules also allow country names.
const countries = new Map([
  ['usa', 'US'],
  ['uk', 'GB'],
  ['great britain', 'GB'],
  ['turkey', 'TR'],
  ['czech republic', 'CZ'],
]);
const regions = new Intl.DisplayNames('en', {
  type: 'region',
  fallback: 'none',
});
for (const a of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
  for (const b of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
    // ICU also accepts historical region aliases (FX, SU, YU, ...).
    if (new Intl.Locale('en-' + a + b).region !== a + b) continue;
    const name = regions.of(a + b);
    if (name) countries.set(name.toLowerCase(), a + b);
  }
}
export const countryCode = (value: string) =>
  countries.get(value.toLowerCase()) ?? value.toUpperCase();

/**
 * An empty profile detail answers a rule with no, so the negative operators use
 * IS DISTINCT FROM and IS NOT TRUE. Unknown engagement stays null and is left out.
 */
function predicate(
  rule: Condition,
  asOf: Date,
  observation?: Prisma.Sql,
): Prisma.Sql {
  const { field, operator } = rule;
  switch (field) {
    case 'status':
    case 'source':
    case 'tier': {
      const column = {
        status: sql`s.status`,
        source: sql`s.source`,
        tier: sql`s.tier`,
      }[field];
      const dbType = {
        status: sql`"SubscriberStatus"`,
        source: sql`"SubscriberSource"`,
        tier: sql`"SubscriberTier"`,
      }[field];
      const op = operator === 'is' ? sql`=` : sql`<>`;
      return sql`${column} ${op} ${rule.value}::${dbType}`;
    }
    case 'country': {
      if (!('value' in rule))
        return operator === 'present'
          ? sql`s.country_code IS NOT NULL`
          : sql`s.country_code IS NULL`;
      if (rule.operator === 'oneOf')
        return sql`s.country_code IN (${Prisma.join(rule.value.map(countryCode))})`;
      const op = operator === 'is' ? sql`=` : sql`IS DISTINCT FROM`;
      return sql`s.country_code ${op} ${countryCode(rule.value)}`;
    }
    case 'tag': {
      const name =
        'value' in rule
          ? sql`AND lower(btrim(t.name)) = lower(${rule.value})`
          : Prisma.empty;
      const exists = sql`EXISTS (
        SELECT 1 FROM subscriber_tags st
        JOIN tags t ON t.publication_id = st.publication_id AND t.id = st.tag_id
        WHERE st.publication_id = s.publication_id AND st.subscriber_id = s.id ${name}
      )`;
      return operator === 'lacks' || operator === 'missing'
        ? sql`NOT ${exists}`
        : exists;
    }
    case 'customField': {
      const selected = sql`s.metadata -> 'customFields' -> ${rule.reference}::text`;
      const has =
        'value' in rule
          ? sql`${selected} @> jsonb_build_array(${rule.value}::text)`
          : sql`jsonb_typeof(${selected}) = 'array' AND ${selected} <> '[]'::jsonb`;
      return sql`COALESCE(${has},false) = ${operator === 'has' || operator === 'present'}`;
    }
    case 'subscribedAt': {
      if (rule.operator === 'withinDays')
        return sql`s.subscribed_at > ${since(rule.value, asOf)} AND s.subscribed_at <= ${asOf}`;
      // Calendar dates are UTC, as in the subscriber dashboard.
      const start = new Date(rule.value + 'T00:00:00Z');
      const end = new Date(start.getTime() + 86_400_000);
      if (operator === 'before') return sql`s.subscribed_at < ${start}`;
      if (operator === 'after') return sql`s.subscribed_at >= ${end}`;
      return sql`s.subscribed_at >= ${start} AND s.subscribed_at < ${end}`;
    }
    case 'lastOpened':
      return observation!;
    case 'postOpened':
    case 'postClicked':
      return operator === 'is' ? observation! : sql`NOT (${observation})`;
    case 'opens':
    case 'clicks':
    case 'delivered':
    case 'bounces':
    case 'complaints':
    case 'opensLastFive':
    case 'openRate':
    case 'clickRate':
    case 'clickToOpenRate': {
      const value = ['delivered', 'bounces', 'complaints'].includes(field)
        ? sql`COALESCE(${observation!},0)`
        : observation!;
      if (!('value' in rule))
        return rule.operator === 'present'
          ? sql`${value} IS NOT NULL`
          : sql`${value} IS NULL`;
      return sql`${value} ${comparisons[rule.operator]} ${rule.value}::numeric`;
    }
    default: {
      const column = textColumns[field];
      if (!('value' in rule))
        return rule.operator === 'present'
          ? sql`${column} IS NOT NULL`
          : sql`${column} IS NULL`;
      const expected = rule.value;
      if (operator === 'contains' || operator === 'doesNotContain') {
        const contains = sql`strpos(lower(${column}),lower(${expected})) > 0`;
        return operator === 'contains'
          ? contains
          : sql`(${contains}) IS NOT TRUE`;
      }
      const eq = sql`lower(${column}) = lower(${expected})`;
      return operator === 'is' ? eq : sql`(${eq}) IS NOT TRUE`;
    }
  }
}

function combine(match: SegmentRules['match'], terms: Prisma.Sql[]) {
  if (!terms.length)
    throw new Error('Cannot evaluate an empty segment rule group');
  const expression = Prisma.join(
    terms.map((term) => sql`(${term})`),
    match === 'all' ? ' AND ' : ' OR ',
  );
  return match === 'none' ? sql`NOT (${expression})` : sql`(${expression})`;
}

// Only ordinal positions from the validated list of up to 20 rules are used
// as SQL identifiers. Values and references remain bound parameters.
function observationColumn(index: number) {
  return Prisma.raw('metric_' + index);
}

function evaluation(publicationId: string, rules: SegmentRules, asOf: Date) {
  const scope = activityScope(rules, asOf);
  const observations = new Map<Condition, Prisma.Sql>();
  const columns = scope?.conditions.map((c, i) => {
    const column = observationColumn(i);
    observations.set(c, sql`stats.${column}`);
    return sql`${metric(c, asOf)} AS ${column}`;
  });
  const condition = (rule: Condition) => {
    const matches = predicate(rule, asOf, observations.get(rule));
    // NOT of an empty profile detail would be null and drop the reader. Only
    // needed here: elsewhere null already excludes, and bare columns use indexes.
    return rules.match === 'none' && !observations.has(rule)
      ? sql`(${matches}) IS TRUE`
      : matches;
  };
  const matches = combine(rules.match, [
    ...rules.conditions.map(condition),
    ...rules.groups.map((g) => combine(g.match, g.conditions.map(condition))),
  ]);
  const measured = columns
    ? combine(
        'all',
        [...observations.values()].map((o) => sql`${o} IS NOT NULL`),
      )
    : sql`TRUE`;
  const join =
    scope && columns
      ? sql`LEFT JOIN (
    SELECT a.subscriber_id, ${Prisma.join(columns)}
    FROM (${activityQuery(publicationId, asOf, scope.filter)}) a
    GROUP BY a.subscriber_id
  ) stats ON stats.subscriber_id=s.id`
      : Prisma.empty;
  const from = sql`FROM subscribers s ${join} WHERE s.publication_id=${publicationId}::uuid`;
  return { matches, measured, from, profile: !scope };
}

export function matchingSubscribersQuery(
  publicationId: string,
  rules: SegmentRules,
  asOf: Date,
) {
  const { matches, from } = evaluation(publicationId, rules, asOf);
  return sql`SELECT s.id ${from} AND ${matches}`;
}

export function previewQuery(
  publicationId: string,
  rules: SegmentRules,
  { after, limit, detail }: PreviewQuery,
  asOf: Date,
) {
  const { matches, measured, from, profile } = evaluation(
    publicationId,
    rules,
    asOf,
  );
  // Profiles need no engagement observation. Every reader can be evaluated.
  // For engagement, materialize only IDs and two booleans, once per preview.
  const scoring = profile
    ? sql`
    matching AS NOT MATERIALIZED (SELECT s.id ${from} AND ${matches}),
    totals AS (
      SELECT count(*)::int AS total, count(*)::int AS measured,
        (SELECT count(*)::int FROM matching) AS matches
      FROM subscribers WHERE publication_id=${publicationId}::uuid
    )`
    : sql`
    scored AS MATERIALIZED (
      SELECT s.id, ${matches} AS matched, ${measured} AS measured ${from}
    ),
    matching AS (SELECT id FROM scored WHERE matched),
    totals AS (
      SELECT count(*)::int AS total,count(*) FILTER (WHERE measured)::int AS measured,
        count(*) FILTER (WHERE matched)::int AS matches FROM scored
    )`;
  const clicks = activityQuery(
    publicationId,
    asOf,
    sql`AND d.subscriber_id=p.id`,
  );
  const rates =
    detail === 'full'
      ? sql`, (SELECT to_jsonb(rates) FROM (${matchingRatesQuery(
          publicationId,
          sql`SELECT id FROM matching`,
          ['openRate', 'clickRate'],
          asOf,
        )}) rates) AS rates`
      : Prisma.empty;
  return sql`
    WITH ${scoring},
    page AS (
      SELECT id FROM matching
      ${after ? sql`WHERE id > ${after}::uuid` : Prisma.empty}
      ORDER BY id LIMIT ${limit + 1}
    ),
    sample AS (
      SELECT s.id,s.name,s.email,
        (SELECT ${sampleClicks} FROM (${clicks}) a) AS clicks
      FROM (SELECT id FROM page ORDER BY id LIMIT ${limit}) p
      JOIN subscribers s ON s.id=p.id AND s.publication_id=${publicationId}::uuid
    )
    SELECT totals.*,(SELECT count(*) > ${limit} FROM page) AS more,
      COALESCE((SELECT jsonb_agg(sample ORDER BY id) FROM sample),'[]'::jsonb) AS sample
      ${rates}
    FROM totals
  `;
}
