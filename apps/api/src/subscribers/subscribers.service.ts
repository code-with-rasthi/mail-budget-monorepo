import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { z } from 'zod';
import { endRunsWithoutConsent } from '../automations/automation-reconciliation.js';
import { lockAutomationRegistryShared } from '../automations/automation-registry-lock.js';
import { recordSignupSignals } from '../automations/automation-signals.js';
import { apiError } from '../common/errors.js';
import {
  decodeCursor,
  literalContains,
  pageQuerySchema,
  toPage,
} from '../common/pagination.js';
import {
  Prisma,
  type Subscriber,
  type SubscriberStatus,
} from '../generated/prisma/client.js';
import { ReaderCheckoutService } from '../payments/reader-checkout.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SLUG_PATTERN } from '../publications/slug.js';
import { pathProblem } from '../website/page-paths.js';
import { ONBOARDING_FORM, savedInterestNames } from './onboarding-fields.js';
import { OnboardingTokens } from './onboarding-tokens.js';
import {
  clearUnsubscribedDoNotSendQuery,
  lookupDoNotSendQuery,
  type DoNotSendReason,
} from './do-not-send.js';
import { UnsubscribeTokens } from './unsubscribe-tokens.js';

export const subscriberListSchema = pageQuerySchema.extend({
  cursor: z.string().optional(),
  offset: z.coerce.number().int().min(0).max(2_147_483_647).default(0),
  includeTotal: z.stringbool({ truthy: ['true'], falsy: ['false'] }).optional(),
  tier: z.enum(['FREE', 'PAID']).optional(),
  q: z.string().trim().max(254).optional(),
});

const subscriberCursorToken = z.base64url().min(1).max(500);
const subscriberCursorKey = z.object({
  subscribedAt: z.iso
    .datetime({ precision: 3 })
    .transform((date) => new Date(date)),
  id: z.guid(),
});

function decodeSubscriberCursor(cursor: string) {
  if (subscriberCursorToken.safeParse(cursor).success) {
    const key = subscriberCursorKey.safeParse(
      decodeCursor(cursor, ['subscribedAt', 'id']),
    );
    if (key.success) return key.data;
  }
  throw apiError(400, 'invalid_cursor', 'Invalid page cursor');
}

type SubscriberListItem = Pick<
  Subscriber,
  'id' | 'name' | 'email' | 'status' | 'tier' | 'source' | 'subscribedAt'
>;

const DAY_MS = 86_400_000;
const dateKey = (timestamp: number) =>
  new Date(timestamp).toISOString().slice(0, 10);

function dayBuckets(
  today: number,
  days: number,
  step: number,
  counts: Map<string, number>,
) {
  const first = today - (days - 1) * DAY_MS;
  return Array.from({ length: Math.ceil(days / step) }, (_, index) => {
    const start = first + index * step * DAY_MS;
    const end = Math.min(start + (step - 1) * DAY_MS, today);
    let count = 0;
    for (let date = start; date <= end; date += DAY_MS) {
      count += counts.get(dateKey(date)) ?? 0;
    }
    return { start: dateKey(start), end: dateKey(end), count };
  });
}

@Injectable()
export class SubscribersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: UnsubscribeTokens,
    private readonly onboardingTokens: OnboardingTokens,
    private readonly config: ConfigService<Env, true>,
    private readonly checkout: ReaderCheckoutService,
  ) {}

  async subscribe(slug: string, email: string) {
    const publication =
      SLUG_PATTERN.test(slug) &&
      (await this.prisma.publication.findUnique({
        where: {
          slug,
          deletedAt: null,
          website: { is: { publishedVersionId: { not: null } } },
        },
        select: {
          id: true,
          website: {
            select: {
              subscriberOnboardingEnabled: true,
              subscriberOnboardingPageId: true,
              publishedVersionId: true,
            },
          },
        },
      }));
    if (!publication)
      throw apiError(
        404,
        'public_page_not_found',
        'Published website not found',
      );

    const website = publication.website;
    let onboardingPath: string | null = null;
    if (
      website?.subscriberOnboardingEnabled &&
      website.subscriberOnboardingPageId &&
      website.publishedVersionId
    ) {
      // Read only the live path. Draft renames take effect after the next publish.
      const [page] = await this.prisma.$queryRaw<{ path: string | null }[]>`
        SELECT page->>'path' AS path
        FROM website_versions AS version
        CROSS JOIN LATERAL jsonb_array_elements(version.snapshot->'pages') AS page
        WHERE version.id = ${website.publishedVersionId}::uuid
          AND page->>'id' = ${website.subscriberOnboardingPageId}
        LIMIT 1
      `;
      if (page?.path && !pathProblem(page.path, false))
        onboardingPath = page.path;
    }

    const subscriber = await this.addFromWebsite(publication.id, email);
    const checkoutToken = await this.checkout.offer(publication.id, subscriber?.id ?? null);
    if (!onboardingPath || !website?.subscriberOnboardingPageId)
      return { onboarding: null, checkoutToken };

    const token = await this.onboardingTokens.issue({
      // Duplicate signups receive the same response shape without access to the existing record.
      subscriberId: subscriber?.id ?? randomUUID(),
      publicationId: publication.id,
      pageId: website.subscriberOnboardingPageId,
    });
    return { onboarding: { path: onboardingPath, token }, checkoutToken };
  }

  /** The new subscriber, or null when this address was already on the list. */
  addFromWebsite(publicationId: string, email: string) {
    return this.prisma.$transaction(
      async (tx) => {
        // Shared registry lock before signup routing (§5 cutover invariant): serializes
        // with activation and welcome settings changes while allowing parallel signups.
        await lockAutomationRegistryShared(tx, publicationId);

        const tryInsert = async () => {
          const [row] = await tx.subscriber.createManyAndReturn({
            data: { publicationId, email, source: 'WEBSITE' },
            skipDuplicates: true,
            select: { id: true, automationConsentEpoch: true, createdAt: true },
          });
          return row;
        };
        const lockExisting = async () => {
          const [row] = await tx.$queryRaw<
            { id: string; status: SubscriberStatus }[]
          >`
            SELECT id, status::text AS status FROM subscribers
            WHERE publication_id = ${publicationId}::uuid AND email = ${email}
            FOR UPDATE
          `;
          return row;
        };

        // Deduplicate in PostgreSQL, so of several concurrent submissions only one creates
        // the subscriber and queues their welcome email. Lock any existing subscriber before
        // reading do_not_send to match bulk delete's lock order.
        let created = await tryInsert();
        let existing: { id: string; status: SubscriberStatus } | undefined;
        if (!created) {
          existing = await lockExisting();
          if (!existing) {
            created = await tryInsert();
            if (!created) {
              existing = await lockExisting();
              if (!existing) return null;
            }
          }
        }

        const [listed] = await tx.$queryRaw<{ reason: DoNotSendReason }[]>(
          lookupDoNotSendQuery(publicationId, email),
        );
        if (listed && listed.reason !== 'UNSUBSCRIBED') {
          if (created)
            await tx.subscriber.delete({ where: { id: created.id } });
          return null;
        }
        if (existing) {
          // Someone who unsubscribed may come back; bounced and complained addresses stay
          // off. subscribedAt stays the same: unsubscribe links are tied to it, so the links
          // in every email they ever got keep working.
          if (existing.status === 'UNSUBSCRIBED') {
            await tx.subscriber.update({
              where: { id: existing.id },
              data: { status: 'ACTIVE', unsubscribedAt: null },
            });
            if (listed)
              await tx.$executeRaw(
                clearUnsubscribedDoNotSendQuery(publicationId, email),
              );
          }
          return null;
        }
        if (listed)
          await tx.$executeRaw(
            clearUnsubscribedDoNotSendQuery(publicationId, email),
          );
        const settings = await tx.emailSettings.findUnique({
          where: { publicationId },
          select: { welcomeEmailEnabled: true },
        });
        if (settings?.welcomeEmailEnabled)
          await tx.welcomeEmail.create({
            data: { subscriberId: created!.id, publicationId },
          });
        await recordSignupSignals(tx, {
          publicationId,
          subscriberId: created!.id,
          consentEpoch: created!.automationConsentEpoch,
          occurredAt: created!.createdAt,
        });
        return { id: created!.id };
      },
      { maxWait: 10_000, timeout: 35_000 },
    );
  }

  async unsubscribeLink(publicationId: string, subscriberId: string) {
    const subscriber = await this.prisma.subscriber.findUnique({
      where: { id: subscriberId, publicationId },
      select: { subscribedAt: true },
    });
    if (!subscriber) throw apiError(404, 'subscriber_not_found', 'Subscriber not found');
    const token = await this.tokens.sign({
      subscriberId,
      publicationId,
      subscribedAt: subscriber.subscribedAt,
    });
    const url = new URL('/unsubscribe', this.config.get('WEB_ORIGIN', { infer: true }));
    url.searchParams.set('token', token);
    return { url: url.href };
  }

  async unsubscribe(token: string) {
    const claims = await this.tokens.verify(token);
    if (!claims)
      throw apiError(404, 'invalid_unsubscribe_link', 'This unsubscribe link is invalid');

    // Scope the update to the exact subscription. Repeated confirmations are harmless.
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.subscriber.updateMany({
        where: {
          id: claims.subscriberId,
          publicationId: claims.publicationId,
          subscribedAt: claims.subscribedAt,
          status: 'ACTIVE',
          publication: { deletedAt: null },
        },
        data: { status: 'UNSUBSCRIBED', unsubscribedAt: now },
      });
      if (count) await endRunsWithoutConsent(tx, [claims.subscriberId], now);
    });
  }

  async summary(publicationId: string) {
    const now = new Date();
    const year = now.getUTCFullYear();
    const month = now.getUTCMonth();
    const today = Date.UTC(year, month, now.getUTCDate());
    const firstMonth = new Date(Date.UTC(year, month - 11, 1));
    const [byStatus, daily] = await Promise.all([
      this.prisma.subscriber.groupBy({
        by: ['status'],
        where: { publicationId },
        _count: { _all: true },
      }),
      this.prisma.$queryRaw<{ day: string; count: number }[]>`
        SELECT to_char(subscribed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
               count(*)::int AS count
        FROM subscribers
        WHERE publication_id = ${publicationId}::uuid
          AND subscribed_at >= ${firstMonth}
          AND subscribed_at <= ${now}
        GROUP BY 1
      `,
    ]);

    const dayCounts = new Map(daily.map(({ day, count }) => [day, count]));
    const monthCounts = new Map<string, number>();
    for (const { day, count } of daily) {
      const key = day.slice(0, 7);
      monthCounts.set(key, (monthCounts.get(key) ?? 0) + count);
    }
    const months = Array.from({ length: 12 }, (_, index) => {
      const start = dateKey(Date.UTC(year, month - 11 + index, 1));
      const end = dateKey(
        Math.min(today, Date.UTC(year, month - 10 + index, 0)),
      );
      return { start, end, count: monthCounts.get(start.slice(0, 7)) ?? 0 };
    });

    return {
      active:
        byStatus.find(({ status }) => status === 'ACTIVE')?._count._all ?? 0,
      total: byStatus.reduce((count, group) => count + group._count._all, 0),
      growth: {
        '30d': dayBuckets(today, 30, 1, dayCounts),
        '90d': dayBuckets(today, 90, 7, dayCounts),
        '12m': months,
      },
    };
  }

  async list(
    publicationId: string,
    {
      limit,
      offset,
      cursor,
      tier,
      q,
      includeTotal,
    }: z.infer<typeof subscriberListSchema>,
  ) {
    const after =
      cursor === undefined ? undefined : decodeSubscriberCursor(cursor);
    if (after && offset !== 0)
      throw apiError(400, 'invalid_cursor', 'Use either a cursor or an offset');

    const match = q ? literalContains(q) : undefined;
    const pattern = match ? `%${match.contains}%` : undefined;
    const rowsQuery = this.prisma.$queryRaw<SubscriberListItem[]>`
      SELECT id, name, email, status, tier, source, subscribed_at AS "subscribedAt"
      FROM subscribers
      WHERE publication_id = ${publicationId}::uuid
        ${tier ? Prisma.sql`AND tier = ${tier}::"SubscriberTier"` : Prisma.empty}
        ${pattern ? Prisma.sql`AND (name ILIKE ${pattern} OR email ILIKE ${pattern})` : Prisma.empty}
        ${after ? Prisma.sql`AND (subscribed_at, id) < (${after.subscribedAt}::timestamptz, ${after.id}::uuid)` : Prisma.empty}
      ORDER BY subscribed_at DESC, id DESC
      LIMIT ${limit + 1} OFFSET ${offset}
    `;
    // Older clients expect a total on offset pages. Cursor pages default to rows only.
    const [rows, total] =
      (includeTotal ?? !after)
        ? await this.prisma.$transaction([
            rowsQuery,
            this.prisma.subscriber.count({
              where: {
                publicationId,
                tier,
                ...(match && { OR: [{ name: match }, { email: match }] }),
              },
            }),
          ])
        : [await rowsQuery];

    return {
      ...toPage(
        rows,
        limit,
        ({ subscribedAt, id }) => ({
          subscribedAt: subscribedAt.toISOString(),
          id,
        }),
        (row) => row,
      ),
      ...(total !== undefined && { total }),
    };
  }

  async interests(publicationId: string, subscriberId: string) {
    const [subscriber, field] = await Promise.all([
      this.prisma.subscriber.findUnique({
        where: { id: subscriberId, publicationId },
        select: { metadata: true },
      }),
      this.prisma.subscriberCustomField.findUnique({
        where: {
          publicationId_key: {
            publicationId,
            key: ONBOARDING_FORM.interestsFieldId,
          },
        },
        select: { id: true, options: true },
      }),
    ]);
    if (!subscriber)
      throw apiError(404, 'subscriber_not_found', 'Subscriber not found');

    return { interests: savedInterestNames(subscriber.metadata, field) };
  }
}
