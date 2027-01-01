import { Injectable } from '@nestjs/common';
import type { Membership } from '../access/access.decorators.js';
import { hasPermission } from '../access/permissions.js';
import { apiError } from '../common/errors.js';
import { decodeCursor, toPage, type PageQuery } from '../common/pagination.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { checkMemberChange, type MemberChange } from './member-rules.js';
import type { UpdateMemberInput } from './members.schemas.js';

type Tx = Prisma.TransactionClient;

const MEMBER_SELECT = {
  userId: true,
  role: true,
  status: true,
  createdAt: true,
  user: { select: { name: true, email: true, avatarUrl: true } },
} satisfies Prisma.PublicationMemberSelect;

type MemberRow = Prisma.PublicationMemberGetPayload<{
  select: typeof MEMBER_SELECT;
}>;

const view = (m: MemberRow) => ({
  userId: m.userId,
  name: m.user.name,
  email: m.user.email,
  avatarUrl: m.user.avatarUrl,
  role: m.role,
  status: m.status,
  joinedAt: m.createdAt,
});

/**
 * Serializes membership changes per publication, so two changes at the same
 * moment can't leave it without an owner or with a new second one. NO KEY: plain
 * FOR UPDATE would also wait for every transaction that inserted a row in the
 * publication, such as a long segment calculation.
 */
export async function lockPublication(tx: Tx, publicationId: string) {
  await tx.$queryRaw`SELECT id FROM publications WHERE id = ${publicationId}::uuid FOR NO KEY UPDATE`;
}

/**
 * The caller's role once the publication is locked: another change may have
 * demoted or removed them after the request was let in.
 */
export async function lockedActor(tx: Tx, { publicationId, userId }: Membership) {
  await lockPublication(tx, publicationId);
  const row = await tx.publicationMember.findUnique({
    where: { publicationId_userId: { publicationId, userId } },
    select: { role: true, status: true },
  });
  if (row?.status !== 'ACTIVE')
    throw apiError(403, 'forbidden', 'You no longer have access to this team.');
  return { userId, role: row.role };
}

@Injectable()
export class MembersService {
  constructor(private readonly prisma: PrismaService) {}

  async list(publicationId: string, page: PageQuery) {
    const after = page.cursor
      ? decodeCursor(page.cursor, ['createdAt', 'userId'] as const)
      : null;
    const rows = await this.prisma.publicationMember.findMany({
      where: {
        publicationId,
        ...(after && {
          OR: [
            { createdAt: { gt: new Date(after.createdAt) } },
            {
              createdAt: new Date(after.createdAt),
              userId: { gt: after.userId },
            },
          ],
        }),
      },
      select: MEMBER_SELECT,
      orderBy: [{ createdAt: 'asc' }, { userId: 'asc' }],
      take: page.limit + 1,
    });
    return toPage(
      rows,
      page.limit,
      (r) => ({ createdAt: r.createdAt.toISOString(), userId: r.userId }),
      view,
    );
  }

  async update(
    actor: Membership,
    targetUserId: string,
    input: UpdateMemberInput,
  ) {
    const changes: MemberChange[] = [
      ...(input.role ? [{ kind: 'role' as const, to: input.role }] : []),
      ...(input.status ? [{ kind: 'status' as const, to: input.status }] : []),
    ];
    return this.prisma.$transaction(async (tx) => {
      await this.checkAll(tx, actor, targetUserId, changes);
      const updated = await tx.publicationMember.update({
        where: {
          publicationId_userId: {
            publicationId: actor.publicationId,
            userId: targetUserId,
          },
        },
        data: input,
        select: MEMBER_SELECT,
      });
      return view(updated);
    });
  }

  /** Removes a member, or lets the caller leave. Their author profile stays for existing bylines. */
  async remove(actor: Membership, targetUserId: string) {
    await this.prisma.$transaction(async (tx) => {
      await this.checkAll(tx, actor, targetUserId, [{ kind: 'remove' }]);
      await tx.publicationMember.delete({
        where: {
          publicationId_userId: {
            publicationId: actor.publicationId,
            userId: targetUserId,
          },
        },
      });
    });
  }

  /**
   * Makes an active team member the owner and the caller an admin. Both change
   * together, and concurrent transfers wait for each other: the second one finds
   * its caller is no longer the owner.
   */
  async transferOwnership(actor: Membership, targetUserId: string) {
    const { publicationId } = actor;
    const key = (userId: string) => ({
      publicationId_userId: { publicationId, userId },
    });
    return this.prisma.$transaction(async (tx) => {
      const current = await lockedActor(tx, actor);
      if (!hasPermission(current.role, 'publication.transfer'))
        throw apiError(403, 'forbidden', 'Only the Owner can transfer ownership');
      const target = await tx.publicationMember.findUnique({
        where: key(targetUserId),
        select: { role: true, status: true },
      });
      if (!target) throw apiError(404, 'member_not_found', 'Member not found');
      if (target.role === 'OWNER')
        throw apiError(409, 'already_owner', 'This person is already an Owner');
      if (target.status !== 'ACTIVE')
        throw apiError(
          409,
          'member_not_active',
          'Reactivate this person before you transfer ownership to them',
        );
      const owner = await tx.publicationMember.update({
        where: key(targetUserId),
        data: { role: 'OWNER' },
        select: MEMBER_SELECT,
      });
      const previousOwner = await tx.publicationMember.update({
        where: key(actor.userId),
        data: { role: 'ADMIN' },
        select: MEMBER_SELECT,
      });
      // Payments would now go to the new owner's Stripe account, so they decide what is live.
      await tx.paidPlan.updateMany({
        where: { publicationId, status: 'LIVE' },
        data: { status: 'DRAFT' },
      });
      return { owner: view(owner), previousOwner: view(previousOwner) };
    });
  }

  private async checkAll(
    tx: Tx,
    actor: Membership,
    targetUserId: string,
    changes: MemberChange[],
  ) {
    const current = await lockedActor(tx, actor);
    const isSelfLeave =
      current.userId === targetUserId.toLowerCase() &&
      changes.length > 0 &&
      changes.every((change) => change.kind === 'remove');
    if (!isSelfLeave && !hasPermission(current.role, 'members.manage')) {
      throw apiError(
        403,
        'forbidden',
        'Only the Owner and Admins can manage the team',
      );
    }
    const target = await tx.publicationMember.findUnique({
      where: {
        publicationId_userId: {
          publicationId: actor.publicationId,
          userId: targetUserId,
        },
      },
      select: { userId: true, role: true, status: true },
    });
    if (!target) throw apiError(404, 'member_not_found', 'Member not found');
    const activeOwners = await tx.publicationMember.count({
      where: {
        publicationId: actor.publicationId,
        role: 'OWNER',
        status: 'ACTIVE',
      },
    });
    for (const change of changes) {
      const error = checkMemberChange(current, target, change, activeOwners);
      if (error) throw apiError(error.status, error.code, error.message);
    }
  }
}
