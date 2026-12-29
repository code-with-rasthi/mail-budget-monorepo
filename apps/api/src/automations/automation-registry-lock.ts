import type { Prisma } from '../generated/prisma/client.js';

type Tx = Prisma.TransactionClient;

/**
 * Per-publication automation registry lock (§5 cutover invariant).
 *
 * Canonical lock order across the API (extending the repository's publication -> segment -> subscriber order):
 *   1. Automation registry lock (this advisory lock, per publication) — ALWAYS FIRST
 *   2. publications (FOR NO KEY UPDATE, matching MembersService.lockPublication)
 *   3. publication_members (FOR SHARE)
 *   4. automations (FOR UPDATE, by id asc if multiple)
 *   5. domains (FOR SHARE, by id asc — before email_settings to match SenderDomainsService)
 *   6. email_settings (FOR UPDATE)
 *   7. websites (FOR SHARE)
 *   8. segments (FOR SHARE / FOR UPDATE, by id asc)
 *   9. tags, paid_plans, forms, posts, email_sends (FOR SHARE, by id asc)
 *  10. subscribers (by id asc if multiple)
 *  11. do_not_send
 *  12. welcome_emails
 *  13. automation_signals / automation_batch_members -> automation_batches (ORDER BY publication_id, id)
 *      shared by the AFTER DELETE completion trigger and completeAutomationBatchIfDrained.
 *  14. automation_enrollments (ORDER BY id) -> automation_step_executions -> automation_deliveries
 *      A bulk delete goes the other way, so who locks runs without their readers and then waits
 *      for their steps or emails takes 2 first, as the bulk delete does.
 *  15. automation_form_proofs / automation_form_events (after subscribers #10 and forms #9)
 *      Form event -> proof worker takes: registry (#1) -> publication throttle -> distinct address
 *      locks sorted -> IP lock once -> form_submissions (FOR KEY SHARE) -> subscribers (FOR KEY SHARE)
 *      -> automation_form_events (FOR UPDATE).
 *      Form dispatch gate takes: registry (#1) -> address lock -> subscriber (#10) -> proof (#15).
 *
 * Hold SHARED before website signup routing, before form proof event processing/dispatch/confirmation,
 * before admitting signals and batch members, before the final QUEUED -> SENDING claim of the legacy
 * welcome worker and of automation emails, and before any worker retry transitioning back to QUEUED.
 * Hold EXCLUSIVE for automation activation, for website publish/page deletion/imports/form unavailability
 * reconciliation, and for legacy welcome settings changes.
 * Activation bounds the wait for the registry lock (~3 s within the total retry budget),
 * then sets a short lock_timeout (250 ms) plus NOWAIT on explicit row locks and retries
 * outside the transaction on 55P03/40P01/P2034 so slow external locks never block signups
 * or worker retries. Never hold across mail, render or other I/O.
 */
export async function lockAutomationRegistryShared(tx: Tx, publicationId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended(${`automation-registry:${publicationId}`}, 0))`;
}

export async function lockAutomationRegistryExclusive(tx: Tx, publicationId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`automation-registry:${publicationId}`}, 0))`;
}
