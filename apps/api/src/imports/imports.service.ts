import { Injectable } from '@nestjs/common';
import type { Membership } from '../access/access.decorators.js';
import { lockAutomationRegistryExclusive } from '../automations/automation-registry-lock.js';
import { apiError, type FieldError } from '../common/errors.js';
import { nextFreeSlug, slugFrom, URL_SLUG } from '../common/slugs.js';
import {
  documentIssues,
  type DocumentSpec,
  type PuckDocument,
} from '../documents/puck-document.js';
import { BODY_SPEC, EMAIL_LAYOUT_SPEC } from '../documents/post-documents.js';
import { isSafeUrl } from '../documents/safe-url.js';
import { WEBSITE_SPEC } from '../documents/website-documents.js';
import { Prisma, type ImportItemKind } from '../generated/prisma/client.js';
import { lockPublication } from '../members/members.service.js';
import { postEmailFields } from '../posts/post-rules.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { contended } from '../segments/segment-errors.js';
import type { WebsiteContent } from '../templates/catalog.js';
import {
  canonical,
  MAX_TEMPLATES_PER_PUBLICATION,
  sameDesign,
  saveProblems,
  TEMPLATE_SCHEMA_VERSION,
  type NewsletterDesign,
} from '../templates/template-design.js';
import { normalizePath, pathProblem } from '../website/page-paths.js';
import { WebsiteService } from '../website/website.service.js';
import {
  readAuthor,
  splitByline,
  type ImportRequest,
  type LocalAuthor,
} from './local-data.js';
import { blankUnsafeUrls } from './sanitize.js';

type Tx = Prisma.TransactionClient;
type Obj = Record<string, unknown>;
type Library = NonNullable<ImportRequest['source']['library']>;
type Workspace = NonNullable<ImportRequest['source']['workspace']>;

interface PostFields {
  slug: string;
  category: string;
  content: {
    title: string;
    excerpt: string;
    coverUrl: string | null;
    body: PuckDocument;
    emailSubject: string;
    emailPreheader: string;
    emailLayout: PuckDocument | null;
    featured: boolean;
    publishOnWeb: boolean;
    readingMinutes: number | null;
  };
}

/** backend.md: "Services HTML test" is a local QA page, not customer content. */
const QA_PAGES = new Set(['/services-html-test']);
const MAX_WARNINGS = 200;

export interface ImportReport {
  importId: string | null;
  dryRun: boolean;
  website: {
    status: 'imported' | 'skipped' | 'failed' | 'not_sent';
    pages?: number;
    reason?: string;
    problems?: FieldError[];
  };
  authors: { created: number; reused: number; mapped: number };
  /** Local authors created although a profile with the same name exists: map them with authorMap if they are the same person. */
  ambiguousAuthors: {
    sourceId: string;
    displayName: string;
    candidates: { id: string; displayName: string }[];
  }[];
  categories: { created: number };
  templates: {
    created: number;
    reused: number;
    skipped: { sourceId: string; name: string; reason: string }[];
  };
  posts: {
    created: number;
    published: number;
    placeholdersSkipped: number;
    skipped: { sourceId: string; title: string; reason: string }[];
  };
  warnings: { item: string; message: string }[];
}

/** Rolls the transaction back after a dry run, carrying the report out. */
class DryRun extends Error {
  constructor(readonly report: ImportReport) {
    super('dry run');
  }
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const isObj = (v: unknown): v is Obj =>
  v !== null && typeof v === 'object' && !Array.isArray(v);
const json = (v: unknown) => v as Prisma.InputJsonValue;
const emptyDoc = (): PuckDocument => ({ root: { props: {} }, content: [] });

/** Per-run state: what local ids became, and the report being built. */
class Run {
  readonly authorIds = new Map<string, string>(); // local author id → profile id
  readonly bylineAuthors = new Map<string, string>(); // lower-cased name → profile id
  readonly authorInfo = new Map<
    string,
    {
      id: string;
      displayName: string;
      bio: string | null;
      avatarAssetId: string | null;
    }
  >();
  readonly templateIds = new Map<string, string>(); // local template id → template id
  readonly categories = new Map<
    string,
    { id: string; name: string; slug: string }
  >(); // lower-cased name → category
  readonly localAuthors = new Map<string, LocalAuthor>();
  readonly report: ImportReport;

  constructor(
    readonly tx: Tx,
    readonly actor: Membership,
    readonly runId: string,
    readonly options: ImportRequest['options'],
  ) {
    this.report = {
      importId: options.dryRun ? null : runId,
      dryRun: options.dryRun,
      website: { status: 'not_sent' },
      authors: { created: 0, reused: 0, mapped: 0 },
      ambiguousAuthors: [],
      categories: { created: 0 },
      templates: { created: 0, reused: 0, skipped: [] },
      posts: { created: 0, published: 0, placeholdersSkipped: 0, skipped: [] },
      warnings: [],
    };
  }

  warn(item: string, message: string) {
    if (this.report.warnings.length < MAX_WARNINGS)
      this.report.warnings.push({ item, message });
  }

  /** A copy of `doc` with unsafe URLs blanked (warned), and its remaining problems. */
  clean(
    doc: unknown,
    spec: DocumentSpec,
    item: string,
  ): { doc: PuckDocument; issues: FieldError[] } {
    const { doc: cleaned, blanked } = blankUnsafeUrls(doc);
    for (const at of blanked)
      this.warn(
        item,
        `Removed a link or image that can't be kept (unsafe or embedded in the browser) at ${at}`,
      );
    const issues = documentIssues(cleaned, spec).map((i) => ({
      path: i.path.join('.'),
      message: i.message,
    }));
    return { doc: cleaned as PuckDocument, issues };
  }

  async previouslyImported(
    kind: ImportItemKind,
    sourceId: string,
  ): Promise<string | null> {
    const item = await this.tx.importedItem.findUnique({
      where: {
        publicationId_kind_sourceId: {
          publicationId: this.actor.publicationId,
          kind,
          sourceId,
        },
      },
      select: { targetId: true },
    });
    return item?.targetId ?? null;
  }

  async remember(kind: ImportItemKind, sourceId: string, targetId: string) {
    const publicationId = this.actor.publicationId;
    await this.tx.importedItem.upsert({
      where: { publicationId_kind_sourceId: { publicationId, kind, sourceId } },
      create: {
        publicationId,
        importRunId: this.runId,
        kind,
        sourceId,
        targetId,
      },
      update: { importRunId: this.runId, targetId },
    });
  }
}

/** Matches AutomationActivationService bounded wait before returning 409 `busy`. */
const IMPORT_LOCK_RETRY_DELAYS = [25, 50, 100];
const IMPORT_REGISTRY_LOCK_TIMEOUT_MS = 3_000;
const IMPORT_MAX_LOCK_WAIT_MS = 3_500;

interface PreparedWebsite {
  pages: WebsiteContent['pages'];
  parts: WebsiteContent['parts'];
  catalog: {
    id: string;
    version: number;
    versions: { id: string; version: number }[];
  } | null;
  problems: FieldError[];
  warnings: { item: string; message: string }[];
}

/**
 * Imports the editor's browser data into a publication, explicitly and
 * all-or-nothing: posts, authors, categories, newsletter templates and the
 * website workspace get new server ids; anything imported before is
 * skipped; invalid items are reported, never silently dropped.
 */
@Injectable()
export class ImportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly website: WebsiteService,
  ) {}

  async run(actor: Membership, request: ImportRequest): Promise<ImportReport> {
    const { source, options } = request;
    // Do slow website validation, document cleaning and catalog lookup BEFORE acquiring any lock.
    const preparedWebsite = source.workspace
      ? await this.prepareWebsite(source.workspace)
      : null;

    // Only a non-dry-run import that can actually replace website pages takes the exclusive
    // automation registry lock (with bounded wait and 409 busy, matching activation).
    const needsRegistryLock =
      !options.dryRun &&
      Boolean(options.replaceWebsite) &&
      Boolean(preparedWebsite && !preparedWebsite.problems.length);

    if (!needsRegistryLock) {
      return this.runOnce(actor, request, preparedWebsite, null);
    }

    const deadline = Date.now() + IMPORT_MAX_LOCK_WAIT_MS;
    for (let attempt = 0; ; attempt += 1) {
      const remainingMs = Math.max(
        100,
        Math.min(IMPORT_REGISTRY_LOCK_TIMEOUT_MS, deadline - Date.now()),
      );
      try {
        return await this.runOnce(actor, request, preparedWebsite, remainingMs);
      } catch (err) {
        if (!contended(err)) throw err;
        const delay = IMPORT_LOCK_RETRY_DELAYS[attempt];
        if (delay === undefined || Date.now() + delay >= deadline) {
          throw apiError(
            409,
            'busy',
            'Something else is changing right now. Try again.',
          );
        }
        await new Promise((r) => setTimeout(r, delay));
      }
    }
  }

  private async runOnce(
    actor: Membership,
    request: ImportRequest,
    preparedWebsite: PreparedWebsite | null,
    registryLockTimeoutMs: number | null,
  ): Promise<ImportReport> {
    const { source, options } = request;
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          if (registryLockTimeoutMs !== null) {
            await tx.$executeRawUnsafe(
              `SET LOCAL lock_timeout = '${registryLockTimeoutMs}ms'`,
            );
            await lockAutomationRegistryExclusive(tx, actor.publicationId);
            await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '0'`);
          }
          await lockPublication(tx, actor.publicationId);
          const importRun = await tx.importRun.create({
            data: {
              publicationId: actor.publicationId,
              userId: actor.userId,
              source: json(source),
              report: {},
            },
            select: { id: true },
          });
          const run = new Run(tx, actor, importRun.id, options);
          if (preparedWebsite) await this.importWebsite(run, preparedWebsite);
          if (source.library) {
            await this.importAuthors(run, source.library);
            await this.importTemplates(run, source.library);
            await this.importPosts(run, source.library);
          }
          if (options.dryRun) throw new DryRun(run.report);
          await tx.importRun.update({
            where: { id: importRun.id },
            data: { report: json(run.report) },
          });
          return run.report;
        },
        { timeout: 120_000, maxWait: 10_000 },
      );
    } catch (err) {
      if (err instanceof DryRun) return err.report;
      throw err;
    }
  }

  async list(publicationId: string) {
    const items = await this.prisma.importRun.findMany({
      where: { publicationId },
      select: { id: true, userId: true, report: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return { items };
  }

  // ── Website ────────────────────────────────────────────────────────────

  private async prepareWebsite(ws: Workspace): Promise<PreparedWebsite> {
    const problems: FieldError[] = [];
    const warnings: { item: string; message: string }[] = [];
    const warn = (item: string, message: string) => {
      if (warnings.length < MAX_WARNINGS) warnings.push({ item, message });
    };
    const clean = (doc: unknown, spec: DocumentSpec, item: string) => {
      const { doc: cleaned, blanked } = blankUnsafeUrls(doc);
      for (const at of blanked) {
        warn(
          item,
          `Removed a link or image that can't be kept (unsafe or embedded in the browser) at ${at}`,
        );
      }
      const issues = documentIssues(cleaned, spec).map((i) => ({
        path: i.path.join('.'),
        message: i.message,
      }));
      return { doc: cleaned as PuckDocument, issues };
    };

    const pages: WebsiteContent['pages'] = [];
    const taken = new Set<string>();
    ws.pages.forEach((raw, i) => {
      const at = `workspace.pages.${i}`;
      const title = str(raw.name).trim();
      const path = normalizePath(str(raw.path));
      if (QA_PAGES.has(path))
        return warn(`page ${path}`, 'Skipped the local QA page');
      if (!title || title.length > 80)
        problems.push({
          path: `${at}.name`,
          message: 'Each page needs a name of 1–80 characters',
        });
      const problem = pathProblem(path, path === '/');
      if (problem)
        problems.push({ path: `${at}.path`, message: `${path}: ${problem}` });
      if (taken.has(path))
        problems.push({ path: `${at}.path`, message: `Two pages use ${path}` });
      taken.add(path);
      const { doc, issues } = clean(raw.data, WEBSITE_SPEC, `page ${path}`);
      problems.push(
        ...issues
          .slice(0, 5)
          .map((p) => ({ path: `${at}.data.${p.path}`, message: p.message })),
      );
      pages.push({ key: str(raw.id), title, path, data: doc });
    });
    if (!taken.has('/'))
      problems.push({
        path: 'workspace.pages',
        message: 'The website needs a home page at /',
      });

    const catalog =
      ws.templateId === 'cloudline'
        ? await this.prisma.template.findUnique({
            where: { catalogKey: 'cloudline' },
            select: {
              id: true,
              version: true,
              content: true,
              versions: { select: { id: true, version: true } },
            },
          })
        : null;
    const part = (value: unknown, name: string) => {
      const { doc, issues } = clean(value, WEBSITE_SPEC, name);
      problems.push(
        ...issues
          .slice(0, 5)
          .map((p) => ({
            path: `workspace.${name}.${p.path}`,
            message: p.message,
          })),
      );
      return doc;
    };
    const fallbackLayout =
      (catalog?.content as WebsiteContent | undefined)?.parts.articleLayout ??
      emptyDoc();
    if (ws.articleTemplate === undefined)
      warn(
        'article layout',
        'Not in the browser data; using the template default',
      );
    const parts = {
      header: part(ws.parts.header, 'header'),
      footer: part(ws.parts.footer, 'footer'),
      articleLayout: part(
        ws.articleTemplate ?? fallbackLayout,
        'articleTemplate',
      ),
    };

    return { pages, parts, catalog, problems, warnings };
  }

  private async importWebsite(run: Run, prepared: PreparedWebsite) {
    for (const w of prepared.warnings) run.warn(w.item, w.message);
    if (prepared.problems.length) {
      run.report.website = {
        status: 'failed',
        reason: prepared.problems[0].message,
        problems: prepared.problems.slice(0, 50),
      };
      return;
    }
    const existing = await run.tx.website.findUnique({
      where: { publicationId: run.actor.publicationId },
      select: { _count: { select: { pages: true } } },
    });
    if (existing?._count.pages && !run.options.replaceWebsite) {
      run.report.website = {
        status: 'skipped',
        reason:
          'This publication already has a website. Send replaceWebsite: true to replace its drafts (the live site stays until you publish).',
      };
      return;
    }
    const { catalog, pages, parts } = prepared;
    const { websiteId } = await this.website.replaceDrafts(run.tx, run.actor, {
      templateId: catalog?.id ?? null,
      templateVersionId:
        catalog?.versions.find((v) => v.version === catalog.version)?.id ??
        null,
      content: { pages, parts },
      replace: true,
      dryRun: run.options.dryRun,
    });
    await run.remember('WEBSITE', 'workspace', websiteId);
    run.report.website = { status: 'imported', pages: pages.length };
  }

  // ── Authors ────────────────────────────────────────────────────────────

  private async importAuthors(run: Run, library: Library) {
    const { publicationId } = run.actor;
    const existing = await run.tx.authorProfile.findMany({
      where: { publicationId },
      select: { id: true, displayName: true, bio: true, avatarAssetId: true },
    });
    for (const p of existing) run.authorInfo.set(p.id, p);

    for (const raw of library.authors ?? []) {
      const author = readAuthor(raw);
      if (!author) {
        run.warn('author', 'Skipped an author without an id or name');
        continue;
      }
      run.localAuthors.set(author.id, author);
      if (typeof raw.avatarUrl === 'string' && raw.avatarUrl) {
        run.warn(
          `author ${author.displayName}`,
          'The profile photo was not imported; upload it again once uploads are available',
        );
      }
      await this.resolveAuthor(run, author);
    }
  }

  /** The profile for a local author: mapped by the owner, imported before, or created now. */
  private async resolveAuthor(run: Run, author: LocalAuthor): Promise<string> {
    const known = run.authorIds.get(author.id);
    if (known) return known;
    const mapped = run.options.authorMap[author.id];
    if (mapped) {
      if (!run.authorInfo.has(mapped)) {
        // Thrown inside the transaction, so nothing is saved.
        const message =
          'Map local authors to author profiles of this publication';
        throw apiError(400, 'invalid_author_map', message, [
          { path: `options.authorMap.${author.id}`, message },
        ]);
      }
      run.authorIds.set(author.id, mapped);
      run.report.authors.mapped++;
      await run.remember('AUTHOR', author.id, mapped);
      return mapped;
    }
    const before = await run.previouslyImported('AUTHOR', author.id);
    if (before && run.authorInfo.has(before)) {
      run.authorIds.set(author.id, before);
      run.report.authors.reused++;
      return before;
    }
    const id = await this.createAuthor(
      run,
      author.displayName,
      author.bio,
      author.id,
    );
    run.authorIds.set(author.id, id);
    return id;
  }

  private async createAuthor(
    run: Run,
    displayName: string,
    bio: string,
    sourceId: string,
  ) {
    const candidates = [...run.authorInfo.values()].filter(
      (p) => p.displayName.toLowerCase() === displayName.toLowerCase(),
    );
    const created = await run.tx.authorProfile.create({
      data: {
        publicationId: run.actor.publicationId,
        displayName,
        bio: bio || null,
        createdById: run.actor.userId,
        updatedById: run.actor.userId,
      },
      select: { id: true, displayName: true, bio: true, avatarAssetId: true },
    });
    // Same-name people are never merged silently; the owner decides.
    if (candidates.length) {
      run.report.ambiguousAuthors.push({
        sourceId,
        displayName,
        candidates: candidates.map(({ id, displayName: name }) => ({
          id,
          displayName: name,
        })),
      });
    }
    run.authorInfo.set(created.id, created);
    run.report.authors.created++;
    await run.remember('AUTHOR', sourceId, created.id);
    return created.id;
  }

  /** A name from an old plain-text byline: a local profile with that name, else a guest profile. */
  private async bylineAuthor(run: Run, name: string): Promise<string> {
    const key = name.toLowerCase();
    const local = [...run.localAuthors.values()].find(
      (a) => a.displayName.toLowerCase() === key,
    );
    if (local) return this.resolveAuthor(run, local);
    const cached = run.bylineAuthors.get(key);
    if (cached) return cached;
    const sourceId = `byline:${key}`;
    const before = await run.previouslyImported('AUTHOR', sourceId);
    const id =
      before && run.authorInfo.has(before)
        ? before
        : await this.createAuthor(run, name.slice(0, 80), '', sourceId);
    run.bylineAuthors.set(key, id);
    return id;
  }

  // ── Newsletter templates ───────────────────────────────────────────────

  private async importTemplates(run: Run, library: Library) {
    let count = await run.tx.template.count({
      where: { publicationId: run.actor.publicationId, isArchived: false },
    });
    for (const raw of library.templates ?? []) {
      const sourceId = str(raw.id);
      const name = str(raw.name).trim();
      const skip = (reason: string) =>
        run.report.templates.skipped.push({ sourceId, name, reason });
      if (!sourceId || sourceId.length > 200) {
        skip('Missing id');
        continue;
      }
      const before = await run.previouslyImported('TEMPLATE', sourceId);
      if (
        before &&
        (await run.tx.template.count({
          where: { id: before, isArchived: false },
        }))
      ) {
        run.templateIds.set(sourceId, before);
        run.report.templates.reused++;
        continue;
      }
      if (!name || name.length > 80) {
        skip('A template needs a name of 1–80 characters');
        continue;
      }
      const item = `template ${name}`;
      const design: NewsletterDesign = {
        name,
        body: run.clean(raw.body, BODY_SPEC, item).doc,
        email: run.clean(raw.email, EMAIL_LAYOUT_SPEC, item).doc,
      };
      const problems = saveProblems(design);
      if (problems.length) {
        skip(`${problems[0].message} (${problems[0].path})`);
        continue;
      }
      if (count >= MAX_TEMPLATES_PER_PUBLICATION) {
        skip(
          `A publication can have up to ${MAX_TEMPLATES_PER_PUBLICATION} templates`,
        );
        continue;
      }

      let draft: NewsletterDesign | null = null;
      if (isObj(raw.draft)) {
        const body = run.clean(
          raw.draft.body,
          BODY_SPEC,
          `${item} (unsaved changes)`,
        );
        const email = run.clean(
          raw.draft.email,
          EMAIL_LAYOUT_SPEC,
          `${item} (unsaved changes)`,
        );
        const candidate = {
          name: str(raw.draft.name).trim().slice(0, 80) || name,
          body: body.doc,
          email: email.doc,
        };
        if (body.issues.length || email.issues.length)
          run.warn(
            item,
            'Its unsaved changes are invalid and were not imported',
          );
        else if (!sameDesign(candidate, design)) draft = candidate;
      }

      const content = json({ body: design.body, email: design.email });
      const created = await run.tx.template.create({
        data: {
          publicationId: run.actor.publicationId,
          kind: 'EMAIL',
          name,
          content,
          schemaVersion: TEMPLATE_SCHEMA_VERSION,
          createdById: run.actor.userId,
          updatedById: run.actor.userId,
          ...(draft && {
            draftName: draft.name,
            draftContent: json({ body: draft.body, email: draft.email }),
            draftUpdatedAt: new Date(),
          }),
          versions: {
            create: {
              version: 1,
              name,
              content,
              schemaVersion: TEMPLATE_SCHEMA_VERSION,
              createdById: run.actor.userId,
            },
          },
        },
        select: { id: true },
      });
      count++;
      run.templateIds.set(sourceId, created.id);
      run.report.templates.created++;
      await run.remember('TEMPLATE', sourceId, created.id);
    }
  }

  // ── Posts ──────────────────────────────────────────────────────────────

  private async importPosts(run: Run, library: Library) {
    const { publicationId } = run.actor;
    const slugs = new Set(
      (
        await run.tx.post.findMany({
          where: { publicationId },
          select: { slug: true },
        })
      ).map((p) => p.slug),
    );
    for (const c of await run.tx.category.findMany({
      where: { publicationId },
      select: { id: true, name: true, slug: true },
    })) {
      run.categories.set(c.name.toLowerCase(), c);
    }

    for (const record of library.records) {
      if (record.placeholder === true) {
        run.report.posts.placeholdersSkipped++;
        continue;
      }
      const sourceId = str(record.id);
      const draft = isObj(record.draft) ? record.draft : null;
      const title = str(draft?.title).trim();
      const skip = (reason: string) =>
        run.report.posts.skipped.push({ sourceId, title, reason });
      if (!sourceId || sourceId.length > 200 || !draft) {
        skip('Missing id or draft');
        continue;
      }
      const before = await run.previouslyImported('POST', sourceId);
      if (
        before &&
        (await run.tx.post.count({ where: { id: before, deletedAt: null } }))
      ) {
        skip('Already imported');
        continue;
      }

      const item = `post ${title || sourceId}`;
      const fields = this.postFields(run, draft, item);
      if ('error' in fields) {
        skip(fields.error);
        continue;
      }

      let live: PostFields | null = null;
      if (isObj(record.published)) {
        if (!run.options.keepPublished) {
          run.warn(
            item,
            'Was published in the browser; imported as a draft (send keepPublished: true to publish it here)',
          );
        } else {
          const pub = this.postFields(
            run,
            record.published,
            `${item} (published copy)`,
          );
          if ('error' in pub)
            run.warn(
              item,
              `The published copy is invalid (${pub.error}); imported as a draft`,
            );
          else live = pub;
        }
      }

      let slug = fields.slug;
      if (slugs.has(slug)) {
        const free = nextFreeSlug(slug, slugs);
        run.warn(item, `The URL /${slug} is taken here; it is now /${free}`);
        slug = free;
      }
      slugs.add(slug);

      const authorIds = await this.postAuthors(run, draft, item);
      const categoryIds = fields.category
        ? [(await this.category(run, fields.category)).id]
        : [];
      const templateId = run.templateIds.get(str(draft.templateId)) ?? null;
      const changedSincePublish =
        live && canonical(live.content) !== canonical(fields.content);
      const publishedAt = live
        ? validDate(record.published && (record.published as Obj).publishedAt)
        : null;

      const post = await run.tx.post.create({
        data: {
          publicationId,
          ...fields.content,
          slug,
          body: json(fields.content.body),
          emailLayout: fields.content.emailLayout
            ? json(fields.content.emailLayout)
            : Prisma.DbNull,
          emailTemplateId: templateId,
          status: live ? 'PUBLISHED' : 'DRAFT',
          publishedAt,
          publishedById: live ? run.actor.userId : null,
          version: changedSincePublish ? 2 : 1,
          createdById: run.actor.userId,
          updatedById: run.actor.userId,
          authors: {
            create: authorIds.map((authorProfileId, position) => ({
              authorProfileId,
              position,
            })),
          },
          categories: {
            create: categoryIds.map((categoryId, position) => ({
              categoryId,
              position,
            })),
          },
        },
        select: { id: true },
      });

      if (live) {
        const snapshot = await run.tx.postVersion.create({
          data: {
            postId: post.id,
            sourceVersion: 1,
            audience: 'EVERYONE',
            ...live.content,
            slug,
            body: json(live.content.body),
            emailLayout: live.content.emailLayout
              ? json(live.content.emailLayout)
              : Prisma.DbNull,
            bodySchemaVersion: 1,
            seoTitle: null,
            seoDescription: null,
            authors: json(authorIds.map((id) => run.authorInfo.get(id))),
            categories: json(
              categoryIds.map((id) =>
                [...run.categories.values()].find((c) => c.id === id),
              ),
            ),
            publishedById: run.actor.userId,
          },
          select: { id: true },
        });
        await run.tx.post.update({
          where: { id: post.id },
          data: { publishedVersionId: snapshot.id },
        });
        run.report.posts.published++;
      }
      run.report.posts.created++;
      await run.remember('POST', sourceId, post.id);
    }
  }

  /** Post columns from a local ArticleDocument, or why it can't be imported. */
  private postFields(
    run: Run,
    doc: Obj,
    item: string,
  ): PostFields | { error: string } {
    const title = str(doc.title).trim().slice(0, 200);
    const excerpt = str(doc.excerpt).trim().slice(0, 1000);
    const rawSlug = str(doc.slug).trim().toLowerCase();
    const slug =
      URL_SLUG.test(rawSlug) && rawSlug.length <= 100
        ? rawSlug
        : slugFrom(title, 80, 'untitled');

    if (!isObj(doc.body)) return { error: 'The post has no body' };
    const body = run.clean(doc.body, BODY_SPEC, item);
    if (body.issues.length)
      return {
        error: `Body: ${body.issues[0].message} (${body.issues[0].path})`,
      };

    let emailLayout: PuckDocument | null = null;
    if (doc.emailTemplate !== undefined) {
      const email = run.clean(doc.emailTemplate, EMAIL_LAYOUT_SPEC, item);
      if (email.issues.length)
        run.warn(
          item,
          `Its email layout is invalid (${email.issues[0].message}); the post will use a template instead`,
        );
      else emailLayout = email.doc;
    }

    let coverUrl: string | null = str(doc.image).trim() || null;
    if (
      coverUrl &&
      (coverUrl.length > 2048 || !isSafeUrl(coverUrl, { image: true }))
    ) {
      run.warn(
        item,
        "The cover image can't be kept (unsafe or embedded in the browser); upload it again",
      );
      coverUrl = null;
    }
    const minutes = doc.readingMinutes;
    return {
      slug,
      category: str(doc.category).trim().slice(0, 50),
      content: {
        title,
        excerpt,
        ...postEmailFields({ title, excerpt }),
        coverUrl,
        body: body.doc,
        emailLayout,
        featured: doc.featured === true,
        publishOnWeb: doc.publishOnWeb !== false,
        readingMinutes:
          Number.isInteger(minutes) &&
          (minutes as number) >= 1 &&
          (minutes as number) <= 600
            ? (minutes as number)
            : null,
      },
    };
  }

  /** Ordered profile ids: from authorIds, the post's author snapshots, or the old text byline. */
  private async postAuthors(
    run: Run,
    doc: Obj,
    item: string,
  ): Promise<string[]> {
    const ids: string[] = [];
    const snapshots = new Map(
      (Array.isArray(doc.authors) ? doc.authors : [])
        .filter(isObj)
        .map(readAuthor)
        .filter((a): a is LocalAuthor => !!a)
        .map((a) => [a.id, a]),
    );
    for (const localId of Array.isArray(doc.authorIds)
      ? doc.authorIds.filter((x): x is string => typeof x === 'string')
      : []) {
      const known = run.localAuthors.get(localId) ?? snapshots.get(localId);
      if (known) {
        run.localAuthors.set(known.id, known);
        ids.push(await this.resolveAuthor(run, known));
      } else
        run.warn(item, `Unknown author ${localId} was left off the byline`);
    }
    if (!ids.length) {
      for (const name of splitByline(str(doc.author)))
        ids.push(await this.bylineAuthor(run, name));
    }
    const unique = [...new Set(ids)];
    if (unique.length > 10)
      run.warn(item, 'Only the first 10 authors were kept');
    return unique.slice(0, 10);
  }

  private async category(run: Run, name: string) {
    const key = name.toLowerCase();
    const known = run.categories.get(key);
    if (known) return known;
    const taken = new Set([...run.categories.values()].map((c) => c.slug));
    const created = await run.tx.category.create({
      data: {
        publicationId: run.actor.publicationId,
        name,
        slug: nextFreeSlug(slugFrom(name, 50, 'category'), taken),
      },
      select: { id: true, name: true, slug: true },
    });
    run.categories.set(key, created);
    run.report.categories.created++;
    return created;
  }
}

function validDate(value: unknown): Date {
  const date = typeof value === 'string' ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date : new Date();
}
