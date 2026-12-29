import type { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SegmentMembershipService } from './segment-membership.service.js';
import { errorCode } from './segment-refresh.service.js';

// Never calculated, no members and no history: there is no frozen list to lose.
const UNINITIALIZED = {
  type: 'STATIC',
  systemKey: null,
  calculatedAt: null,
  publication: { deletedAt: null },
  members: { none: {} },
  changes: { none: {} },
} satisfies Prisma.SegmentWhereInput;

/**
 * Static segments saved before membership was stored have rules but no snapshot.
 * This freezes the subscribers who match now, which can differ from those who
 * matched when the segment was created. Without `apply` it only lists them.
 */
export async function initializeStaticSegments(
  db: PrismaService,
  membership: SegmentMembershipService,
  apply: boolean,
  log: (line: string) => void,
) {
  const segments = await db.segment.findMany({
    where: UNINITIALIZED,
    select: { id: true, publicationId: true },
    orderBy: { id: 'asc' },
  });
  let failed = 0;
  for (const { id, publicationId } of segments) {
    if (!apply) {
      log(`${id} would be initialized`);
      continue;
    }
    try {
      const members = await membership.transaction(async (tx) => {
        const locked = await membership.lock(tx, publicationId, id);
        // Someone may have edited or filled it since it was listed.
        const eligible =
          locked &&
          (await tx.segment.count({
            where: { ...UNINITIALIZED, publicationId, id },
          }));
        if (!eligible) return null;
        const { segment } = await membership.calculate(tx, locked, {
          emitSignals: false,
        });
        return segment._count.members;
      });
      log(
        members === null
          ? `${id} skipped: no longer uninitialized`
          : `${id} initialized with ${members} members`,
      );
    } catch (error) {
      failed++;
      log(`${id} failed: ${errorCode(error)}`);
    }
  }
  return { found: segments.length, failed };
}
