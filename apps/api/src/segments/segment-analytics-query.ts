import { Prisma } from '../generated/prisma/client.js';
import {
  activityQuery,
  metric,
  rateContribution,
  sampleClicks,
  since,
  type RateField,
} from './segment-activity.js';

const { sql } = Prisma;

/** Counts are newsletters. An open or click counts once however often it repeats. */
export type MemberActivity = {
  clicks: number | null;
  opens: number | null;
  openSample: number;
  lastActive: Date | null;
};

/** One reader's hits and sample per rate, and the rate over all of them. */
function rateColumns(fields: RateField[]) {
  const columns = fields.map((field) => {
    const reader = rateContribution(field);
    const hits = Prisma.raw(`"${field}_hits"`);
    const sample = Prisma.raw(`"${field}_sample"`);
    return {
      reader: sql`${reader.hits} AS ${hits}, ${reader.sample} AS ${sample}`,
      total: sql`(100.0 * sum(${hits}) / NULLIF(sum(${sample}), 0))::float8
        AS ${Prisma.raw(`"${field}"`)}`,
    };
  });
  return {
    reader: Prisma.join(columns.map((column) => column.reader)),
    total: Prisma.join(columns.map((column) => column.total)),
  };
}

/** The same lifetime rates for readers who are not stored in a segment. `readers` selects their `id`. */
export function matchingRatesQuery(
  publicationId: string,
  readers: Prisma.Sql,
  fields: RateField[],
  asOf: Date,
) {
  const columns = rateColumns(fields);
  return sql`
    SELECT ${columns.total}
    FROM (
      SELECT ${columns.reader}
      FROM (${readers}) r
      JOIN (${activityQuery(publicationId, asOf, Prisma.empty)}) a
        ON a.subscriber_id = r.id
      GROUP BY r.id
    ) reader
  `;
}

/**
 * Lifetime rates of each segment's current members. A segment without any
 * activity has no row.
 *
 * Every reader is measured once, carrying the list of segments they are in, and
 * then counts in each of those. Joining the results back to segment_members
 * instead would turn quadratic while the planner still believes a newly filled
 * segment is empty.
 */
export function segmentRatesQuery(
  publicationId: string,
  segmentIds: string[],
  fields: RateField[],
  asOf: Date,
) {
  const columns = rateColumns(fields);
  return sql`
    SELECT segment_id AS id, ${columns.total}
    FROM (
      SELECT r.segment_ids, ${columns.reader}
      FROM (
        SELECT subscriber_id, array_agg(segment_id) AS segment_ids
        FROM segment_members
        WHERE publication_id = ${publicationId}::uuid
          AND segment_id = ANY(${segmentIds}::uuid[])
        GROUP BY subscriber_id
      ) r
      JOIN (${activityQuery(publicationId, asOf, Prisma.empty)}) a
        ON a.subscriber_id = r.subscriber_id
      GROUP BY r.subscriber_id, r.segment_ids
    ) reader, unnest(segment_ids) AS segment_id
    GROUP BY segment_id
  `;
}

export type PublicationRates = {
  openRate: number | null;
  clickRate: number | null;
};

export function utcMonthStart(asOf: Date) {
  return new Date(Date.UTC(asOf.getUTCFullYear(), asOf.getUTCMonth(), 1));
}

/**
 * Net membership change since the start of the current UTC month up to `asOf`.
 * Segments with no changes in the window have no row.
 */
export function segmentMonthlyChangesQuery(
  publicationId: string,
  segmentIds: string[],
  monthStart: Date,
  asOf: Date,
) {
  return sql`
    SELECT segment_id AS id,
      (count(*) FILTER (WHERE type = 'JOINED')
        - count(*) FILTER (WHERE type = 'LEFT'))::int AS "monthlyChange"
    FROM segment_membership_changes
    WHERE publication_id = ${publicationId}::uuid
      AND segment_id = ANY(${segmentIds}::uuid[])
      AND occurred_at >= ${monthStart}
      AND occurred_at <= ${asOf}
    GROUP BY segment_id
  `;
}

/**
 * Latest `started_at` of the publication's sends that included each segment
 * and sent at least one email. Sends to everyone or that only excluded a
 * segment do not count. Segments with no matching send have no row.
 */
export function segmentLastEmailedQuery(
  publicationId: string,
  segmentIds: string[],
) {
  return sql`
    SELECT segment_id AS id, max(started_at) AS "lastEmailedAt"
    FROM email_sends, unnest(include_segments) AS segment_id
    WHERE publication_id = ${publicationId}::uuid
      AND sent_count > 0
      AND started_at IS NOT NULL
      AND cardinality(include_segments) > 0
      AND segment_id = ANY(${segmentIds}::uuid[])
    GROUP BY segment_id
  `;
}

/**
 * Lifetime open and click rates across the publication's sends, from the
 * rolled-up counters on `email_sends`. Capped at 100 because an open or click
 * can be recorded without a matching delivery event.
 */
export function publicationRatesQuery(publicationId: string) {
  return sql`
    SELECT
      (100.0 * LEAST(opens, open_delivered) / NULLIF(open_delivered, 0))::float8
        AS "openRate",
      (100.0 * LEAST(clicks, click_delivered) / NULLIF(click_delivered, 0))::float8
        AS "clickRate"
    FROM (
      SELECT
        sum(open_count) FILTER (WHERE track_opens IS TRUE AND NOT opens_incomplete)
          AS opens,
        sum(delivered_count) FILTER (WHERE track_opens IS TRUE AND NOT opens_incomplete)
          AS open_delivered,
        sum(click_count) FILTER (WHERE track_clicks IS TRUE AND NOT clicks_incomplete)
          AS clicks,
        sum(delivered_count) FILTER (WHERE track_clicks IS TRUE AND NOT clicks_incomplete)
          AS click_delivered
      FROM email_sends
      WHERE publication_id = ${publicationId}::uuid
    ) totals
  `;
}

/**
 * Lifetime engagement of the readers on one page.
 *
 * The delivery projection keeps only the first click, so the latest one comes
 * from the events. The URL checks are those of the segment_event_signals view,
 * because older rows were stored before ingestion filtered links.
 */
export function memberActivityQuery(
  publicationId: string,
  subscriberIds: string[],
  asOf: Date,
) {
  const open = rateContribution('openRate');
  const activity = activityQuery(
    publicationId,
    asOf,
    sql`AND d.subscriber_id = r.id`,
  );
  return sql`
    SELECT r.id, s.clicks::int AS clicks,
      CASE WHEN s.open_sample > 0 THEN s.opened END::int AS opens,
      COALESCE(s.open_sample, 0)::int AS "openSample",
      greatest(s.last_opened_at, c.last_clicked_at) AS "lastActive"
    FROM unnest(${subscriberIds}::uuid[]) AS r(id)
    CROSS JOIN LATERAL (
      SELECT ${open.hits} AS opened, ${open.sample} AS open_sample,
        ${sampleClicks} AS clicks, max(a.opened_at) AS last_opened_at
      FROM (${activity}) a
    ) s
    CROSS JOIN LATERAL (
      SELECT max(e.occurred_at) AS last_clicked_at
      FROM (${activity}) a
      JOIN email_events e ON e.send_id = a.send_id AND e.subscriber_id = a.subscriber_id
      WHERE a.clicked AND e.type = 'CLICKED' AND e.occurred_at <= ${asOf}
        AND e.url ~* '^https?://[^[:space:]/]+'
        AND e.url !~* '^https?://[^/]+/(v1/public/)?unsubscribe([/?#]|$)'
    ) c
  `;
}

/**
 * Newsletters sent in the last `windowDays` days that each reader opened or
 * clicked, using the same definitions as the `opens` and `clicks` rule fields.
 * Readers without deliveries in the window have no row (unknown).
 */
export function recentActivityQuery(
  publicationId: string,
  subscriberIds: string[],
  asOf: Date,
  windowDays = 30,
) {
  const opens = metric(
    { field: 'opens', operator: 'gte', value: 0, windowDays },
    asOf,
  );
  const clicks = metric(
    { field: 'clicks', operator: 'gte', value: 0, windowDays },
    asOf,
  );
  const activity = activityQuery(
    publicationId,
    asOf,
    sql`AND d.sent_at > ${since(windowDays, asOf)}
      AND d.subscriber_id = ANY(${subscriberIds}::uuid[])`,
  );
  return sql`
    SELECT a.subscriber_id AS id,
      (${opens})::int AS opens,
      (${clicks})::int AS clicks
    FROM (${activity}) a
    GROUP BY a.subscriber_id
  `;
}
