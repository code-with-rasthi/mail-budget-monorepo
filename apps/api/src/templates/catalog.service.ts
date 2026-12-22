import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { apiError } from '../common/errors.js';
import { BODY_SPEC, EMAIL_LAYOUT_SPEC } from '../documents/post-documents.js';
import { WEBSITE_SPEC } from '../documents/website-documents.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { catalogContent, readCatalog, type CatalogEntry } from './catalog.js';
import { TEMPLATE_SCHEMA_VERSION } from './template-design.js';

const SELECT = {
  id: true,
  catalogKey: true,
  kind: true,
  name: true,
  description: true,
  thumbnailUrl: true,
  version: true,
  updatedAt: true,
} as const;

/**
 * The product's built-in templates. Seeded on startup from prisma/catalog:
 * a new `version` in a file adds an immutable TemplateVersion; nothing a
 * publication copied earlier changes.
 */
@Injectable()
export class CatalogService implements OnApplicationBootstrap {
  private readonly logger = new Logger(CatalogService.name);

  constructor(private readonly prisma: PrismaService) {}

  async onApplicationBootstrap() {
    for (const entry of readCatalog()) await this.seed(entry);
    // Keep existing posts and copies intact, but don't use the retired starter
    // as the default for new posts, even if it was archived on an earlier run.
    const retired = { catalogKey: 'weekly-letter', publicationId: null };
    await this.prisma.$transaction([
      this.prisma.template.updateMany({
        where: { ...retired, isArchived: false },
        data: { isArchived: true },
      }),
      this.prisma.emailSettings.updateMany({
        where: { defaultTemplate: { is: retired } },
        data: { defaultTemplateId: null },
      }),
    ]);
  }

  list(kind: 'EMAIL' | 'WEB') {
    return this.prisma.template
      .findMany({
        where: { publicationId: null, kind, isArchived: false },
        select: SELECT,
        orderBy: { name: 'asc' },
      })
      .then((items) => ({
        items: items.map((t) => ({
          ...t,
          allowedBlockTypes: allowedBlockTypes(t.kind),
        })),
      }));
  }

  /** A catalog template with its design. Clients copy it; nothing links back. */
  async get(templateId: string) {
    const t = await this.prisma.template.findFirst({
      where: { id: templateId, publicationId: null, isArchived: false },
      select: { ...SELECT, content: true },
    });
    if (!t) throw apiError(404, 'template_not_found', 'Template not found');
    const { content, ...rest } = t;
    return {
      ...rest,
      allowedBlockTypes: allowedBlockTypes(t.kind),
      ...(t.kind === 'EMAIL'
        ? { design: { name: t.name, ...(content as object) } }
        : { website: content }),
    };
  }

  private async seed(entry: CatalogEntry) {
    const content = catalogContent(entry) as Prisma.InputJsonValue;
    try {
      await this.prisma.$transaction(async (tx) => {
        const existing = await tx.template.findUnique({
          where: { catalogKey: entry.key },
          select: { id: true, version: true },
        });
        if (existing && existing.version >= entry.version) return;
        const data = {
          kind: entry.kind,
          name: entry.name,
          description: entry.description,
          content,
          schemaVersion: TEMPLATE_SCHEMA_VERSION,
          version: entry.version,
        };
        const template = existing
          ? await tx.template.update({
              where: { id: existing.id },
              data,
              select: { id: true },
            })
          : await tx.template.create({
              data: { ...data, catalogKey: entry.key },
              select: { id: true },
            });
        await tx.templateVersion.create({
          data: {
            templateId: template.id,
            version: entry.version,
            name: entry.name,
            content,
            schemaVersion: TEMPLATE_SCHEMA_VERSION,
          },
        });
        this.logger.log(
          `Catalog template ${entry.key} is now version ${entry.version}`,
        );
      });
    } catch (err) {
      // Another instance seeded it at the same moment.
      if (!(
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ))
        throw err;
    }
  }
}

function allowedBlockTypes(kind: 'EMAIL' | 'WEB') {
  return kind === 'EMAIL'
    ? {
        body: Object.keys(BODY_SPEC.blocks),
        email: Object.keys(EMAIL_LAYOUT_SPEC.blocks),
      }
    : { page: Object.keys(WEBSITE_SPEC.blocks) };
}
