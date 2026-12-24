import { Prisma } from '../generated/prisma/client.js';
import { matchingSubscribersQuery } from './segment-query.js';
import type { SegmentRules } from './segments.schemas.js';

/**
 * Replaces a segment's membership with the current matches in one statement and
 * records each transition. Unchanged members are not written, so they keep
 * their joined_at.
 *
 * Every part reads the same snapshot. Subscribers that change are locked first:
 * one being deleted at the same time is skipped instead of failing a foreign
 * key or deadlocking with the delete's own cascade.
 *
 * The delete takes an array because a join there turns quadratic while the
 * planner still believes a newly filled segment is empty.
 */
export function membershipDiffQuery(
  publicationId: string,
  segmentId: string,
  rules: SegmentRules,
  asOf: Date,
) {
  const publication = Prisma.sql`${publicationId}::uuid`;
  const segment = Prisma.sql`${segmentId}::uuid`;
  const at = Prisma.sql`${asOf}::timestamptz`;
  return Prisma.sql`
    WITH matching AS MATERIALIZED (
      ${matchingSubscribersQuery(publicationId, rules, asOf)}
    ),
    current AS MATERIALIZED (
      SELECT subscriber_id AS id FROM segment_members
      WHERE publication_id = ${publication} AND segment_id = ${segment}
    ),
    missing AS MATERIALIZED (
      SELECT id FROM matching EXCEPT SELECT id FROM current
    ),
    stale AS MATERIALIZED (
      SELECT id FROM current EXCEPT SELECT id FROM matching
    ),
    arriving AS MATERIALIZED (
      SELECT s.id FROM missing JOIN subscribers s ON s.id = missing.id
      WHERE s.publication_id = ${publication}
      ORDER BY s.id FOR KEY SHARE OF s
    ),
    departing AS MATERIALIZED (
      SELECT s.id FROM stale JOIN subscribers s ON s.id = stale.id
      WHERE s.publication_id = ${publication}
      ORDER BY s.id FOR KEY SHARE OF s
    ),
    joined AS (
      INSERT INTO segment_members (publication_id, segment_id, subscriber_id, joined_at)
      SELECT ${publication}, ${segment}, id, ${at} FROM arriving
      ON CONFLICT DO NOTHING
      RETURNING subscriber_id
    ),
    departed AS (
      DELETE FROM segment_members
      WHERE publication_id = ${publication} AND segment_id = ${segment}
        AND subscriber_id = ANY(ARRAY(SELECT id FROM departing))
      RETURNING subscriber_id
    ),
    history AS (
      INSERT INTO segment_membership_changes
        (publication_id, segment_id, subscriber_id, type, occurred_at)
      SELECT ${publication}, ${segment}, subscriber_id, 'JOINED'::"MembershipChangeType", ${at}
      FROM joined
      UNION ALL
      SELECT ${publication}, ${segment}, subscriber_id, 'LEFT'::"MembershipChangeType", ${at}
      FROM departed
    )
    SELECT (SELECT count(*)::int FROM joined) AS joined,
      (SELECT count(*)::int FROM departed) AS "left"
  `;
}

/**
 * Adds active subscribers in one import batch to a manual segment in one
 * statement, records a JOINED transition only for newly added rows, and
 * returns their emails.
 *
 * Subscribers are locked first in ID order, matching membershipDiffQuery, so a
 * concurrent delete is skipped instead of failing the foreign key or
 * deadlocking with its cascade.
 */
export function addManualMembersQuery(
  publicationId: string,
  segmentId: string,
  emails: string[],
  asOf: Date,
) {
  const publication = Prisma.sql`${publicationId}::uuid`;
  const segment = Prisma.sql`${segmentId}::uuid`;
  const at = Prisma.sql`${asOf}::timestamptz`;
  return Prisma.sql`
    WITH eligible AS MATERIALIZED (
      SELECT s.id, s.email FROM subscribers s
      WHERE s.publication_id = ${publication}
        AND s.status = 'ACTIVE'
        AND s.email = ANY(${emails}::text[])
      ORDER BY s.id FOR KEY SHARE OF s
    ),
    joined AS (
      INSERT INTO segment_members (publication_id, segment_id, subscriber_id, joined_at)
      SELECT ${publication}, ${segment}, id, ${at} FROM eligible
      ON CONFLICT DO NOTHING
      RETURNING subscriber_id
    ),
    history AS (
      INSERT INTO segment_membership_changes
        (publication_id, segment_id, subscriber_id, type, occurred_at)
      SELECT ${publication}, ${segment}, subscriber_id, 'JOINED'::"MembershipChangeType", ${at}
      FROM joined
    )
    SELECT e.email FROM joined j JOIN eligible e ON e.id = j.subscriber_id
  `;
}
