import type { Prisma } from '../generated/prisma/client.js';

type Tx = Prisma.TransactionClient;

/**
 * Per-publication automation registry lock (§5 cutover invariant).
 *
 * Canonical lock order across the API (extending the repository's publication -> segment -> subscriber order):
 *   1. Automation registry lock (this advisory lock, per publication) — ALWAYS FIRST
 *   2. automations (FOR UPDATE, by id asc if multiple)
 *   3. email_settings
 *   4. segments
 *   5. subscribers (by id asc if multiple)
 *   6. do_not_send
 *   7. welcome_emails
 *
 * Hold SHARED before website signup routing and before the legacy welcome worker's final
 * QUEUED -> SENDING claim. Hold EXCLUSIVE for automation activation and for legacy welcome
 * settings changes. Never hold across mail, render or other external I/O.
 */
export async function lockAutomationRegistryShared(tx: Tx, publicationId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended(${`automation-registry:${publicationId}`}, 0))`;
}

export async function lockAutomationRegistryExclusive(tx: Tx, publicationId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`automation-registry:${publicationId}`}, 0))`;
}
