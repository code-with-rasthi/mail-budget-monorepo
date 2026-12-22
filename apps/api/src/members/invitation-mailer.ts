import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { apiError } from '../common/errors.js';
import type { Env } from '../config/env.js';

@Injectable()
export class InvitationMailer {
  constructor(private readonly config: ConfigService<Env, true>) {}

  get available(): boolean {
    return Boolean(
      this.config.get('RESEND_API_KEY', { infer: true }) &&
      this.config.get('INVITATION_EMAIL_FROM', { infer: true }),
    );
  }

  async send(to: string, subject: string, text: string): Promise<void> {
    const key = this.config.get('RESEND_API_KEY', { infer: true });
    const from = this.config.get('INVITATION_EMAIL_FROM', { infer: true });
    if (!key || !from)
      throw apiError(
        503,
        'invitation_email_unavailable',
        'Invitation email is unavailable. You can use a verified Google account with the invited address.',
      );

    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ from, to: [to], subject, text }),
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null);
    if (!response?.ok)
      throw apiError(
        502,
        'invitation_email_failed',
        'The email could not be sent. Please try again.',
      );
  }
}
