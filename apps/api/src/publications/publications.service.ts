import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { type MemberRole, type Prisma } from '../generated/prisma/client.js';
import { hasPermission, permissionsFor } from '../access/permissions.js';
import { AssetsService } from '../assets/assets.service.js';
import { endPublicationRuns } from '../automations/automation-reconciliation.js';
import { lockAutomationRegistryExclusive } from '../automations/automation-registry-lock.js';
import { apiError } from '../common/errors.js';
import type { Env } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PublinnPlansService } from '../publinn-plans/publinn-plans.service.js';
import {
  mailingAddressView,
  type CreatePublicationInput,
  type MailingAddress,
  type UpdateEmailSettings,
  type UpdatePublicationInput,
  type UpdateWelcomeDesign,
  type WelcomeEmailInput,
} from './publications.schemas.js';
import type { NewsletterDesign } from '../templates/template-design.js';
import { RESERVED_SLUGS, slugify, slugProblem } from './slug.js';

const PUBLICATION_SELECT = {
  id: true,
  name: true,
  slug: true,
  description: true,
  logoAssetId: true,
  logo: { select: { storageKey: true } },
  emailSettings: { select: { mailingAddress: true } },
  brandColor: true,
  category: true,
  language: true,
  timezone: true,
  onboardingStep: true,
  onboardingCompletedAt: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.PublicationSelect;

const WELCOME_EMAIL_SELECT = {
  welcomeEmailEnabled: true,
  welcomeEmailSubject: true,
  welcomeEmailBody: true,
} satisfies Prisma.EmailSettingsSelect;

const EMAIL_SETTINGS_SELECT = {
  fromName: true,
  fromEmail: true,
  replyToEmail: true,
  defaultTemplateId: true,
  trackOpens: true,
  trackClicks: true,
  showReadOnline: true,
  paywallPreview: true,
} satisfies Prisma.EmailSettingsSelect;

type WelcomeEmailRow = Prisma.EmailSettingsGetPayload<{
  select: typeof WELCOME_EMAIL_SELECT;
}>;

const WELCOME_DESIGN_SELECT = {
  ...WELCOME_EMAIL_SELECT,
  welcomeEmailDesign: true,
  welcomeEmailRevision: true,
} satisfies Prisma.EmailSettingsSelect;
type WelcomeDesignRow = Prisma.EmailSettingsGetPayload<{ select: typeof WELCOME_DESIGN_SELECT }>;

function welcomeDesignView(settings: WelcomeDesignRow | null) {
  return {
    ...welcomeEmailView(settings),
    design: settings?.welcomeEmailDesign ?? null,
    revision: settings?.welcomeEmailRevision ?? 0,
  };
}

function requireWelcomeContent(subject: string, hasBody: boolean) {
  if (!subject.trim() || !hasBody)
    throw apiError(400, 'welcome_email_incomplete', 'Add a subject and message before enabling the welcome email.');
}

const designHasBody = (design: NewsletterDesign) => design.body.content.length > 0 ||
  design.email.content.some((block) =>
    block.type === 'EmailText' || block.type === 'EmailImage' || block.type === 'EmailButton' ||
    block.type === 'EmailColumns');

/** Emails waiting when the switch goes off stay unsent, even if it is soon on again. */
export async function cancelQueuedWelcomes(tx: Prisma.TransactionClient, publicationId: string) {
  const { count } = await tx.welcomeEmail.updateMany({
    where: { publicationId, status: 'QUEUED' },
    data: { status: 'CANCELED' },
  });
  return count;
}

/**
 * Turns off the legacy welcome email inside an existing transaction. Caller must hold the
 * exclusive per-publication automation registry lock. Bumps welcomeEmailRevision to
 * invalidate stale editor tabs, preserves saved content, and cancels only QUEUED rows.
 */
export async function disableLegacyWelcomeEmail(
  tx: Prisma.TransactionClient,
  publicationId: string,
  expectedRevision?: number,
) {
  const [settings] = await tx.emailSettings.updateManyAndReturn({
    where: {
      publicationId,
      ...(expectedRevision !== undefined ? { welcomeEmailRevision: expectedRevision } : {}),
    },
    data: {
      welcomeEmailEnabled: false,
      welcomeEmailRevision: { increment: 1 },
    },
    select: WELCOME_DESIGN_SELECT,
  });
  const canceledWelcomes = settings ? await cancelQueuedWelcomes(tx, publicationId) : 0;
  return { settings: settings ?? null, canceledWelcomes };
}

async function hasReplacingSignupAutomation(tx: Prisma.TransactionClient, publicationId: string) {
  const open = await tx.automationActivationGeneration.findFirst({
    where: {
      publicationId,
      triggerType: 'SIGNUP',
      welcomePolicy: 'REPLACE',
      closedAt: null,
      canceled: false,
      automation: { deletedAt: null, state: 'ON' },
    },
    select: { id: true },
  });
  return open !== null;
}

/**
 * Prevents a stale PUT or PATCH without a revision from silently turning the legacy
 * welcome email back on while an open signup automation activated with REPLACE is live.
 */
async function assertWelcomeRevision(
  tx: Prisma.TransactionClient,
  publicationId: string,
  current: { welcomeEmailEnabled: boolean; welcomeEmailRevision: number } | null,
  turningOn: boolean,
  revision: number | undefined,
) {
  const currentRevision = current?.welcomeEmailRevision ?? 0;
  if (revision !== undefined && revision !== currentRevision) {
    throw apiError(
      409,
      'version_conflict',
      'The welcome email changed. Reload the page and try again.',
      undefined,
      { currentRevision },
    );
  }
  if (turningOn && revision === undefined && (await hasReplacingSignupAutomation(tx, publicationId))) {
    throw apiError(
      409,
      'version_conflict',
      'A signup automation turned off this welcome email. Reload the page before turning it back on.',
      undefined,
      { currentRevision },
    );
  }
}

function welcomeEmailView(settings: WelcomeEmailRow | null): WelcomeEmailInput {
  return {
    enabled: settings?.welcomeEmailEnabled ?? false,
    subject: settings?.welcomeEmailSubject ?? '',
    body: settings?.welcomeEmailBody ?? '',
  };
}

type PublicationRow = Prisma.PublicationGetPayload<{
  select: typeof PUBLICATION_SELECT;
}>;

/** The publication as the API returns it, with the caller's role and what it lets them do. */
function view(
  { logo, emailSettings, ...publication }: PublicationRow,
  role: MemberRole,
  urlFor: (storageKey: string) => string | null,
) {
  const mailingAddress = mailingAddressView(emailSettings?.mailingAddress);
  return {
    ...publication,
    logoUrl: logo ? urlFor(logo.storageKey) : null,
    ...mailingAddress,
    // The separate fields are for the settings form only.
    mailingAddressFields: hasPermission(role, 'publication.update')
      ? mailingAddress.mailingAddressFields
      : null,
    role,
    permissions: permissionsFor(role),
  };
}

function slugTaken() {
  const message = 'That URL is already taken';
  return apiError(409, 'slug_taken', message, [{ path: 'slug', message }]);
}

function isUniqueViolation(err: unknown) {
  return (err as { code?: string }).code === 'P2002';
}

@Injectable()
export class PublicationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly assets: AssetsService,
    private readonly config: ConfigService<Env, true>,
    private readonly publinnPlans: PublinnPlansService,
  ) {}

  private view(publication: PublicationRow, role: MemberRole) {
    return {
      ...view(publication, role, (key) => this.assets.urlFor(key)),
      // The dashboard shows Paid Plans only where payments are set up.
      paymentsAvailable: !!this.config.get('STRIPE_SECRET_KEY', { infer: true }),
      publinnPlansEnabled: this.publinnPlans.enabled,
    };
  }

  /** Publications the user is an active member of. */
  async listForUser(userId: string) {
    const memberships = await this.prisma.publicationMember.findMany({
      where: { userId, status: 'ACTIVE', publication: { deletedAt: null } },
      select: { role: true, publication: { select: PUBLICATION_SELECT } },
      orderBy: { createdAt: 'asc' },
    });
    return memberships.map((m) => this.view(m.publication, m.role));
  }

  async overviewForUser(userId: string) {
    const memberships = await this.prisma.publicationMember.findMany({
      where: { userId, status: 'ACTIVE', publication: { deletedAt: null } },
      select: {
        role: true,
        publication: {
          select: {
            id: true,
            website: {
              select: {
                publishedVersionId: true,
                template: { select: { catalogKey: true, thumbnailUrl: true } },
              },
            },
            _count: {
              select: {
                posts: { where: { deletedAt: null } },
                subscribers: { where: { status: 'ACTIVE' } },
              },
            },
          },
        },
      },
    });
    return memberships.map(({ role, publication }) => ({
      id: publication.id,
      live: Boolean(publication.website?.publishedVersionId),
      template: publication.website?.template ?? null,
      posts: publication._count.posts,
      subscribers: hasPermission(role, 'analytics.read') ? publication._count.subscribers : null,
    }));
  }

  async get(publicationId: string, role: MemberRole) {
    const publication = await this.prisma.publication.findUniqueOrThrow({
      where: { id: publicationId },
      select: PUBLICATION_SELECT,
    });
    return this.view(publication, role);
  }

  async slugAvailability(slug: string) {
    const problem = slugProblem(slug);
    if (problem) return { slug, available: false, reason: problem };
    const taken = await this.prisma.publication.findUnique({
      where: { slug },
      select: { id: true },
    });
    return taken
      ? { slug, available: false, reason: 'taken' as const }
      : { slug, available: true };
  }

  /**
   * Creates a publication with the caller as its owner, default email settings
   * and an author profile for the caller, so they can publish straight away.
   * Replies go to their account email until they change it: the From address
   * usually has no inbox. The web app tells them so before they create it.
   */
  async create(userId: string, input: CreatePublicationInput) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { name: true, email: true },
    });
    if (input.slug && slugProblem(input.slug) === 'reserved') {
      const message = 'That URL is reserved';
      throw apiError(400, 'slug_reserved', message, [
        { path: 'slug', message },
      ]);
    }

    // A generated slug can lose a race with another sign-up; try a couple of times.
    for (let attempt = 0; ; attempt++) {
      const slug =
        input.slug ?? (await this.freeSlugFor(input.name, attempt > 0));
      try {
        const publication = await this.prisma.publication.create({
          data: {
            name: input.name,
            slug,
            description: input.description ?? null,
            brandColor: input.brandColor,
            category: input.category ?? null,
            language: input.language,
            timezone: input.timezone,
            onboardingCompletedAt: input.onboardingCompleted ? new Date() : undefined,
            createdById: userId,
            members: { create: { userId, role: 'OWNER' } },
            emailSettings: {
              create: { fromName: input.name, replyToEmail: user.email },
            },
            authorProfiles: {
              create: {
                userId,
                displayName: user.name ?? user.email.split('@')[0],
                createdById: userId,
              },
            },
          },
          select: PUBLICATION_SELECT,
        });
        return this.view(publication, 'OWNER');
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
        if (input.slug || attempt >= 2) throw slugTaken();
      }
    }
  }

  async update(
    publicationId: string,
    role: MemberRole,
    input: UpdatePublicationInput,
  ) {
    if (input.slug && slugProblem(input.slug) === 'reserved') {
      const message = 'That URL is reserved';
      throw apiError(400, 'slug_reserved', message, [
        { path: 'slug', message },
      ]);
    }
    // The slug is the free website address and part of the sending address.
    if (input.slug && !hasPermission(role, 'domains.manage')) {
      const { slug } = await this.prisma.publication.findUniqueOrThrow({
        where: { id: publicationId },
        select: { slug: true },
      });
      if (input.slug !== slug)
        throw apiError(
          403,
          'forbidden',
          'Only the Owner and Admins can change the web address',
        );
    }
    if (input.logoAssetId)
      await this.assets.assertUsable(
        publicationId,
        input.logoAssetId,
        'logoAssetId',
      );

    const { onboardingCompleted, ...rest } = input;
    try {
      const publication = await this.prisma.publication.update({
        where: { id: publicationId },
        data: {
          ...rest,
          ...(onboardingCompleted ? { onboardingCompletedAt: new Date() } : {}),
        },
        select: PUBLICATION_SELECT,
      });
      return this.view(publication, role);
    } catch (err) {
      if (isUniqueViolation(err)) throw slugTaken();
      throw err;
    }
  }

  async saveMailingAddress(publicationId: string, role: MemberRole, address: MailingAddress | null) {
    const { name } = await this.prisma.publication.findUniqueOrThrow({
      where: { id: publicationId },
      select: { name: true },
    });
    const mailingAddress = address
      ? [address.street, address.city, address.region, address.postalCode, address.country].join('\n')
      : null;
    await this.prisma.emailSettings.upsert({
      where: { publicationId },
      create: { publicationId, fromName: name, mailingAddress },
      update: { mailingAddress },
    });
    return this.get(publicationId, role);
  }

  async getWelcomeEmail(publicationId: string) {
    const settings = await this.prisma.emailSettings.findUnique({
      where: { publicationId },
      select: WELCOME_EMAIL_SELECT,
    });
    return welcomeEmailView(settings);
  }

  /** Contributors get only what starting a post needs: which template is the default. */
  async getEmailSettings(publicationId: string, role: MemberRole) {
    const { name, emailSettings } = await this.prisma.publication.findUniqueOrThrow({
      where: { id: publicationId },
      select: { name: true, emailSettings: { select: EMAIL_SETTINGS_SELECT } },
    });
    if (!hasPermission(role, 'publication.update'))
      return { defaultTemplateId: emailSettings?.defaultTemplateId ?? null };
    return emailSettings ?? {
      fromName: name, fromEmail: null, replyToEmail: null, defaultTemplateId: null,
      trackOpens: true, trackClicks: true, showReadOnline: true, paywallPreview: false,
    };
  }

  async updateEmailSettings(publicationId: string, input: UpdateEmailSettings) {
    if (input.defaultTemplateId) {
      const template = await this.prisma.template.findFirst({
        where: {
          id: input.defaultTemplateId, kind: 'EMAIL', isArchived: false,
          OR: [{ publicationId }, { publicationId: null }],
        },
        select: { id: true },
      });
      if (!template)
        throw apiError(400, 'invalid_template', 'Choose a template from this publication or the catalog.');
    }
    const { name } = await this.prisma.publication.findUniqueOrThrow({
      where: { id: publicationId },
      select: { name: true },
    });
    return this.prisma.emailSettings.upsert({
      where: { publicationId },
      create: { publicationId, fromName: name, ...input },
      update: input,
      select: EMAIL_SETTINGS_SELECT,
    });
  }

  async saveWelcomeEmail(publicationId: string, input: WelcomeEmailInput) {
    const { name } = await this.prisma.publication.findUniqueOrThrow({
      where: { id: publicationId },
      select: { name: true },
    });
    const values = {
      welcomeEmailEnabled: input.enabled,
      welcomeEmailSubject: input.subject,
      welcomeEmailBody: input.body,
    };
    return this.prisma.$transaction(async (tx) => {
      await lockAutomationRegistryExclusive(tx, publicationId);
      const current = await tx.emailSettings.findUnique({
        where: { publicationId },
        select: { welcomeEmailEnabled: true, welcomeEmailRevision: true },
      });
      await assertWelcomeRevision(
        tx,
        publicationId,
        current,
        input.enabled && !(current?.welcomeEmailEnabled ?? false),
        input.revision,
      );
      const settings = await tx.emailSettings.upsert({
        where: { publicationId },
        create: { publicationId, fromName: name, ...values },
        update: { ...values, welcomeEmailRevision: { increment: 1 } },
        select: WELCOME_EMAIL_SELECT,
      });
      if (!input.enabled) await cancelQueuedWelcomes(tx, publicationId);
      return welcomeEmailView(settings);
    });
  }

  async getWelcomeDesign(publicationId: string) {
    return welcomeDesignView(await this.prisma.emailSettings.findUnique({
      where: { publicationId },
      select: WELCOME_DESIGN_SELECT,
    }));
  }

  async saveWelcomeDesign(publicationId: string, { revision, design }: UpdateWelcomeDesign) {
    const subject = String(design.email.root.props.subject ?? '').trim();
    return this.prisma.$transaction(async (tx) => {
      await lockAutomationRegistryExclusive(tx, publicationId);
      const current = await this.ensureWelcomeSettings(tx, publicationId);
      if (current.welcomeEmailEnabled) requireWelcomeContent(subject, designHasBody(design));
      const [updated] = await tx.emailSettings.updateManyAndReturn({
        where: {
          publicationId,
          welcomeEmailRevision: revision,
          welcomeEmailEnabled: current.welcomeEmailEnabled,
        },
        data: {
          welcomeEmailSubject: subject,
          welcomeEmailDesign: design as unknown as Prisma.InputJsonValue,
          welcomeEmailRevision: { increment: 1 },
        },
        select: WELCOME_DESIGN_SELECT,
      });
      if (!updated) throw apiError(409, 'version_conflict', 'The welcome email changed. Reopen it to load the latest version.');
      return welcomeDesignView(updated);
    });
  }

  async setWelcomeEnabled(publicationId: string, enabled: boolean, revision?: number) {
    return this.prisma.$transaction(async (tx) => {
      await lockAutomationRegistryExclusive(tx, publicationId);
      const current = await this.ensureWelcomeSettings(tx, publicationId);
      await assertWelcomeRevision(
        tx,
        publicationId,
        current,
        enabled && !current.welcomeEmailEnabled,
        revision,
      );
      if (enabled) {
        const design = current.welcomeEmailDesign as unknown as NewsletterDesign | null;
        requireWelcomeContent(current.welcomeEmailSubject,
          design ? designHasBody(design) : !!current.welcomeEmailBody.trim());
        const [updated] = await tx.emailSettings.updateManyAndReturn({
          where: { publicationId, welcomeEmailRevision: current.welcomeEmailRevision },
          data: { welcomeEmailEnabled: true, welcomeEmailRevision: { increment: 1 } },
          select: WELCOME_DESIGN_SELECT,
        });
        if (!updated) throw apiError(409, 'version_conflict', 'The welcome email changed. Refresh and try again.');
        return welcomeDesignView(updated);
      }
      const { settings } = await disableLegacyWelcomeEmail(tx, publicationId, current.welcomeEmailRevision);
      if (!settings) throw apiError(409, 'version_conflict', 'The welcome email changed. Refresh and try again.');
      return welcomeDesignView(settings);
    });
  }

  private async ensureWelcomeSettings(tx: Prisma.TransactionClient, publicationId: string) {
    const existing = await tx.emailSettings.findUnique({
      where: { publicationId },
      select: WELCOME_DESIGN_SELECT,
    });
    if (existing) return existing;
    const { name } = await tx.publication.findUniqueOrThrow({
      where: { id: publicationId },
      select: { name: true },
    });
    return tx.emailSettings.upsert({
      where: { publicationId },
      create: { publicationId, fromName: name },
      update: {},
      select: WELCOME_DESIGN_SELECT,
    });
  }

  /** Soft delete: content stays for recovery, the publication disappears for everyone. */
  async remove(publicationId: string) {
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      // Admission holds this lock shared, so no reader enters an automation after the runs ended.
      await lockAutomationRegistryExclusive(tx, publicationId);
      await tx.publication.update({
        where: { id: publicationId },
        data: { deletedAt: now },
      });
      await endPublicationRuns(tx, publicationId, now);
    }, { timeout: 30_000 }); // 50,000 runs take about 2 seconds
  }

  /** "Café Weekly" → cafe-weekly, or cafe-weekly-2 … if taken. */
  private async freeSlugFor(name: string, randomize: boolean): Promise<string> {
    let base = slugify(name);
    if (base.length < 3) base = `${base || 'my'}-publication`.replace(/^-/, '');
    base = base.slice(0, 34).replace(/-+$/, '');
    if (randomize) return `${base}-${Math.random().toString(36).slice(2, 6)}`;

    const taken = new Set(
      (
        await this.prisma.publication.findMany({
          where: { slug: { startsWith: base } },
          select: { slug: true },
        })
      ).map((p) => p.slug),
    );
    if (!taken.has(base) && !RESERVED_SLUGS.has(base)) return base;
    for (let n = 2; n < 1000; n++) {
      const candidate = `${base}-${n}`;
      if (!taken.has(candidate)) return candidate;
    }
    return `${base}-${Math.random().toString(36).slice(2, 6)}`;
  }
}
