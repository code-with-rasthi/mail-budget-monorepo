import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { apiError } from '../common/errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PreviewSlots } from './preview-slots.js';
import { previewQuery } from './segment-query.js';
import type { PreviewQuery, SegmentRules } from './segments.schemas.js';

const optionsSchema = z.array(
  z.object({
    id: z.string(),
    label: z.string(),
    archived: z.boolean().optional(),
  }),
);

function emailedPosts(publicationId: string) {
  return {
    publicationId,
    deletedAt: null,
    emailSends: {
      some: { publicationId, deliveries: { some: { sentAt: { not: null } } } },
    },
  };
}

// Prisma's pg adapter surfaces cancellation either directly or inside the
// raw-query error metadata. Don't send SQL or driver details to the caller.
function timedOut(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const { code, originalCode, meta, cause, driverAdapterError } =
    error as Record<string, unknown>;
  return (
    code === '57014' ||
    code === 'P2028' ||
    code === 'P2024' ||
    originalCode === '57014' ||
    timedOut(meta) ||
    timedOut(cause) ||
    timedOut(driverAdapterError)
  );
}

type PreviewRow = {
  more: boolean;
  total: number;
  measured: number;
  matches: number;
  sample: {
    id: string;
    name: string | null;
    email: string;
    clicks: number | null;
  }[];
};

@Injectable()
export class SegmentRulesService {
  private readonly slots = new PreviewSlots();
  constructor(private readonly prisma: PrismaService) {}

  async options(publicationId: string) {
    const [tags, countries, fields, posts] = await Promise.all([
      this.prisma.tag.findMany({
        where: { publicationId },
        select: { name: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.subscriber.groupBy({
        by: ['countryCode'],
        where: { publicationId, countryCode: { not: null } },
        _count: { _all: true },
        orderBy: { countryCode: 'asc' },
      }),
      this.prisma.subscriberCustomField.findMany({
        where: { publicationId },
        select: { id: true, label: true, options: true },
        orderBy: [{ label: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.post.findMany({
        where: emailedPosts(publicationId),
        select: { id: true, title: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
    ]);
    return {
      tags: tags.map((tag) => tag.name.trim()),
      countries: countries.map((row) => ({
        country: row.countryCode!,
        count: row._count._all,
      })),
      fields: fields.map((field) => ({
        ...field,
        options: optionsSchema.parse(field.options),
      })),
      posts,
    };
  }

  async validateReferences(
    publicationId: string,
    rules: SegmentRules,
    db: Prisma.TransactionClient = this.prisma,
  ) {
    const conditions = [
      ...rules.conditions,
      ...rules.groups.flatMap((group) => group.conditions),
    ];
    const postIds = new Set<string>();
    const fieldIds = new Set<string>();
    for (const condition of conditions) {
      if (condition.field === 'postOpened' || condition.field === 'postClicked')
        postIds.add(condition.value);
      if (condition.field === 'customField') fieldIds.add(condition.reference);
    }
    const invalid = () =>
      apiError(
        400,
        'invalid_segment_reference',
        'Choose an available post, custom field or field option in this publication',
      );
    if (postIds.size) {
      const found = await db.post.count({
        where: { ...emailedPosts(publicationId), id: { in: [...postIds] } },
      });
      if (found !== postIds.size) throw invalid();
    }
    if (!fieldIds.size) return;
    const fields = await db.subscriberCustomField.findMany({
      where: { publicationId, id: { in: [...fieldIds] } },
      select: { id: true, options: true },
    });
    const choices = new Map(
      fields.map((field) => [
        field.id,
        new Set(optionsSchema.parse(field.options).map((option) => option.id)),
      ]),
    );
    for (const condition of conditions) {
      if (condition.field !== 'customField') continue;
      const allowed = choices.get(condition.reference);
      if (!allowed || ('value' in condition && !allowed.has(condition.value)))
        throw invalid();
    }
  }

  async preview(
    publicationId: string,
    rules: SegmentRules,
    page: PreviewQuery,
    signal?: AbortSignal,
  ) {
    await this.slots.acquire(publicationId, signal);
    try {
      const result = await this.prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SET TRANSACTION READ ONLY`;
          await tx.$executeRaw`SET LOCAL statement_timeout = '5s'`;
          await this.validateReferences(publicationId, rules, tx);
          const [row] = await tx.$queryRaw<PreviewRow[]>(
            previewQuery(publicationId, rules, page, new Date()),
          );
          return row;
        },
        { timeout: 6500 },
      );
      const { more, ...preview } = result;
      return { ...preview, next: more ? preview.sample.at(-1)!.id : null };
    } catch (error) {
      if (timedOut(error))
        throw apiError(
          504,
          'preview_timeout',
          'Preview timed out. Try a narrower rule or a shorter time window.',
        );
      throw error;
    } finally {
      this.slots.release(publicationId);
    }
  }
}
