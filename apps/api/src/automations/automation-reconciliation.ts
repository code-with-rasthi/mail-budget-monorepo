import { Prisma } from '../generated/prisma/client.js';

type Tx = Prisma.TransactionClient;

/**
 * Ends the RUNNING enrollments that `targets` selects as (id, reason) and cancels their open
 * step. Clearing the lease and raising the revision stops a worker that holds one of them.
 */
async function exitRuns(tx: Tx, targets: Prisma.Sql, now: Date) {
  await tx.$executeRaw`
    WITH targets AS (${targets}),
    ended AS (
      UPDATE automation_enrollments e
      SET status = 'EXITED'::"AutomationEnrollmentStatus",
          ended_at = ${now},
          reason = t.reason,
          current_step_id = NULL,
          next_run_at = NULL,
          hold_reason = NULL,
          held_at = NULL,
          lease_token = NULL,
          leased_until = NULL,
          revision = e.revision + 1,
          updated_at = ${now}
      FROM targets t
      WHERE e.id = t.id
      RETURNING e.id
    )
    UPDATE automation_step_executions x
    SET state = 'CANCELED'::"AutomationStepExecutionState", completed_at = ${now}, updated_at = ${now}
    FROM ended
    WHERE x.enrollment_id = ended.id
      AND x.state IN ('WAITING'::"AutomationStepExecutionState", 'HELD'::"AutomationStepExecutionState")
  `;
}

/**
 * Ends every run of these readers that lost its consent: the reader isn't active, or left and
 * came back since entering. Call it in the transaction that changed or locked the subscribers,
 * after that, so subscribers are always locked before enrollments.
 */
export async function endRunsWithoutConsent(tx: Tx, subscriberIds: readonly string[], now = new Date()) {
  if (!subscriberIds.length) return;
  await exitRuns(
    tx,
    Prisma.sql`
      SELECT e.id,
             CASE WHEN s.status = 'ACTIVE'::"SubscriberStatus" THEN 'consent_changed' ELSE lower(s.status::text) END AS reason
      FROM subscribers s
      JOIN automation_enrollments e ON e.publication_id = s.publication_id AND e.subscriber_id = s.id
      WHERE s.id = ANY(${subscriberIds}::uuid[])
        AND e.status = 'RUNNING'::"AutomationEnrollmentStatus"
        AND (s.status <> 'ACTIVE'::"SubscriberStatus" OR s.automation_consent_epoch <> e.consent_epoch)
      ORDER BY e.id
      FOR UPDATE OF e`,
    now,
  );
}

/** Ends every run of a publication that is being deleted. */
export async function endPublicationRuns(tx: Tx, publicationId: string, now: Date) {
  await exitRuns(
    tx,
    Prisma.sql`
      SELECT id, 'publication_deleted' AS reason
      FROM automation_enrollments
      WHERE publication_id = ${publicationId}::uuid AND status = 'RUNNING'::"AutomationEnrollmentStatus"
      ORDER BY id
      FOR UPDATE`,
    now,
  );
}
