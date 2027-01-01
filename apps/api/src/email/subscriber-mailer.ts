import { Injectable } from '@nestjs/common';
import {
  Mailer,
  MailError,
  MailProviderError,
  type MailSendOptions,
} from '@nestjs/mail';
import { sendFailure } from '../automations/automation-send-errors.js';
import { UnsubscribeTokens } from '../subscribers/unsubscribe-tokens.js';
import { EmailConfig } from './email.config.js';
import { SendPacer } from './send-pacer.js';

const MAX_ATTEMPTS = 3;
/** Before the second attempt; twice as long before the third. */
const RETRY_DELAY_MS = 1000;
/** The longest wait that SES can ask for with `Retry-After`. */
const MAX_RETRY_DELAY_MS = 30_000;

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
    private readonly pacer: SendPacer,
  ) {}

  /**
   * The provider's message id, which delivery events refer to. Throws when refused. The caller
   * takes the turn for the first attempt; every attempt after that takes its own.
   */
  async send(
    email: SubscriberEmail,
    subscriber: Recipient,
    options: { retry?: false } = {},
  ): Promise<string> {
    const message = await this.prepare(email, subscriber);
    const attempts = options.retry === false ? 1 : MAX_ATTEMPTS;
    for (let attempt = 1; ; attempt += 1) {
      try {
        const result = await this.handOver(message, { retry: false });
        return result.providerMessageId ?? result.messageId;
      } catch (err) {
        // Repeating an email that may have been taken would reach the reader twice.
        if (attempt >= attempts || !certainlyNotSent(err)) throw err;
        const delay = retryDelay(err, attempt);
        await new Promise((resolve) => setTimeout(resolve, delay));
        await this.pacer.turn();
      }
    }
  }

  /** Only the transport call, for a message that `prepare` made. */
  handOver(
    message: ReaderMessage,
    options: Pick<MailSendOptions, 'retry' | 'signal' | 'idempotencyKey'>,
  ) {
    return this.mailer.send({ ...message, ...options });
  }

  /**
   * Everything about the message that depends on the reader. With `wholeLinksOnly`, the unsubscribe
   * address is only filled in where it is all of a link, and before the name, which can hold anything.
   * SES then doesn't track that link (`ses:no-track`).
   */
  async prepare(
    email: SubscriberEmail,
    subscriber: Recipient,
    { wholeLinksOnly = false }: { wholeLinksOnly?: boolean } = {},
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
              ` ses:no-track href="${address}"`,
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

function retryDelay(err: unknown, attempt: number) {
  const asked = err instanceof MailProviderError ? (err.retryAfterMs ?? 0) : 0;
  return Math.min(
    MAX_RETRY_DELAY_MS,
    Math.max(asked, RETRY_DELAY_MS * 2 ** (attempt - 1)),
  );
}

/**
 * Whether trying again is both useful and safe: the same rule as for automation emails. A timeout,
 * a dropped connection or a 5xx says nothing about whether SES took the email, so those are not
 * repeated. Errors that aren't a MailError come from before the request, such as AWS credentials that
 * couldn't be loaded: the transport makes a MailError of everything after that.
 */
export function certainlyNotSent(err: unknown) {
  return !(err instanceof MailError) || sendFailure(err).kind === 'retry';
}

/** No clear answer: the provider may have taken the email, so it must not be sent again. */
export function maybeSent(err: unknown) {
  return err instanceof MailError && sendFailure(err).kind === 'unknown';
}

/** What is saved with an email that won't be tried again. */
export function finalErrorMessage(err: unknown) {
  const message = mailErrorMessage(err);
  return maybeSent(err)
    ? `It may have been sent. Not sent again, to avoid a second email. ${message}`
    : message;
}
