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
import type {
  EmailEventType,
  EngagementEventKind,
  Prisma,
} from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { EngagementEventsService } from '../subscribers/engagement-events.service.js';
import { EmailConfig } from './email.config.js';
import { sesReference } from './newsletters.service.js';

/** The parts of an SES event (configuration set -> SNS -> SQS, raw delivery) we read. */
export interface SesEvent {
  eventType?: string;
  mail?: { messageId?: string };
  bounce?: { bounceType?: string };
  click?: { link?: string };
}

const ENGAGEMENT_KINDS: Record<string, EngagementEventKind | undefined> = {
  Delivery: 'DELIVERED',
  Open: 'OPENED',
  Click: 'CLICKED',
  Bounce: 'BOUNCED',
  Complaint: 'COMPLAINED',
  DeliveryDelay: 'DEFERRED',
  Reject: 'FAILED',
};

/**
 * Reads SES delivery, open, click, bounce and complaint events from the queue and
 * records them against the newsletter send and subscriber, matched by SES message id.
 * A hard bounce or a spam complaint stops all further email to that subscriber.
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
    private readonly engagement: EngagementEventsService,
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
            publication: {
              select: {
                emailSettings: { select: { trackOpens: true, trackClicks: true } },
              },
            },
          },
        },
      },
    });
    if (!delivery) return;
    // Opens and clicks aren't kept for publications that turned tracking off.
    const tracking = delivery.send.publication.emailSettings;
    if (event.eventType === 'Open' && tracking?.trackOpens === false) return;
    if (event.eventType === 'Click' && tracking?.trackClicks === false) return;
    await this.recordNewsletterEvent(event, delivery, messageId, now);
    // The same event for engagement segments, which also use delays and soft bounces.
    const kind = ENGAGEMENT_KINDS[event.eventType ?? ''];
    if (kind)
      await this.engagement.recordLiveEvent({
        providerReference: sesReference(messageId),
        eventKey: kind, // segments only ask whether it happened
        kind,
        occurredAt: now,
        permanentBounce: event.bounce?.bounceType === 'Permanent',
      });
  }

  /** Counts on the send, and stops email to addresses that bounced or complained. */
  private async recordNewsletterEvent(
    event: SesEvent,
    { sendId, subscriberId }: { sendId: string; subscriberId: string },
    messageId: string,
    now: Date,
  ) {
    let type: EmailEventType;
    let counter: keyof Prisma.EmailSendUpdateInput;
    let url: string | null = null;
    let subscriberStatus: 'BOUNCED' | 'COMPLAINED' | null = null;
    switch (event.eventType) {
      case 'Delivery':
        type = 'DELIVERED';
        counter = 'deliveredCount';
        break;
      case 'Open':
        type = 'OPENED';
        counter = 'openCount';
        break;
      case 'Click':
        type = 'CLICKED';
        counter = 'clickCount';
        url = event.click?.link?.slice(0, 2000) ?? null;
        break;
      case 'Bounce':
        // Transient bounces (a full mailbox) are retried by SES; only permanent ones count.
        if (event.bounce?.bounceType !== 'Permanent') return;
        type = 'BOUNCED';
        counter = 'bounceCount';
        subscriberStatus = 'BOUNCED';
        break;
      case 'Complaint':
        type = 'COMPLAINED';
        counter = 'complaintCount';
        subscriberStatus = 'COMPLAINED';
        break;
      default:
        return; // Send, Reject, DeliveryDelay, RenderingFailure: nothing to show yet
    }

    await this.prisma.$transaction(async (tx) => {
      // Serialize events for one recipient so counts stay unique per person.
      await tx.$queryRaw`SELECT 1 FROM email_deliveries WHERE send_id = ${sendId}::uuid AND subscriber_id = ${subscriberId}::uuid FOR UPDATE`;
      const seen = await tx.emailEvent.findMany({
        where: { sendId, subscriberId, type },
        select: { url: true },
      });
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
          occurredAt: now,
        },
      });
      if (!seen.length)
        await tx.emailSend.update({
          where: { id: sendId },
          data: { [counter]: { increment: 1 } },
        });
      if (subscriberStatus)
        await tx.subscriber.updateMany({
          where: { id: subscriberId, status: 'ACTIVE' },
          data: { status: subscriberStatus, unsubscribedAt: now },
        });
    });
  }
}
