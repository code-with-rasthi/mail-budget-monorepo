import { Injectable, Logger } from '@nestjs/common';
import { Mailer } from '@nestjs/mail';
import { apiError } from '../common/errors.js';
import { EmailConfig } from '../email/email.config.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { ResetPasswordInput } from './auth.schemas.js';
import { hashPassword } from './password.js';
import { randomToken, TokenService } from './token.service.js';

export const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000; // 1 hour
/** Repeat requests inside this window send nothing, so nobody can flood an inbox. */
export const PASSWORD_RESET_RESEND_MS = 60_000;

const invalidLink = () =>
  apiError(
    400,
    'password_reset_invalid',
    'This link has expired or was already used.',
  );

/** Lets the owner of an inbox set a new password, including on a Google-only account. */
@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger(PasswordResetService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly mailer: Mailer,
    private readonly config: EmailConfig,
  ) {}

  /**
   * Starts a reset and returns at once. The account lookup and the email happen
   * in the background, so neither the answer nor its timing shows whether the
   * account exists. Failures are only logged for the same reason.
   */
  request(email: string): void {
    if (this.config.mode === 'off')
      throw apiError(
        503,
        'password_reset_unavailable',
        'Password reset email is unavailable right now. Please try again later.',
      );
    void this.sendLink(email).catch((err: unknown) => {
      // The name only: an error message could quote the email and its link.
      this.logger.error(
        `Password reset email failed: ${err instanceof Error ? err.name : 'unknown error'}`,
      );
    });
  }

  private async sendLink(email: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });
    if (!user) return;

    const token = randomToken();
    const tokenHash = this.tokens.hash(token);
    if (!(await this.replaceToken(user.id, tokenHash))) return;

    // Kept in the fragment, which browsers never send to servers or in referrers.
    const link = new URL('/reset-password', this.config.webOrigin);
    link.hash = new URLSearchParams({ token }).toString();
    try {
      await this.mailer.send({
        from: {
          name: 'Publinn',
          address: `no-reply@${this.config.platformDomain}`,
        },
        to: email,
        subject: 'Reset your Publinn password',
        // Text only: SES rewrites links in HTML for click tracking, and this link is a secret.
        text: `Open this link to set a new password. It works once and expires in 1 hour:\n\n${link.href}\n\nIf you did not ask for this, you can ignore this email. Your password stays the same.`,
      });
    } catch (err) {
      // Nobody has this link, so don't make them wait to ask for another.
      await this.prisma.passwordReset.deleteMany({ where: { tokenHash } });
      throw err;
    }
  }

  /** One row per user, so a new link replaces the old one. False if one was just requested. */
  private async replaceToken(
    userId: string,
    tokenHash: string,
  ): Promise<boolean> {
    const now = Date.now();
    const data = {
      tokenHash,
      requestedAt: new Date(now),
      expiresAt: new Date(now + PASSWORD_RESET_TTL_MS),
    };
    const { count: replaced } = await this.prisma.passwordReset.updateMany({
      where: {
        userId,
        requestedAt: { lte: new Date(now - PASSWORD_RESET_RESEND_MS) },
      },
      data,
    });
    if (replaced === 1) return true;
    const { count: created } = await this.prisma.passwordReset.createMany({
      data: { userId, ...data },
      skipDuplicates: true,
    });
    return created === 1;
  }

  /** Sets the new password, uses up the link and signs out every device. */
  async reset({ token, password }: ResetPasswordInput): Promise<void> {
    const tokenHash = this.tokens.hash(token);
    const valid = () => ({ tokenHash, expiresAt: { gt: new Date() } });
    // Checked before the slow password hash, so junk tokens stay cheap.
    const reset = await this.prisma.passwordReset.findFirst({
      where: valid(),
      select: { userId: true },
    });
    if (!reset) throw invalidLink();
    const passwordHash = await hashPassword(password);

    await this.prisma.$transaction(async (tx) => {
      // Only one request can delete the row, so the link works once.
      const { count } = await tx.passwordReset.deleteMany({ where: valid() });
      if (count !== 1) throw invalidLink();
      const now = new Date();
      await tx.user.update({
        where: { id: reset.userId },
        data: { passwordHash },
      });
      // Opening the link proved they own the inbox.
      await tx.user.updateMany({
        where: { id: reset.userId, emailVerifiedAt: null },
        data: { emailVerifiedAt: now },
      });
      await tx.session.updateMany({
        where: { userId: reset.userId, revokedAt: null },
        data: { revokedAt: now },
      });
    });
  }
}
