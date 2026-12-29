import type {
  AutomationEnrollmentStatus,
  Prisma,
  SubscriberStatus,
  SubscriberTier,
} from '../generated/prisma/client.js';
import { lookupDoNotSendQuery } from '../subscribers/do-not-send.js';
import { cancelOpenSteps } from './automation-reconciliation.js';

type Tx = Prisma.TransactionClient;

/** The hold that ends with its switch, and doesn't count towards the 72 hours of the others. */
export const DISPATCH_DISABLED = 'dispatch_disabled';
/** Internal sentinel returned by checkRun when a generation is reversibly fenced for undo; never written to the DB. */
export const FENCED_FOR_UNDO = '__fenced_for_undo__';

export type RunKey = {
  publicationId: string;
  generationId: string;
  subscriberId: string;
  consentEpoch: number;
};
export type Reader = {
  id: string;
  email: string;
  name: string | null;
  subscribedAt: Date;
  status: SubscriberStatus;
  tier: SubscriberTier;
  currentEpoch: number;
};
export type Ended = { status: Exclude<AutomationEnrollmentStatus, 'RUNNING'>; reason: string; endedAt?: Date };

/** Always before the run, its steps and its email: the order every other writer uses. */
export async function lockReader(tx: Tx, run: RunKey): Promise<Reader | undefined> {
  const [reader] = await tx.$queryRaw<Reader[]>`
    SELECT id, email, name, subscribed_at AS "subscribedAt", status::text AS status, tier::text AS tier,
           automation_consent_epoch AS "currentEpoch"
    FROM subscribers
    WHERE publication_id = ${run.publicationId}::uuid AND id = ${run.subscriberId}::uuid
    FOR NO KEY UPDATE`;
  return reader;
}

/** Why a run can't go on, or null. Read under the locks of its reader and the run. */
export async function checkRun(tx: Tx, run: RunKey, reader: Reader): Promise<{ ended: Ended | null; timezone: string }> {
  const { canceled, canceledAt, closedAt, pendingCancelUntil, cancelReason, automation } =
    await tx.automationActivationGeneration.findUniqueOrThrow({
      where: { id: run.generationId },
      select: {
        canceled: true,
        canceledAt: true,
        closedAt: true,
        pendingCancelUntil: true,
        cancelReason: true,
        automation: { select: { deletedAt: true, publication: { select: { deletedAt: true, timezone: true } } } },
      },
    });
  const { deletedAt, timezone } = automation.publication;
  const answer = (status: Ended['status'], reason: string, endedAt?: Date) => ({
    ended: { status, reason, ...(endedAt ? { endedAt } : {}) },
    timezone,
  });
  const cancelAt = canceledAt ?? closedAt ?? automation.deletedAt ?? undefined;
  if (deletedAt) return answer('EXITED', 'publication_deleted');
  if (!pendingCancelUntil) {
    if (automation.deletedAt) return answer('REMOVED', 'automation_deleted', cancelAt);
    if (canceled) return answer('REMOVED', cancelReason ?? 'generation_canceled', cancelAt);
  }
  if (reader.status !== 'ACTIVE') return answer('EXITED', reader.status.toLowerCase());
  if (reader.currentEpoch !== run.consentEpoch) return answer('EXITED', 'consent_changed');
  if ((await tx.$queryRaw<unknown[]>(lookupDoNotSendQuery(run.publicationId, reader.email))).length)
    return answer('EXITED', 'do_not_send');
  if (canceled) return answer('REMOVED', cancelReason ?? 'generation_canceled', cancelAt);
  if (pendingCancelUntil) return answer('REMOVED', FENCED_FOR_UNDO, cancelAt);
  return { ended: null, timezone };
}

/** Ends a run that the caller locked, and what it was doing. */
export async function endRun(tx: Tx, id: string, { status, reason, endedAt }: Ended, now: Date) {
  let effectiveEndedAt = endedAt && endedAt < now ? endedAt : now;
  if (reason === FENCED_FOR_UNDO) {
    const run = await tx.automationEnrollment.findUnique({
      where: { id },
      select: {
        generationRef: { select: { pendingCancelUntil: true, canceledAt: true, closedAt: true, cancelReason: true } },
        automation: { select: { deletedAt: true } },
      },
    });
    const until = run?.generationRef.pendingCancelUntil ?? null;
    if (until && now < until) {
      // Reversible undo window is still open: release any QUEUED delivery lease without touching
      // next_attempt_at (claim() skips fenced generations, so real retry delays are preserved).
      await tx.$executeRaw`
        UPDATE automation_deliveries d
        SET lease_token = NULL,
            leased_until = NULL,
            attempts = GREATEST(0, d.attempts - 1),
            updated_at = ${now}
        WHERE d.enrollment_id = ${id}::uuid
          AND d.state = 'QUEUED'::"AutomationDeliveryState"
          AND d.lease_token IS NOT NULL`;
      return;
    }
    status = 'REMOVED';
    reason = run?.automation.deletedAt ? 'automation_deleted' : (run?.generationRef.cancelReason ?? 'generation_canceled');
    const cancelAt = run?.generationRef.canceledAt ?? run?.generationRef.closedAt ?? run?.automation.deletedAt ?? now;
    effectiveEndedAt = cancelAt < now ? cancelAt : now;
  }
  await tx.automationEnrollment.update({
    where: { id },
    data: {
      status,
      reason,
      endedAt: effectiveEndedAt,
      currentStepId: null,
      nextRunAt: null,
      holdReason: null,
      heldAt: null,
      leaseToken: null,
      leasedUntil: null,
      revision: { increment: 1 },
    },
  });
  await cancelOpenSteps(tx, [id], now);
}
