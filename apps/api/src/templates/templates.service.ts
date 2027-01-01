import { Injectable } from '@nestjs/common';
import type { Membership } from '../access/access.decorators.js';
import { apiError } from '../common/errors.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  MAX_TEMPLATES_PER_PUBLICATION,
  sameDesign,
  saveProblems,
  TEMPLATE_SCHEMA_VERSION,
  type NewsletterDesign,
} from './template-design.js';
import type {
  CreateTemplateInput,
  TemplateDraftInput,
} from './templates.schemas.js';

type Tx = Prisma.TransactionClient;

const SELECT = {
  id: true,
  kind: true,
  name: true,
  description: true,
  thumbnailUrl: true,
  content: true,
  version: true,
  revision: true,
  draftName: true,
  draftContent: true,
  draftUpdatedAt: true,
  sourceTemplate: { select: { id: true, name: true, catalogKey: true } },
  sourceVersion: { select: { id: true, version: true } },
  createdById: true,
  updatedById: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.TemplateSelect;

type Row = Prisma.TemplateGetPayload<{ select: typeof SELECT }>;

const designOf = (name: string, content: unknown): NewsletterDesign => ({
  name,
  ...(content as Omit<NewsletterDesign, 'name'>),
});
const savedDesign = (row: Pick<Row, 'name' | 'content'>) =>
  designOf(row.name, row.content);
const draftDesign = (row: Pick<Row, 'draftName' | 'draftContent'>) =>
  row.draftContent ? designOf(row.draftName ?? '', row.draftContent) : null;
const contentOf = (d: NewsletterDesign) =>
  ({ body: d.body, email: d.email }) as unknown as Prisma.InputJsonValue;

/** Summary (list) or full view (with documents) of a publication template. */
function view(row: Row, full: boolean) {
  const {
    content: _c,
    draftContent: _d,
    draftName,
    draftUpdatedAt,
    sourceTemplate,
    sourceVersion,
    ...rest
  } = row;
  const draft = draftDesign(row);
  return {
    ...rest,
    source: sourceTemplate
      ? {
          templateId: sourceTemplate.id,
          name: sourceTemplate.name,
          catalogKey: sourceTemplate.catalogKey,
          version: sourceVersion?.version ?? null,
        }
      : null,
    hasUnsavedChanges: !!draft,
    draftName: draft ? draftName : null,
    draftUpdatedAt: draft ? draftUpdatedAt : null,
    ...(full && { saved: savedDesign(row), draft }),
  };
}

const notFound = () =>
  apiError(404, 'template_not_found', 'Template not found');

@Injectable()
export class TemplatesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(publicationId: string, kind: 'EMAIL') {
    const rows = await this.prisma.template.findMany({
      where: { publicationId, kind, isArchived: false },
      select: SELECT,
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    });
    return { items: rows.map((r) => view(r, false)) };
  }

  async get(publicationId: string, templateId: string) {
    return view(await this.find(this.prisma, publicationId, templateId), true);
  }

  /** Saved versions, newest first (documents not included). */
  async versions(publicationId: string, templateId: string) {
    await this.find(this.prisma, publicationId, templateId);
    const items = await this.prisma.templateVersion.findMany({
      where: { templateId },
      select: {
        id: true,
        version: true,
        name: true,
        createdById: true,
        createdAt: true,
      },
      orderBy: { version: 'desc' },
    });
    return { items };
  }

  /**
   * A new template, saved as version 1. Copying from a catalog template or
   * another of this publication's templates takes its latest saved version;
   * the two are independent from then on.
   */
  async create(actor: Membership, input: CreateTemplateInput) {
    const { publicationId } = actor;
    let design: NewsletterDesign;
    let source: { templateId: string; versionId: string | null } | null = null;
    if ('fromTemplateId' in input) {
      const from = await this.prisma.template.findFirst({
        where: {
          id: input.fromTemplateId,
          kind: 'EMAIL',
          isArchived: false,
          OR: [{ publicationId }, { publicationId: null }],
        },
        select: { id: true, name: true, content: true, version: true },
      });
      if (!from) {
        const message =
          'Choose a template from the catalog or this publication';
        throw apiError(400, 'invalid_template', message, [
          { path: 'fromTemplateId', message },
        ]);
      }
      const version = await this.prisma.templateVersion.findUnique({
        where: {
          templateId_version: { templateId: from.id, version: from.version },
        },
        select: { id: true },
      });
      design = designOf(input.name ?? from.name, from.content);
      source = { templateId: from.id, versionId: version?.id ?? null };
    } else {
      design = { name: input.name, body: input.body, email: input.email };
    }
    this.assertSavable(design);

    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM publications WHERE id = ${publicationId}::uuid FOR NO KEY UPDATE`;
      const count = await tx.template.count({
        where: { publicationId, isArchived: false },
      });
      if (count >= MAX_TEMPLATES_PER_PUBLICATION) {
        throw apiError(
          409,
          'template_limit',
          `A publication can have up to ${MAX_TEMPLATES_PER_PUBLICATION} templates`,
        );
      }
      const created = await tx.template.create({
        data: {
          publicationId,
          kind: 'EMAIL',
          name: design.name.trim(),
          description: input.description ?? null,
          content: contentOf(design),
          schemaVersion: TEMPLATE_SCHEMA_VERSION,
          sourceTemplateId: source?.templateId,
          sourceVersionId: source?.versionId,
          createdById: actor.userId,
          updatedById: actor.userId,
          versions: {
            create: {
              version: 1,
              name: design.name.trim(),
              content: contentOf(design),
              schemaVersion: TEMPLATE_SCHEMA_VERSION,
              createdById: actor.userId,
            },
          },
        },
        select: SELECT,
      });
      return view(created, true);
    });
  }

  /**
   * Autosaves the working draft. A draft identical to the saved version is
   * dropped, so "unsaved changes" means real changes.
   */
  async updateDraft(
    actor: Membership,
    templateId: string,
    input: TemplateDraftInput,
  ) {
    const { revision, ...design } = input;
    return this.withRevision(actor, templateId, revision, async (tx, row) => {
      const current = draftDesign(row);
      if (current && sameDesign(current, design)) return row;
      const unchanged = sameDesign(savedDesign(row), design);
      if (unchanged && !current) return row;
      return tx.template.update({
        where: { id: templateId },
        data: unchanged
          ? {
              draftName: null,
              draftContent: Prisma.DbNull,
              draftUpdatedAt: null,
              revision: { increment: 1 },
              updatedById: actor.userId,
            }
          : {
              draftName: design.name,
              draftContent: contentOf(design),
              draftUpdatedAt: new Date(),
              revision: { increment: 1 },
              updatedById: actor.userId,
            },
        select: SELECT,
      });
    });
  }

  /** Throws the working draft away; the saved version stays. */
  async discardDraft(actor: Membership, templateId: string, revision: number) {
    return this.withRevision(actor, templateId, revision, async (tx, row) => {
      if (!row.draftContent) return row;
      return tx.template.update({
        where: { id: templateId },
        data: {
          draftName: null,
          draftContent: Prisma.DbNull,
          draftUpdatedAt: null,
          revision: { increment: 1 },
          updatedById: actor.userId,
        },
        select: SELECT,
      });
    });
  }

  /**
   * Commits the working draft as the next saved version. Posts created
   * earlier keep their own copies; only new posts use the new version.
   */
  async save(actor: Membership, templateId: string, revision: number) {
    return this.withRevision(actor, templateId, revision, async (tx, row) => {
      const draft = draftDesign(row);
      if (!draft) return row; // nothing to save
      this.assertSavable(draft);
      const version = row.version + 1;
      const name = draft.name.trim();
      await tx.templateVersion.create({
        data: {
          templateId,
          version,
          name,
          content: contentOf(draft),
          schemaVersion: TEMPLATE_SCHEMA_VERSION,
          createdById: actor.userId,
        },
      });
      return tx.template.update({
        where: { id: templateId },
        data: {
          name,
          content: contentOf(draft),
          version,
          draftName: null,
          draftContent: Prisma.DbNull,
          draftUpdatedAt: null,
          revision: { increment: 1 },
          updatedById: actor.userId,
        },
        select: SELECT,
      });
    });
  }

  async updateDetails(
    actor: Membership,
    templateId: string,
    revision: number,
    description: string | null,
  ) {
    return this.withRevision(actor, templateId, revision, (tx) =>
      tx.template.update({
        where: { id: templateId },
        data: {
          description,
          revision: { increment: 1 },
          updatedById: actor.userId,
        },
        select: SELECT,
      }),
    );
  }

  /** Archives it: hidden from lists and new posts; existing posts keep their copies. */
  async remove(actor: Membership, templateId: string) {
    await this.find(this.prisma, actor.publicationId, templateId);
    await this.prisma.$transaction([
      this.prisma.template.update({
        where: { id: templateId },
        data: {
          isArchived: true,
          revision: { increment: 1 },
          updatedById: actor.userId,
        },
      }),
      this.prisma.emailSettings.updateMany({
        where: { defaultTemplateId: templateId },
        data: { defaultTemplateId: null },
      }),
    ]);
  }

  /**
   * Runs `change` with the template row locked, after checking the client's
   * revision. A stale revision gets 409 with the latest template.
   */
  private async withRevision(
    actor: Membership,
    templateId: string,
    revision: number,
    change: (tx: Tx, row: Row) => Promise<Row>,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM templates WHERE id = ${templateId}::uuid AND publication_id = ${actor.publicationId}::uuid FOR UPDATE`;
      const row = await this.find(tx, actor.publicationId, templateId);
      if (row.revision !== revision) {
        throw apiError(
          409,
          'version_conflict',
          'This template changed since you opened it. Your changes were not saved.',
          undefined,
          { currentRevision: row.revision, current: view(row, true) },
        );
      }
      return view(await change(tx, row), true);
    });
  }

  private assertSavable(design: NewsletterDesign) {
    const problems = saveProblems(design);
    if (problems.length)
      throw apiError(
        400,
        'cannot_save_template',
        problems[0].message,
        problems,
      );
  }

  private async find(
    db: Tx | PrismaService,
    publicationId: string,
    templateId: string,
  ) {
    const row = await db.template.findFirst({
      where: { id: templateId, publicationId, isArchived: false },
      select: SELECT,
    });
    if (!row) throw notFound();
    return row;
  }
}
