import { createHash } from 'node:crypto';
import type { Membership } from '../access/access.decorators.js';
import { hasPermission, type Permission } from '../access/permissions.js';
import { requireMembership } from '../access/publication-access.guard.js';
import { apiError } from '../common/errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { contended } from '../segments/segment-errors.js';
import { canonical } from '../templates/template-design.js';

const KEY = /^[\x21-\x7e]{1,200}$/;

/** Whether this request was done before, so that slow checks before `runCommand` can be skipped. */
export async function isRepeated(prisma: PrismaService, m: Membership, operation: string, key = '') {
  const id = { publicationId: m.publicationId, actorId: m.userId, operation, key };
  return (await prisma.automationCommand.count({ where: id })) > 0;
}

async function reauthorize(
  tx: Prisma.TransactionClient,
  m: Membership,
  permissions: readonly Permission[],
): Promise<Membership> {
  const live = await requireMembership(tx, m.publicationId, m.userId, permissions[0]);
  for (const perm of permissions.slice(1)) {
    if (!hasPermission(live.role, perm))
      throw apiError(403, 'forbidden', 'Your role in this publication does not allow this');
  }
  return live;
}

/**
 * Runs `work` once per Idempotency-Key and saves its result in the same transaction.
 * Active membership and all required permissions are rechecked inside the transaction
 * before returning any stored result or mismatch, and again after waiting on a concurrent
 * first request. When `work` throws, nothing is saved and the key stays free.
 */
export async function runCommand<T>(
  prisma: PrismaService,
  m: Membership,
  {
    operation,
    key = '',
    request,
    permissions = ['publication.update'],
    lockTimeoutMs,
    busyOnContention = true,
    authorize,
  }: {
    operation: string;
    key: string | undefined;
    request: unknown;
    permissions?: readonly Permission[];
    /** Bounds each lock wait and (unless busyOnContention is false) returns 409 busy on contention. */
    lockTimeoutMs?: number;
    busyOnContention?: boolean;
    /** Rechecks custom requirements, including any required locks, before work or replay. */
    authorize?: (tx: Prisma.TransactionClient) => Promise<Membership>;
  },
  work: (tx: Prisma.TransactionClient, liveMember: Membership) => Promise<T>,
): Promise<T> {
  if (!KEY.test(key))
    throw apiError(400, 'idempotency_key_required', 'Send an Idempotency-Key header of 1 to 200 characters without spaces');
  const fingerprint = createHash('sha256').update(canonical(request)).digest('hex');
  const id = { publicationId: m.publicationId, actorId: m.userId, operation, key };

  return prisma.$transaction(
    async (tx) => {
      if (lockTimeoutMs !== undefined)
        await tx.$executeRaw`SELECT set_config('lock_timeout', ${`${lockTimeoutMs}ms`}, true)`;
      await reauthorize(tx, m, permissions);
      // A duplicate waits here until the first request commits or rolls back.
      const { count } = await tx.automationCommand.createMany({
        data: [{ ...id, fingerprint }],
        skipDuplicates: true,
      });
      // Re-check after createMany in BOTH branches: a duplicate may have waited while the
      // member was demoted and the first request either committed or rolled back.
      const liveMember = authorize ? await authorize(tx) : await reauthorize(tx, m, permissions);
      const where = { publicationId_actorId_operation_key: id };
      if (!count) {
        const saved = await tx.automationCommand.findUniqueOrThrow({ where });
        if (saved.fingerprint !== fingerprint)
          throw apiError(409, 'idempotency_mismatch', 'This Idempotency-Key was already used for a different request');
        return saved.result as T;
      }
      const result = await work(tx, liveMember);
      await tx.automationCommand.update({ where, data: { result: result as Prisma.InputJsonValue }, select: { id: true } });
      return result;
    },
    { maxWait: 10_000, timeout: 15_000 },
  ).catch((err: unknown) => {
    if (lockTimeoutMs !== undefined && busyOnContention && contended(err))
      throw apiError(409, 'busy', 'Something else is changing right now. Try again.');
    throw err;
  });
}
