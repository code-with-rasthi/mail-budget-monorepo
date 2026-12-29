import { Prisma } from '../generated/prisma/client.js';
import { emailHashSql } from '../subscribers/do-not-send.js';

type Tx = Prisma.TransactionClient;

const DAY_MS = 86_400_000;
const MONTH_DAYS = 30;
const ESTIMATE_DAYS = 90;

export const lookbackStart = (now: Date) => new Date(now.getTime() - 30 * DAY_MS);

const inSegment = (segmentId: string | null) =>
  segmentId
    ? Prisma.sql`AND EXISTS (
        SELECT 1 FROM segment_members m
        WHERE m.publication_id = s.publication_id AND m.segment_id = ${segmentId}::uuid AND m.subscriber_id = s.id
      )`
    : Prisma.empty;

const notDoNotSend = (hasDoNotSend: boolean) =>
  hasDoNotSend
    ? Prisma.sql`AND NOT EXISTS (
        SELECT 1 FROM do_not_send d
        WHERE d.publication_id = s.publication_id
          AND d.email_hash = ${emailHashSql(Prisma.sql`s.publication_id`, Prisma.sql`s.email`)}
      )`
    : Prisma.empty;

/**
 * Exact, sort-free, parallel-safe multiset digest expression over `(id, epoch, flag)`.
 * Each row produces two independent 64-bit keyed binary UUID hashes (`seed >= 1`, never 0)
 * folded into XOR + exact numeric sums + row count and finalized with SHA-256 so any
 * added, removed, or modified `(id, epoch, flag)` changes the digest in O(N) / O(1) memory.
 */
const hashExpr = (idCol: Prisma.Sql, epochCol: Prisma.Sql, flagCol: Prisma.Sql) => Prisma.sql`
  uuid_hash_extended(${idCol}, ((${epochCol}::bigint << 1) | CASE WHEN ${flagCol} THEN 1 ELSE 0 END) + 1) AS h1,
  uuid_hash_extended(${idCol}, (((${epochCol}::bigint << 1) | CASE WHEN ${flagCol} THEN 1 ELSE 0 END) + 1) # 7046029254386353131) AS h2
`;

/**
 * Shared eligibility CTE builder for both preview (`recentSignups`) and freeze
 * (`insertRecentBackfillMembers`), ensuring identical eligibility, scoping and hashing.
 */
async function buildRecentEligibleCte(
  tx: Tx,
  input: {
    publicationId: string;
    automationId?: string;
    reEntry?: 'ONCE' | 'EVERY_TIME';
    segmentId: string | null;
    since: Date;
    cutoff: Date;
    upperBounded: boolean;
    includeQueued: boolean;
  },
) {
  const hasDoNotSend =
    (await tx.doNotSend.findFirst({ where: { publicationId: input.publicationId }, select: { publicationId: true } })) !== null;
  const hasWelcomed =
    (await tx.welcomeEmail.findFirst({
      where: { publicationId: input.publicationId, status: { in: ['SENT', 'SENDING', 'FAILED'] } },
      select: { subscriberId: true },
    })) !== null;
  const hasQueued =
    input.includeQueued &&
    (await tx.welcomeEmail.findFirst({
      where: { publicationId: input.publicationId, status: 'QUEUED' },
      select: { subscriberId: true },
    })) !== null;

  const upperBound = input.upperBounded ? Prisma.sql`AND s.created_at <= ${input.cutoff}` : Prisma.empty;
  const afterCutoffSelect = input.upperBounded ? Prisma.sql`false` : Prisma.sql`(s.created_at > ${input.cutoff})`;
  const welcomeJoin = hasWelcomed
    ? Prisma.sql`LEFT JOIN welcome_emails w
        ON w.publication_id = s.publication_id
       AND w.subscriber_id = s.id
       AND w.status IN ('SENT', 'SENDING', 'FAILED')`
    : Prisma.empty;
  const queuedJoin = hasQueued
    ? Prisma.sql`LEFT JOIN welcome_emails q
        ON q.publication_id = s.publication_id
       AND q.subscriber_id = s.id
       AND q.status = 'QUEUED'::"WelcomeEmailStatus"`
    : Prisma.empty;
  const flagSelect = hasWelcomed ? Prisma.sql`(w.subscriber_id IS NOT NULL)` : Prisma.sql`false`;
  const queuedSelect = hasQueued ? Prisma.sql`(q.subscriber_id IS NOT NULL)` : Prisma.sql`false`;
  const notAlreadyInAutomation = input.automationId
    ? input.reEntry === 'EVERY_TIME'
      ? Prisma.sql`AND NOT EXISTS (
          SELECT 1 FROM automation_enrollments e
          JOIN automation_activation_generations g ON g.id = e.generation_id
          WHERE e.publication_id = s.publication_id
            AND e.automation_id = ${input.automationId}::uuid
            AND e.subscriber_id = s.id
            AND (
              e.event_key = 'signup:' || s.id::text
              OR (
                e.status = 'RUNNING'::"AutomationEnrollmentStatus"
                AND NOT g.canceled
                AND g.pending_cancel_until IS NULL
                AND e.consent_epoch = s.automation_consent_epoch
              )
              OR (
                e.consent_epoch = s.automation_consent_epoch
                AND e.occurred_at <= s.created_at
                AND (
                  (NOT g.canceled AND g.pending_cancel_until IS NULL AND (e.ended_at IS NULL OR s.created_at < e.ended_at))
                  OR ((g.canceled OR g.pending_cancel_until IS NOT NULL) AND s.created_at < COALESCE(e.ended_at, g.canceled_at, g.closed_at))
                )
              )
            )
        )`
      : Prisma.sql`AND NOT EXISTS (
          SELECT 1 FROM automation_enrollments e
          WHERE e.publication_id = s.publication_id
            AND e.automation_id = ${input.automationId}::uuid
            AND e.subscriber_id = s.id
        )`
    : Prisma.empty;

  return Prisma.sql`
    eligible AS (
      SELECT
        s.id AS subscriber_id,
        s.automation_consent_epoch AS consent_epoch,
        ${afterCutoffSelect} AS after_cutoff,
        ${flagSelect} AS already_welcomed,
        ${queuedSelect} AS had_queued_welcome,
        ${hashExpr(Prisma.sql`s.id`, Prisma.sql`s.automation_consent_epoch`, flagSelect)}
      FROM subscribers s
      ${welcomeJoin}
      ${queuedJoin}
      WHERE s.publication_id = ${input.publicationId}::uuid
        AND s.source = 'WEBSITE'::"SubscriberSource"
        AND s.status = 'ACTIVE'::"SubscriberStatus"
        AND s.created_at >= ${input.since}
        ${upperBound}
        ${notDoNotSend(hasDoNotSend)}
        ${inSegment(input.segmentId)}
        ${notAlreadyInAutomation}
    )
  `;
}

/** Shared summary + exact SHA-256 multiset digest columns over the `eligible` CTE. */
const RECENT_DIGEST_COLUMNS = Prisma.sql`
  count(*) FILTER (WHERE NOT after_cutoff)::int AS "eligible",
  count(*) FILTER (WHERE NOT after_cutoff AND already_welcomed)::int AS "alreadyWelcomed",
  count(*) FILTER (WHERE after_cutoff)::int AS "afterCutoff",
  count(*) FILTER (WHERE after_cutoff AND already_welcomed)::int AS "afterCutoffWelcomed",
  encode(
    sha256(
      convert_to(
        count(*) FILTER (WHERE NOT after_cutoff)::text || ':' ||
        coalesce(bit_xor(h1) FILTER (WHERE NOT after_cutoff), 0)::text || ':' ||
        coalesce(bit_xor(h2) FILTER (WHERE NOT after_cutoff), 0)::text || ':' ||
        coalesce(sum(h1::numeric) FILTER (WHERE NOT after_cutoff), 0)::text || ':' ||
        coalesce(sum(h2::numeric) FILTER (WHERE NOT after_cutoff), 0)::text,
        'UTF8'
      )
    ),
    'hex'
  ) AS "digest"
`;

/**
 * Website signups in `[since, cutoff]` who could enter now: active, not on the do-not-send
 * list and in the audience's segment. When `checkAfterCutoff` is true, scans `created_at >= since`
 * in one pass and also reports any eligible signups with `created_at > cutoff` so activation
 * detects post-preflight signups without moving the cutoff.
 */
export async function recentSignups(
  tx: Tx,
  publicationId: string,
  segmentId: string | null,
  since: Date,
  cutoff: Date,
  options: { checkAfterCutoff?: boolean; automationId?: string; reEntry?: 'ONCE' | 'EVERY_TIME' } = {},
) {
  const eligibleCte = await buildRecentEligibleCte(tx, {
    publicationId,
    automationId: options.automationId,
    reEntry: options.reEntry,
    segmentId,
    since,
    cutoff,
    upperBounded: !options.checkAfterCutoff,
    includeQueued: false,
  });
  const [row] = await tx.$queryRaw<{
    eligible: number;
    alreadyWelcomed: number;
    afterCutoff: number;
    afterCutoffWelcomed: number;
    digest: string;
  }[]>(Prisma.sql`
    WITH ${eligibleCte}
    SELECT ${RECENT_DIGEST_COLUMNS}
    FROM eligible
  `);
  return row;
}

/**
 * Single-pass set-based insert of the confirmed 30-day website signup set (`[since, cutoff]`)
 * into `automation_batch_members`, computing the exact digest, post-cutoff count, and
 * `replacedQueuedCount` from the same PostgreSQL statement snapshot. Call under the exclusive
 * registry lock and BEFORE `disableLegacyWelcomeEmail` cancels QUEUED rows.
 */
export async function insertRecentBackfillMembers(
  tx: Tx,
  input: {
    batchId: string;
    publicationId: string;
    automationId?: string;
    reEntry?: 'ONCE' | 'EVERY_TIME';
    segmentId: string | null;
    since: Date;
    cutoff: Date;
    excludeAlreadyWelcomed: boolean;
  },
) {
  const eligibleCte = await buildRecentEligibleCte(tx, {
    publicationId: input.publicationId,
    automationId: input.automationId,
    reEntry: input.reEntry,
    segmentId: input.segmentId,
    since: input.since,
    cutoff: input.cutoff,
    upperBounded: false,
    includeQueued: true,
  });
  const [counts] = await tx.$queryRaw<{
    eligible: number;
    alreadyWelcomed: number;
    afterCutoff: number;
    afterCutoffWelcomed: number;
    digest: string;
    insertedCount: number;
    replacedQueuedCount: number;
  }[]>(Prisma.sql`
    WITH ${eligibleCte},
    inserted AS (
      INSERT INTO automation_batch_members (batch_id, publication_id, subscriber_id, consent_epoch, status)
      SELECT ${input.batchId}::uuid, ${input.publicationId}::uuid, subscriber_id, consent_epoch, 'PENDING'::"AutomationBatchMemberStatus"
      FROM eligible
      WHERE NOT after_cutoff
        AND NOT (${input.excludeAlreadyWelcomed} AND already_welcomed)
      RETURNING subscriber_id
    )
    SELECT
      ${RECENT_DIGEST_COLUMNS},
      (SELECT count(*)::int FROM inserted) AS "insertedCount",
      count(*) FILTER (
        WHERE NOT after_cutoff
          AND had_queued_welcome
          AND NOT (${input.excludeAlreadyWelcomed} AND already_welcomed)
      )::int AS "replacedQueuedCount"
    FROM eligible
  `);
  return {
    eligibleCount: counts.eligible,
    alreadyWelcomedCount: counts.alreadyWelcomed,
    afterCutoff: counts.afterCutoff,
    afterCutoffWelcomed: counts.afterCutoffWelcomed,
    digest: counts.digest,
    insertedCount: counts.insertedCount,
    replacedQueuedCount: counts.replacedQueuedCount,
  };
}

/**
 * Completes a PENDING/PROCESSING automation batch once no PENDING members remain.
 * Shared by milestone 4's chunked admission worker and mirrors the `AFTER DELETE` trigger
 * on `automation_batch_members`.
 *
 * Canonical lock order:
 *   `subscribers` -> `automation_batch_members` -> `automation_batches` (ordered by `(publication_id, id)`).
 *
 * Must run under READ COMMITTED after the caller's member status updates/deletes in the
 * same transaction: locks the batch row `FOR UPDATE` in statement 1, then checks for
 * remaining `PENDING` members in statement 2 so a fresh snapshot observes every concurrent
 * deletion or worker chunk that committed before the lock was granted.
 */
export async function completeAutomationBatchIfDrained(
  tx: Tx,
  publicationId: string,
  batchId: string,
  now = new Date(),
): Promise<boolean> {
  const [locked] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM automation_batches
    WHERE publication_id = ${publicationId}::uuid
      AND id = ${batchId}::uuid
      AND status IN ('PENDING'::"AutomationBatchStatus", 'PROCESSING'::"AutomationBatchStatus")
    FOR UPDATE
  `;
  if (!locked) return false;
  const [remaining] = await tx.$queryRaw<{ hasPending: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM automation_batch_members
      WHERE publication_id = ${publicationId}::uuid
        AND batch_id = ${batchId}::uuid
        AND status = 'PENDING'::"AutomationBatchMemberStatus"
    ) AS "hasPending"
  `;
  if (remaining?.hasPending) return false;
  await tx.automationBatch.update({
    where: { publicationId_id: { publicationId, id: batchId } },
    data: { status: 'COMPLETED', completedAt: now },
  });
  return true;
}

/** The old welcome emails that switching it off would cancel (publication-scoped, sort-free). */
export async function queuedWelcomes(tx: Tx, publicationId: string) {
  const [row] = await tx.$queryRaw<{ count: number; digest: string }[]>(Prisma.sql`
    WITH hashed AS (
      SELECT
        uuid_hash_extended(subscriber_id, 1000003) AS h1,
        uuid_hash_extended(subscriber_id, 2000003) AS h2
      FROM welcome_emails
      WHERE publication_id = ${publicationId}::uuid AND status = 'QUEUED'::"WelcomeEmailStatus"
    )
    SELECT
      count(*)::int AS count,
      encode(
        sha256(
          convert_to(
            count(*)::text || ':' ||
            coalesce(bit_xor(h1), 0)::text || ':' ||
            coalesce(bit_xor(h2), 0)::text || ':' ||
            coalesce(sum(h1::numeric), 0)::text || ':' ||
            coalesce(sum(h2::numeric), 0)::text,
            'UTF8'
          )
        ),
        'hex'
      ) AS digest
    FROM hashed
  `);
  return row;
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
