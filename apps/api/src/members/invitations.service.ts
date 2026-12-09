import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Membership } from '../access/access.decorators.js';
import { randomToken, TokenService } from '../auth/token.service.js';
import { apiError } from '../common/errors.js';
import type { Env } from '../config/env.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { canInviteAs } from './member-rules.js';
import { lockPublication } from './members.service.js';
import type { CreateInvitationInput } from './members.schemas.js';

export const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const INVITATION_SELECT = {
  id: true,
  email: true,
  role: true,
  expiresAt: true,
  createdAt: true,
  invitedBy: { select: { name: true, email: true } },
} satisfies Prisma.InvitationSelect;

type InvitationRow = Prisma.InvitationGetPayload<{
  select: typeof INVITATION_SELECT;
}>;

/** Never includes the token or its hash. */
const view = (i: InvitationRow) => ({
  id: i.id,
  email: i.email,
  role: i.role,
  invitedBy: i.invitedBy ? (i.invitedBy.name ?? i.invitedBy.email) : null,
  expiresAt: i.expiresAt,
  createdAt: i.createdAt,
});

const pending = () => ({
  acceptedAt: null,
  revokedAt: null,
  expiresAt: { gt: new Date() },
});

const invalidInvitation = () =>
  apiError(
    404,
    'invitation_invalid',
    'This invitation is invalid, expired or already used',
  );

@Injectable()
export class InvitationsService {
  private readonly webOrigin: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    config: ConfigService<Env, true>,
  ) {
    this.webOrigin = config.get('WEB_ORIGIN', { infer: true });
  }

  async list(publicationId: string) {
    const rows = await this.prisma.invitation.findMany({
      where: { publicationId, ...pending() },
      select: INVITATION_SELECT,
      orderBy: { createdAt: 'desc' },
    });
    return { items: rows.map(view) };
  }

  /**
   * Creates an invite and returns its link once. Inviting the same email again
   * replaces the earlier pending invite. Until an email provider is wired up,
   * the inviter shares `acceptUrl` themselves.
   */
  async create(actor: Membership, input: CreateInvitationInput) {
    if (!canInviteAs(actor.role, input.role)) {
      throw apiError(
        403,
        'cannot_grant_owner',
        'Only an owner can invite another owner',
      );
    }
    const token = randomToken();
    const invitation = await this.prisma.$transaction(async (tx) => {
      await lockPublication(tx, actor.publicationId);
      const existing = await tx.publicationMember.findFirst({
        where: {
          publicationId: actor.publicationId,
          user: { email: input.email },
        },
        select: { userId: true },
      });
      if (existing)
        throw apiError(
          409,
          'already_member',
          'This person is already a member',
        );

      await tx.invitation.updateMany({
        where: {
          publicationId: actor.publicationId,
          email: input.email,
          ...pending(),
        },
        data: { revokedAt: new Date() },
      });
      return tx.invitation.create({
        data: {
          publicationId: actor.publicationId,
          email: input.email,
          role: input.role,
          tokenHash: this.tokens.hash(token),
          invitedById: actor.userId,
          expiresAt: new Date(Date.now() + INVITATION_TTL_MS),
        },
        select: INVITATION_SELECT,
      });
    });
    return {
      ...view(invitation),
      acceptUrl: `${this.webOrigin}/invitations/${token}`,
    };
  }

  async revoke(actor: Membership, invitationId: string) {
    const invitation = await this.prisma.invitation.findFirst({
      where: {
        id: invitationId,
        publicationId: actor.publicationId,
        ...pending(),
      },
      select: { role: true },
    });
    if (!invitation)
      throw apiError(404, 'invitation_not_found', 'Invitation not found');
    if (!canInviteAs(actor.role, invitation.role)) {
      throw apiError(
        403,
        'cannot_manage_owner',
        'Only an owner can cancel an owner invitation',
      );
    }
    await this.prisma.invitation.update({
      where: { id: invitationId },
      data: { revokedAt: new Date() },
    });
  }

  /**
   * Joins the publication. The token must be pending and the signed-in
   * account's email must match the invited email. Single use: the accept is
   * conditional on the invite still being pending.
   */
  async accept(userId: string, token: string) {
    return this.prisma.$transaction(async (tx) => {
      const invitation = await tx.invitation.findUnique({
        where: { tokenHash: this.tokens.hash(token) },
        select: {
          id: true,
          email: true,
          role: true,
          invitedById: true,
          publicationId: true,
          acceptedAt: true,
          revokedAt: true,
          expiresAt: true,
          publication: { select: { name: true, deletedAt: true } },
        },
      });
      if (
        !invitation ||
        invitation.acceptedAt ||
        invitation.revokedAt ||
        invitation.expiresAt <= new Date() ||
        invitation.publication.deletedAt
      ) {
        throw invalidInvitation();
      }

      const user = await tx.user.findUniqueOrThrow({
        where: { id: userId },
        select: { email: true },
      });
      if (user.email !== invitation.email) {
        throw apiError(
          403,
          'invitation_email_mismatch',
          'This invitation was sent to a different email address. Sign in with that address to accept it.',
        );
      }

      await lockPublication(tx, invitation.publicationId);
      const { count } = await tx.invitation.updateMany({
        where: { id: invitation.id, ...pending() },
        data: { acceptedAt: new Date(), acceptedById: userId },
      });
      if (count !== 1) throw invalidInvitation();

      const existing = await tx.publicationMember.findUnique({
        where: {
          publicationId_userId: {
            publicationId: invitation.publicationId,
            userId,
          },
        },
        select: { status: true },
      });
      // A suspended member can't use an invite to let themselves back in.
      if (existing)
        throw apiError(
          409,
          'already_member',
          'You are already a member of this publication',
        );

      await tx.publicationMember.create({
        data: {
          publicationId: invitation.publicationId,
          userId,
          role: invitation.role,
          invitedById: invitation.invitedById,
        },
      });
      return {
        publicationId: invitation.publicationId,
        publicationName: invitation.publication.name,
        role: invitation.role,
      };
    });
  }
}
