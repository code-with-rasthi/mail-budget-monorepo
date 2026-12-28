import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import type { Membership } from '../access/access.decorators.js';
import { hasPermission } from '../access/permissions.js';
import { apiError } from '../common/errors.js';
import { decodeCursor, toPage } from '../common/pagination.js';
import type { Env } from '../config/env.js';
import type { FormDefinition } from '../forms/form-rules.js';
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
  isEligibleTrackedHttpUrl,
  type OptionsQuery,
  type TriggerType,
} from './workflow.schemas.js';

interface TriggerCatalogEntry {
  type: TriggerType;
  label: string;
  description: string;
  scratchAvailable: boolean;
}

const TRIGGERS: readonly TriggerCatalogEntry[] = [
  {
    type: 'SIGNUP',
    label: 'Signs up on your website',
    description: 'Starts when a new reader subscribes through your website.',
    scratchAvailable: true,
  },
  {
    type: 'FORM_SUBMITTED',
    label: 'Submits a form',
    description: 'Starts after a verified submission to a selected live form.',
    scratchAvailable: true,
  },
  {
    type: 'SEGMENT_JOINED',
    label: 'Joins a segment',
    description: 'Starts when an active reader joins a chosen segment.',
    scratchAvailable: true,
  },
  {
    type: 'LINK_CLICKED',
    label: 'Clicks an email link',
    description: 'Starts when a reader clicks a tracked link in a sent email.',
    scratchAvailable: true,
  },
  {
    type: 'QUIET',
    label: 'Goes quiet',
    description: 'Starts after a reader has no recorded opens for a set number of days.',
    scratchAvailable: true,
  },
  {
    type: 'SPECIAL_DATE',
    label: 'Reaches a special date',
    description: 'Starts on a reader’s first signup anniversary.',
    scratchAvailable: true,
  },
  {
    type: 'STARTS_PAYING',
    label: 'Starts paying',
    description: 'Starts when a reader begins a paid subscription.',
    scratchAvailable: true,
  },
  {
    type: 'STOPS_PAYING',
    label: 'Stops paying',
    description: 'Starts when a reader’s paid access ends.',
    scratchAvailable: true,
  },
  {
    type: 'PAYMENT_PROBLEM',
    label: 'Has a payment problem',
    description: 'Starts when a subscription renewal invoice fails to charge.',
    scratchAvailable: true,
  },
  {
    type: 'FREE_OPEN_THRESHOLD',
    label: 'Opens five emails while free',
    description:
      'Starter trigger: starts when a free reader opens a set number of distinct emails.',
    scratchAvailable: false,
  },
] as const;

/** Triggers enabled in this milestone. Later slices enable each source once wired and tested. */
const ENABLED_TRIGGERS: ReadonlySet<TriggerType> = new Set();

const containing = (text: string) => ({
  contains: text.replace(/[\\%_]/g, '\\$&'),
  mode: 'insensitive' as const,
});

function forbidden() {
  return apiError(
    403,
    'forbidden',
    'Your role in this publication does not allow this',
  );
}

const uuidCheck = z.uuid();

function decodeUuidCursor<K extends string>(
  cursor: string,
  keys: readonly K[],
  idKey: K,
): Record<K, string> {
  const decoded = decodeCursor(cursor, keys);
  if (!uuidCheck.safeParse(decoded[idKey]).success) {
    throw apiError(400, 'invalid_cursor', 'Invalid page cursor');
  }
  return decoded;
}

function decodeDateCursor(cursor: string): { createdAt: Date; id: string } {
  const decoded = decodeUuidCursor(cursor, ['createdAt', 'id'] as const, 'id');
  const createdAt = new Date(decoded.createdAt);
  if (Number.isNaN(createdAt.getTime())) {
    throw apiError(400, 'invalid_cursor', 'Invalid page cursor');
  }
  return { createdAt, id: decoded.id };
}

@Injectable()
export class AutomationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async catalog(m: Membership) {
    const admissionEnabled = this.config.get('AUTOMATIONS_ADMISSION_ENABLED', {
      infer: true,
    });
    const dispatchEnabled = this.config.get('AUTOMATIONS_DISPATCH_ENABLED', {
      infer: true,
    });
    const formConfirmationEnabled = this.config.get(
      'AUTOMATIONS_FORM_CONFIRMATION_ENABLED',
      { infer: true },
    );

    const paymentsAvailable = hasPermission(m.role, 'plans.manage')
      ? await this.isPaymentsReady(m.publicationId)
      : null;

    const triggerAvailability = (type: TriggerType) => {
      if (type === 'FORM_SUBMITTED' && !formConfirmationEnabled) {
        return {
          available: false,
          unavailableReason: 'form_identity_unavailable' as const,
        };
      }
      if (!ENABLED_TRIGGERS.has(type)) {
        return {
          available: false,
          unavailableReason: 'trigger_not_yet_available' as const,
        };
      }
      return { available: true, unavailableReason: null };
    };

    const triggers = TRIGGERS.map((entry) => ({
      ...entry,
      ...triggerAvailability(entry.type),
    }));

    const goals = WORKFLOW_STARTER_META.map((goal) => ({
      ...goal,
      ...triggerAvailability(goal.triggerType),
    }));

    return {
      schemaVersion: WORKFLOW_SCHEMA_VERSION,
      goals,
      triggers,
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
      case 'plans':
        if (!hasPermission(m.role, 'plans.manage')) throw forbidden();
        return this.planOptions(m.publicationId, query);
      case 'tags':
        return this.tagOptions(m.publicationId, query);
      case 'segments':
        return this.segmentOptions(m.publicationId, query);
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
    const owner = await this.prisma.publicationMember.findFirst({
      where: { publicationId, role: 'OWNER', status: 'ACTIVE' },
      orderBy: [{ createdAt: 'asc' }, { userId: 'asc' }],
      select: { userId: true },
    });
    if (!owner) return false;
    const account = await this.prisma.stripeAccount.findUnique({
      where: { userId: owner.userId },
      select: { status: true },
    });
    return account?.status === 'READY';
  }

  private async formOptions(publicationId: string, query: OptionsQuery) {
    const after = query.cursor
      ? decodeUuidCursor(query.cursor, ['name', 'id'] as const, 'id')
      : null;
    const [pub, rows] = await Promise.all([
      this.prisma.publication.findUnique({
        where: { id: publicationId },
        select: { timezone: true },
      }),
      this.prisma.form.findMany({
        where: {
          publicationId,
          ...(query.search && { name: containing(query.search) }),
          ...(after && {
            OR: [
              { name: { gt: after.name } },
              { name: after.name, id: { gt: after.id } },
            ],
          }),
        },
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

    const pageRows = rows.slice(0, query.limit);
    const ids = pageRows.map((r) => r.id);
    const monthStart = startOfLocalMonth(new Date(), pub?.timezone);
    const monthCounts = ids.length
      ? await this.prisma.formSubmission.groupBy({
          by: ['formId'],
          where: {
            publicationId,
            formId: { in: ids },
            createdAt: { gte: monthStart },
          },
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
          emailFields: fields
            .filter((f) => f.type === 'email')
            .map((f) => ({ id: f.id, label: f.label })),
          checkboxFields: fields
            .filter((f) => f.type === 'checkbox')
            .map((f) => ({ id: f.id, label: f.label })),
        };
      },
    );
  }

  /** Paid plans without prices or Stripe account details (§5). */
  private async planOptions(publicationId: string, query: OptionsQuery) {
    const after = query.cursor
      ? decodeUuidCursor(query.cursor, ['name', 'id'] as const, 'id')
      : null;
    const rows = await this.prisma.paidPlan.findMany({
      where: {
        publicationId,
        ...(query.search && { name: containing(query.search) }),
        ...(after && {
          OR: [
            { name: { gt: after.name } },
            { name: after.name, id: { gt: after.id } },
          ],
        }),
      },
      select: { id: true, name: true, status: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: query.limit + 1,
    });

    return toPage(
      rows,
      query.limit,
      (row) => ({ name: row.name, id: row.id }),
      (row) => ({ id: row.id, name: row.name, status: row.status }),
    );
  }

  private async tagOptions(publicationId: string, query: OptionsQuery) {
    const after = query.cursor
      ? decodeUuidCursor(query.cursor, ['name', 'id'] as const, 'id')
      : null;
    const rows = await this.prisma.tag.findMany({
      where: {
        publicationId,
        ...(query.search && { name: containing(query.search) }),
        ...(after && {
          OR: [
            { name: { gt: after.name } },
            { name: after.name, id: { gt: after.id } },
          ],
        }),
      },
      select: { id: true, name: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: query.limit + 1,
    });

    return toPage(
      rows,
      query.limit,
      (row) => ({ name: row.name, id: row.id }),
      (row) => ({ id: row.id, name: row.name }),
    );
  }

  private async segmentOptions(publicationId: string, query: OptionsQuery) {
    const after = query.cursor
      ? decodeUuidCursor(query.cursor, ['name', 'id'] as const, 'id')
      : null;
    const rows = await this.prisma.segment.findMany({
      where: {
        publicationId,
        systemKey: null,
        ...(query.search && { name: containing(query.search) }),
        ...(after && {
          OR: [
            { name: { gt: after.name } },
            { name: after.name, id: { gt: after.id } },
          ],
        }),
      },
      select: {
        id: true,
        name: true,
        type: true,
        _count: { select: { members: true } },
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: query.limit + 1,
    });

    return toPage(
      rows,
      query.limit,
      (row) => ({ name: row.name, id: row.id }),
      (row) => ({
        id: row.id,
        name: row.name,
        type: row.type,
        memberCount: row._count.members,
      }),
    );
  }

  private async sentEmailOptions(publicationId: string, query: OptionsQuery) {
    const after = query.cursor ? decodeDateCursor(query.cursor) : null;
    const rows = await this.prisma.emailSend.findMany({
      where: {
        publicationId,
        OR: [{ status: 'SENT' }, { sentCount: { gt: 0 } }],
        ...(query.search && { subject: containing(query.search) }),
        ...(after && {
          AND: [
            {
              OR: [
                { createdAt: { lt: after.createdAt } },
                { createdAt: after.createdAt, id: { lt: after.id } },
              ],
            },
          ],
        }),
      },
      select: {
        id: true,
        postId: true,
        subject: true,
        sentCount: true,
        startedAt: true,
        completedAt: true,
        createdAt: true,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
    });

    return toPage(
      rows,
      query.limit,
      (row) => ({ createdAt: row.createdAt.toISOString(), id: row.id }),
      (row) => ({
        id: row.id,
        postId: row.postId,
        subject: row.subject,
        sentCount: row.sentCount,
        sentAt: (row.completedAt ?? row.startedAt ?? row.createdAt).toISOString(),
      }),
    );
  }

  private async starterOptions(publicationId: string, query: OptionsQuery) {
    const pub = await this.prisma.publication.findUnique({
      where: { id: publicationId },
      select: { name: true, brandColor: true },
    });
    const needle = query.search?.toLowerCase();
    const after = query.cursor
      ? decodeCursor(query.cursor, ['key'] as const)
      : null;

    const all = [...EMAIL_STARTER_KEYS]
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
      .map((key) =>
        createEmailStarter(key, {
          name: pub?.name ?? 'Your publication',
          brandColor: pub?.brandColor,
        }),
      )
      .filter((item) => {
        if (after && item.key <= after.key) return false;
        if (!needle) return true;
        return (
          item.name.toLowerCase().includes(needle) ||
          item.description.toLowerCase().includes(needle) ||
          item.subject.toLowerCase().includes(needle)
        );
      });

    return toPage(
      all.slice(0, query.limit + 1),
      query.limit,
      (row) => ({ key: row.key }),
      (row) => ({
        key: row.key,
        starterVersion: row.starterVersion,
        name: row.name,
        description: row.description,
        subject: row.subject,
        preheader: row.preheader,
      }),
    );
  }

  private async trackedLinkOptions(publicationId: string, query: OptionsQuery) {
    const after = query.cursor
      ? decodeCursor(query.cursor, ['url'] as const)
      : null;
    const groups = await this.prisma.emailEvent.groupBy({
      by: ['url'],
      where: {
        type: 'CLICKED',
        AND: [
          { url: { not: null } },
          { url: { startsWith: 'http' } },
          { NOT: { url: { contains: '/unsubscribe', mode: 'insensitive' } } },
          ...(query.search ? [{ url: containing(query.search) }] : []),
          ...(after ? [{ url: { gt: after.url } }] : []),
        ],
        send: {
          publicationId,
          ...(query.sendId && { id: query.sendId }),
          ...(query.postId && { postId: query.postId }),
        },
      },
      _count: { _all: true },
      _max: { occurredAt: true },
      orderBy: { url: 'asc' },
      take: query.limit + 1,
    });

    const eligible = groups.filter(
      (g): g is typeof g & { url: string } =>
        typeof g.url === 'string' && isEligibleTrackedHttpUrl(g.url),
    );

    return toPage(
      eligible,
      query.limit,
      (row) => ({ url: row.url }),
      (row) => ({
        url: row.url,
        clickCount: row._count._all,
        lastClickedAt: row._max.occurredAt?.toISOString() ?? null,
      }),
    );
  }
}
