import { isDeepStrictEqual } from 'node:util';
import { Injectable } from '@nestjs/common';
import { apiError } from '../common/errors.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SegmentRulesService } from './segment-rules.service.js';
import type {
  CreateSegmentInput,
  UpdateSegmentInput,
} from './segments.schemas.js';

const SELECT = {
  id: true,
  name: true,
  description: true,
  type: true,
  rules: true,
  version: true,
  calculatedAt: true,
  recalculateAfter: true,
  _count: { select: { members: true } },
} as const;

const notFound = () => apiError(404, 'segment_not_found', 'Segment not found');
const conflict = () =>
  apiError(
    409,
    'version_conflict',
    'The segment changed. Reopen it and try again.',
  );

function handleWriteError(error: unknown): never {
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  ) {
    const message = 'A segment with that name already exists';
    throw apiError(409, 'segment_name_taken', message, [
      { path: 'name', message },
    ]);
  }
  throw error;
}

function copyName(name: string, copies: { name: string }[]) {
  const taken = new Set(copies.map((copy) => copy.name.toLowerCase()));
  const base = 'Copy of ' + name;
  for (let index = 1; ; index++) {
    const suffix = index === 1 ? '' : ' (' + index + ')';
    // Keep room for the suffix without splitting a surrogate pair.
    const candidate =
      base
        .slice(0, 120 - suffix.length)
        .replace(/[\uD800-\uDBFF]$/, '')
        .trimEnd() + suffix;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

@Injectable()
export class SegmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rules: SegmentRulesService,
  ) {}

  list(publicationId: string, q?: string) {
    // Prisma's contains maps to ILIKE. Treat search input as literal text.
    const contains = q?.replace(/[\\%_]/g, '\\$&');
    return this.prisma.segment.findMany({
      where: {
        publicationId,
        systemKey: null,
        ...(contains && {
          OR: [
            { name: { contains, mode: 'insensitive' } },
            { description: { contains, mode: 'insensitive' } },
          ],
        }),
      },
      select: SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  async overview(publicationId: string, id: string) {
    const members = { publicationId, segmentId: id };
    const [segment, active, unsubscribed] = await this.prisma.$transaction(
      [
        this.prisma.segment.findUnique({
          where: { publicationId, id },
          select: SELECT,
        }),
        this.prisma.segmentMember.count({
          where: { ...members, subscriber: { status: 'ACTIVE' } },
        }),
        this.prisma.segmentMember.count({
          where: { ...members, subscriber: { status: 'UNSUBSCRIBED' } },
        }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    if (!segment) throw notFound();
    return {
      segment,
      active,
      unsubscribed,
      openRate: null,
      clickRate: null,
      clickToOpenRate: null,
    };
  }

  async create(
    publicationId: string,
    createdById: string,
    input: CreateSegmentInput,
  ) {
    if (input.rules)
      await this.rules.validateReferences(publicationId, input.rules);
    return this.prisma.segment
      .create({
        data: { publicationId, createdById, ...input },
        select: SELECT,
      })
      .catch(handleWriteError);
  }

  async update(publicationId: string, id: string, input: UpdateSegmentInput) {
    const current = await this.prisma.segment.findUnique({
      where: { publicationId, id, systemKey: null },
      select: { version: true, type: true, rules: true },
    });
    if (!current) throw notFound();
    const { version, ...changes } = input;
    if (version !== current.version) throw conflict();
    const type = changes.type ?? current.type;
    if (
      (type === 'MANUAL') !== (current.type === 'MANUAL') ||
      (type === 'MANUAL' && changes.rules)
    ) {
      throw apiError(
        400,
        'invalid_segment_type',
        'Manual segments cannot use rules or switch segment types',
      );
    }

    if (changes.rules)
      await this.rules.validateReferences(publicationId, changes.rules);
    const changed =
      type !== current.type ||
      (changes.rules && !isDeepStrictEqual(changes.rules, current.rules));
    try {
      return await this.prisma.segment.update({
        // Compare again in the write so simultaneous edits cannot both succeed.
        where: { publicationId, id, systemKey: null, version },
        data: {
          ...changes,
          version: { increment: 1 },
          ...(changed && { calculatedAt: null, recalculateAfter: null }),
        },
        select: SELECT,
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025'
      )
        throw conflict();
      handleWriteError(error);
    }
  }

  async duplicate(publicationId: string, id: string, createdById: string) {
    return this.prisma
      .$transaction(async (tx) => {
        // Serialize copies of this segment when allocating the next copy name.
        await tx.$queryRaw`SELECT id FROM segments WHERE publication_id = ${publicationId}::uuid AND id = ${id}::uuid FOR UPDATE`;
        const source = await tx.segment.findUnique({
          where: { publicationId, id },
          select: {
            name: true,
            description: true,
            type: true,
            rules: true,
            calculatedAt: true,
            recalculateAfter: true,
          },
        });
        if (!source) throw notFound();
        const copies = await tx.segment.findMany({
          where: {
            publicationId,
            systemKey: null,
            name: { startsWith: 'Copy of ', mode: 'insensitive' },
          },
          select: { name: true },
        });
        const copy = await tx.segment.create({
          data: {
            publicationId,
            createdById,
            ...source,
            name: copyName(source.name, copies),
            rules: source.rules ?? Prisma.DbNull,
          },
          select: { id: true },
        });
        // Copy the current snapshot in the database. History belongs to the original.
        await tx.$executeRaw`
        INSERT INTO segment_members (publication_id, segment_id, subscriber_id)
        SELECT publication_id, ${copy.id}::uuid, subscriber_id
        FROM segment_members
        WHERE publication_id = ${publicationId}::uuid AND segment_id = ${id}::uuid
      `;
        return tx.segment.findUniqueOrThrow({
          where: { publicationId, id: copy.id },
          select: SELECT,
        });
      })
      .catch(handleWriteError);
  }

  async remove(publicationId: string, id: string) {
    const { count } = await this.prisma.segment.deleteMany({
      where: { publicationId, id, systemKey: null },
    });
    if (!count) throw notFound();
  }
}
