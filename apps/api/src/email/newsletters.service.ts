import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Interval } from '@nestjs/schedule';
import { Mailer } from '@nestjs/mail';
import type { Membership } from '../access/access.decorators.js';
import { AssetsService } from '../assets/assets.service.js';
import { apiError } from '../common/errors.js';
import type { Env } from '../config/env.js';
import type {
  EmailSendStatus,
  PostAudience,
  Prisma,
} from '../generated/prisma/client.js';
import {
  lockPost,
  publishForSend,
  releasePost,
} from '../posts/post-publishing.js';
import { byline } from '../posts/post-rules.js';
import { isMissingTable } from '../prisma/missing-table.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { EmailConfig } from './email.config.js';
import type { ScheduleInput } from './email.schemas.js';
import {
  NewsletterRenderer,
  RenderError,
  type RenderInput,
  type RenderPost,
} from './newsletter-renderer.js';
import { SendPacer } from './send-pacer.js';
import {
  alreadySent,
  isWaiting,
  sendState,
  UNDO_MS,
  WAITING,
} from './send-state.js';
import { SenderDomainsService, type Sender } from './sender-domains.service.js';
import {
  escapeHtml,
  mailErrorMessage,
  maybeSent,
  personalize,
  SubscriberMailer,
  type Recipient,
} from './subscriber-mailer.js';

const BATCH = 50;
const LEASE_MS = 2 * 60_000;
/** This many failures in a row means the problem isn't the recipients: stop and report it. */
const FAILURE_STREAK = 20;
/** Sends worked on at once, so a long one doesn't hold up another that is due. */
const MAX_PARALLEL = 5;
/** Test emails to other people, so they can't be used to email strangers. */
const TESTS_PER_HOUR = 30;
const TESTS_PER_ADDRESS_PER_DAY = 20;
const HOUR_MS = 60 * 60_000;

type Tx = Prisma.TransactionClient;

type Snapshot = {
  title: string;
  slug: string;
  excerpt: string;
  coverUrl: string | null;
  coverAssetId: string | null;
  body: Prisma.JsonValue;
  emailSubject: string;
  emailPreheader: string;
  emailLayout: Prisma.JsonValue;
  featured: boolean;
  readingMinutes: number | null;
  publishOnWeb: boolean;
  authors: {
    id: string;
    displayName: string;
    bio: string | null;
    avatarAssetId: string | null;
  }[];
  categories: { id: string; name: string; slug: string }[];
};

const SEND_VIEW = {
  id: true,
  postId: true,
  subject: true,
  audience: true,
  status: true,
  fromAddress: true,
  recipientCount: true,
  sentCount: true,
  failedCount: true,
  deliveredCount: true,
  openCount: true,
  clickCount: true,
  bounceCount: true,
  complaintCount: true,
  lastError: true,
  startedAt: true,
  completedAt: true,
  createdAt: true,
  scheduledAt: true,
  lockedUntil: true,
} satisfies Prisma.EmailSendSelect;

type SendRow = Prisma.EmailSendGetPayload<{ select: typeof SEND_VIEW }>;

/** Asked for in the Send window, but not on its way yet: the post still goes live with it. */
const PENDING = {
  status: { in: ['QUEUED', 'SENDING'] },
  scheduledAt: { not: null },
  fromAddress: null,
} satisfies Prisma.EmailSendWhereInput;

/**
 * Emails posts to subscribers.
 *
 * The Send window queues a send with an immutable copy of the post. It waits for its time:
 * the end of the undo time, or the time the writer chose. A worker in this process then
 * renders it once (the post's own email layout, copied from the template the writer
 * chose), publishes the post on its channels, and emails active subscribers, each with
 * their own unsubscribe link and one-click List-Unsubscribe header, From the
 * publication's verified address or its free one. A delivery row is written before each
 * email goes to SES, so a restart picks up where it stopped and never emails anyone twice.
 */
@Injectable()
export class NewslettersService {
  private readonly logger = new Logger(NewslettersService.name);
  private claiming = false;
  private active = 0;
  private readonly siteDomain: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly mailer: Mailer,
    private readonly config: EmailConfig,
    private readonly senders: SenderDomainsService,
    private readonly renderer: NewsletterRenderer,
    private readonly subscriberMailer: SubscriberMailer,
    private readonly pacer: SendPacer,
    private readonly assets: AssetsService,
    env: ConfigService<Env, true>,
  ) {
    this.siteDomain = env.get('SITE_DOMAIN', { infer: true });
  }

  /**
   * Queues the one send of a post. Call it inside a transaction that locked the post; a
   * unique index is the last guard against a second send.
   */
  async queue(
    tx: Tx,
    input: {
      publicationId: string;
      postId: string;
      versionId: string;
      templateId: string | null;
      templateVersionId: string | null;
      subject: string;
      preheader: string;
      audience: PostAudience;
      scheduledAt: Date | null;
      timeZone: string | null;
      userId: string;
    },
  ): Promise<string> {
    const recipientCount = (await this.audiences(input.publicationId, tx))[
      input.audience
    ];
    if (!recipientCount)
      throw apiError(
        409,
        'no_recipients',
        'There are no eligible readers in this audience.',
      );
    // A send that failed before its first email makes room for this one.
    await tx.emailSend.updateMany({
      where: { postId: input.postId, status: 'FAILED', fromAddress: null },
      data: { status: 'CANCELED' },
    });
    const send = await tx.emailSend.create({
      data: {
        publicationId: input.publicationId,
        postId: input.postId,
        postVersionId: input.versionId,
        templateId: input.templateId,
        subject: input.subject,
        previewText: input.preheader || null,
        audience: input.audience,
        recipientCount,
        status: 'QUEUED',
        scheduledAt: input.scheduledAt ?? new Date(Date.now() + UNDO_MS),
        lockedUntil: WAITING,
        createdById: input.userId,
        sentById: input.userId,
        plan: {
          create: {
            timeZone: input.timeZone,
            templateVersionId: input.templateVersionId,
          },
        },
      },
      select: { id: true },
    });
    return send.id;
  }

  /** Refuses a second send of a post. One that failed before its first email doesn't count. */
  checkNotSent(
    send: { status: EmailSendStatus; fromAddress: string | null } | undefined,
  ) {
    if (send && !(send.status === 'FAILED' && !send.fromAddress))
      throw alreadySent();
  }

  /** Whether the post has an email that still has to start. */
  async isPending(db: Tx, postId: string) {
    return !!(await db.emailSend.findFirst({
      where: { postId, ...PENDING },
      select: { id: true },
    }));
  }

  /** How many people an email to each audience would reach right now. */
  async audiences(
    publicationId: string,
    db: Tx = this.prisma,
  ): Promise<Record<PostAudience, number>> {
    const tiers = await db.subscriber.groupBy({
      by: ['tier'],
      where: { publicationId, status: 'ACTIVE' },
      _count: true,
    });
    const count = (tier: string) =>
      tiers.find((t) => t.tier === tier)?._count ?? 0;
    const [FREE, PAID] = [count('FREE'), count('PAID')];
    return { EVERYONE: FREE + PAID, FREE, PAID };
  }

  async list(publicationId: string, postId?: string) {
    const sends = await this.prisma.emailSend.findMany({
      where: {
        publicationId,
        status: { not: 'CANCELED' },
        ...(postId ? { postId } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: SEND_VIEW,
    });
    return { sends: await this.views(sends) };
  }

  async get(publicationId: string, sendId: string) {
    const send = await this.prisma.emailSend.findFirst({
      where: { id: sendId, publicationId },
      select: SEND_VIEW,
    });
    if (!send) throw apiError(404, 'not_found', 'Email not found');
    return (await this.views([send]))[0];
  }

  private async views(rows: SendRow[]) {
    const waiting = rows.filter(isWaiting).map((row) => row.id);
    const plans = waiting.length
      ? await this.prisma.emailSendPlan.findMany({
          where: { sendId: { in: waiting } },
          select: { sendId: true, timeZone: true },
        })
      : [];
    return rows.map(({ lockedUntil, scheduledAt, ...row }) => {
      const timeZone = plans.find((p) => p.sendId === row.id)?.timeZone ?? null;
      const state = sendState({ ...row, lockedUntil }, !!timeZone);
      const undoing =
        state === 'sending' && isWaiting({ ...row, lockedUntil });
      return {
        ...row,
        state,
        ...(state === 'scheduled'
          ? { scheduledAt, timeZone }
          : { scheduledAt: null, timeZone: null }),
        // A duration, because the reader's clock may be wrong.
        undoMs: undoing ? Math.max(0, scheduledAt!.getTime() - Date.now()) : 0,
        /** It failed before anyone was emailed, so the post can be sent again from scratch. */
        canStartOver: state === 'failed' && !row.fromAddress,
      };
    });
  }

  /** Stops a send that hasn't started: in its undo time, or scheduled for later. */
  async cancel(publicationId: string, sendId: string) {
    await this.changeWaiting(publicationId, sendId, async (tx, waiting, postId) => {
      const { count } = await tx.emailSend.updateMany({
        where: waiting,
        data: { status: 'CANCELED', lockedUntil: null },
      });
      if (count && postId) await releasePost(tx, postId);
      return count;
    });
    return this.get(publicationId, sendId);
  }

  async reschedule(publicationId: string, sendId: string, input: ScheduleInput) {
    const scheduledAt = new Date(input.scheduledAt);
    await this.changeWaiting(publicationId, sendId, async (tx, waiting, postId) => {
      const { count } = await tx.emailSend.updateMany({
        where: { ...waiting, plan: { is: { timeZone: { not: null } } } },
        data: { scheduledAt },
      });
      if (!count) return 0;
      await tx.emailSendPlan.update({
        where: { sendId },
        data: { timeZone: input.timeZone },
      });
      if (postId)
        await tx.post.update({ where: { id: postId }, data: { scheduledAt } });
      return count;
    });
    return this.get(publicationId, sendId);
  }

  /**
   * The worker claims a send in one statement too, so either this change wins or the
   * worker does, never both.
   */
  private async changeWaiting(
    publicationId: string,
    sendId: string,
    change: (
      tx: Tx,
      waiting: { id: string; status: 'QUEUED'; lockedUntil: Date },
      postId: string | null,
    ) => Promise<number>,
  ) {
    const send = await this.prisma.emailSend.findFirst({
      where: { id: sendId, publicationId },
      select: { postId: true },
    });
    if (!send) throw apiError(404, 'not_found', 'Email not found');
    await this.prisma.$transaction(async (tx) => {
      if (send.postId) await lockPost(tx, publicationId, send.postId);
      const waiting = {
        id: sendId,
        status: 'QUEUED',
        lockedUntil: WAITING,
      } as const;
      if (!(await change(tx, waiting, send.postId)))
        throw apiError(
          409,
          'send_started',
          'It’s too late to change this email: it was already stopped or is going out.',
        );
    });
  }

  /** Sends a failed send again to the subscribers it didn't reach. */
  async retry(publicationId: string, sendId: string) {
    const send = await this.prisma.emailSend.findFirst({
      where: { id: sendId, publicationId },
      select: { id: true },
    });
    if (!send) throw apiError(404, 'not_found', 'Email not found');
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.emailSend.updateMany({
        where: { id: sendId, status: 'FAILED' },
        data: { status: 'QUEUED', lastError: null, lockedUntil: null },
      });
      if (!count)
        throw apiError(
          409,
          'not_failed',
          'Only a failed email can be sent again',
        );
      // Only people whose email was refused for certain. Without an answer it may have
      // arrived, and nobody gets a post twice.
      await tx.emailDelivery.deleteMany({
        where: { sendId, messageId: null, sentAt: null, error: { not: null } },
      });
      await tx.emailSend.update({
        where: { id: sendId },
        data: {
          failedCount: await tx.emailDelivery.count({
            where: { sendId, error: { not: null } },
          }),
        },
        select: { id: true },
      });
    });
    return this.get(publicationId, sendId);
  }

  /** Emails the current draft to the person asking, so they can check it in a real inbox. */
  async sendTest(m: Membership, postId: string) {
    const user = await this.testSender(m.userId);
    const { from } = await this.emailTests(m, postId, [user]);
    return { to: user.email, from };
  }

  /** Emails the current draft to up to a few people, each on their own. */
  async sendTests(m: Membership, postId: string, to: string[]) {
    const user = await this.testSender(m.userId);
    const own = user.email.toLowerCase();
    const { from } = await this.emailTests(
      m,
      postId,
      // Other people's names aren't known, so they see the greeting without one.
      to.map((email) => (email === own ? user : { email, name: null })),
      () =>
        this.allowTests(
          m,
          to.filter((email) => email !== own),
        ),
    );
    return { to, from };
  }

  private testSender(userId: string) {
    return this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { email: true, name: true },
    });
  }

  /** Counts tests to other people against the limits, or refuses them all. */
  private async allowTests(m: Membership, emails: string[]) {
    if (!emails.length) return;
    const { publicationId } = m;
    const ago = (ms: number) => new Date(Date.now() - ms);
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM publications WHERE id = ${publicationId}::uuid FOR UPDATE`;
      const blocked = await tx.subscriber.findFirst({
        where: {
          publicationId,
          email: { in: emails },
          status: { in: ['BOUNCED', 'COMPLAINED', 'SUPPRESSED'] },
        },
        select: { email: true },
      });
      if (blocked)
        throw apiError(
          409,
          'address_blocked',
          `${blocked.email} can’t be emailed: it bounced, reported spam or is on your do-not-send list.`,
        );
      await tx.testEmail.deleteMany({
        where: { createdAt: { lt: ago(24 * HOUR_MS) } },
      });
      const [recent, perAddress] = await Promise.all([
        tx.testEmail.count({
          where: { publicationId, createdAt: { gt: ago(HOUR_MS) } },
        }),
        tx.testEmail.groupBy({
          by: ['email'],
          where: { email: { in: emails } },
          _count: true,
        }),
      ]);
      if (
        recent + emails.length > TESTS_PER_HOUR ||
        perAddress.some((a) => a._count >= TESTS_PER_ADDRESS_PER_DAY)
      )
        throw apiError(
          429,
          'too_many_tests',
          'You’ve sent a lot of test emails to other people. Try again later, or send the test to yourself.',
        );
      await tx.testEmail.createMany({
        data: emails.map((email) => ({
          publicationId,
          userId: m.userId,
          email,
        })),
      });
    });
  }

  private async emailTests(
    m: Membership,
    postId: string,
    people: { email: string; name: string | null }[],
    allow?: () => Promise<void>,
  ) {
    this.requireSending();
    const rendered = await this.renderDraft(m.publicationId, postId);
    await allow?.();
    const sender = await this.senders.senderFor(m.publicationId);
    const sent: string[] = [];
    for (const { email, name } of people) {
      const firstName = name?.trim().split(/\s+/)[0] ?? null;
      try {
        await this.mailer.send({
          from: { name: sender.name, address: sender.address },
          ...(sender.replyTo ? { replyTo: sender.replyTo } : {}),
          to: email,
          subject: `[Test] ${personalize(rendered.subject, firstName, false)}`,
          html: personalize(rendered.html, firstName, true).replaceAll(
            '{{unsubscribe_url}}',
            escapeHtml(
              new URL('/unsubscribe?test=1', this.config.webOrigin).href,
            ),
          ),
          retry: false,
        });
        sent.push(email);
      } catch (err) {
        this.logger.warn(
          `Test email for post ${postId} failed: ${String(err)}`,
        );
        throw apiError(
          503,
          'email_failed',
          (sent.length ? `The test went to ${sent.join(', ')}. ` : '') +
            `We couldn’t send the test email${people.length > 1 ? ` to ${email}` : ''}: ${mailErrorMessage(err)}`,
        );
      }
    }
    return { from: sender.address };
  }

  /** Throws when the post's email can't be built. */
  async checkRender(publicationId: string, postId: string) {
    await this.renderDraft(publicationId, postId);
  }

  private async renderDraft(publicationId: string, postId: string) {
    const post = await this.prisma.post.findFirst({
      where: { id: postId, publicationId, deletedAt: null },
      select: {
        id: true,
        status: true,
        publishedAt: true,
        updatedAt: true,
        sendEmail: true,
        emailTemplateVersionId: true,
        title: true,
        slug: true,
        excerpt: true,
        coverUrl: true,
        coverAssetId: true,
        body: true,
        emailSubject: true,
        emailPreheader: true,
        emailLayout: true,
        featured: true,
        readingMinutes: true,
        publishOnWeb: true,
        authors: {
          orderBy: { position: 'asc' },
          select: {
            author: {
              select: {
                id: true,
                displayName: true,
                bio: true,
                avatarAssetId: true,
              },
            },
          },
        },
        categories: {
          orderBy: { position: 'asc' },
          select: {
            category: { select: { id: true, name: true, slug: true } },
          },
        },
      },
    });
    if (!post) throw apiError(404, 'not_found', 'Post not found');
    const snapshot: Snapshot = {
      ...post,
      authors: post.authors.map((a) => a.author),
      categories: post.categories.map((c) => c.category),
    };
    try {
      return await this.renderer.render(
        await this.renderInput(publicationId, post.id, snapshot, {
          templateVersionId: post.emailTemplateVersionId,
          publishedAt: post.publishedAt,
          updatedAt: post.updatedAt,
          live: post.status === 'PUBLISHED',
          sendEmail: post.sendEmail,
        }),
      );
    } catch (err) {
      throw this.renderFailure(err);
    }
  }

  @Interval(5_000)
  async tick() {
    if (this.claiming || this.config.mode === 'test') return;
    this.claiming = true;
    try {
      while (this.active < MAX_PARALLEL) {
        const sendId = await this.claim();
        if (!sendId) break;
        this.active++;
        void this.run(sendId).finally(() => this.active--);
      }
    } catch (err) {
      this.logger.error(`Newsletter worker: ${String(err)}`);
    } finally {
      this.claiming = false;
    }
  }

  /** Claims one send that is due (or abandoned) and works on it. False when there's none. */
  async work(): Promise<boolean> {
    const sendId = await this.claim();
    return !!sendId && this.run(sendId);
  }

  private async claim(): Promise<string | undefined> {
    const [claimed] = await this.prisma.$queryRaw<{ id: string }[]>`
      UPDATE email_sends
      SET status = 'SENDING',
          locked_until = now() + ${`${LEASE_MS} milliseconds`}::interval,
          started_at = coalesce(started_at, now()),
          updated_at = now()
      WHERE id = (
        SELECT id FROM email_sends
        WHERE (status IN ('QUEUED', 'SENDING')
            AND (locked_until IS NULL OR locked_until < now()))
          OR (status = 'QUEUED' AND locked_until = ${WAITING} AND scheduled_at <= now())
        ORDER BY coalesce(scheduled_at, created_at)
        LIMIT 1
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id`;
    return claimed?.id;
  }

  private async run(sendId: string): Promise<boolean> {
    try {
      await this.process(sendId);
      return true;
    } catch (err) {
      // Something unexpected (the database, the renderer down): the lease runs out and
      // the send is picked up again.
      this.logger.error(`Send ${sendId}: ${String(err)}`);
      return false;
    }
  }

  private async process(sendId: string) {
    let send = await this.prisma.emailSend.findUniqueOrThrow({
      where: { id: sendId },
      select: {
        id: true,
        publicationId: true,
        postId: true,
        postVersionId: true,
        audience: true,
        html: true,
        subject: true,
        fromAddress: true,
        replyTo: true,
        scheduledAt: true,
        sentById: true,
        publication: { select: { deletedAt: true } },
      },
    });
    if (send.publication.deletedAt)
      return this.fail(
        sendId,
        'The publication was deleted before it was emailed.',
      );
    if (this.config.mode === 'off')
      return this.fail(
        sendId,
        'Email sending isn’t configured on this server.',
      );

    if (send.html === null) {
      const prepared = await this.prepare(send);
      if (!prepared) return;
      send = { ...send, ...prepared };
    }
    const fromAddress = send.fromAddress!;
    const from = parseFrom(fromAddress);
    let streak = 0;
    let renewAt = 0;
    const keepLease = async () => {
      if (Date.now() < renewAt) return;
      renewAt = Date.now() + LEASE_MS / 4;
      await this.prisma.emailSend.update({
        where: { id: sendId },
        data: { lockedUntil: new Date(Date.now() + LEASE_MS) },
        select: { id: true },
      });
    };

    for (;;) {
      const batch = await this.prisma.subscriber.findMany({
        where: {
          publicationId: send.publicationId,
          status: 'ACTIVE',
          ...audienceFilter(send.audience),
          deliveries: { none: { sendId } },
        },
        orderBy: { id: 'asc' },
        take: BATCH,
        select: { id: true, email: true, name: true, subscribedAt: true },
      });
      if (!batch.length) break;
      for (const subscriber of batch) {
        await keepLease();
        await this.pacer.turn();
        // Claimed right before sending, and only while they are still subscribed. Of two
        // workers one gets the row, and a crash from here on skips this person rather
        // than emailing them twice.
        const claimed = await this.prisma.$executeRaw`
          INSERT INTO email_deliveries (send_id, subscriber_id)
          SELECT ${sendId}::uuid, id FROM subscribers
          WHERE id = ${subscriber.id}::uuid AND status = 'ACTIVE'
          ON CONFLICT DO NOTHING`;
        if (!claimed) continue;
        const result = await this.deliver(send, from, subscriber);
        if (result.ok) {
          streak = 0;
          await this.prisma.$transaction([
            this.prisma.emailDelivery.update({
              where: {
                sendId_subscriberId: { sendId, subscriberId: subscriber.id },
              },
              data: { messageId: result.messageId, sentAt: new Date() },
            }),
            this.prisma.emailSend.update({
              where: { id: sendId },
              data: { sentCount: { increment: 1 } },
            }),
          ]);
        } else {
          streak++;
          await this.prisma.$transaction([
            this.prisma.emailDelivery.update({
              where: {
                sendId_subscriberId: { sendId, subscriberId: subscriber.id },
              },
              data: {
                error: result.error.slice(0, 500),
                // Without an answer it may have arrived: never sent to them again.
                ...(result.maybeSent && { sentAt: new Date() }),
              },
            }),
            this.prisma.emailSend.update({
              where: { id: sendId },
              data: { failedCount: { increment: 1 } },
            }),
          ]);
          if (streak >= FAILURE_STREAK)
            return this.fail(
              sendId,
              `Stopped after ${streak} emails in a row failed: ${result.error}`,
            );
        }
      }
    }

    const recipients = await this.prisma.emailDelivery.count({
      where: { sendId },
    });
    await this.prisma.emailSend.update({
      where: { id: sendId },
      data: {
        status: 'SENT',
        recipientCount: recipients,
        completedAt: new Date(),
        lockedUntil: null,
      },
    });
    this.logger.log(`Send ${sendId} finished: ${recipients} recipients`);
  }

  /**
   * Renders the email, fixes its sender and puts the post live. The last two are saved
   * together, so this happens once. Null when the send can't go out.
   */
  private async prepare(send: {
    id: string;
    publicationId: string;
    audience: PostAudience;
    postId: string | null;
    postVersionId: string | null;
    scheduledAt: Date | null;
    sentById: string | null;
  }) {
    const version = send.postVersionId
      ? await this.prisma.postVersion.findUnique({
          where: { id: send.postVersionId },
          select: {
            title: true,
            slug: true,
            excerpt: true,
            coverUrl: true,
            coverAssetId: true,
            body: true,
            emailSubject: true,
            emailPreheader: true,
            emailLayout: true,
            featured: true,
            readingMinutes: true,
            publishOnWeb: true,
            authors: true,
            categories: true,
            createdAt: true,
            post: {
              select: {
                id: true,
                emailTemplateVersionId: true,
                publishedAt: true,
                deletedAt: true,
              },
            },
          },
        })
      : null;
    // Sends queued by an older version have no plan, and may be here before its table is.
    const plan = await this.prisma.emailSendPlan
      .findUnique({
        where: { sendId: send.id },
        select: { templateVersionId: true },
      })
      .catch((err: unknown) => {
        if (isMissingTable(err)) return null;
        throw err;
      });
    if (!version || version.post.deletedAt) {
      await this.fail(send.id, 'The post was deleted before it was emailed.');
      return null;
    }
    let rendered;
    try {
      rendered = await this.renderer.render(
        await this.renderInput(
          send.publicationId,
          version.post.id,
          {
            ...version,
            publishOnWeb: version.publishOnWeb ?? true,
            authors: list(version.authors),
            categories: list(version.categories),
          },
          {
            templateVersionId: plan
              ? plan.templateVersionId
              : version.post.emailTemplateVersionId,
            publishedAt: version.post.publishedAt,
            updatedAt: version.createdAt,
            live: true,
            sendEmail: true,
          },
        ),
      );
    } catch (err) {
      if (err instanceof RenderError) {
        await this.fail(send.id, err.message);
        return null;
      }
      throw err; // the web app is down or restarting: try again when the lease runs out
    }
    const sender = await this.senders.senderFor(send.publicationId);
    const recipients = await this.prisma.subscriber.count({
      where: {
        publicationId: send.publicationId,
        status: 'ACTIVE',
        ...audienceFilter(send.audience),
      },
    });
    const prepared = {
      html: rendered.html,
      subject: rendered.subject,
      fromAddress: formatFrom(sender),
      replyTo: sender.replyTo,
    };
    const problem = await this.prisma.$transaction(async (tx) => {
      // Publishing emailed the post before the Send window: those are live already.
      const reason =
        send.scheduledAt &&
        (await publishForSend(tx, {
          publicationId: send.publicationId,
          postId: version.post.id,
          versionId: send.postVersionId!,
          userId: send.sentById,
        }));
      if (reason) return reason;
      await tx.emailSend.update({
        where: { id: send.id },
        data: {
          ...prepared,
          previewText: rendered.preheader || null,
          recipientCount: recipients,
        },
        select: { id: true },
      });
      return null;
    });
    if (problem) {
      await this.fail(send.id, problem);
      return null;
    }
    return prepared;
  }

  private async deliver(
    send: {
      publicationId: string;
      html: string | null;
      subject: string;
      replyTo: string | null;
    },
    from: { name: string; address: string },
    subscriber: Recipient,
  ): Promise<
    | { ok: true; messageId: string }
    | { ok: false; error: string; maybeSent: boolean }
  > {
    try {
      const messageId = await this.subscriberMailer.send(
        {
          publicationId: send.publicationId,
          from,
          replyTo: send.replyTo,
          subject: send.subject,
          html: send.html!,
        },
        subscriber,
      );
      return { ok: true, messageId };
    } catch (err) {
      return {
        ok: false,
        error: mailErrorMessage(err),
        maybeSent: maybeSent(err),
      };
    }
  }

  private async renderInput(
    publicationId: string,
    postId: string,
    snapshot: Snapshot,
    meta: {
      templateVersionId: string | null;
      publishedAt: Date | null;
      updatedAt: Date;
      live: boolean;
      sendEmail: boolean;
    },
  ): Promise<RenderInput> {
    const publication = await this.prisma.publication.findUniqueOrThrow({
      where: { id: publicationId },
      select: {
        name: true,
        slug: true,
        logo: { select: { storageKey: true } },
        emailSettings: {
          select: {
            mailingAddress: true,
            showReadOnline: true,
            defaultTemplate: { select: { content: true } },
          },
        },
        domains: {
          where: { purpose: 'WEBSITE', status: 'VERIFIED' },
          select: { hostname: true },
          take: 1,
        },
      },
    });
    const assetIds = [
      snapshot.coverAssetId,
      ...snapshot.authors.map((a) => a.avatarAssetId),
    ].filter((id): id is string => !!id);
    const assets = new Map(
      (
        await this.prisma.asset.findMany({
          where: {
            publicationId,
            id: { in: assetIds },
            status: 'READY',
            deletedAt: null,
          },
          select: { id: true, storageKey: true },
        })
      ).map((a) => [a.id, this.assets.urlFor(a.storageKey)]),
    );

    // The post's own layout first, then the template version it was created from, then
    // the publication's default email template.
    let template: unknown = null;
    if (!snapshot.emailLayout && meta.templateVersionId) {
      const version = await this.prisma.templateVersion.findUnique({
        where: { id: meta.templateVersionId },
        select: { content: true },
      });
      template = emailOf(version?.content);
    }
    template ??= emailOf(publication.emailSettings?.defaultTemplate?.content);

    const host =
      publication.domains[0]?.hostname ??
      `${publication.slug}.${this.siteDomain}`;
    const postUrl = snapshot.publishOnWeb
      ? `https://${host}/articles/${encodeURIComponent(snapshot.slug)}`
      : null;
    const post: RenderPost = {
      id: postId,
      status: meta.live ? 'PUBLISHED' : 'DRAFT',
      title: snapshot.title,
      slug: snapshot.slug,
      excerpt: snapshot.excerpt,
      coverUrl:
        (snapshot.coverAssetId && assets.get(snapshot.coverAssetId)) ||
        snapshot.coverUrl,
      body: snapshot.body,
      emailSubject: snapshot.emailSubject,
      emailPreheader: snapshot.emailPreheader,
      emailLayout: snapshot.emailLayout,
      featured: snapshot.featured,
      readingMinutes: snapshot.readingMinutes,
      sendEmail: meta.sendEmail,
      publishOnWeb: snapshot.publishOnWeb,
      publishedAt: (meta.publishedAt ?? new Date()).toISOString(),
      updatedAt: meta.updatedAt.toISOString(),
      byline: byline(snapshot.authors.map((a) => a.displayName)),
      authorIds: snapshot.authors.map((a) => a.id),
      authors: snapshot.authors.map((a) => ({
        id: a.id,
        displayName: a.displayName,
        bio: a.bio ?? null,
        avatarUrl: (a.avatarAssetId && assets.get(a.avatarAssetId)) || null,
      })),
      categories: snapshot.categories,
    };
    return {
      post,
      template,
      publication: {
        name: publication.name,
        logoUrl: publication.logo
          ? this.assets.urlFor(publication.logo.storageKey)
          : null,
        mailingAddress: publication.emailSettings?.mailingAddress ?? null,
      },
      publicHref:
        meta.live && (publication.emailSettings?.showReadOnline ?? true)
          ? postUrl
          : null,
      postUrl,
      baseUrl: this.config.webOrigin,
    };
  }

  private async fail(sendId: string, message: string) {
    await this.prisma.$transaction(async (tx) => {
      const { postId, scheduledAt } = await tx.emailSend.update({
        where: { id: sendId },
        data: { status: 'FAILED', lastError: message, lockedUntil: null },
        select: { postId: true, scheduledAt: true },
      });
      if (postId && scheduledAt) await releasePost(tx, postId);
    });
    this.logger.warn(`Send ${sendId} failed: ${message}`);
  }

  requireSending() {
    if (this.config.mode === 'off')
      throw apiError(
        503,
        'email_unavailable',
        'Email sending is not configured on this server.',
      );
  }

  private renderFailure(err: unknown) {
    if (err instanceof RenderError)
      return apiError(400, 'cannot_render', err.message);
    this.logger.error(`Rendering failed: ${String(err)}`);
    return apiError(
      503,
      'render_unavailable',
      'We couldn’t build the email. Please try again in a minute.',
    );
  }
}

function audienceFilter(audience: PostAudience): Prisma.SubscriberWhereInput {
  // Paid posts go to paid subscribers; free-only posts to free ones.
  return audience === 'EVERYONE' ? {} : { tier: audience };
}

function emailOf(content: unknown): unknown {
  return content && typeof content === 'object' && 'email' in content
    ? ((content as { email?: unknown }).email ?? null)
    : null;
}

function list<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

/** Stored as `"Name" <address>` on the send, so a later settings change doesn't affect it. */
export function formatFrom(sender: Sender) {
  return `${JSON.stringify(sender.name.replace(/[\r\n]/g, ' '))} <${sender.address}>`;
}

export function parseFrom(value: string): { name: string; address: string } {
  const match = /^(".*") <([^<>]+)>$/.exec(value);
  if (!match) return { name: '', address: value };
  return { name: JSON.parse(match[1]) as string, address: match[2] };
}
