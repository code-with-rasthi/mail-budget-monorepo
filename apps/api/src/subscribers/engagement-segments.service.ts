import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import type { Membership } from '../access/access.decorators.js';
import type { AuthUser } from '../auth/token.service.js';
import { apiError } from '../common/errors.js';
import {
  Prisma,
  type SubscriberStatus,
  type SubscriberTier,
} from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { EngagementEventsService } from './engagement-events.service.js';
import {
  definitionSchema,
  engagementQuery,
  type previewSchema,
  type saveSchema,
  type updateSchema,
} from './engagement-rules.js';
import { SubscriberTransfersService } from './subscriber-transfers.service.js';

const PAGE_SIZE = 25;
type Preview = z.infer<typeof previewSchema>;
type Member = {
  id: string;
  email: string;
  name: string | null;
  status: SubscriberStatus;
  tier: SubscriberTier;
  sends: number;
  delivered: number;
  opens: number | null;
  openRate: number | null;
  clicks: number | null;
  verifiedClicks: number | null;
  ctor: number | null;
  verifiedCtor: number | null;
  bounces: number;
  deferrals: number;
  currentlyDeferred: number;
};

const identity = {
  id: true,
  name: true,
  source: true,
  definition: true,
  version: true,
  updatedAt: true,
} as const;

@Injectable()
export class EngagementSegmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EngagementEventsService,
    private readonly transfers: SubscriberTransfersService,
  ) {}

  private allow(source: Preview['source']) {
    if (source === 'SIMULATED' && !this.events.canSimulate())
      throw apiError(
        403,
        'simulation_disabled',
        'Simulated segments are available in local development and tests.',
      );
  }

  async list(publicationId: string) {
    const canSimulate = this.events.canSimulate();
    const [items, simulatedDelivery] = await Promise.all([
      this.prisma.engagementSegment.findMany({
        where: {
          publicationId,
          archivedAt: null,
          ...(canSimulate ? {} : { source: 'LIVE' }),
        },
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        take: 100,
        select: identity,
      }),
      canSimulate
        ? this.prisma.engagementDelivery.findFirst({
            where: { publicationId, source: 'SIMULATED' },
            select: { id: true },
          })
        : null,
    ]);
    return { items, canSimulate, hasTestActivity: simulatedDelivery !== null };
  }

  async create(m: Membership, input: z.infer<typeof saveSchema>) {
    this.allow(input.source);
    return this.prisma.$transaction(async (tx) => {
      const found = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM publications WHERE id = ${m.publicationId}::uuid AND deleted_at IS NULL FOR NO KEY UPDATE
      `;
      if (!found.length)
        throw apiError(404, 'publication_not_found', 'Publication not found.');
      if (
        (await tx.engagementSegment.count({
          where: { publicationId: m.publicationId, archivedAt: null },
        })) >= 100
      )
        throw apiError(
          422,
          'segment_limit',
          'Archive a segment before creating another.',
        );
      return tx.engagementSegment.create({
        data: {
          publicationId: m.publicationId,
          createdById: m.userId,
          ...input,
        },
        select: identity,
      });
    });
  }

  async update(
    publicationId: string,
    id: string,
    input: z.infer<typeof updateSchema>,
  ) {
    this.allow(input.source);
    const { version, name, source, definition } = input;
    const [updated] = await this.prisma.engagementSegment.updateManyAndReturn({
      where: { id, publicationId, archivedAt: null, version, source },
      data: { name, definition, version: { increment: 1 } },
      select: identity,
    });
    if (!updated) {
      await this.find(publicationId, id);
      throw apiError(
        409,
        'segment_changed',
        'This segment changed. Reopen it before saving.',
      );
    }
    return updated;
  }

  async archive(publicationId: string, id: string, version: number) {
    const segment = await this.find(publicationId, id);
    const { count } = await this.prisma.engagementSegment.updateMany({
      where: {
        publicationId,
        id,
        archivedAt: null,
        source: segment.source,
        version,
      },
      data: { archivedAt: new Date(), version: { increment: 1 } },
    });
    if (!count)
      throw apiError(
        409,
        'segment_changed',
        'This segment changed. Reopen it before archiving.',
      );
  }

  private async find(publicationId: string, id: string) {
    const segment = await this.prisma.engagementSegment.findFirst({
      where: { id, publicationId, archivedAt: null },
      select: identity,
    });
    if (!segment)
      throw apiError(404, 'segment_not_found', 'Segment not found.');
    this.allow(segment.source);
    return segment;
  }

  private parse(value: Prisma.JsonValue) {
    const definition = definitionSchema.safeParse(value);
    if (!definition.success)
      throw apiError(
        409,
        'segment_needs_review',
        'Review this segment before using it.',
      );
    return definition.data;
  }

  async members(publicationId: string, id: string, page: number) {
    const segment = await this.find(publicationId, id);
    const result = await this.preview(
      publicationId,
      { source: segment.source, definition: this.parse(segment.definition) },
      page,
    );
    return { ...result, version: segment.version };
  }

  async preview(publicationId: string, input: Preview, page = 1) {
    this.allow(input.source);
    const asOf = new Date();
    const query = engagementQuery(
      publicationId,
      input.source,
      input.definition,
      asOf,
    );
    const [totals, items] = await this.prisma.$transaction(
      [
        this.prisma.$queryRaw<
          { matched: number; eligible: number; exportable: number }[]
        >`
        ${query} SELECT count(*)::int AS matched,
          count(*) FILTER (WHERE status = 'ACTIVE')::int AS eligible,
          count(*) FILTER (WHERE status = 'ACTIVE' AND tier = 'FREE')::int AS exportable
        FROM matches
      `,
        this.prisma.$queryRaw<Member[]>`
        ${query} SELECT * FROM matches ORDER BY email, id LIMIT ${PAGE_SIZE} OFFSET ${(page - 1) * PAGE_SIZE}
      `,
      ],
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    return { ...totals[0], items, asOf, pageSize: PAGE_SIZE };
  }

  // Future campaign workers should resolve live members with the approved rule
  // version, then recheck the subscription at delivery time.
  async resolveLiveAudience(
    publicationId: string,
    id: string,
    version: number,
  ) {
    const segment = await this.find(publicationId, id);
    if (segment.source !== 'LIVE' || segment.version !== version)
      throw apiError(
        409,
        'segment_changed',
        'Choose and approve a current live segment.',
      );
    return this.eligibleIds(
      publicationId,
      segment.source,
      this.parse(segment.definition),
      false,
    );
  }

  private async eligibleIds(
    publicationId: string,
    source: Preview['source'],
    definition: Preview['definition'],
    freeOnly: boolean,
  ) {
    const query = engagementQuery(
      publicationId,
      source,
      definition,
      new Date(),
    );
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      ${query} SELECT id FROM matches WHERE status = 'ACTIVE'
        ${freeOnly ? Prisma.sql`AND tier = 'FREE'` : Prisma.empty} ORDER BY id LIMIT 25001
    `;
    if (rows.length > 25_000)
      throw apiError(
        422,
        'segment_too_large',
        'Narrow the rules to fewer than 25,001 eligible subscribers.',
      );
    return rows.map(({ id }) => id);
  }

  async export(m: Membership, user: AuthUser, id: string, version: number) {
    const segment = await this.find(m.publicationId, id);
    if (segment.version !== version)
      throw apiError(
        409,
        'segment_changed',
        'Reopen this segment before exporting.',
      );
    const ids = await this.eligibleIds(
      m.publicationId,
      segment.source,
      this.parse(segment.definition),
      true,
    );
    // Reuse the reauthentication, audit logging, CSV escaping, and current
    // status checks from subscriber transfers. An empty ID set stays empty.
    return this.transfers.export(m, user, {
      format: 'generic',
      audience: 'eligible',
      ids,
    });
  }
}
