import { Injectable } from '@nestjs/common';
import type { Membership } from '../access/access.decorators.js';
import {
  disableAutomationsForUnavailableForms,
  FORM_OFF_REASONS,
} from '../automations/automation-form-trigger.js';
import { lockAutomationRegistryExclusive } from '../automations/automation-registry-lock.js';
import { apiError } from '../common/errors.js';
import { documentIssues, type PuckDocument } from '../documents/puck-document.js';
import { WEBSITE_SPEC } from '../documents/website-documents.js';
import { Prisma, type WebsitePartKind } from '../generated/prisma/client.js';
import { FormsService } from '../forms/forms.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { WebsiteContent } from '../templates/catalog.js';
import { blankWebsiteContent } from './blank-website.js';
import { freePath, pathFromTitle, pathProblem } from './page-paths.js';
import {
  SUBSCRIBER_ONBOARDING_TITLE,
  subscriberOnboardingDraft,
} from './subscriber-onboarding-draft.js';
import {
  applySplitOnboardingTemplate,
  hasSplitOnboardingTemplate,
} from './subscriber-onboarding-template.js';
import {
  PART_KINDS,
  type CreatePageInput,
  type PartKey,
  type UpdatePageInput,
} from './website.schemas.js';

type Tx = Prisma.TransactionClient;

export const WEBSITE_SCHEMA_VERSION = 1;
const MAX_PAGES = 200;

const PAGE_SUMMARY = {
  id: true,
  type: true,
  path: true,
  title: true,
  version: true,
  position: true,
  seoTitle: true,
  seoDescription: true,
  updatedById: true,
  updatedAt: true,
} satisfies Prisma.WebsitePageSelect;

const PAGE_FULL = {
  ...PAGE_SUMMARY,
  draft: true,
} satisfies Prisma.WebsitePageSelect;
const ONBOARDING_PAGE_SELECT = { id: true, title: true, path: true, version: true, draft: true } as const;
const SUBSCRIBER_ONBOARDING_SELECT = {
  subscriberOnboardingEnabled: true,
  subscriberOnboardingPage: { select: ONBOARDING_PAGE_SELECT },
} satisfies Prisma.WebsiteSelect;
const PART_SELECT = {
  kind: true,
  version: true,
  draft: true,
  updatedById: true,
  updatedAt: true,
} satisfies Prisma.WebsitePartSelect;

type PageRow = Prisma.WebsitePageGetPayload<{ select: typeof PAGE_FULL }>;
type SubscriberOnboardingRow = Prisma.WebsiteGetPayload<{
  select: typeof SUBSCRIBER_ONBOARDING_SELECT;
}>;
type PartRow = Prisma.WebsitePartGetPayload<{ select: typeof PART_SELECT }>;

const partKey = (kind: WebsitePartKind) =>
  (
    Object.entries(PART_KINDS).find(([, k]) => k === kind) as [
      PartKey,
      WebsitePartKind,
    ]
  )[0];

const pageView = ({ draft, ...rest }: PageRow) => ({ ...rest, data: draft });
const subscriberOnboardingView = (website: SubscriberOnboardingRow | null) => {
  const stored = website?.subscriberOnboardingPage;
  const page = stored ? {
    id: stored.id, title: stored.title, path: stored.path, version: stored.version,
    template: hasSplitOnboardingTemplate(stored.draft as unknown as PuckDocument) ? 'split-image' as const : null,
  } : null;
  return {
    enabled: page !== null && website?.subscriberOnboardingEnabled === true,
    page,
  };
};
const partView = ({ kind, draft, ...rest }: PartRow) => ({
  part: partKey(kind),
  ...rest,
  data: draft,
});

const json = (v: unknown) => v as Prisma.InputJsonValue;

function bindPublishedPageLinks(value: Prisma.JsonValue, targets: Map<string, string>): Prisma.JsonValue {
  if (!targets.size || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => bindPublishedPageLinks(item, targets));
  return Object.fromEntries(Object.entries(value).map(([key, child]) => [
    key,
    key === 'pageId' && typeof child === 'string'
      ? targets.get(child) ?? child
      : bindPublishedPageLinks(child!, targets),
  ]));
}
const emptyPage = (title: string) => ({
  root: { props: { title } },
  content: [],
});

const websiteNotFound = () =>
  apiError(
    404,
    'website_not_found',
    'This publication has no website yet. Choose a website template to get started.',
  );
const pageNotFound = () => apiError(404, 'page_not_found', 'Page not found');
const pathError = (message: string, status = 400, code = 'invalid_path') =>
  apiError(status, code, message, [{ path: 'path', message }]);

@Injectable()
export class WebsiteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly forms: FormsService,
  ) {}

  /** Pages (without documents), parts and publish state. */
  async overview(publicationId: string) {
    const website = await this.prisma.website.findUnique({
      where: { publicationId },
      select: {
        id: true,
        revision: true,
        publishedAt: true,
        updatedAt: true,
        template: { select: { id: true, catalogKey: true, name: true } },
        templateVersion: { select: { version: true } },
        publishedVersion: {
          select: {
            id: true,
            number: true,
            sourceRevision: true,
            createdAt: true,
            publishedById: true,
          },
        },
        pages: {
          select: PAGE_SUMMARY,
          orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
        },
        parts: {
          select: { kind: true, version: true, updatedAt: true },
          orderBy: { kind: 'asc' },
        },
      },
    });
    if (!website) throw websiteNotFound();
    const { template, templateVersion, publishedVersion, parts, ...rest } =
      website;
    return {
      ...rest,
      template: template
        ? { ...template, version: templateVersion?.version ?? null }
        : null,
      firstPublishedAt: website.publishedAt,
      published: publishedVersion
        ? {
            versionId: publishedVersion.id,
            number: publishedVersion.number,
            sourceRevision: publishedVersion.sourceRevision,
            publishedAt: publishedVersion.createdAt,
            publishedById: publishedVersion.publishedById,
          }
        : null,
      hasUnpublishedChanges:
        publishedVersion?.sourceRevision !== website.revision,
      parts: parts.map(({ kind, ...p }) => ({ part: partKey(kind), ...p })),
    };
  }

  /** What the post editor needs to show a post inside the website. */
  async articlePreview(publicationId: string) {
    const website = await this.prisma.website.findUnique({
      where: { publicationId },
      select: {
        id: true,
        publishedVersionId: true,
        template: { select: { catalogKey: true, name: true } },
        templateVersion: { select: { version: true } },
        pages: {
          select: { id: true, type: true, path: true, title: true },
          orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
        },
        parts: { select: { kind: true, draft: true } },
      },
    });
    if (!website) throw websiteNotFound();
    const { template, templateVersion, publishedVersionId, parts, ...rest } =
      website;
    return {
      ...rest,
      published: publishedVersionId !== null,
      template: template
        ? { ...template, version: templateVersion?.version ?? null }
        : null,
      parts: Object.fromEntries(
        parts.map(({ kind, draft }) => [partKey(kind), draft]),
      ),
    };
  }

  async createBlank(actor: Membership) {
    await this.prisma.$transaction(async (tx) => {
      await lockAutomationRegistryExclusive(tx, actor.publicationId);
      await this.replaceDrafts(tx, actor, {
        templateId: null,
        templateVersionId: null,
        content: blankWebsiteContent(),
        replace: false,
        createOnly: true,
      });
    });
    return this.overview(actor.publicationId);
  }

  /**
   * Starts the website from a catalog template: copies its pages, header,
   * footer and article layout. If the website already has pages, `replace`
   * must be true; the drafts are replaced, and the live site keeps showing
   * the last published version until the next publish.
   */
  async applyTemplate(actor: Membership, templateId: string, replace: boolean) {
    const template = await this.prisma.template.findFirst({
      where: {
        id: templateId,
        kind: 'WEB',
        publicationId: null,
        isArchived: false,
      },
      select: {
        id: true,
        version: true,
        content: true,
        versions: { select: { id: true, version: true } },
      },
    });
    if (!template) {
      const message = 'Choose a website template from the catalog';
      throw apiError(400, 'invalid_template', message, [
        { path: 'templateId', message },
      ]);
    }
    const content = template.content as unknown as WebsiteContent;
    const versionId =
      template.versions.find((v) => v.version === template.version)?.id ?? null;

    await this.prisma.$transaction(async (tx) => {
      await lockAutomationRegistryExclusive(tx, actor.publicationId);
      await this.replaceDrafts(tx, actor, {
        templateId: template.id,
        templateVersionId: versionId,
        content,
        replace,
      });
    });
    return this.overview(actor.publicationId);
  }

  /**
   * Creates the website if needed and replaces all its page and part drafts
   * with `content` (used by apply-template and by imports). Refuses when the
   * website has pages and `replace` is false. Published versions stay.
   */
  async replaceDrafts(
    tx: Tx,
    actor: Membership,
    input: {
      templateId: string | null;
      templateVersionId: string | null;
      content: WebsiteContent;
      replace: boolean;
      createOnly?: boolean;
      dryRun?: boolean;
    },
  ): Promise<{ websiteId: string }> {
    const { content } = input;
    await tx.$queryRaw`SELECT id FROM publications WHERE id = ${actor.publicationId}::uuid FOR NO KEY UPDATE`;
    const existing = await tx.website.findUnique({
      where: { publicationId: actor.publicationId },
      select: { id: true, _count: { select: { pages: true } } },
    });
    if (existing && input.createOnly) {
      throw apiError(409, 'website_exists', 'This publication already has a website.');
    }
    if (existing?._count.pages && !input.replace) {
      throw apiError(
        409,
        'website_exists',
        'This website already has pages. Send replace: true to replace its drafts.',
      );
    }
    const data = {
      templateId: input.templateId,
      templateVersionId: input.templateVersionId,
    };
    const website = existing
      ? await tx.website.update({
          where: { id: existing.id },
          data: {
            ...data,
            subscriberOnboardingEnabled: false,
            subscriberOnboardingPageId: null,
            revision: { increment: 1 },
          },
          select: { id: true },
        })
      : await tx.website.create({
          data: { ...data, publicationId: actor.publicationId },
          select: { id: true },
        });
    const pageForms =
      existing && !input.dryRun
        ? await tx.form.findMany({
            where: { publicationId: actor.publicationId, websiteId: website.id, pageId: { not: null } },
            select: { id: true, name: true },
          })
        : [];
    await tx.websitePage.deleteMany({ where: { websiteId: website.id } });
    if (pageForms.length) {
      await disableAutomationsForUnavailableForms(tx, {
        publicationId: actor.publicationId,
        formIds: pageForms.map((f) => f.id),
        formNames: new Map(pageForms.map((f) => [f.id, f.name])),
        reason: FORM_OFF_REASONS.PAGE_DELETED,
      });
    }
    await tx.websitePart.deleteMany({ where: { websiteId: website.id } });
    await tx.websitePage.createMany({
      data: content.pages.map((p, position) => ({
        websiteId: website.id,
        type: p.path === '/' ? ('HOME' as const) : ('PAGE' as const),
        path: p.path,
        title: p.title,
        draft: json(p.data),
        schemaVersion: WEBSITE_SCHEMA_VERSION,
        position,
        updatedById: actor.userId,
      })),
    });
    await tx.websitePart.createMany({
      data: (Object.entries(PART_KINDS) as [PartKey, WebsitePartKind][]).map(
        ([key, kind]) => ({
          websiteId: website.id,
          kind,
          draft: json(
            key === 'article-layout'
              ? content.parts.articleLayout
              : content.parts[key],
          ),
          schemaVersion: WEBSITE_SCHEMA_VERSION,
          updatedById: actor.userId,
        }),
      ),
    });
    return { websiteId: website.id };
  }

  async subscriberOnboarding(publicationId: string) {
    const website = await this.prisma.website.findUnique({
      where: { publicationId },
      select: SUBSCRIBER_ONBOARDING_SELECT,
    });
    return subscriberOnboardingView(website);
  }

  async setSubscriberOnboarding(actor: Membership, enabled: boolean) {
    return this.prisma.$transaction(async (tx) => {
      await lockAutomationRegistryExclusive(tx, actor.publicationId);
      let websiteId = await this.lockWebsiteForSettings(
        tx,
        actor.publicationId,
      );
      if (!websiteId) {
        if (!enabled) return subscriberOnboardingView(null);
        // Serialize first-time setup with the website creation and template flows.
        await tx.$queryRaw`SELECT id FROM publications WHERE id = ${actor.publicationId}::uuid FOR NO KEY UPDATE`;
        websiteId = await this.lockWebsiteForSettings(tx, actor.publicationId);
        if (!websiteId) {
          ({ websiteId } = await this.replaceDrafts(tx, actor, {
            templateId: null,
            templateVersionId: null,
            content: blankWebsiteContent(),
            replace: false,
            createOnly: true,
          }));
        }
      }

      const website = await tx.website.findUniqueOrThrow({
        where: { id: websiteId },
        select: SUBSCRIBER_ONBOARDING_SELECT,
      });
      const needsPage = enabled && website.subscriberOnboardingPage === null;
      if (!needsPage && website.subscriberOnboardingEnabled === enabled)
        return subscriberOnboardingView(website);

      const page = needsPage
        ? await this.insertPage(tx, websiteId, actor.userId, {
            title: SUBSCRIBER_ONBOARDING_TITLE,
            data: subscriberOnboardingDraft(),
          })
        : null;

      const updated = await tx.website.update({
        where: { id: websiteId },
        data: {
          subscriberOnboardingEnabled: enabled,
          ...(page && {
            subscriberOnboardingPageId: page.id,
            revision: { increment: 1 },
          }),
        },
        select: SUBSCRIBER_ONBOARDING_SELECT,
      });
      return subscriberOnboardingView(updated);
    });
  }

  async getPage(publicationId: string, pageId: string) {
    const websiteId = await this.websiteId(this.prisma, publicationId);
    return pageView(await this.findPage(this.prisma, websiteId, pageId));
  }

  async applySubscriberOnboardingTemplate(actor: Membership, version: number) {
    return this.prisma.$transaction(async (tx) => {
      const websiteId = await this.lockWebsiteForSettings(
        tx,
        actor.publicationId,
      );
      if (!websiteId) throw websiteNotFound();
      const website = await tx.website.findUniqueOrThrow({
        where: { id: websiteId },
        select: SUBSCRIBER_ONBOARDING_SELECT,
      });
      const pageId = website.subscriberOnboardingPage?.id;
      if (!pageId)
        throw apiError(
          409,
          'onboarding_draft_missing',
          'Enable subscriber onboarding to create a draft page.',
        );
      const page = await this.findPage(tx, websiteId, pageId);
      if (page.version !== version) throw this.pageConflict(page);
      const before = page.draft as unknown as PuckDocument;
      const draft = applySplitOnboardingTemplate(before);
      if (draft === before) return subscriberOnboardingView(website);
      if (documentIssues(draft, WEBSITE_SPEC).length)
        throw apiError(
          409,
          'onboarding_template_layout',
          'The current draft cannot fit inside the split layout.',
        );

      const updated = await tx.websitePage.update({
        where: { id: pageId },
        data: {
          draft: json(draft),
          version: { increment: 1 },
          updatedById: actor.userId,
        },
        select: ONBOARDING_PAGE_SELECT,
      });
      await tx.website.update({
        where: { id: websiteId },
        data: { revision: { increment: 1 } },
      });
      return subscriberOnboardingView({
        ...website,
        subscriberOnboardingPage: updated,
      });
    });
  }

  /** A new page: empty, from a document, or a copy of another page. */
  async createPage(actor: Membership, input: CreatePageInput) {
    return this.prisma.$transaction(async (tx) => {
      const websiteId = await this.lockWebsite(tx, actor.publicationId);
      return pageView(
        await this.insertPage(tx, websiteId, actor.userId, input),
      );
    });
  }

  private async insertPage(
    tx: Tx,
    websiteId: string,
    userId: string,
    input: CreatePageInput,
  ) {
    const pages = await tx.websitePage.findMany({
      where: { websiteId },
      select: { path: true, position: true },
    });
    if (pages.length >= MAX_PAGES)
      throw apiError(
        409,
        'page_limit',
        `A website can have up to ${MAX_PAGES} pages`,
      );
    const taken = new Set(pages.map((p) => p.path));

    let path: string;
    if (input.path !== undefined) {
      path = input.path;
      const problem = pathProblem(path, false);
      if (problem) throw pathError(problem);
      if (taken.has(path))
        throw pathError('A page already uses this URL', 409, 'path_taken');
    } else {
      path = freePath(pathFromTitle(input.title), taken);
    }

    let data: unknown = input.data ?? emptyPage(input.title);
    if (input.copyFromPageId)
      data = (await this.findPage(tx, websiteId, input.copyFromPageId)).draft;

    return tx.websitePage.create({
      data: {
        websiteId,
        path,
        title: input.title,
        draft: json(data),
        schemaVersion: WEBSITE_SCHEMA_VERSION,
        position: Math.max(-1, ...pages.map((p) => p.position)) + 1,
        seoTitle: input.seoTitle ?? null,
        seoDescription: input.seoDescription ?? null,
        updatedById: userId,
      },
      select: PAGE_FULL,
    });
  }

  /** Saves a page draft. A stale `version` gets 409 with the latest page. */
  async updatePage(actor: Membership, pageId: string, input: UpdatePageInput) {
    const { version, data, ...fields } = input;
    return this.prisma.$transaction(async (tx) => {
      const websiteId = await this.lockWebsite(tx, actor.publicationId);
      const page = await this.findPage(tx, websiteId, pageId);
      if (page.version !== version) throw this.pageConflict(page);
      if (fields.path !== undefined && fields.path !== page.path) {
        const problem = pathProblem(fields.path, page.type === 'HOME');
        if (problem) throw pathError(problem);
        const clash = await tx.websitePage.findFirst({
          where: { websiteId, path: fields.path },
          select: { id: true },
        });
        if (clash)
          throw pathError('A page already uses this URL', 409, 'path_taken');
      }
      const updated = await tx.websitePage.update({
        where: { id: pageId },
        data: {
          ...fields,
          ...(data !== undefined && { draft: json(data) }),
          version: { increment: 1 },
          updatedById: actor.userId,
        },
        select: PAGE_FULL,
      });
      return pageView(updated);
    });
  }

  /** Deletes a page draft. It stays live until the next publish. */
  async deletePage(actor: Membership, pageId: string) {
    await this.prisma.$transaction(async (tx) => {
      await lockAutomationRegistryExclusive(tx, actor.publicationId);
      const websiteId = await this.lockWebsite(tx, actor.publicationId);
      const page = await this.findPage(tx, websiteId, pageId);
      if (page.type === 'HOME')
        throw apiError(
          409,
          'cannot_delete_home',
          "The home page can't be deleted",
        );
      const pageForms = await tx.form.findMany({
        where: { publicationId: actor.publicationId, websiteId, pageId },
        select: { id: true, name: true },
      });
      await tx.website.updateMany({
        where: { id: websiteId, subscriberOnboardingPageId: pageId },
        data: {
          subscriberOnboardingEnabled: false,
          subscriberOnboardingPageId: null,
        },
      });
      await tx.websitePage.delete({ where: { id: pageId } });
      if (pageForms.length) {
        await disableAutomationsForUnavailableForms(tx, {
          publicationId: actor.publicationId,
          formIds: pageForms.map((f) => f.id),
          formNames: new Map(pageForms.map((f) => [f.id, f.name])),
          reason: FORM_OFF_REASONS.PAGE_DELETED,
        });
      }
    });
  }

  /** Sets the page order; `pageIds` must list every page once. */
  async reorderPages(actor: Membership, pageIds: string[]) {
    await this.prisma.$transaction(async (tx) => {
      const websiteId = await this.lockWebsite(tx, actor.publicationId);
      const pages = await tx.websitePage.findMany({
        where: { websiteId },
        select: { id: true },
      });
      const ids = new Set(pages.map((p) => p.id));
      if (
        pageIds.length !== ids.size ||
        new Set(pageIds).size !== ids.size ||
        !pageIds.every((id) => ids.has(id))
      ) {
        const message = 'List every page exactly once';
        throw apiError(400, 'invalid_order', message, [
          { path: 'pageIds', message },
        ]);
      }
      for (const [position, id] of pageIds.entries()) {
        await tx.websitePage.update({ where: { id }, data: { position } });
      }
    });
    return this.overview(actor.publicationId);
  }

  async getPart(publicationId: string, part: PartKey) {
    const websiteId = await this.websiteId(this.prisma, publicationId);
    return partView(await this.findPart(this.prisma, websiteId, part));
  }

  /** Saves the header, footer or article layout draft (shared by every page). */
  async updatePart(
    actor: Membership,
    part: PartKey,
    version: number,
    data: unknown,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const websiteId = await this.lockWebsite(tx, actor.publicationId);
      const row = await this.findPart(tx, websiteId, part);
      if (row.version !== version) {
        throw apiError(
          409,
          'version_conflict',
          'Someone else saved this since you opened it. Your changes were not saved.',
          undefined,
          {
            currentVersion: row.version,
            current: partView(row),
          },
        );
      }
      const updated = await tx.websitePart.update({
        where: { websiteId_kind: { websiteId, kind: PART_KINDS[part] } },
        data: {
          draft: json(data),
          version: { increment: 1 },
          updatedById: actor.userId,
        },
        select: PART_SELECT,
      });
      return partView(updated);
    });
  }

  /**
   * Publishes every page and part draft together as the next immutable
   * WebsiteVersion. `revision` must be the website revision the editor saw,
   * so a change made meanwhile is never published unseen.
   */
  async publish(actor: Membership, revision: number) {
    await this.prisma.$transaction(async (tx) => {
      await lockAutomationRegistryExclusive(tx, actor.publicationId);
      const websiteId = await this.websiteId(tx, actor.publicationId);
      await tx.$queryRaw`SELECT id FROM websites WHERE id = ${websiteId}::uuid FOR UPDATE`;
      const website = await tx.website.findUniqueOrThrow({
        where: { id: websiteId },
        select: {
          revision: true,
          publishedAt: true,
          subscriberOnboardingPageId: true,
          publishedVersion: { select: { sourceRevision: true } },
          templateVersion: { select: { content: true } },
          pages: {
            select: { ...PAGE_FULL, type: true },
            orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
          },
          parts: { select: PART_SELECT },
        },
      });
      if (website.revision !== revision) {
        throw apiError(
          409,
          'version_conflict',
          'The website changed since you opened it. Review the latest changes, then publish.',
          undefined,
          {
            currentRevision: website.revision,
          },
        );
      }
      if (website.publishedVersion?.sourceRevision === revision) return; // already live

      // Forms on the pages going live get (or keep) their server identity.
      const forms = await this.forms.syncPublished(
        tx,
        {
          id: websiteId,
          publicationId: actor.publicationId,
          subscriberOnboardingPageId: website.subscriberOnboardingPageId,
        },
        website.pages,
      );
      const byPath = new Map(website.pages.map((page) => [page.path, page.id]));
      const source = website.templateVersion?.content as unknown as WebsiteContent | undefined;
      const linkTargets = new Map<string, string>();
      for (const page of source?.pages ?? []) {
        const id = byPath.get(page.path);
        if (id) linkTargets.set(page.key, id);
      }
      const part = (kind: WebsitePartKind) => bindPublishedPageLinks(
        website.parts.find((p) => p.kind === kind)?.draft ?? null,
        linkTargets,
      );
      const snapshot = {
        schemaVersion: WEBSITE_SCHEMA_VERSION,
        pages: website.pages.map((p) => ({
          id: p.id,
          type: p.type,
          path: p.path,
          title: p.title,
          seoTitle: p.seoTitle,
          seoDescription: p.seoDescription,
          data: bindPublishedPageLinks(p.draft, linkTargets),
        })),
        parts: {
          header: part('HEADER'),
          footer: part('FOOTER'),
          articleLayout: part('ARTICLE_LAYOUT'),
        },
        forms,
      };
      const last = await tx.websiteVersion.findFirst({
        where: { websiteId },
        orderBy: { number: 'desc' },
        select: { number: true },
      });
      const version = await tx.websiteVersion.create({
        data: {
          websiteId,
          number: (last?.number ?? 0) + 1,
          sourceRevision: revision,
          snapshot: json(snapshot),
          publishedById: actor.userId,
        },
        select: { id: true },
      });
      // Not a draft change, so the revision stays: published == draft now.
      await tx.$executeRaw`UPDATE websites SET published_version_id = ${version.id}::uuid, published_at = COALESCE(published_at, now()) WHERE id = ${websiteId}::uuid`;
    });
    return this.overview(actor.publicationId);
  }

  async versions(publicationId: string) {
    const websiteId = await this.websiteId(this.prisma, publicationId);
    const items = await this.prisma.websiteVersion.findMany({
      where: { websiteId },
      select: {
        id: true,
        number: true,
        sourceRevision: true,
        publishedById: true,
        createdAt: true,
      },
      orderBy: { number: 'desc' },
      take: 100,
    });
    return { items };
  }

  /**
   * Locks the website row and bumps its revision: every draft change goes
   * through here, so publish can tell whether it saw the latest drafts.
   */
  private async lockWebsite(tx: Tx, publicationId: string): Promise<string> {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      UPDATE websites SET revision = revision + 1, updated_at = now()
      WHERE publication_id = ${publicationId}::uuid RETURNING id`;
    if (!rows.length) throw websiteNotFound();
    return rows[0].id;
  }

  private async lockWebsiteForSettings(tx: Tx, publicationId: string) {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM websites WHERE publication_id = ${publicationId}::uuid FOR UPDATE`;
    return rows[0]?.id;
  }

  private async websiteId(db: Tx | PrismaService, publicationId: string) {
    const website = await db.website.findUnique({
      where: { publicationId },
      select: { id: true },
    });
    if (!website) throw websiteNotFound();
    return website.id;
  }

  private async findPage(
    db: Tx | PrismaService,
    websiteId: string,
    pageId: string,
  ) {
    const page = await db.websitePage.findFirst({
      where: { id: pageId, websiteId },
      select: PAGE_FULL,
    });
    if (!page) throw pageNotFound();
    return page;
  }

  private async findPart(
    db: Tx | PrismaService,
    websiteId: string,
    part: PartKey,
  ) {
    const row = await db.websitePart.findUnique({
      where: { websiteId_kind: { websiteId, kind: PART_KINDS[part] } },
      select: PART_SELECT,
    });
    if (!row)
      throw apiError(404, 'part_not_found', 'This website has no such part');
    return row;
  }

  private pageConflict(page: PageRow) {
    return apiError(
      409,
      'version_conflict',
      'Someone else saved this page since you opened it. Your changes were not saved.',
      undefined,
      {
        currentVersion: page.version,
        current: pageView(page),
      },
    );
  }
}
