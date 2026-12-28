import { Prisma, type SubscriberStatus } from '../generated/prisma/client.js';

type Tx = Prisma.TransactionClient;

export function statusToExitReason(status: Exclude<SubscriberStatus, 'ACTIVE'>): string {
  switch (status) {
    case 'UNSUBSCRIBED':
      return 'unsubscribed';
    case 'BOUNCED':
      return 'bounced';
    case 'COMPLAINED':
      return 'complained';
    case 'SUPPRESSED':
      return 'suppressed';
  }
}

/**
 * Shared prompt reconciliation: ends RUNNING enrollments for affected subscribers,
 * fences any in-flight lease by bumping revision and clearing lease fields, and cancels
 * WAITING/HELD step executions. Call inside the same transaction after updating subscribers.
 */
export async function reconcileSubscriberEnrollments(
  tx: Tx,
  input: {
    publicationId?: string;
    subscriberIds: readonly string[];
    reason: string;
    now?: Date;
  },
): Promise<number> {
  if (!input.subscriberIds.length) return 0;
  const now = input.now ?? new Date();
  const ids = [...new Set(input.subscriberIds)];
  const pubFilter = input.publicationId
    ? Prisma.sql`publication_id = ${input.publicationId}::uuid AND`
    : Prisma.empty;
  const [row] = await tx.$queryRaw<{ count: number }[]>(Prisma.sql`
    WITH targets AS (
      SELECT id, publication_id
      FROM automation_enrollments
      WHERE ${pubFilter}
        subscriber_id = ANY(${ids}::uuid[])
        AND status = 'RUNNING'::"AutomationEnrollmentStatus"
      ORDER BY id
      FOR UPDATE
    ),
    ended AS (
      UPDATE automation_enrollments e
      SET status = 'EXITED'::"AutomationEnrollmentStatus",
          ended_at = ${now},
          reason = ${input.reason},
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
      RETURNING e.id, e.publication_id
    ),
    canceled_steps AS (
      UPDATE automation_step_executions se
      SET state = 'CANCELED'::"AutomationStepExecutionState",
          completed_at = COALESCE(se.completed_at, ${now}),
          updated_at = ${now}
      FROM ended e
      WHERE se.publication_id = e.publication_id
        AND se.enrollment_id = e.id
        AND se.state IN ('WAITING'::"AutomationStepExecutionState", 'HELD'::"AutomationStepExecutionState")
    )
    SELECT count(*)::int AS count FROM ended
  `);
  return row?.count ?? 0;
}

/**
 * Ends all RUNNING enrollments of a soft-deleted publication and cancels WAITING/HELD steps.
 */
export async function reconcilePublicationEnrollments(
  tx: Tx,
  publicationId: string,
  reason = 'publication_deleted',
  now = new Date(),
): Promise<number> {
  const [row] = await tx.$queryRaw<{ count: number }[]>(Prisma.sql`
    WITH targets AS (
      SELECT id
      FROM automation_enrollments
      WHERE publication_id = ${publicationId}::uuid
        AND status = 'RUNNING'::"AutomationEnrollmentStatus"
      ORDER BY id
      FOR UPDATE
    ),
    ended AS (
      UPDATE automation_enrollments e
      SET status = 'EXITED'::"AutomationEnrollmentStatus",
          ended_at = ${now},
          reason = ${reason},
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
    ),
    canceled_steps AS (
      UPDATE automation_step_executions se
      SET state = 'CANCELED'::"AutomationStepExecutionState",
          completed_at = COALESCE(se.completed_at, ${now}),
          updated_at = ${now}
      FROM ended e
      WHERE se.publication_id = ${publicationId}::uuid
        AND se.enrollment_id = e.id
        AND se.state IN ('WAITING'::"AutomationStepExecutionState", 'HELD'::"AutomationStepExecutionState")
    )
    SELECT count(*)::int AS count FROM ended
  `);
  return row?.count ?? 0;
}

/**
 * Settles any RUNNING enrollment whose subscriber is no longer ACTIVE or whose consent epoch
 * has advanced (e.g., unsubscribe followed by resubscribe or raw SQL status change). Caller
 * must hold the subscriber lock(s) first to preserve canonical lock order.
 */
export async function settleStaleConsentRuns(
  tx: Tx,
  publicationId: string,
  subscriberIds: readonly string[],
  now: Date,
): Promise<number> {
  if (!subscriberIds.length) return 0;
  const ids = [...new Set(subscriberIds)];
  const [row] = await tx.$queryRaw<{ count: number }[]>(Prisma.sql`
    WITH targets AS (
      SELECT
        e.id,
        CASE
          WHEN s.status <> 'ACTIVE'::"SubscriberStatus" THEN lower(s.status::text)
          ELSE 'consent_changed'
        END AS exit_reason
      FROM automation_enrollments e
      JOIN subscribers s
        ON s.publication_id = e.publication_id
       AND s.id = e.subscriber_id
      WHERE e.publication_id = ${publicationId}::uuid
        AND e.subscriber_id = ANY(${ids}::uuid[])
        AND e.status = 'RUNNING'::"AutomationEnrollmentStatus"
        AND (
          s.status <> 'ACTIVE'::"SubscriberStatus"
          OR s.automation_consent_epoch <> e.consent_epoch
        )
      ORDER BY e.id
      FOR UPDATE OF e
    ),
    ended AS (
      UPDATE automation_enrollments e
      SET status = 'EXITED'::"AutomationEnrollmentStatus",
          ended_at = ${now},
          reason = t.exit_reason,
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
    ),
    canceled_steps AS (
      UPDATE automation_step_executions se
      SET state = 'CANCELED'::"AutomationStepExecutionState",
          completed_at = COALESCE(se.completed_at, ${now}),
          updated_at = ${now}
      FROM ended e
      WHERE se.publication_id = ${publicationId}::uuid
        AND se.enrollment_id = e.id
        AND se.state IN ('WAITING'::"AutomationStepExecutionState", 'HELD'::"AutomationStepExecutionState")
    )
    SELECT count(*)::int AS count FROM ended
  `);
  return row?.count ?? 0;
}
