import { apiError } from '../common/errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { contended } from '../segments/segment-errors.js';

type Tx = Prisma.TransactionClient;

/** Brief waits outside the transaction after lock_timeout (55P03) or deadlock/serialization (40P01/P2034). */
export const REGISTRY_LOCK_RETRY_DELAYS = [25, 50, 100] as const;
/** Max wait before acquiring the per-publication exclusive registry lock on one attempt. */
export const REGISTRY_LOCK_TIMEOUT_MS = 3_000;
/** Total wall-clock budget across lock-contention retries before returning 409 `busy`. */
export const MAX_REGISTRY_LOCK_WAIT_MS = 3_500;

export const registryBusyError = () =>
  apiError(409, 'busy', 'Something else is changing right now. Try again.');

/**
 * Per-publication automation registry lock (§5 cutover invariant).
 *
 * Canonical lock order across the API (extending the repository's publication -> segment -> subscriber order):
 *   1. Automation registry lock (this advisory lock, per publication) — ALWAYS FIRST
 *   2. publications (FOR NO KEY UPDATE, matching MembersService.lockPublication)
 *   3. publication_members (FOR SHARE)
 *   4. automations (by id asc if multiple) -> activation generations (by generation) -> undo rows
 *   5. domains (FOR SHARE, by id asc — before email_settings to match SenderDomainsService)
 *   6. email_settings (FOR UPDATE)
 *   7. websites (FOR SHARE)
 *   8. segments (FOR SHARE / FOR UPDATE, by id asc)
 *   9. tags, paid_plans, forms, posts, email_sends (FOR SHARE, by id asc)
 *      A date scan takes its automation_trigger_scans lease row after #1, before any
 *      subscriber key-share locks taken by the signal inserts. Claiming the lease locks only scan rows.
 *  10. subscribers (by id asc if multiple) -> reader_subscriptions -> reader_payments
 *  11. do_not_send
 *  12. welcome_emails
 *      Engagement routing takes #1 -> #10 -> automation_engagements -> #13.
 *      Skipping unused engagements takes #1 and locks only engagement rows.
 *      Email event ingestion skips #1. It locks the reader before writing engagement rows
 *      and takes the newsletter delivery lock first when projecting newsletter events.
 *  13. automation_signals / automation_batch_members -> automation_batches (ORDER BY publication_id, id)
 *      shared by the AFTER DELETE completion trigger and completeAutomationBatchIfDrained.
 *  14. automation_enrollments (ORDER BY id) -> automation_step_executions -> automation_deliveries
 *      A bulk delete goes the other way, so who locks runs without their readers and then waits
 *      for their steps or emails takes 2 first, as the bulk delete does.
 *  15. automation_form_proofs / automation_form_events (after subscribers #10 and forms #9)
 *      Bulk deletion holds exclusive subscriber row locks before clearing form and engagement data.
 *      Form event -> proof worker takes: registry (#1) -> publication throttle -> distinct address
 *      locks sorted -> IP lock once -> form_submissions (FOR KEY SHARE) -> subscribers (FOR KEY SHARE)
 *      -> automation_form_events (FOR UPDATE).
 *      Form dispatch gate takes: registry (#1) -> address lock -> subscriber (#10) -> proof (#15).
 * Reader previews take membership (#3) -> automation (#4) -> source (#8 or #10) before
 * creating a selection. Confirmation takes publication (#2) and the automation before consuming
 * the selection and freezing batch members. The publication lock serializes it with bulk
 * subscriber deletion. Selection cleanup runs on its own with SKIP LOCKED.
 *
 * Hold SHARED before website signup routing, before segment membership diffs/manual imports that
 * emit SEGMENT_JOINED signals, before reader subscription/payment syncs that emit payment signals,
 * before form proof event processing/dispatch/confirmation and routing engagements or scanning dates,
 * before admitting signals and batch
 * members, before the final QUEUED -> SENDING claim of the legacy welcome worker and of automation
 * emails, before adding readers by hand, sending their next email or taking them out, and before
 * any worker retry transitioning back to QUEUED.
 * Hold EXCLUSIVE for activation and lifecycle commands, for website publish/page deletion/replacing
 * imports/form reconciliation, and for legacy welcome settings changes. Website changes may reach
 * the affected automations after changing forms; exclusive ownership serializes them with commands.
 * These commands, website changes, replacing imports and welcome settings writes bound the wait for the
 * registry lock (~3 s within the 3.5 s retry budget) and return 409 `busy` on contention, so behind a
 * slow shared holder (such as a 50k segment refresh) signups and Stripe updates never queue for long.
 * The periodic form reconciliation doesn't wait at all: it skips a busy publication until next time.
 * Activation also sets a short lock_timeout (250 ms) plus NOWAIT on explicit row locks
 * and retries outside the transaction on 55P03/40P01/P2034. Never hold across mail, render or
 * other I/O.
 */
export async function lockAutomationRegistryShared(tx: Tx, publicationId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended(${`automation-registry:${publicationId}`}, 0))`;
}

export async function lockAutomationRegistryExclusive(tx: Tx, publicationId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`automation-registry:${publicationId}`}, 0))`;
}

/** False when anyone else holds the lock, shared or not. */
export async function tryLockAutomationRegistryExclusive(tx: Tx, publicationId: string): Promise<boolean> {
  const [{ locked }] = await tx.$queryRaw<{ locked: boolean }[]>`
    SELECT pg_try_advisory_xact_lock(hashtextextended(${`automation-registry:${publicationId}`}, 0)) AS locked`;
  return locked;
}

/**
 * Runs `work` in a transaction holding the exclusive per-publication registry lock,
 * bounding the lock wait to `MAX_REGISTRY_LOCK_WAIT_MS` and returning 409 `busy` on contention.
 */
export async function withBoundedExclusiveRegistryLock<T>(
  prisma: Pick<PrismaService, '$transaction'>,
  publicationId: string,
  work: (tx: Tx) => Promise<T>,
): Promise<T> {
  const deadline = Date.now() + MAX_REGISTRY_LOCK_WAIT_MS;
  for (let attempt = 0; ; attempt += 1) {
    const remainingMs = Math.max(
      100,
      Math.min(REGISTRY_LOCK_TIMEOUT_MS, Math.floor(deadline - Date.now())),
    );
    try {
      return await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '${remainingMs}ms'`);
        await lockAutomationRegistryExclusive(tx, publicationId);
        await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '0'`);
        return work(tx);
      }, { timeout: REGISTRY_LOCK_TIMEOUT_MS + 5_000 }); // waiting doesn't use up the time for the work
    } catch (err) {
      if (!contended(err)) throw err;
      const delay = REGISTRY_LOCK_RETRY_DELAYS[attempt];
      if (delay === undefined || Date.now() + delay >= deadline) throw registryBusyError();
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}
