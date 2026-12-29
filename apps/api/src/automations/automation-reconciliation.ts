import { Prisma } from '../generated/prisma/client.js';

type Tx = Prisma.TransactionClient;

/**
 * Ends the RUNNING enrollments that `targets` locks and returns as (id, reason), and cancels
 * their open step and email. Clearing the lease and raising the revision stops a worker that holds one.
 * The steps are cancelled in a statement of their own, which sees what a worker saved while
 * `targets` waited for its lock.
 */
async function exitRuns(tx: Tx, targets: Prisma.Sql, now: Date) {
  const runs = await tx.$queryRaw<{ id: string; reason: string }[]>(targets);
  if (!runs.length) return;
  const ids = runs.map(({ id }) => id);
  await tx.$executeRaw`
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
    FROM unnest(${ids}::uuid[], ${runs.map(({ reason }) => reason)}::text[]) AS t(id, reason)
    WHERE e.id = t.id`;
  await cancelOpenSteps(tx, ids, now);
}

/** Of runs the caller locked. An email that is already being sent can't be called back. No check asks about opens any more. */
export async function cancelOpenSteps(tx: Tx, enrollmentIds: readonly string[], now: Date) {
  await tx.$executeRaw`
    UPDATE automation_step_executions
    SET state = 'CANCELED'::"AutomationStepExecutionState", completed_at = ${now}, updated_at = ${now}
    WHERE enrollment_id = ANY(${enrollmentIds}::uuid[])
      AND state IN ('WAITING'::"AutomationStepExecutionState", 'HELD'::"AutomationStepExecutionState")`;
  await tx.$executeRaw`
    UPDATE automation_deliveries d
    SET state = 'CANCELED'::"AutomationDeliveryState", lease_token = NULL, leased_until = NULL, updated_at = ${now}
    WHERE d.enrollment_id = ANY(${enrollmentIds}::uuid[])
      AND d.state = 'QUEUED'::"AutomationDeliveryState"`;
  await tx.$executeRaw`
    DELETE FROM automation_observations o
    USING automation_deliveries d
    WHERE d.enrollment_id = ANY(${enrollmentIds}::uuid[]) AND o.delivery_id = d.id`;
}

/**
 * Ends every run of these readers that lost its consent: the reader isn't active, or left and
 * came back since entering. Call it in the transaction that changed or locked the subscribers,
 * after that, so subscribers are always locked before enrollments.
 */
export async function endRunsWithoutConsent(tx: Tx, subscriberIds: readonly string[], now = new Date()) {
  if (!subscriberIds.length) return;
  // No automation can use what they opened or clicked before that either.
  await tx.$executeRaw`
    DELETE FROM automation_engagements e USING subscribers s
    WHERE s.id = ANY(${subscriberIds}::uuid[]) AND e.subscriber_id = s.id AND e.consent_epoch <> s.automation_consent_epoch`;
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
  await tx.$executeRaw`
    UPDATE automation_form_proofs p
    SET status = 'INVALIDATED'::"AutomationFormProofStatus",
        token_hash = NULL,
        invalidated_at = ${now},
        invalidated_reason = CASE
          WHEN s.status = 'ACTIVE'::"SubscriberStatus" THEN 'consent_changed'
          ELSE lower(s.status::text)
        END,
        updated_at = ${now}
    FROM subscribers s
    WHERE p.publication_id = s.publication_id
      AND p.subscriber_id = s.id
      AND s.id = ANY(${subscriberIds}::uuid[])
      AND p.status IN ('QUEUED'::"AutomationFormProofStatus", 'SENT'::"AutomationFormProofStatus")
      AND (s.status <> 'ACTIVE'::"SubscriberStatus" OR s.automation_consent_epoch <> p.consent_epoch)`;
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
  await tx.$executeRaw`
    UPDATE automation_form_proofs
    SET status = 'INVALIDATED'::"AutomationFormProofStatus",
        token_hash = NULL,
        invalidated_at = ${now},
        invalidated_reason = 'publication_deleted',
        updated_at = ${now}
    WHERE publication_id = ${publicationId}::uuid
      AND status IN ('QUEUED'::"AutomationFormProofStatus", 'SENT'::"AutomationFormProofStatus")`;
}
