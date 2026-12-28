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
 *
 * Hold SHARED before website signup routing, before the legacy welcome worker's final
 * QUEUED -> SENDING claim, and before any worker retry transitioning back to QUEUED.
 * Hold EXCLUSIVE for automation activation and for legacy welcome settings changes.
 * After taking the blocking registry lock, activation takes every subsequent row lock
 * with NOWAIT and retries outside the transaction on 55P03/40P01/P2034 so slow external
 * locks never block signups or worker retries. Never hold across mail, render or other I/O.
 */
export async function lockAutomationRegistryShared(tx: Tx, publicationId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended(${`automation-registry:${publicationId}`}, 0))`;
}

export async function lockAutomationRegistryExclusive(tx: Tx, publicationId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`automation-registry:${publicationId}`}, 0))`;
}
