import { Prisma } from '../generated/prisma/client.js';
import {
  activityQuery,
  rateContribution,
  sampleClicks,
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
  const columns = fields.map((field) => {
    const reader = rateContribution(field);
    const hits = Prisma.raw(`"${field}_hits"`);
    const sample = Prisma.raw(`"${field}_sample"`);
    return {
      reader: sql`${reader.hits} AS ${hits}, ${reader.sample} AS ${sample}`,
      segment: sql`(100.0 * sum(${hits}) / NULLIF(sum(${sample}), 0))::float8
        AS ${Prisma.raw(`"${field}"`)}`,
    };
  });
  return sql`
    SELECT segment_id AS id, ${Prisma.join(columns.map((c) => c.segment))}
    FROM (
      SELECT r.segment_ids, ${Prisma.join(columns.map((c) => c.reader))}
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
