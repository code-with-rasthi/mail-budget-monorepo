import { createHash } from 'node:crypto';
import type { Membership } from '../access/access.decorators.js';
import { apiError } from '../common/errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { canonical } from '../templates/template-design.js';

const KEY = /^[\x21-\x7e]{1,200}$/;

/**
 * Runs `work` once per Idempotency-Key and saves its result in the same transaction. The
 * same request again gets that result, before `work` can look at revisions or expiry; the
 * same key with another request gets 409. When `work` throws, nothing is saved and the key
 * can be used again. `request` holds everything that identifies the request, the target's
 * id included. The result must not contain reader data. Callers check permissions first.
 */
export async function runCommand<T>(
  prisma: PrismaService,
  m: Membership,
  { operation, key = '', request }: { operation: string; key: string | undefined; request: unknown },
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  if (!KEY.test(key))
    throw apiError(400, 'idempotency_key_required', 'Send an Idempotency-Key header of 1 to 200 characters without spaces');
  const fingerprint = createHash('sha256').update(canonical(request)).digest('hex');
  const id = { publicationId: m.publicationId, actorId: m.userId, operation, key };

  return prisma.$transaction(
    async (tx) => {
      // A duplicate waits here until the first request commits or rolls back.
      const { count } = await tx.automationCommand.createMany({
        data: [{ ...id, fingerprint }],
        skipDuplicates: true,
      });
      const where = { publicationId_actorId_operation_key: id };
      if (!count) {
        const saved = await tx.automationCommand.findUniqueOrThrow({ where });
        if (saved.fingerprint !== fingerprint)
          throw apiError(409, 'idempotency_mismatch', 'This Idempotency-Key was already used for a different request');
        return saved.result as T;
      }
      const result = await work(tx);
      await tx.automationCommand.update({ where, data: { result: result as Prisma.InputJsonValue }, select: { id: true } });
      return result;
    },
    { maxWait: 10_000, timeout: 15_000 },
  );
}
