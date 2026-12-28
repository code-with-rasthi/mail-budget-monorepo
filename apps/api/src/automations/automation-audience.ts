import { Prisma } from '../generated/prisma/client.js';
import { emailHashSql } from '../subscribers/do-not-send.js';

type Tx = Prisma.TransactionClient;

const DAY_MS = 86_400_000;
const MONTH_DAYS = 30;
const ESTIMATE_DAYS = 90;

export const lookbackStart = (now: Date) => new Date(now.getTime() - 30 * DAY_MS);

/** Rows per hash, so no value in PostgreSQL grows with the audience. */
const DIGEST_BATCH = 1000;

/**
 * The number of rows and one hash of them all, so they can be compared later without keeping
 * anyone's data. `rows` selects an `id` and a `flag`. In the order of the ids, every
 * thousand rows get a hash, and those hashes get one.
 */
const digestOf = (rows: Prisma.Sql) => Prisma.sql`
  SELECT coalesce(sum(size), 0)::int AS count,
         coalesce(sum(flagged), 0)::int AS flagged,
         encode(sha256(convert_to(coalesce(string_agg(hash, ',' ORDER BY batch), ''), 'UTF8')), 'hex') AS digest
  FROM (
    SELECT batch, count(*) AS size, count(*) FILTER (WHERE flag) AS flagged,
           encode(sha256(convert_to(string_agg(id::text || CASE WHEN flag THEN '+' ELSE '-' END, ',' ORDER BY id), 'UTF8')), 'hex') AS hash
    FROM (SELECT id, flag, (row_number() OVER (ORDER BY id) - 1) / ${DIGEST_BATCH}::int AS batch FROM (${rows}) listed) numbered
    GROUP BY batch
  ) batches`;

type Digest = { count: number; flagged: number; digest: string };

const inSegment = (segmentId: string | null) =>
  segmentId
    ? Prisma.sql`AND EXISTS (
        SELECT 1 FROM segment_members m
        WHERE m.publication_id = s.publication_id AND m.segment_id = ${segmentId}::uuid AND m.subscriber_id = s.id
      )`
    : Prisma.empty;

/**
 * Website signups since `since` who could enter now: active, not on the do-not-send list
 * and in the audience's segment. There is no upper limit, so a later signup changes the
 * digest. `alreadyWelcomed` may have got the old welcome email: a failed one counts too,
 * because it isn't always known whether it went out.
 */
export async function recentSignups(tx: Tx, publicationId: string, segmentId: string | null, since: Date) {
  const [{ count, flagged, digest }] = await tx.$queryRaw<Digest[]>(
    digestOf(Prisma.sql`
      SELECT s.id, EXISTS (
        SELECT 1 FROM welcome_emails w
        WHERE w.subscriber_id = s.id AND w.status IN ('SENT', 'SENDING', 'FAILED')
      ) AS flag
      FROM subscribers s
      WHERE s.publication_id = ${publicationId}::uuid
        AND s.source = 'WEBSITE' AND s.status = 'ACTIVE' AND s.created_at >= ${since}
        AND NOT EXISTS (
          SELECT 1 FROM do_not_send d
          WHERE d.publication_id = s.publication_id
            AND d.email_hash = ${emailHashSql(Prisma.sql`s.publication_id`, Prisma.sql`s.email`)}
        )
        ${inSegment(segmentId)}`),
  );
  return { eligible: count, alreadyWelcomed: flagged, digest };
}

/** The old welcome emails that switching it off would cancel. */
export async function queuedWelcomes(tx: Tx, publicationId: string) {
  const [{ count, digest }] = await tx.$queryRaw<Digest[]>(
    digestOf(Prisma.sql`
      SELECT subscriber_id AS id, false AS flag FROM welcome_emails
      WHERE publication_id = ${publicationId}::uuid AND status = 'QUEUED'`),
  );
  return { count, digest };
}

/**
 * Website signups per 30 days, from up to 90 days. A publication whose first signup is
 * less than 30 days old gets no estimate. A segment counts by who is in it now.
 */
export async function estimatedMonthlySignups(tx: Tx, publicationId: string, segmentId: string | null, now: Date) {
  const since = new Date(now.getTime() - ESTIMATE_DAYS * DAY_MS);
  const [{ first, recent }] = await tx.$queryRaw<{ first: Date | null; recent: number }[]>`
    SELECT (SELECT min(created_at) FROM subscribers WHERE publication_id = ${publicationId}::uuid AND source = 'WEBSITE') AS first,
           count(*)::int AS recent
    FROM subscribers s
    WHERE s.publication_id = ${publicationId}::uuid AND s.source = 'WEBSITE' AND s.created_at >= ${since}
      ${inSegment(segmentId)}`;
  if (!first) return { value: null, unavailableReason: 'no_signup_history' as const };
  const days = Math.min(ESTIMATE_DAYS, (now.getTime() - first.getTime()) / DAY_MS);
  if (days < MONTH_DAYS) return { value: null, unavailableReason: 'not_enough_history' as const };
  return { value: Math.round((recent * MONTH_DAYS) / days), unavailableReason: null };
}
