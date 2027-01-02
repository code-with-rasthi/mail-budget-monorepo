import { randomUUID } from 'node:crypto';
import { endRunsWithoutConsent } from '../automations/automation-reconciliation.js';
import { Prisma } from '../generated/prisma/client.js';
import { emailHashSql } from '../subscribers/do-not-send.js';
import type { SegmentBulkActionInput } from './segments.schemas.js';

export async function runBulkAction(
  tx: Prisma.TransactionClient,
  publicationId: string,
  segmentId: string,
  input: SegmentBulkActionInput,
): Promise<number> {
  switch (input.action) {
    case 'tag':
      return bulkTag(tx, publicationId, segmentId, input.tag);
    case 'untag':
      return bulkUntag(tx, publicationId, segmentId, input.tag);
    case 'unsubscribe':
      return bulkUnsubscribe(tx, publicationId, segmentId);
    case 'delete':
      return bulkDelete(tx, publicationId, segmentId);
  }
}

async function bulkTag(
  tx: Prisma.TransactionClient,
  publicationId: string,
  segmentId: string,
  name: string,
): Promise<number> {
  // Insert and select in separate statements so a concurrent tag creation that
  // wins the unique index is visible in the second statement's snapshot.
  await tx.$executeRaw`
    INSERT INTO tags (id, publication_id, name, updated_at)
    VALUES (${randomUUID()}::uuid, ${publicationId}::uuid, ${name}, now())
    ON CONFLICT (publication_id, lower(btrim(name))) DO NOTHING
  `;
  const [tag] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM tags
    WHERE publication_id = ${publicationId}::uuid
      AND lower(btrim(name)) = lower(btrim(${name}))
  `;
  if (!tag) return 0;
  return tx.$executeRaw`
    WITH targets AS MATERIALIZED (
      SELECT s.id
      FROM subscribers s
      WHERE s.publication_id = ${publicationId}::uuid
        AND s.id = ANY(ARRAY(
          SELECT subscriber_id FROM segment_members
          WHERE publication_id = ${publicationId}::uuid
            AND segment_id = ${segmentId}::uuid
        ))
      ORDER BY s.id
      FOR KEY SHARE OF s
    )
    INSERT INTO subscriber_tags (publication_id, subscriber_id, tag_id)
    SELECT ${publicationId}::uuid, id, ${tag.id}::uuid
    FROM targets
    ON CONFLICT DO NOTHING
  `;
}

async function bulkUntag(
  tx: Prisma.TransactionClient,
  publicationId: string,
  segmentId: string,
  name: string,
): Promise<number> {
  const [tag] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM tags
    WHERE publication_id = ${publicationId}::uuid
      AND lower(btrim(name)) = lower(btrim(${name}))
  `;
  if (!tag) return 0;
  return tx.$executeRaw`
    DELETE FROM subscriber_tags
    WHERE publication_id = ${publicationId}::uuid
      AND tag_id = ${tag.id}::uuid
      AND subscriber_id = ANY(ARRAY(
        SELECT subscriber_id FROM segment_members
        WHERE publication_id = ${publicationId}::uuid
          AND segment_id = ${segmentId}::uuid
      ))
  `;
}

async function bulkUnsubscribe(
  tx: Prisma.TransactionClient,
  publicationId: string,
  segmentId: string,
): Promise<number> {
  const updated = await tx.$queryRaw<{ id: string }[]>`
    WITH targets AS MATERIALIZED (
      SELECT id FROM subscribers
      WHERE publication_id = ${publicationId}::uuid
        AND status = 'ACTIVE'::"SubscriberStatus"
        AND id = ANY(ARRAY(
          SELECT subscriber_id FROM segment_members
          WHERE publication_id = ${publicationId}::uuid
            AND segment_id = ${segmentId}::uuid
        ))
      ORDER BY id
      FOR NO KEY UPDATE
    )
    UPDATE subscribers
    SET status = 'UNSUBSCRIBED'::"SubscriberStatus",
        unsubscribed_at = now(),
        updated_at = now()
    WHERE publication_id = ${publicationId}::uuid
      AND id = ANY(ARRAY(SELECT id FROM targets))
    RETURNING id
  `;
  await endRunsWithoutConsent(tx, updated.map(({ id }) => id));
  return updated.length;
}

async function bulkDelete(
  tx: Prisma.TransactionClient,
  publicationId: string,
  segmentId: string,
): Promise<number> {
  const publication = Prisma.sql`${publicationId}::uuid`;
  const segment = Prisma.sql`${segmentId}::uuid`;
  // Lock member subscribers in id order so a status change cannot slip in before
  // opt-outs are recorded, and keep the locked ids across the child deletes.
  await tx.$executeRaw`
    CREATE TEMP TABLE bulk_delete_targets (id uuid NOT NULL) ON COMMIT DROP
  `;
  await tx.$executeRaw`
    INSERT INTO pg_temp.bulk_delete_targets (id)
    SELECT s.id
    FROM subscribers s
    WHERE s.publication_id = ${publication}
      AND s.id = ANY(ARRAY(
        SELECT subscriber_id FROM segment_members
        WHERE publication_id = ${publication}
          AND segment_id = ${segment}
      ))
    ORDER BY s.id
    FOR UPDATE
  `;
  await tx.$executeRaw`
    INSERT INTO do_not_send (publication_id, email_hash, reason)
    SELECT
      ${publication},
      ${emailHashSql(publication, Prisma.sql`s.email`)},
      s.status
    FROM subscribers s
    WHERE s.publication_id = ${publication}
      AND s.status <> 'ACTIVE'::"SubscriberStatus"
      AND s.id = ANY(ARRAY(SELECT id FROM pg_temp.bulk_delete_targets))
    ON CONFLICT (publication_id, email_hash) DO UPDATE
    SET reason = EXCLUDED.reason
    WHERE do_not_send.reason = 'UNSUBSCRIBED'::"SubscriberStatus"
      AND EXCLUDED.reason <> 'UNSUBSCRIBED'::"SubscriberStatus"
  `;
  // Cancel open import previews so a commit cannot recreate deleted readers.
  await tx.$executeRaw`
    DELETE FROM subscriber_transfers
    WHERE publication_id = ${publication}
      AND completed_at IS NULL
      AND operation IN ('audience', 'suppression')
  `;
  // Delete large child tables in sets before subscribers to avoid row-by-row FK
  // cascades; deliveries go before events so delivery_signals has nothing to update.
  await tx.$executeRaw`
    DELETE FROM email_deliveries
    WHERE subscriber_id = ANY(ARRAY(SELECT id FROM pg_temp.bulk_delete_targets))
  `;
  // Safe to skip delivery_signals for this transaction: the deliveries it would
  // update were deleted just above.
  await tx.$queryRaw`
    SELECT set_config('app.skip_delivery_signals', 'on', true)
  `;
  await tx.$executeRaw`
    DELETE FROM email_events
    WHERE subscriber_id = ANY(ARRAY(SELECT id FROM pg_temp.bulk_delete_targets))
  `;
  await tx.$executeRaw`
    DELETE FROM segment_membership_changes
    WHERE publication_id = ${publication}
      AND subscriber_id = ANY(ARRAY(SELECT id FROM pg_temp.bulk_delete_targets))
  `;
  await tx.$executeRaw`
    DELETE FROM subscriber_tags
    WHERE publication_id = ${publication}
      AND subscriber_id = ANY(ARRAY(SELECT id FROM pg_temp.bulk_delete_targets))
  `;
  await tx.$executeRaw`
    DELETE FROM welcome_emails
    WHERE subscriber_id = ANY(ARRAY(SELECT id FROM pg_temp.bulk_delete_targets))
  `;
  await tx.$executeRaw`
    UPDATE automation_form_events
    SET subscriber_id = NULL,
        consent_epoch = NULL,
        email_hash = NULL,
        submission_id = NULL
    WHERE publication_id = ${publication}
      AND subscriber_id = ANY(ARRAY(SELECT id FROM pg_temp.bulk_delete_targets))
  `;
  await tx.$executeRaw`
    DELETE FROM automation_form_proof_targets
    WHERE publication_id = ${publication}
      AND proof_id = ANY(ARRAY(
        SELECT id FROM automation_form_proofs
        WHERE publication_id = ${publication}
          AND subscriber_id = ANY(ARRAY(SELECT id FROM pg_temp.bulk_delete_targets))
      ))
  `;
  await tx.$executeRaw`
    DELETE FROM automation_form_proofs
    WHERE publication_id = ${publication}
      AND subscriber_id = ANY(ARRAY(SELECT id FROM pg_temp.bulk_delete_targets))
  `;
  await tx.$executeRaw`
    DELETE FROM automation_engagements
    WHERE publication_id = ${publication}
      AND subscriber_id = ANY(ARRAY(SELECT id FROM pg_temp.bulk_delete_targets))
  `;
  await tx.$executeRaw`
    DELETE FROM automation_signals
    WHERE publication_id = ${publication}
      AND subscriber_id = ANY(ARRAY(SELECT id FROM pg_temp.bulk_delete_targets))
  `;
  await tx.$executeRaw`
    DELETE FROM automation_batch_members
    WHERE publication_id = ${publication}
      AND subscriber_id = ANY(ARRAY(SELECT id FROM pg_temp.bulk_delete_targets))
  `;
  await tx.$executeRaw`
    DELETE FROM automation_deliveries
    WHERE publication_id = ${publication}
      AND subscriber_id = ANY(ARRAY(SELECT id FROM pg_temp.bulk_delete_targets))
  `;
  await tx.$executeRaw`
    DELETE FROM automation_step_executions
    WHERE publication_id = ${publication}
      AND enrollment_id = ANY(ARRAY(
        SELECT id FROM automation_enrollments
        WHERE publication_id = ${publication}
          AND subscriber_id = ANY(ARRAY(SELECT id FROM pg_temp.bulk_delete_targets))
      ))
  `;
  await tx.$executeRaw`
    DELETE FROM automation_enrollments
    WHERE publication_id = ${publication}
      AND subscriber_id = ANY(ARRAY(SELECT id FROM pg_temp.bulk_delete_targets))
  `;
  await tx.$executeRaw`
    DELETE FROM engagement_delivery_events
    WHERE delivery_id = ANY(ARRAY(
      SELECT id FROM engagement_deliveries
      WHERE publication_id = ${publication}
        AND subscriber_id = ANY(ARRAY(SELECT id FROM pg_temp.bulk_delete_targets))
    ))
  `;
  await tx.$executeRaw`
    DELETE FROM engagement_deliveries
    WHERE publication_id = ${publication}
      AND subscriber_id = ANY(ARRAY(SELECT id FROM pg_temp.bulk_delete_targets))
  `;
  await tx.$executeRaw`
    DELETE FROM segment_members
    WHERE publication_id = ${publication}
      AND subscriber_id = ANY(ARRAY(SELECT id FROM pg_temp.bulk_delete_targets))
  `;
  return tx.$executeRaw`
    DELETE FROM subscribers
    WHERE publication_id = ${publication}
      AND id = ANY(ARRAY(SELECT id FROM pg_temp.bulk_delete_targets))
  `;
}
