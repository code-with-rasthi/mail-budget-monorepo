import { Injectable } from '@nestjs/common';
import {
  Mailer,
  MailConnectionError,
  MailError,
  MailMessageError,
  MailProviderError,
  type MailSendOptions,
} from '@nestjs/mail';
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

export const TAGS_HEADER = 'X-SES-MESSAGE-TAGS';

/** A message with everything about its reader filled in. */
export type ReaderMessage = Awaited<ReturnType<SubscriberMailer['prepare']>>;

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
    const result = await this.handOver(await this.prepare(email, subscriber), {
      // Repeating an email that may have been taken would reach the reader twice.
      retry: { attempts: 3, retryIf: certainlyNotSent },
      ...options,
    });
    return result.providerMessageId ?? result.messageId;
  }

  /** Only the transport call, for a message that `prepare` made. */
  handOver(
    message: ReaderMessage,
    options: Pick<MailSendOptions, 'retry' | 'signal'>,
  ) {
    return this.mailer.send({ ...message, ...options });
  }

  /**
   * Everything about the message that depends on the reader. With `wholeLinksOnly`, the unsubscribe
   * address is only filled in where it is all of a link, and before the name, which can hold anything.
   * SES repeats the `tag`, `name=value`, in every event of the email.
   */
  async prepare(
    email: SubscriberEmail,
    subscriber: Recipient,
    { wholeLinksOnly = false, tag }: { wholeLinksOnly?: boolean; tag?: string } = {},
  ) {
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
    const address = escapeHtml(page.href);
    return {
      from: email.from,
      ...(email.replyTo ? { replyTo: email.replyTo } : {}),
      to: subscriber.email,
      subject: personalize(email.subject, firstName, false),
      html: wholeLinksOnly
        ? personalize(
            email.html.replaceAll(
              ' href="{{unsubscribe_url}}"',
              ` href="${address}"`,
            ),
            firstName,
            true,
          )
        : personalize(email.html, firstName, true).replaceAll(
            '{{unsubscribe_url}}',
            address,
          ),
      headers: {
        'List-Unsubscribe': `<${oneClick.href}>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        ...(tag && { [TAGS_HEADER]: tag }),
      },
    };
  }
}

/** `{{first_name|friend}}` holds the writer's own word, already escaped, for a missing name. */
export function personalize(
  text: string,
  firstName: string | null,
  html: boolean,
) {
  return text.replace(
    /\{\{first_name(?:\|([^{}]*))?\}\}/g,
    (_match, fallback?: string) =>
      firstName ? (html ? escapeHtml(firstName) : firstName) : fallback || 'there',
  );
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

const NEVER_CONNECTED = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
]);

/**
 * Whether trying again is both useful and safe. A timeout or a dropped connection says
 * nothing about whether SES took the email, so those are not repeated.
 */
export function certainlyNotSent(err: unknown) {
  if (err instanceof MailConnectionError) {
    const cause = err.cause as { code?: string; cause?: { code?: string } };
    const code = cause?.cause?.code ?? cause?.code;
    return !err.permanent && !!code && NEVER_CONNECTED.has(code);
  }
  if (err instanceof MailProviderError) return !err.permanent; // throttled, or a 5xx
  return !(err instanceof MailError); // e.g. AWS credentials that couldn't be loaded
}

/** No answer either way: the provider may have taken the email, so it must not be sent again. */
export function maybeSent(err: unknown) {
  return (
    err instanceof MailError &&
    !(err instanceof MailProviderError) &&
    !(err instanceof MailMessageError) &&
    !certainlyNotSent(err)
  );
}
