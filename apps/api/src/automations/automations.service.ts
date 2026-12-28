import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import type { Membership } from '../access/access.decorators.js';
import { hasPermission } from '../access/permissions.js';
import { apiError } from '../common/errors.js';
import { decodeCursor, literalContains, toPage } from '../common/pagination.js';
import type { Env } from '../config/env.js';
import { eligibleLink } from '../email/email-events.service.js';
import type { FormDefinition } from '../forms/form-rules.js';
import { Prisma } from '../generated/prisma/client.js';
import { ownerOf } from '../payments/stripe-accounts.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { startOfLocalMonth } from './workflow-schedule.js';
import {
  EMAIL_STARTER_KEYS,
  EMAIL_STARTER_META,
  WORKFLOW_STARTER_META,
  createEmailStarter,
} from './workflow-starters.js';
import {
  WORKFLOW_DEFAULTS,
  WORKFLOW_SCHEMA_VERSION,
  type OptionsQuery,
  type TriggerType,
} from './workflow.schemas.js';

const TRIGGERS: readonly {
  type: TriggerType;
  label: string;
  description: string;
  scratchAvailable: boolean;
}[] = [
  { type: 'SIGNUP', label: 'Signs up on your website', description: 'Starts when a new reader subscribes through your website.', scratchAvailable: true },
  { type: 'FORM_SUBMITTED', label: 'Submits a form', description: 'Starts after a verified submission to a selected live form.', scratchAvailable: true },
  { type: 'SEGMENT_JOINED', label: 'Joins a segment', description: 'Starts when an active reader joins a chosen segment.', scratchAvailable: true },
  { type: 'LINK_CLICKED', label: 'Clicks an email link', description: 'Starts when a reader clicks a tracked link in a sent email.', scratchAvailable: true },
  { type: 'QUIET', label: 'Goes quiet', description: 'Starts after a reader has no recorded opens for a set number of days.', scratchAvailable: true },
  { type: 'SPECIAL_DATE', label: 'Reaches a special date', description: 'Starts on a reader’s first signup anniversary.', scratchAvailable: true },
  { type: 'STARTS_PAYING', label: 'Starts paying', description: 'Starts when a reader begins a paid subscription.', scratchAvailable: true },
  { type: 'STOPS_PAYING', label: 'Stops paying', description: 'Starts when a reader’s paid access ends.', scratchAvailable: true },
  { type: 'PAYMENT_PROBLEM', label: 'Has a payment problem', description: 'Starts when a subscription renewal invoice fails to charge.', scratchAvailable: true },
  { type: 'FREE_OPEN_THRESHOLD', label: 'Opens five emails while free', description: 'Starter trigger: starts when a free reader opens a set number of distinct emails.', scratchAvailable: false },
];

/** Triggers enabled in this milestone. Later slices enable each source once wired and tested. */
const ENABLED_TRIGGERS: ReadonlySet<TriggerType> = new Set();
const TRACKED_LINK_LOOKBACK_DAYS = 90;
const DAY_MS = 86_400_000;
const uuidCheck = z.uuid();
const sha256Hex = /^[0-9a-f]{64}$/;

const forbidden = () => apiError(403, 'forbidden', 'Your role in this publication does not allow this');
const invalidCursor = () => apiError(400, 'invalid_cursor', 'Invalid page cursor');

function decodeUuidCursor<K extends string>(cursor: string, keys: readonly K[], idKey: K) {
  const decoded = decodeCursor(cursor, keys);
  if (!uuidCheck.safeParse(decoded[idKey]).success) throw invalidCursor();
  return decoded;
}

function namePageWhere(publicationId: string, query: OptionsQuery) {
  const after = query.cursor ? decodeUuidCursor(query.cursor, ['name', 'id'] as const, 'id') : null;
  return {
    publicationId,
    ...(query.search && { name: literalContains(query.search) }),
    ...(after && { OR: [{ name: { gt: after.name } }, { name: after.name, id: { gt: after.id } }] }),
  };
}

@Injectable()
export class AutomationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async catalog(m: Membership) {
    const admissionEnabled = this.config.get('AUTOMATIONS_ADMISSION_ENABLED', { infer: true });
    const dispatchEnabled = this.config.get('AUTOMATIONS_DISPATCH_ENABLED', { infer: true });
    const formConfirmationEnabled = this.config.get('AUTOMATIONS_FORM_CONFIRMATION_ENABLED', { infer: true });
    const paymentsAvailable = hasPermission(m.role, 'plans.manage')
      ? await this.isPaymentsReady(m.publicationId)
      : null;

    const availability = (type: TriggerType) =>
      type === 'FORM_SUBMITTED' && !formConfirmationEnabled
        ? { available: false, unavailableReason: 'form_identity_unavailable' as const }
        : !ENABLED_TRIGGERS.has(type)
          ? { available: false, unavailableReason: 'trigger_not_yet_available' as const }
          : { available: true, unavailableReason: null };

    return {
      schemaVersion: WORKFLOW_SCHEMA_VERSION,
      goals: WORKFLOW_STARTER_META.map((goal) => ({ ...goal, ...availability(goal.triggerType) })),
      triggers: TRIGGERS.map((entry) => ({ ...entry, ...availability(entry.type) })),
      emailStarters: EMAIL_STARTER_META,
      stepTypes: ['EMAIL', 'WAIT', 'CHECK', 'ADD_TAG', 'END'] as const,
      audiences: ['EVERYONE', 'SEGMENT'] as const,
      reEntryPolicies: ['ONCE', 'EVERY_TIME'] as const,
      checkRules: ['OPENED', 'CLICKED', 'PAID', 'IN_SEGMENT'] as const,
      waitUnits: ['HOUR', 'DAY', 'WEEK'] as const,
      defaults: WORKFLOW_DEFAULTS,
      capabilities: {
        admissionEnabled,
        dispatchEnabled,
        formConfirmationEnabled,
        readerTimezone: false,
        websiteClicks: false,
        externalLinkVerification: false,
        paymentsAvailable,
      },
    };
  }

  async options(m: Membership, query: OptionsQuery) {
    switch (query.kind) {
      case 'forms':
        if (!hasPermission(m.role, 'forms.read')) throw forbidden();
        return this.formOptions(m.publicationId, query);
      case 'plans': {
        if (!hasPermission(m.role, 'plans.manage')) throw forbidden();
        const rows = await this.prisma.paidPlan.findMany({
          where: namePageWhere(m.publicationId, query),
          select: { id: true, name: true, status: true },
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
          take: query.limit + 1,
        });
        return toPage(rows, query.limit, (r) => ({ name: r.name, id: r.id }), (r) => r);
      }
      case 'tags': {
        const rows = await this.prisma.tag.findMany({
          where: namePageWhere(m.publicationId, query),
          select: { id: true, name: true },
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
          take: query.limit + 1,
        });
        return toPage(rows, query.limit, (r) => ({ name: r.name, id: r.id }), (r) => r);
      }
      case 'segments': {
        const rows = await this.prisma.segment.findMany({
          where: { ...namePageWhere(m.publicationId, query), systemKey: null },
          select: { id: true, name: true, type: true, _count: { select: { members: true } } },
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
          take: query.limit + 1,
        });
        return toPage(
          rows,
          query.limit,
          (r) => ({ name: r.name, id: r.id }),
          (r) => ({ id: r.id, name: r.name, type: r.type, memberCount: r._count.members }),
        );
      }
      case 'sent_emails':
        return this.sentEmailOptions(m.publicationId, query);
      case 'starters':
        return this.starterOptions(m.publicationId, query);
      case 'tracked_links':
        return this.trackedLinkOptions(m.publicationId, query);
    }
  }

  private async isPaymentsReady(publicationId: string): Promise<boolean> {
    if (!this.config.get('STRIPE_SECRET_KEY', { infer: true })) return false;
    const ownerId = await ownerOf(this.prisma, publicationId).catch(() => null);
    if (!ownerId) return false;
    const account = await this.prisma.stripeAccount.findUnique({
      where: { userId: ownerId },
      select: { status: true },
    });
    return account?.status === 'READY';
  }

  private async formOptions(publicationId: string, query: OptionsQuery) {
    const [pub, rows] = await Promise.all([
      this.prisma.publication.findUnique({ where: { id: publicationId }, select: { timezone: true } }),
      this.prisma.form.findMany({
        where: namePageWhere(publicationId, query),
        select: {
          id: true,
          name: true,
          isLive: true,
          acceptingSubmissions: true,
          currentVersion: { select: { version: true, definition: true } },
        },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take: query.limit + 1,
      }),
    ]);

    const ids = rows.slice(0, query.limit).map((r) => r.id);
    const monthCounts = ids.length
      ? await this.prisma.formSubmission.groupBy({
          by: ['formId'],
          where: { publicationId, formId: { in: ids }, createdAt: { gte: startOfLocalMonth(new Date(), pub?.timezone) } },
          _count: { _all: true },
        })
      : [];
    const byForm = new Map(monthCounts.map((c) => [c.formId, c._count._all]));

    return toPage(
      rows,
      query.limit,
      (row) => ({ name: row.name, id: row.id }),
      (row) => {
        const def = row.currentVersion?.definition as FormDefinition | undefined;
        const fields = def?.fields ?? [];
        return {
          id: row.id,
          name: row.name,
          isLive: row.isLive,
          acceptingSubmissions: row.acceptingSubmissions,
          version: row.currentVersion?.version ?? null,
          subscriberOnboarding: !!def?.subscriberOnboarding,
          monthSubmissions: byForm.get(row.id) ?? 0,
          emailFields: fields.filter((f) => f.type === 'email').map((f) => ({ id: f.id, label: f.label })),
          checkboxFields: fields.filter((f) => f.type === 'checkbox').map((f) => ({ id: f.id, label: f.label })),
        };
      },
    );
  }

  private async sentEmailOptions(publicationId: string, query: OptionsQuery) {
    const after = query.cursor ? decodeUuidCursor(query.cursor, ['createdAt', 'id'] as const, 'id') : null;
    const afterDate = after ? new Date(after.createdAt) : null;
    if (afterDate && Number.isNaN(afterDate.getTime())) throw invalidCursor();

    const rows = await this.prisma.emailSend.findMany({
      where: {
        publicationId,
        OR: [{ status: 'SENT' }, { sentCount: { gt: 0 } }],
        ...(query.search && { subject: literalContains(query.search) }),
        ...(afterDate && after && {
          AND: [{ OR: [{ createdAt: { lt: afterDate } }, { createdAt: afterDate, id: { lt: after.id } }] }],
        }),
      },
      select: { id: true, postId: true, subject: true, sentCount: true, startedAt: true, completedAt: true, createdAt: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
    });

    return toPage(
      rows,
      query.limit,
      (r) => ({ createdAt: r.createdAt.toISOString(), id: r.id }),
      (r) => ({
        id: r.id,
        postId: r.postId,
        subject: r.subject,
        sentCount: r.sentCount,
        sentAt: (r.completedAt ?? r.startedAt ?? r.createdAt).toISOString(),
      }),
    );
  }

  private async starterOptions(publicationId: string, query: OptionsQuery) {
    const pub = await this.prisma.publication.findUnique({ where: { id: publicationId }, select: { name: true, brandColor: true } });
    const needle = query.search?.toLowerCase();
    const after = query.cursor ? decodeCursor(query.cursor, ['key'] as const) : null;

    const all = [...EMAIL_STARTER_KEYS]
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
      .map((key) => createEmailStarter(key, { name: pub?.name ?? 'Your publication', brandColor: pub?.brandColor }))
      .filter((item) => {
        if (after && item.key <= after.key) return false;
        return !needle || [item.name, item.description, item.subject].some((s) => s.toLowerCase().includes(needle));
      });

    return toPage(
      all.slice(0, query.limit + 1),
      query.limit,
      (r) => ({ key: r.key }),
      ({ key, starterVersion, name, description, subject, preheader }) => ({ key, starterVersion, name, description, subject, preheader }),
    );
  }

  /** Distinct eligible tracked click URLs, bounded to 90-day sends unless scoped by sendId/postId, with SHA-256 cursor. */
  private async trackedLinkOptions(publicationId: string, query: OptionsQuery) {
    const after = query.cursor ? decodeCursor(query.cursor, ['h'] as const) : null;
    if (after && !sha256Hex.test(after.h)) throw invalidCursor();

    const since = new Date(Date.now() - TRACKED_LINK_LOOKBACK_DAYS * DAY_MS);
    const sendFilter = query.sendId
      ? Prisma.sql`AND s.id = ${query.sendId}::uuid`
      : query.postId
        ? Prisma.sql`AND s.post_id = ${query.postId}::uuid`
        : Prisma.sql`AND s.created_at >= ${since}`;
    const postFilter = query.sendId && query.postId ? Prisma.sql`AND s.post_id = ${query.postId}::uuid` : Prisma.empty;
    const searchFilter = query.search
      ? Prisma.sql`AND e.url ILIKE ${`%${literalContains(query.search).contains}%`} ESCAPE '\\'`
      : Prisma.empty;
    const havingCursor = after
      ? Prisma.sql`HAVING encode(sha256(convert_to(e.url, 'UTF8')), 'hex') > ${after.h}`
      : Prisma.empty;

    const rows = await this.prisma.$queryRaw<
      { url: string; urlHash: string; clickCount: number; lastClickedAt: Date | null }[]
    >(Prisma.sql`
      SELECT
        e.url,
        encode(sha256(convert_to(e.url, 'UTF8')), 'hex') AS "urlHash",
        COUNT(*)::int AS "clickCount",
        MAX(e.occurred_at) AS "lastClickedAt"
      FROM email_sends s
      JOIN email_events e ON e.send_id = s.id AND e.type = 'CLICKED'
      WHERE s.publication_id = ${publicationId}::uuid
        ${sendFilter}
        ${postFilter}
        AND e.url IS NOT NULL
        AND e.url ~* '^https?://[^/\\s]+'
        AND e.url !~* '^https?://[^/?#]+/(v1/public/)?unsubscribe([/?#]|$)'
        ${searchFilter}
      GROUP BY e.url
      ${havingCursor}
      ORDER BY "urlHash" ASC
      LIMIT ${query.limit + 1}
    `);

    const eligible = rows.filter((r) => eligibleLink(r.url) !== null);
    return toPage(
      eligible,
      query.limit,
      (r) => ({ h: r.urlHash }),
      (r) => ({ url: r.url, clickCount: r.clickCount, lastClickedAt: r.lastClickedAt?.toISOString() ?? null }),
    );
  }
}
