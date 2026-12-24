import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Interval } from '@nestjs/schedule';
import { Mailer } from '@nestjs/mail';
import type { Membership } from '../access/access.decorators.js';
import { AssetsService } from '../assets/assets.service.js';
import { apiError } from '../common/errors.js';
import type { Env } from '../config/env.js';
import { Prisma, type PostAudience } from '../generated/prisma/client.js';
import { byline } from '../posts/post-rules.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  insertSendRecipientsQuery,
  lockCampaignSegmentsForPublish,
} from '../segments/campaign-audience.js';
import { EmailConfig } from './email.config.js';
import {
  NewsletterRenderer,
  RenderError,
  type RenderInput,
  type RenderPost,
} from './newsletter-renderer.js';
import { SendPacer } from './send-pacer.js';
import { SenderDomainsService, type Sender } from './sender-domains.service.js';
import {
  escapeHtml,
  mailErrorMessage,
  personalize,
  SubscriberMailer,
  type Recipient,
} from './subscriber-mailer.js';

const BATCH = 50;
const LEASE_MS = 2 * 60_000;
/** This many failures in a row means the problem isn't the recipients: stop and report it. */
const FAILURE_STREAK = 20;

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
} satisfies Prisma.EmailSendSelect;

/**
 * Emails published posts to subscribers.
 *
 * Publishing a post with "Send email" on, for the first time, queues a send. A worker
 * in this process renders it once (the post's own email layout, copied from the
 * template the writer chose), then emails active subscribers in batches, each with
 * their own unsubscribe link and one-click List-Unsubscribe header, From the
 * publication's verified address or its free one. A delivery row is written before each
 * email goes to SES, so a restart picks up where it stopped and never emails anyone twice.
 */
@Injectable()
export class NewslettersService {
  private readonly logger = new Logger(NewslettersService.name);
  private working = false;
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
   * Called inside the publish transaction. Only a post's first publish emails it:
   * republishing a correction, or a post published before email existed, sends nothing.
   */
  async queueForPublish(
    tx: Prisma.TransactionClient,
    input: {
      publicationId: string;
      postId: string;
      versionId: string;
      firstPublish: boolean;
      sendEmail: boolean;
      audience: PostAudience;
      emailAudience: PostAudience | null;
      includeSegments: readonly string[];
      excludeSegments: readonly string[];
      subject: string;
      preheader: string;
      templateId: string | null;
      userId: string;
    },
  ) {
    if (!input.firstPublish || !input.sendEmail) return;
    const existing = await tx.emailSend.findFirst({
      where: { postId: input.postId },
      select: { id: true },
    });
    if (existing) return;
    const hasSegments =
      input.includeSegments.length > 0 || input.excludeSegments.length > 0;
    if (hasSegments) {
      await lockCampaignSegmentsForPublish(
        tx,
        input.publicationId,
        input.includeSegments,
        input.excludeSegments,
      );
    }
    const audience = input.emailAudience ?? input.audience;
    const send = await tx.emailSend.create({
      data: {
        publicationId: input.publicationId,
        postId: input.postId,
        postVersionId: input.versionId,
        templateId: input.templateId,
        subject: input.subject,
        previewText: input.preheader || null,
        audience,
        includeSegments: [...input.includeSegments],
        excludeSegments: [...input.excludeSegments],
        status: 'QUEUED',
        createdById: input.userId,
        sentById: input.userId,
      },
      select: { id: true },
    });
    if (hasSegments) {
      const recipientCount = await tx.$executeRaw(
        insertSendRecipientsQuery(
          send.id,
          input.publicationId,
          audience,
          input.includeSegments,
          input.excludeSegments,
        ),
      );
      await tx.emailSend.update({
        where: { id: send.id },
        data: { recipientCount },
      });
    }
  }

  async list(publicationId: string, postId?: string) {
    const sends = await this.prisma.emailSend.findMany({
      where: { publicationId, ...(postId ? { postId } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: SEND_VIEW,
    });
    return { sends };
  }

  /** Sends a failed send again to the subscribers it didn't reach. */
  async retry(publicationId: string, sendId: string) {
    const send = await this.prisma.emailSend.findFirst({
      where: { id: sendId, publicationId },
      select: { status: true },
    });
    if (!send) throw apiError(404, 'not_found', 'Email not found');
    if (send.status !== 'FAILED')
      throw apiError(
        409,
        'not_failed',
        'Only a failed email can be sent again',
      );
    await this.prisma.$transaction([
      this.prisma.emailDelivery.deleteMany({
        where: { sendId, messageId: null },
      }),
      this.prisma.emailSend.update({
        where: { id: sendId },
        data: {
          status: 'QUEUED',
          lastError: null,
          lockedUntil: null,
          failedCount: 0,
        },
      }),
    ]);
    return this.prisma.emailSend.findUniqueOrThrow({
      where: { id: sendId },
      select: SEND_VIEW,
    });
  }

  /** Emails the current draft to the person asking, so they can check it in a real inbox. */
  async sendTest(m: Membership, postId: string) {
    const [post, user] = await Promise.all([
      this.prisma.post.findFirst({
        where: {
          id: postId,
          publicationId: m.publicationId,
          deletedAt: null,
        },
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
      }),
      this.prisma.user.findUniqueOrThrow({
        where: { id: m.userId },
        select: { email: true, name: true },
      }),
    ]);
    if (!post) throw apiError(404, 'not_found', 'Post not found');
    this.requireSending();
    const snapshot: Snapshot = {
      ...post,
      authors: post.authors.map((a) => a.author),
      categories: post.categories.map((c) => c.category),
    };
    let rendered;
    try {
      rendered = await this.renderer.render(
        await this.renderInput(m.publicationId, post.id, snapshot, {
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
    const sender = await this.senders.senderFor(m.publicationId);
    const firstName = user.name?.trim().split(/\s+/)[0] ?? null;
    try {
      await this.mailer.send({
        from: { name: sender.name, address: sender.address },
        ...(sender.replyTo ? { replyTo: sender.replyTo } : {}),
        to: user.email,
        subject: `[Test] ${personalize(rendered.subject, firstName, false)}`,
        html: personalize(rendered.html, firstName, true).replaceAll(
          '{{unsubscribe_url}}',
          escapeHtml(
            new URL('/unsubscribe?test=1', this.config.webOrigin).href,
          ),
        ),
        retry: false,
      });
    } catch (err) {
      this.logger.warn(`Test email for post ${postId} failed: ${String(err)}`);
      throw apiError(
        503,
        'email_failed',
        `We couldn’t send the test email: ${mailErrorMessage(err)}`,
      );
    }
    return { to: user.email, from: sender.address };
  }

  @Interval(5_000)
  async tick() {
    if (this.working || this.config.mode === 'test') return;
    this.working = true;
    try {
      while (await this.work()) {
        // keep going while there are sends to work on
      }
    } catch (err) {
      this.logger.error(`Newsletter worker: ${String(err)}`);
    } finally {
      this.working = false;
    }
  }

  /** Claims one queued (or abandoned) send and works on it. False when there's none. */
  async work(): Promise<boolean> {
    const [claimed] = await this.prisma.$queryRaw<{ id: string }[]>`
      UPDATE email_sends
      SET status = 'SENDING',
          locked_until = now() + ${`${LEASE_MS} milliseconds`}::interval,
          started_at = coalesce(started_at, now()),
          updated_at = now()
      WHERE id = (
        SELECT id FROM email_sends
        WHERE status IN ('QUEUED', 'SENDING')
          AND (locked_until IS NULL OR locked_until < now())
        ORDER BY created_at
        LIMIT 1
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id`;
    if (!claimed) return false;
    try {
      await this.process(claimed.id);
    } catch (err) {
      // Something unexpected (the database, the renderer down): the lease runs out and
      // the send is picked up again.
      this.logger.error(`Send ${claimed.id}: ${String(err)}`);
      return false;
    }
    return true;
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
        includeSegments: true,
        excludeSegments: true,
        html: true,
        subject: true,
        fromAddress: true,
        replyTo: true,
      },
    });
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
    const hasSegments =
      send.includeSegments.length > 0 || send.excludeSegments.length > 0;
    let afterId: string | null = null;
    let streak = 0;

    for (;;) {
      await this.prisma.emailSend.update({
        where: { id: sendId },
        data: { lockedUntil: new Date(Date.now() + LEASE_MS) },
      });
      const batch: Recipient[] = hasSegments
        ? await this.nextSegmentBatch(sendId, send.publicationId, afterId)
        : await this.prisma.subscriber.findMany({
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
      if (hasSegments) afterId = batch.at(-1)!.id;
      // Claim before sending: a crash from here on skips these people rather than
      // emailing them twice. Lock surviving active rows so a concurrent delete
      // skips the reader instead of failing the foreign key.
      const claimed = await this.prisma.$queryRaw<{ subscriberId: string }[]>`
        WITH targets AS MATERIALIZED (
          SELECT id FROM subscribers
          WHERE publication_id = ${send.publicationId}::uuid
            AND status = 'ACTIVE'::"SubscriberStatus"
            AND id = ANY(${batch.map((s) => s.id)}::uuid[])
          ORDER BY id
          FOR KEY SHARE
        )
        INSERT INTO email_deliveries (send_id, subscriber_id)
        SELECT ${sendId}::uuid, id FROM targets
        ON CONFLICT DO NOTHING
        RETURNING subscriber_id AS "subscriberId"
      `;
      const claimedIds = new Set(claimed.map((row) => row.subscriberId));
      for (const subscriber of batch) {
        if (!claimedIds.has(subscriber.id)) continue;
        await this.pacer.turn();
        const active = await this.prisma.subscriber.findFirst({
          where: { id: subscriber.id, status: 'ACTIVE' },
          select: { id: true },
        });
        if (!active) {
          await this.prisma.emailDelivery.deleteMany({
            where: {
              sendId,
              subscriberId: subscriber.id,
              messageId: null,
              sentAt: null,
              error: null,
            },
          });
          continue;
        }
        const result = await this.deliver(send, from, subscriber);
        if (result.ok) {
          streak = 0;
          // Single statement outside a Prisma transaction so waiting behind a
          // long bulk delete cannot hit Prisma's 5 s transaction timeout.
          // Reading the CTE in WHERE makes PostgreSQL wait on the delivery row
          // before locking email_sends.
          await this.prisma.$executeRaw`
            WITH updated AS (
              UPDATE email_deliveries
              SET message_id = ${result.messageId}, sent_at = now()
              WHERE send_id = ${sendId}::uuid
                AND subscriber_id = ${subscriber.id}::uuid
              RETURNING send_id
            )
            UPDATE email_sends
            SET sent_count = sent_count + 1, updated_at = now()
            WHERE id = COALESCE((SELECT send_id FROM updated), ${sendId}::uuid)
          `;
        } else {
          streak++;
          await this.prisma.$executeRaw`
            WITH updated AS (
              UPDATE email_deliveries
              SET error = ${result.error.slice(0, 500)}
              WHERE send_id = ${sendId}::uuid
                AND subscriber_id = ${subscriber.id}::uuid
              RETURNING send_id
            )
            UPDATE email_sends
            SET failed_count = failed_count + 1, updated_at = now()
            WHERE id = COALESCE((SELECT send_id FROM updated), ${sendId}::uuid)
          `;
          if (streak >= FAILURE_STREAK)
            return this.fail(
              sendId,
              `Stopped after ${streak} emails in a row failed: ${result.error}`,
            );
        }
      }
    }

    // Keep the fixed recipient list if another overlapped worker still holds an
    // unfinished claim; if that worker later marks the send FAILED, retry needs it.
    const [finished] = await this.prisma.$queryRaw<
      { recipientCount: number }[]
    >`
      WITH cleaned AS (
        DELETE FROM email_send_recipients
        WHERE send_id = ${sendId}::uuid
          AND NOT EXISTS (
            SELECT 1 FROM email_deliveries
            WHERE send_id = ${sendId}::uuid
              AND message_id IS NULL
              AND sent_at IS NULL
              AND error IS NULL
          )
      )
      UPDATE email_sends
      SET status = 'SENT'::"EmailSendStatus",
          recipient_count = GREATEST(
            (SELECT count(*)::int FROM email_deliveries WHERE send_id = ${sendId}::uuid),
            sent_count + failed_count
          ),
          completed_at = now(),
          locked_until = NULL,
          updated_at = now()
      WHERE id = ${sendId}::uuid
      RETURNING recipient_count AS "recipientCount"
    `;
    this.logger.log(
      `Send ${sendId} finished: ${finished?.recipientCount ?? 0} recipients`,
    );
  }

  private nextSegmentBatch(
    sendId: string,
    publicationId: string,
    afterId: string | null,
  ): Promise<
    { id: string; email: string; name: string | null; subscribedAt: Date }[]
  > {
    const cursor = afterId
      ? Prisma.sql`AND r.subscriber_id > ${afterId}::uuid`
      : Prisma.empty;
    // Drive from the fixed recipient list in PK order and look up each active
    // subscriber via LATERAL LIMIT 1 so PostgreSQL cannot flip the join to scan
    // subscribers first when email_send_recipients has not been analyzed yet.
    return this.prisma.$queryRaw<
      { id: string; email: string; name: string | null; subscribedAt: Date }[]
    >`
      SELECT s.id, s.email, s.name, s.subscribed_at AS "subscribedAt"
      FROM (
        SELECT r.subscriber_id
        FROM email_send_recipients r
        WHERE r.send_id = ${sendId}::uuid
          ${cursor}
          AND NOT EXISTS (
            SELECT 1 FROM email_deliveries d
            WHERE d.send_id = r.send_id AND d.subscriber_id = r.subscriber_id
          )
        ORDER BY r.subscriber_id ASC
      ) pending
      JOIN LATERAL (
        SELECT id, email, name, subscribed_at
        FROM subscribers
        WHERE id = pending.subscriber_id
          AND publication_id = ${publicationId}::uuid
          AND status = 'ACTIVE'::"SubscriberStatus"
        LIMIT 1
      ) s ON true
      ORDER BY pending.subscriber_id ASC
      LIMIT ${BATCH}
    `;
  }

  /** Renders the email and fixes its sender. Null when the send can't go out. */
  private async prepare(send: {
    id: string;
    publicationId: string;
    audience: PostAudience;
    includeSegments: string[];
    excludeSegments: string[];
    postId: string | null;
    postVersionId: string | null;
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
            templateVersionId: version.post.emailTemplateVersionId,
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
    const tracking = await this.prisma.emailSettings.findUnique({
      where: { publicationId: send.publicationId },
      select: { trackOpens: true, trackClicks: true },
    });
    const hasSegments =
      send.includeSegments.length > 0 || send.excludeSegments.length > 0;
    const recipients = hasSegments
      ? ((
          await this.prisma.$queryRaw<{ count: number }[]>`
            SELECT count(*)::int AS count
            FROM (
              SELECT subscriber_id AS id
              FROM email_send_recipients
              WHERE send_id = ${send.id}::uuid
              INTERSECT
              SELECT id
              FROM subscribers
              WHERE publication_id = ${send.publicationId}::uuid
                AND status = 'ACTIVE'::"SubscriberStatus"
            ) active_recipients
          `
        )[0]?.count ?? 0)
      : await this.prisma.subscriber.count({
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
    await this.prisma.emailSend.update({
      where: { id: send.id },
      data: {
        ...prepared,
        trackOpens: tracking?.trackOpens ?? true,
        trackClicks: tracking?.trackClicks ?? true,
        previewText: rendered.preheader || null,
        recipientCount: recipients,
      },
    });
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
  ): Promise<{ ok: true; messageId: string } | { ok: false; error: string }> {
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
      return { ok: false, error: mailErrorMessage(err) };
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
    await this.prisma.emailSend.update({
      where: { id: sendId },
      data: { status: 'FAILED', lastError: message, lockedUntil: null },
    });
    this.logger.warn(`Send ${sendId} failed: ${message}`);
  }

  private requireSending() {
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
