import { Prisma } from '../generated/prisma/client.js';
import { emailHashSql } from '../subscribers/do-not-send.js';

type Tx = Prisma.TransactionClient;

export type ReaderSource = { subscriberId?: string | null; segmentId?: string | null };

/**
 * Who of the chosen readers can enter now, by the rules and in the order of
 * AutomationAdmissionService, which checks everyone again. One statement, so one moment. With
 * `batchId` it also adds those who can to that batch.
 */
export async function selectReaders(
  tx: Tx,
  input: {
    publicationId: string;
    automationId: string;
    source: ReaderSource;
    /** The segment the automation is limited to. */
    audienceId: string | null;
    batchId?: string;
  },
) {
  const { publicationId, automationId, source, audienceId, batchId } = input;
  const isMember = (segmentId: string) => Prisma.sql`
    s.id IN (
      SELECT subscriber_id FROM segment_members
      WHERE publication_id = ${publicationId}::uuid AND segment_id = ${segmentId}::uuid
    )`;
  const rows = await tx.$queryRaw<{ skipReason: string | null; count: number; freeCount: number; digest: string }[]>`
    WITH chosen AS MATERIALIZED (
      SELECT s.id, s.automation_consent_epoch AS epoch, s.tier,
        CASE
          WHEN s.status <> 'ACTIVE'::"SubscriberStatus" THEN 'subscriber_not_active'
          WHEN EXISTS (
            SELECT 1 FROM do_not_send d
            WHERE d.publication_id = s.publication_id
              AND d.email_hash = ${emailHashSql(Prisma.sql`s.publication_id`, Prisma.sql`s.email`)}
          ) THEN 'do_not_send'
          ${audienceId ? Prisma.sql`WHEN NOT ${isMember(audienceId)} THEN 'not_in_segment'` : Prisma.empty}
          WHEN EXISTS (
            SELECT 1 FROM automation_enrollments e
            WHERE e.automation_id = ${automationId}::uuid AND e.subscriber_id = s.id
          ) THEN 'already_enrolled'
        END AS skip_reason
      FROM subscribers s
      WHERE s.publication_id = ${publicationId}::uuid
        AND ${source.segmentId ? isMember(source.segmentId) : Prisma.sql`s.id = ${source.subscriberId}::uuid`}
    )
    ${
      batchId
        ? Prisma.sql`, added AS (
            INSERT INTO automation_batch_members (batch_id, publication_id, subscriber_id, consent_epoch)
            SELECT ${batchId}::uuid, ${publicationId}::uuid, id, epoch FROM chosen WHERE skip_reason IS NULL ORDER BY id
          )`
        : Prisma.empty
    }
    SELECT skip_reason AS "skipReason", count(*)::int AS count,
           count(*) FILTER (WHERE tier = 'FREE')::int AS "freeCount",
           encode(sha256(convert_to(string_agg(id || ':' || epoch, ',' ORDER BY id), 'UTF8')), 'hex') AS digest
    FROM chosen
    GROUP BY skip_reason`;

  const entering = rows.find((row) => row.skipReason === null);
  const skippedByReason = Object.fromEntries(rows.flatMap((row) => (row.skipReason ? [[row.skipReason, row.count]] : [])));
  const chosen = rows.reduce((sum, row) => sum + row.count, 0);
  return {
    counts: { chosen, entering: entering?.count ?? 0, skipped: chosen - (entering?.count ?? 0), skippedByReason },
    /** Of the readers who can enter and their consent epochs. Null when nobody can. */
    digest: entering?.digest ?? null,
    freeEntering: entering?.freeCount ?? 0,
  };
}
