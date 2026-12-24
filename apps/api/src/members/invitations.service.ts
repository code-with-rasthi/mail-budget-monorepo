import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Membership } from '../access/access.decorators.js';
import {
  randomToken,
  TokenService,
  type AuthUser,
} from '../auth/token.service.js';
import { apiError } from '../common/errors.js';
import type { Env } from '../config/env.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { InvitationMailer } from './invitation-mailer.js';
import { canInviteAs } from './member-rules.js';
import { lockPublication } from './members.service.js';
import type {
  AcceptInvitationInput,
  CreateInvitationInput,
} from './members.schemas.js';

export const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const VERIFICATION_TTL_MS = 15 * 60 * 1000;
const VERIFICATION_RESEND_MS = 60_000;
const CLEAR_VERIFICATION = {
  verificationTokenHash: null,
  verificationSessionId: null,
  verificationExpiresAt: null,
};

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
    private readonly mailer: InvitationMailer,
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
    return {
      items: rows.map(view),
      emailDeliveryAvailable: this.mailer.available,
    };
  }

  /** Returns the link once. Inviting the same address replaces any pending link. */
  async create(actor: Membership, input: CreateInvitationInput) {
    if (!canInviteAs(actor.role, input.role)) {
      throw apiError(
        403,
        'cannot_grant_owner',
        'Only an owner can invite another owner',
      );
    }
    if (input.sendEmail && !this.mailer.available)
      throw apiError(
        503,
        'invitation_email_unavailable',
        'Invitation email is unavailable. Create a link to share instead.',
      );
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

      const matching = {
        publicationId: actor.publicationId,
        email: input.email,
        ...pending(),
      };
      if (!canInviteAs(actor.role, 'OWNER')) {
        const ownerInvitation = await tx.invitation.findFirst({
          where: { ...matching, role: 'OWNER' },
          select: { id: true },
        });
        if (ownerInvitation)
          throw apiError(403, 'cannot_manage_owner', 'Only an owner can replace an owner invitation');
      }
      await tx.invitation.updateMany({
        where: matching,
        data: { revokedAt: new Date(), ...CLEAR_VERIFICATION },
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
    const acceptUrl = this.acceptUrl(token).href;
    let emailSent = false;
    if (input.sendEmail) {
      try {
        await this.mailer.send(
          invitation.email,
          'Mail Budget team invitation',
          `You have been invited to join a publication as ${invitation.role.toLowerCase()}. Open this link within seven days:\n\n${acceptUrl}`,
        );
        emailSent = true;
      } catch {
        // The invitation still works. The inviter can share the returned link.
      }
    }
    return { ...view(invitation), acceptUrl, emailSent };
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
    const { count } = await this.prisma.invitation.updateMany({
      where: { id: invitationId, ...pending() },
      data: { revokedAt: new Date(), ...CLEAR_VERIFICATION },
    });
    if (count !== 1)
      throw apiError(404, 'invitation_not_found', 'Invitation not found');
  }

  /** Sends proof of mailbox control to the address on the invitation. */
  async sendVerification(actor: AuthUser, token: string) {
    const invitation = await this.pendingInvite(this.prisma, token);
    const user = await this.matchingUser(this.prisma, actor, invitation.email);
    if (user.emailVerifiedAt) return { alreadyVerified: true };
    if (!this.mailer.available)
      throw apiError(
        503,
        'invitation_email_unavailable',
        'Email verification is unavailable. Use a verified Google account with the invited address or contact the inviter.',
      );

    const now = Date.now();
    const verificationToken = randomToken();
    const verificationTokenHash = this.tokens.hash(verificationToken);
    const { count } = await this.prisma.invitation.updateMany({
      where: {
        id: invitation.id,
        ...pending(),
        OR: [
          { verificationExpiresAt: null },
          {
            verificationExpiresAt: {
              lte: new Date(now + VERIFICATION_TTL_MS - VERIFICATION_RESEND_MS),
            },
          },
        ],
      },
      data: {
        verificationTokenHash,
        verificationSessionId: actor.sessionId,
        verificationExpiresAt: new Date(now + VERIFICATION_TTL_MS),
      },
    });
    if (count !== 1) {
      await this.pendingInvite(this.prisma, token);
      throw apiError(
        429,
        'invitation_verification_wait',
        'Wait one minute before requesting another verification email.',
      );
    }

    const link = this.acceptUrl(token);
    // A fragment keeps the verification secret out of web server request URLs.
    link.hash = new URLSearchParams({ verify: verificationToken }).toString();
    try {
      await this.mailer.send(
        invitation.email,
        'Verify your email for Mail Budget',
        `Open this link in the same browser where you requested it. It expires in 15 minutes:\n\n${link.href}\n\nIf you did not request this email, you can ignore it.`,
      );
    } catch (error) {
      await this.prisma.invitation.updateMany({
        where: { id: invitation.id, verificationTokenHash },
        data: CLEAR_VERIFICATION,
      });
      throw error;
    }
    return { alreadyVerified: false };
  }

  /** Consumes the invitation and creates membership in one transaction. */
  async accept(
    actor: AuthUser,
    { token, verificationToken }: AcceptInvitationInput,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const { publicationId } = await this.pendingInvite(tx, token);
      await lockPublication(tx, publicationId);
      const invitation = await this.pendingInvite(tx, token);
      const userId = actor.id;
      const user = await this.matchingUser(tx, actor, invitation.email);
      if (!user.emailVerifiedAt && !verificationToken)
        throw apiError(
          403,
          'invitation_email_verification_required',
          'Verify ownership of your email address to accept this invitation.',
        );

      const now = new Date();
      const { count } = await tx.invitation.updateMany({
        where: {
          id: invitation.id,
          ...pending(),
          ...(!user.emailVerifiedAt &&
            verificationToken && {
              verificationTokenHash: this.tokens.hash(verificationToken),
              verificationSessionId: actor.sessionId,
              verificationExpiresAt: { gt: now },
            }),
        },
        data: { acceptedAt: now, acceptedById: userId, ...CLEAR_VERIFICATION },
      });
      if (count !== 1) {
        await this.pendingInvite(tx, token);
        throw apiError(
          403,
          'invitation_verification_invalid',
          'This verification link has expired or belongs to a different browser session. Request a new email.',
        );
      }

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
      if (!user.emailVerifiedAt) {
        await tx.user.updateMany({
          where: { id: userId, emailVerifiedAt: null },
          data: { emailVerifiedAt: now },
        });
      }
      if (invitation.role === 'WRITER') {
        await tx.authorProfile.upsert({
          where: { publicationId_userId: { publicationId, userId } },
          update: {},
          create: {
            publicationId,
            userId,
            displayName: user.name?.trim() || 'Writer',
            createdById: userId,
            updatedById: userId,
          },
        });
      }
      return {
        publicationId: invitation.publicationId,
        publicationName: invitation.publication.name,
        role: invitation.role,
      };
    });
  }

  private acceptUrl(token: string) {
    return new URL(`/invitations/${encodeURIComponent(token)}`, this.webOrigin);
  }

  private async pendingInvite(db: Prisma.TransactionClient, token: string) {
    const invitation = await db.invitation.findFirst({
      where: {
        tokenHash: this.tokens.hash(token),
        ...pending(),
        publication: { deletedAt: null },
      },
      select: {
        id: true,
        email: true,
        role: true,
        invitedById: true,
        publicationId: true,
        publication: { select: { name: true } },
      },
    });
    if (!invitation) throw invalidInvitation();
    return invitation;
  }

  private async matchingUser(
    db: Prisma.TransactionClient,
    actor: AuthUser,
    email: string,
  ) {
    const user = await db.user.findFirst({
      where: {
        id: actor.id,
        sessions: {
          some: {
            id: actor.sessionId,
            revokedAt: null,
            expiresAt: { gt: new Date() },
          },
        },
      },
      select: { email: true, emailVerifiedAt: true, name: true },
    });
    if (!user)
      throw apiError(401, 'unauthorized', 'Sign in to accept the invitation.');
    if (user.email !== email)
      throw apiError(
        403,
        'invitation_email_mismatch',
        'Sign in with the email address the invitation was sent to.',
      );
    return user;
  }
}
