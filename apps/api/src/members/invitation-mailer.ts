import { Injectable, Logger } from '@nestjs/common';
import { Mailer } from '@nestjs/mail';
import { apiError } from '../common/errors.js';
import { EmailConfig } from '../email/email.config.js';

/**
 * Team invitations and mailbox verification, sent like newsletters (SES in production)
 * but from the platform's root domain, so newsletter complaints can't hurt them.
 * Text only: SES rewrites links in HTML for click tracking, and these links are secrets.
 */
@Injectable()
export class InvitationMailer {
  private readonly logger = new Logger(InvitationMailer.name);

  constructor(
    private readonly mailer: Mailer,
    private readonly config: EmailConfig,
  ) {}

  get available(): boolean {
    return this.config.mode !== 'off';
  }

  async send(to: string, subject: string, text: string): Promise<void> {
    if (!this.available)
      throw apiError(
        503,
        'invitation_email_unavailable',
        'Invitation email is unavailable. You can use a verified Google account with the invited address.',
      );
    try {
      await this.mailer.send({
        from: {
          name: 'Mail Budget',
          address: `no-reply@${this.config.platformDomain}`,
        },
        to,
        subject,
        text,
      });
    } catch (err) {
      this.logger.warn(`Invitation email failed: ${String(err)}`);
      throw apiError(
        502,
        'invitation_email_failed',
        'The email could not be sent. Please try again.',
      );
    }
  }
}
