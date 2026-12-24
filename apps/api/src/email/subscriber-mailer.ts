import { Injectable } from '@nestjs/common';
import { Mailer, MailError } from '@nestjs/mail';
import { UnsubscribeTokens } from '../subscribers/unsubscribe-tokens.js';
import { EmailConfig } from './email.config.js';

/** An email rendered with `{{first_name}}` and `{{unsubscribe_url}}` left in place. */
export interface SubscriberEmail {
  publicationId: string;
  from: { name: string; address: string };
  replyTo: string | null;
  subject: string;
  html: string;
}

export interface Recipient {
  id: string;
  email: string;
  name: string | null;
  subscribedAt: Date;
}

/**
 * Sends one email to one subscriber, newsletter or welcome email alike: their first name
 * filled in, their own unsubscribe link, and the one-click List-Unsubscribe headers.
 */
@Injectable()
export class SubscriberMailer {
  constructor(
    private readonly mailer: Mailer,
    private readonly config: EmailConfig,
    private readonly tokens: UnsubscribeTokens,
  ) {}

  /** The provider's message id, which delivery events refer to. Throws when refused. */
  async send(
    email: SubscriberEmail,
    subscriber: Recipient,
    options: { retry?: false } = {},
  ): Promise<string> {
    const token = await this.tokens.sign({
      subscriberId: subscriber.id,
      publicationId: email.publicationId,
      subscribedAt: subscriber.subscribedAt,
    });
    const page = new URL('/unsubscribe', this.config.webOrigin);
    page.searchParams.set('token', token);
    const oneClick = new URL(
      '/v1/public/unsubscribe/one-click',
      this.config.apiUrl,
    );
    oneClick.searchParams.set('token', token);
    const firstName = subscriber.name?.trim().split(/\s+/)[0] ?? null;
    const result = await this.mailer.send({
      from: email.from,
      ...(email.replyTo ? { replyTo: email.replyTo } : {}),
      to: subscriber.email,
      subject: personalize(email.subject, firstName, false),
      html: personalize(email.html, firstName, true).replaceAll(
        '{{unsubscribe_url}}',
        escapeHtml(page.href),
      ),
      headers: {
        'List-Unsubscribe': `<${oneClick.href}>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
      ...options,
    });
    return result.providerMessageId ?? result.messageId;
  }
}

export function personalize(
  text: string,
  firstName: string | null,
  html: boolean,
) {
  const name = firstName || 'there';
  return text.replaceAll('{{first_name}}', html ? escapeHtml(name) : name);
}

export function escapeHtml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function mailErrorMessage(err: unknown) {
  if (err instanceof MailError) return err.message;
  return err instanceof Error ? err.message : String(err);
}
