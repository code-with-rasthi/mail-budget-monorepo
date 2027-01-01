import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import {
  DeleteMessageBatchCommand,
  type Message,
  ReceiveMessageCommand,
  SQSClient,
} from '@aws-sdk/client-sqs';
import { z } from 'zod';
import { recordEngagement } from '../automations/automation-engagement-triggers.js';
import { counts, DELIVERY_TAG, FORM_PROOF_TAG, recordFeedback } from '../automations/automation-feedback.js';
import { endRunsWithoutConsent } from '../automations/automation-reconciliation.js';
import { errorName } from '../automations/automation-send-errors.js';
import type { EmailEventType, Prisma } from '../generated/prisma/client.js';
import { isMissingTable } from '../prisma/missing-table.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { noteQueueRead } from './email-event-reading.js';
import { EmailConfig } from './email.config.js';

/** The parts of an SES event (configuration set -> SNS -> SQS, raw delivery) we read. */
export interface SesEvent {
  eventType?: string;
  mail?: {
    messageId?: string;
    timestamp?: string;
    tags?: Record<string, string[]>;
  };
  delivery?: { timestamp?: string };
  open?: { timestamp?: string; isBotEvent?: string };
  complaint?: { timestamp?: string };
  bounce?: { bounceType?: string; timestamp?: string };
  click?: { link?: string; timestamp?: string; isBotEvent?: string };
}

const providerTimestamp = z.iso.datetime({ offset: true });
function eventTime(value: unknown, receivedAt: Date) {
  const parsed = providerTimestamp.safeParse(value);
  if (!parsed.success || parsed.data.startsWith('0000-')) return receivedAt;
  const occurred = new Date(parsed.data);
  return occurred <= receivedAt ? occurred : receivedAt;
}

/** How long SQS keeps retrying an event that failed: five times, a minute apart. */
const RETRIES_MS = 5 * 60_000;

/** Emails whose events are recorded at the same time. Leaves database connections for requests. */
const EMAILS_AT_ONCE = 5;

export const MAX_TRACKED_LINK_LENGTH = 2000;

export function eligibleLink(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const link = value.trim();
  if (!/^https?:\/\/[^/\s]+/i.test(link) || !URL.canParse(link)) return null;
  const { pathname } = new URL(link);
  if (/^\/(v1\/public\/)?unsubscribe(\/|$)/i.test(pathname)) return null;
  return link.slice(0, MAX_TRACKED_LINK_LENGTH);
}

/**
 * Reads SES delivery, open, click, bounce and complaint events from the queue and
 * records them against the newsletter send and subscriber, matched by SES message id.
 * A hard bounce or a spam complaint stops all further email to that subscriber, also
 * when it comes from their welcome email or the one that asks them to confirm a form;
 * nothing else is kept for those.
 * Events of automation emails go to their own delivery (see automation-feedback.ts).
 * The same goes for addresses that receive a publication's form answers.
 * Events for other email (sign-in links, test emails) have no delivery row and are dropped.
 */
@Injectable()
export class EmailEventsService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(EmailEventsService.name);
  private readonly stop = new AbortController();
  private loop: Promise<void> | null = null;
  private notedAt = 0;
  private failedAt = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: EmailConfig,
  ) {}

  onApplicationBootstrap() {
    const url = this.config.eventsQueueUrl;
    if (url)
      this.loop = this.poll(
        url,
        new SQSClient({ region: this.config.region! }),
      );
  }

  async onApplicationShutdown() {
    this.stop.abort();
    await this.loop?.catch(() => {});
  }

  private async poll(queueUrl: string, sqs: SQSClient) {
    while (!this.stop.signal.aborted) {
      try {
        const { Messages = [] } = await sqs.send(
          new ReceiveMessageCommand({
            QueueUrl: queueUrl,
            MaxNumberOfMessages: 10,
            WaitTimeSeconds: 20,
          }),
          { abortSignal: this.stop.signal },
        );
        if (!Messages.length) await this.noteEmptyQueue(new Date());
        const recorded = await this.recordAll(Messages);
        if (!recorded.length) continue;
        const { Failed = [] } = await sqs.send(
          new DeleteMessageBatchCommand({
            QueueUrl: queueUrl,
            Entries: recorded.map(({ ReceiptHandle }, i) => ({ Id: `${i}`, ReceiptHandle })),
          }),
        );
        // SQS delivers these again, which is safe.
        if (Failed.length)
          this.logger.warn(`Couldn't delete ${Failed.length} recorded email events: ${Failed.map(({ Code }) => Code).join(', ')}`);
      } catch (err) {
        if (this.stop.signal.aborted) return;
        this.logger.warn(`Reading email events failed: ${errorName(err)}`);
        await new Promise((r) => setTimeout(r, 10_000));
      }
    }
  }

  /** At most once a minute, and not while the queue is only empty because an event waits to be retried. */
  private async noteEmptyQueue(now: Date) {
    if (now.getTime() - this.notedAt < 60_000 || now.getTime() - this.failedAt < RETRIES_MS) return;
    await noteQueueRead(this.prisma, now);
    this.notedAt = now.getTime();
  }

  /**
   * Records a batch and returns the messages that can be deleted. Events of one email stay in
   * order, as the first bounce or complaint decides the subscriber's status.
   */
  private async recordAll(messages: Message[]) {
    const recorded: Message[] = [];
    const emails = new Map<string | undefined, (() => Promise<void>)[]>();
    // Not returned: SQS retries it, then moves it to the dead-letter queue.
    // Its message can quote the event.
    const failed = (err: unknown) => {
      this.failedAt = Date.now();
      this.logger.warn(`Couldn't record an email event: ${errorName(err)}`);
    };
    for (const message of messages) {
      try {
        const event = JSON.parse(message.Body ?? '{}') as SesEvent;
        const id = event.mail?.messageId;
        const record = () => this.record(event).then(() => void recorded.push(message), failed);
        emails.set(id, [...(emails.get(id) ?? []), record]);
      } catch (err) {
        failed(err);
      }
    }
    const waiting = emails.values(); // shared: each worker takes the next email
    await Promise.all(
      Array.from({ length: EMAILS_AT_ONCE }, async () => {
        for (const records of waiting) for (const record of records) await record();
      }),
    );
    return recorded;
  }

  /** Applies one SES event. Safe to repeat: SQS may deliver a message twice. */
  async record(event: SesEvent, now = new Date()) {
    const messageId = event.mail?.messageId;
    if (!messageId) return;
    const delivery = await this.prisma.emailDelivery.findUnique({
      where: { messageId },
      select: {
        sendId: true,
        subscriberId: true,
        sentAt: true,
        send: {
          select: {
            publicationId: true,
            trackOpens: true,
            trackClicks: true,
            publication: {
              select: {
                emailSettings: {
                  select: { trackOpens: true, trackClicks: true },
                },
              },
            },
          },
        },
      },
    });
    if (!delivery) {
      if (!(await this.recordAutomation(event, messageId, now)))
        await this.recordWelcome(event, messageId, now);
      return;
    }
    // Respect a current opt-out as well as a send originally prepared without tracking.
    const tracking = delivery.send.publication.emailSettings;
    if (
      event.eventType === 'Open' &&
      (delivery.send.trackOpens === false || tracking?.trackOpens === false)
    )
      return;
    if (
      event.eventType === 'Click' &&
      (delivery.send.trackClicks === false || tracking?.trackClicks === false)
    )
      return;
    const { sendId, subscriberId } = delivery;
    const { type, url, occurredAt } = observed(event, now);
    if (!type) return;
    const counter = COUNTERS[type];
    const subscriberStatus = suppression(event);
    const engaged = delivery.sentAt !== null && !byBot(event) && (type === 'OPENED' || type === 'CLICKED');
    await this.prisma.$transaction(async (tx) => {
      // Lock the subscriber before the delivery (matching bulk delete) so a
      // concurrent delete waits instead of deadlocking with the event insert.
      // Engagement writes also take turns with consent cleanup and paid-tier changes.
      const [subscriber] = subscriberStatus || engaged
        ? await tx.$queryRaw<{ ok: number }[]>`SELECT 1 AS ok FROM subscribers WHERE id = ${subscriberId}::uuid FOR NO KEY UPDATE`
        : await tx.$queryRaw<{ ok: number }[]>`SELECT 1 AS ok FROM subscribers WHERE id = ${subscriberId}::uuid FOR KEY SHARE`;
      if (!subscriber) return;
      // Serialize events for one recipient so counts stay unique per person.
      await tx.$queryRaw`SELECT 1 FROM email_deliveries WHERE send_id = ${sendId}::uuid AND subscriber_id = ${subscriberId}::uuid FOR UPDATE`;
      // Before a repeat is dropped: the first one may have been a bot, or before an automation was on.
      if (engaged)
        await recordEngagement(tx, {
          publicationId: delivery.send.publicationId, subscriberId, sourceKind: 'NEWSLETTER', sourceId: sendId,
          messageId, kind: type, link: event.click?.link, occurredAt, receivedAt: now,
        });
      const seen = await tx.emailEvent.findMany({
        where: { sendId, subscriberId, type },
        select: { id: true, url: true, occurredAt: true, lastOpenedAt: true },
      });
      // A replay can arrive before or after the first stored observation.
      // Retain both endpoints without incrementing the unique-open counter.
      if (type === 'OPENED' && seen.length) {
        const first = seen[0];
        const last = first.lastOpenedAt ?? first.occurredAt;
        if (occurredAt < first.occurredAt || occurredAt > last) {
          await tx.emailEvent.update({
            where: { id: first.id },
            data: {
              occurredAt:
                occurredAt < first.occurredAt ? occurredAt : first.occurredAt,
              lastOpenedAt: occurredAt > last ? occurredAt : last,
            },
          });
        }
        return;
      }
      // Clicks are kept per link; everything else once per person. Counts are people.
      if (type === 'CLICKED' ? seen.some((e) => e.url === url) : seen.length)
        return;
      await tx.emailEvent.create({
        data: {
          sendId,
          subscriberId,
          type,
          url,
          providerMessageId: messageId,
          occurredAt,
          receivedAt: now,
          lastOpenedAt: type === 'OPENED' ? occurredAt : null,
        },
      });
      if (!seen.length)
        await tx.emailSend.update({
          where: { id: sendId },
          data: { [counter]: { increment: 1 } },
          select: { id: true }, // not the email's whole HTML
        });
      if (subscriberStatus)
        await suppress(tx, subscriberId, subscriberStatus, now);
    });
  }

  /** False when it isn't an automation's email. Its tag is needed until its message id is saved. */
  private async recordAutomation(event: SesEvent, messageId: string, now: Date) {
    if (!ACCEPTED_EVENTS.has(event.eventType ?? '')) return false;
    const tag = tagged(event, DELIVERY_TAG);
    const select = { id: true, subscriberId: true };
    const delivery =
      (await this.prisma.automationDelivery.findUnique({ where: { messageId }, select })) ??
      (tag && (await this.prisma.automationDelivery.findUnique({ where: { id: tag }, select })));
    if (!delivery) return false;
    const status = suppression(event);
    await this.prisma.$transaction(async (tx) => {
      const [reader] = await tx.$queryRaw<unknown[]>`
        SELECT 1 FROM subscribers WHERE id = ${delivery.subscriberId}::uuid FOR NO KEY UPDATE`;
      if (!reader) return;
      const known = await tx.automationDelivery.findUnique({
        where: { id: delivery.id },
        select: { publicationId: true, trackOpens: true, trackClicks: true, messageId: true, unmatchedEvents: { take: 1, select: { messageId: true } } },
      });
      if (!known) return;
      const its = known.messageId ?? known.unmatchedEvents[0]?.messageId;
      if (its && its !== messageId) return; // about another email
      // First, because it locks the reader's runs, and runs are locked before emails.
      if (status) await suppress(tx, delivery.subscriberId, status, now);
      const seen = observed(event, now);
      const { type, occurredAt } = seen;
      const engaged = !byBot(event) && (type === 'OPENED' || type === 'CLICKED') && (await counts(tx, known, type));
      if (engaged)
        await recordEngagement(tx, {
          publicationId: known.publicationId, subscriberId: delivery.subscriberId, sourceKind: 'AUTOMATION', sourceId: delivery.id,
          messageId, kind: type, link: event.click?.link, occurredAt, receivedAt: now,
        });
      await recordFeedback(tx, delivery.id, {
        ...seen,
        // It still proves the acceptance.
        ...(byBot(event) && { type: null, url: null }),
        messageId,
        sentAt: eventTime(event.mail?.timestamp, now),
        receivedAt: now,
      });
    });
    return true;
  }

  private async recordWelcome(event: SesEvent, messageId: string, now: Date) {
    const status = suppression(event);
    if (!status) return;
    const reader =
      (await this.prisma.welcomeEmail.findUnique({
        where: { messageId },
        select: { subscriberId: true },
      })) ?? (await this.formNotice(event, messageId));
    if (reader) {
      await this.prisma.$transaction((tx) =>
        suppress(tx, reader.subscriberId, status, now),
      );
      return;
    }
    try {
      await this.recordFormEmail(messageId, status, now);
    } catch (err) {
      // During a deploy: nothing was sent from these tables yet.
      if (!isMissingTable(err)) throw err;
    }
  }

  /** The email that asked a reader to confirm a form. Its tag is needed until its message id is saved. */
  private async formNotice(event: SesEvent, messageId: string) {
    const id = tagged(event, FORM_PROOF_TAG);
    const [notice] = await this.prisma.automationFormProof.findMany({
      where: { OR: [{ messageId }, ...(id ? [{ id, messageId: null }] : [])] },
      select: { subscriberId: true },
      take: 1,
    });
    return notice;
  }

  /** An email about a form answer, or the one asking a receiver to confirm. */
  private async recordFormEmail(
    messageId: string,
    blockedReason: 'BOUNCED' | 'COMPLAINED',
    now: Date,
  ) {
    const query = {
      where: { messageId },
      select: { publicationId: true, email: true },
    };
    const sent =
      (await this.prisma.formNotification.findUnique(query)) ??
      (await this.prisma.formReceiverConfirmation.findUnique(query));
    if (!sent) return;
    const blocked = { blockedAt: now, blockedReason };
    // The Owner may not have a row yet.
    await this.prisma.formReceiver.upsert({
      where: { publicationId_email: sent },
      create: { ...sent, ...blocked },
      update: blocked,
    });
  }
}

/** The people counted per newsletter. */
const COUNTERS = {
  DELIVERED: 'deliveredCount',
  OPENED: 'openCount',
  CLICKED: 'clickCount',
  BOUNCED: 'bounceCount',
  COMPLAINED: 'complaintCount',
} as const satisfies Partial<Record<EmailEventType, keyof Prisma.EmailSendUpdateInput>>;

/** SES only sends these for an email that it accepted. */
const ACCEPTED_EVENTS = new Set(['Send', 'Delivery', 'DeliveryDelay', 'Open', 'Click', 'Bounce', 'Complaint']);

const tagged = (event: SesEvent, name: string) => z.uuid().safeParse(event.mail?.tags?.[name]?.[0]).data;

/** A mail scanner, not the reader. */
const byBot = (event: SesEvent) => [event.open, event.click].some((e) => e?.isBotEvent === 'Likely');

/** What we keep of an event. No type: nothing to show yet, or a click on a link that doesn't count. */
function observed(event: SesEvent, now: Date) {
  const of = (type: keyof typeof COUNTERS | null, timestamp?: string, url: string | null = null) => ({
    type,
    url,
    occurredAt: eventTime(timestamp, now),
  });
  switch (event.eventType) {
    case 'Delivery':
      return of('DELIVERED', event.delivery?.timestamp);
    case 'Open':
      return of('OPENED', event.open?.timestamp);
    case 'Click': {
      const url = eligibleLink(event.click?.link);
      return url ? of('CLICKED', event.click?.timestamp, url) : of(null);
    }
    case 'Bounce':
      return suppression(event) ? of('BOUNCED', event.bounce?.timestamp) : of(null);
    case 'Complaint':
      return of('COMPLAINED', event.complaint?.timestamp);
    default:
      return of(null); // Send, Reject, DeliveryDelay, RenderingFailure
  }
}

/** What an event does to the subscriber, if anything. */
function suppression(event: SesEvent): 'BOUNCED' | 'COMPLAINED' | null {
  // Transient bounces (a full mailbox) are retried by SES; only permanent ones count.
  if (event.eventType === 'Bounce')
    return event.bounce?.bounceType === 'Permanent' ? 'BOUNCED' : null;
  return event.eventType === 'Complaint' ? 'COMPLAINED' : null;
}

async function suppress(
  tx: Prisma.TransactionClient,
  subscriberId: string,
  status: 'BOUNCED' | 'COMPLAINED',
  now: Date,
) {
  const updated = await tx.$executeRaw`
    UPDATE subscribers
    SET status = ${status}::"SubscriberStatus",
        unsubscribed_at = CASE
          WHEN status = 'UNSUBSCRIBED'::"SubscriberStatus" THEN unsubscribed_at
          ELSE ${now}
        END,
        updated_at = now()
    WHERE id = ${subscriberId}::uuid
      AND status IN ('ACTIVE'::"SubscriberStatus", 'UNSUBSCRIBED'::"SubscriberStatus")
  `;
  if (updated) await endRunsWithoutConsent(tx, [subscriberId], now);
}
