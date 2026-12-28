import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import {
  DeleteMessageCommand,
  ReceiveMessageCommand,
  SQSClient,
} from '@aws-sdk/client-sqs';
import { z } from 'zod';
import {
  reconcileSubscriberEnrollments,
  statusToExitReason,
} from '../automations/automation-reconciliation.js';
import type { EmailEventType, Prisma } from '../generated/prisma/client.js';
import { isMissingTable } from '../prisma/missing-table.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { EmailConfig } from './email.config.js';

/** The parts of an SES event (configuration set -> SNS -> SQS, raw delivery) we read. */
export interface SesEvent {
  eventType?: string;
  mail?: { messageId?: string };
  delivery?: { timestamp?: string };
  open?: { timestamp?: string };
  complaint?: { timestamp?: string };
  bounce?: { bounceType?: string; timestamp?: string };
  click?: { link?: string; timestamp?: string };
}

const providerTimestamp = z.iso.datetime({ offset: true });
function eventTime(value: unknown, receivedAt: Date) {
  const parsed = providerTimestamp.safeParse(value);
  if (!parsed.success || parsed.data.startsWith('0000-')) return receivedAt;
  const occurred = new Date(parsed.data);
  return occurred <= receivedAt ? occurred : receivedAt;
}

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
 * when it comes from their welcome email; nothing else is kept for welcome emails.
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
        for (const message of Messages) {
          try {
            await this.record(JSON.parse(message.Body ?? '{}') as SesEvent);
          } catch (err) {
            // Not deleted: SQS retries it, then moves it to the dead-letter queue.
            this.logger.warn(`Couldn't record an email event: ${String(err)}`);
            continue;
          }
          await sqs.send(
            new DeleteMessageCommand({
              QueueUrl: queueUrl,
              ReceiptHandle: message.ReceiptHandle,
            }),
          );
        }
      } catch (err) {
        if (this.stop.signal.aborted) return;
        this.logger.warn(`Reading email events failed: ${String(err)}`);
        await new Promise((r) => setTimeout(r, 10_000));
      }
    }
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
        send: {
          select: {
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
    if (!delivery) return this.recordWelcome(event, messageId, now);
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

    let type: EmailEventType;
    let counter: keyof Prisma.EmailSendUpdateInput;
    let url: string | null = null;
    const subscriberStatus = suppression(event);
    let timestamp: string | undefined;
    switch (event.eventType) {
      case 'Delivery':
        timestamp = event.delivery?.timestamp;
        type = 'DELIVERED';
        counter = 'deliveredCount';
        break;
      case 'Open':
        timestamp = event.open?.timestamp;
        type = 'OPENED';
        counter = 'openCount';
        break;
      case 'Click':
        timestamp = event.click?.timestamp;
        type = 'CLICKED';
        counter = 'clickCount';
        url = eligibleLink(event.click?.link);
        if (!url) return;
        break;
      case 'Bounce':
        if (!subscriberStatus) return;
        timestamp = event.bounce?.timestamp;
        type = 'BOUNCED';
        counter = 'bounceCount';
        break;
      case 'Complaint':
        timestamp = event.complaint?.timestamp;
        type = 'COMPLAINED';
        counter = 'complaintCount';
        break;
      default:
        return; // Send, Reject, DeliveryDelay, RenderingFailure: nothing to show yet
    }

    const occurredAt = eventTime(timestamp, now);
    await this.prisma.$transaction(async (tx) => {
      // Lock the subscriber before the delivery (matching bulk delete) so a
      // concurrent delete waits instead of deadlocking with the event insert.
      const [subscriber] = subscriberStatus
        ? await tx.$queryRaw<{ ok: number }[]>`SELECT 1 AS ok FROM subscribers WHERE id = ${subscriberId}::uuid FOR NO KEY UPDATE`
        : await tx.$queryRaw<{ ok: number }[]>`SELECT 1 AS ok FROM subscribers WHERE id = ${subscriberId}::uuid FOR KEY SHARE`;
      if (!subscriber) return;
      // Serialize events for one recipient so counts stay unique per person.
      await tx.$queryRaw`SELECT 1 FROM email_deliveries WHERE send_id = ${sendId}::uuid AND subscriber_id = ${subscriberId}::uuid FOR UPDATE`;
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
        });
      if (subscriberStatus)
        await suppress(tx, subscriberId, subscriberStatus, now);
    });
  }

  private async recordWelcome(event: SesEvent, messageId: string, now: Date) {
    const status = suppression(event);
    if (!status) return;
    const welcome = await this.prisma.welcomeEmail.findUnique({
      where: { messageId },
      select: { subscriberId: true },
    });
    if (welcome) {
      await this.prisma.$transaction((tx) =>
        suppress(tx, welcome.subscriberId, status, now),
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
  if (updated) {
    await reconcileSubscriberEnrollments(tx, {
      subscriberIds: [subscriberId],
      reason: statusToExitReason(status),
      now,
    });
  }
  return updated;
}
