import { Injectable } from '@nestjs/common';
import type { Membership } from '../access/access.decorators.js';
import { hasPermission, type Permission } from '../access/permissions.js';
import { requireMembership } from '../access/publication-access.guard.js';
import { apiError } from '../common/errors.js';
import { Prisma, type SegmentType } from '../generated/prisma/client.js';
import { lockPublication } from '../members/members.service.js';
import type { RateField } from './segment-activity.js';
import {
  memberActivityQuery,
  publicationRatesQuery,
  segmentLastEmailedQuery,
  segmentMonthlyChangesQuery,
  segmentRatesQuery,
  utcMonthStart,
  type MemberActivity,
  type PublicationRates,
} from './segment-analytics-query.js';
import { runBulkAction } from './segment-bulk-actions.js';
import { nameTaken } from './segment-errors.js';
import {
  SEGMENT_SELECT,
  SegmentMembershipService,
} from './segment-membership.service.js';
import { SegmentRulesService } from './segment-rules.service.js';
import {
  sameRules,
  type CreateSegmentInput,
  type SegmentBulkActionInput,
  type SegmentMembersQuery,
  type UpdateSegmentInput,
} from './segments.schemas.js';

const MEMBERS_PER_PAGE = 50;

const notFound = () => apiError(404, 'segment_not_found', 'Segment not found');
const conflict = () =>
  apiError(
    409,
    'version_conflict',
    'The segment changed. Reopen it and try again.',
  );

/** Prisma's contains maps to ILIKE. Treat search input as literal text. */
const containing = (text: string) => ({
  contains: text.replace(/[\\%_]/g, '\\$&'),
  mode: 'insensitive' as const,
});

const hasMonthlyChange = (
  segment: { type: SegmentType; createdAt: Date },
  monthStart: Date,
) => segment.type !== 'STATIC' && segment.createdAt < monthStart;

/** Adds computed engagement, growth and email metrics next to the stored fields. */
const withMetrics = <T extends object>(
  segment: T,
  openRate: number | null,
  monthlyChange: number | null,
  lastEmailedAt: Date | null,
) => ({
  ...segment,
  openRate,
  monthlyChange,
  lastEmailedAt,
});

function handleWriteError(error: unknown): never {
  if (nameTaken(error)) {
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
    private readonly membership: SegmentMembershipService,
    private readonly rules: SegmentRulesService,
  ) {}

  options(publicationId: string) {
    return this.membership.read(publicationId, (tx) =>
      this.rules.options(publicationId, tx),
    );
  }

  list(publicationId: string, q?: string) {
    const text = q && containing(q);
    return this.membership.read(publicationId, async (tx) => {
      const asOf = new Date();
      const monthStart = utcMonthStart(asOf);
      const segments = await tx.segment.findMany({
        where: {
          publicationId,
          systemKey: null,
          ...(text && { OR: [{ name: text }, { description: text }] }),
        },
        select: { ...SEGMENT_SELECT, createdAt: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      if (!segments.length) return [];
      const ids = segments.map((segment) => segment.id);
      const rows = await tx.$queryRaw<
        { id: string; openRate: number | null }[]
      >(segmentRatesQuery(publicationId, ids, ['openRate'], asOf));
      const openRates = new Map(rows.map((row) => [row.id, row.openRate]));
      const comparableIds = segments
        .filter((segment) => hasMonthlyChange(segment, monthStart))
        .map((segment) => segment.id);
      const changes = comparableIds.length
        ? await tx.$queryRaw<{ id: string; monthlyChange: number }[]>(
            segmentMonthlyChangesQuery(
              publicationId,
              comparableIds,
              monthStart,
              asOf,
            ),
          )
        : [];
      const monthlyChanges = new Map(
        changes.map((row) => [row.id, row.monthlyChange]),
      );
      const emailed = await tx.$queryRaw<{ id: string; lastEmailedAt: Date }[]>(
        segmentLastEmailedQuery(publicationId, ids),
      );
      const lastEmailed = new Map(
        emailed.map((row) => [row.id, row.lastEmailedAt]),
      );
      return segments.map(({ createdAt, ...segment }) =>
        withMetrics(
          segment,
          openRates.get(segment.id) ?? null,
          hasMonthlyChange({ type: segment.type, createdAt }, monthStart)
            ? (monthlyChanges.get(segment.id) ?? 0)
            : null,
          lastEmailed.get(segment.id) ?? null,
        ),
      );
    });
  }

  overview(publicationId: string, id: string) {
    const members = { publicationId, segmentId: id };
    return this.membership.read(publicationId, async (tx) => {
      const asOf = new Date();
      const monthStart = utcMonthStart(asOf);
      const found = await tx.segment.findUnique({
        where: { publicationId, id },
        select: { ...SEGMENT_SELECT, createdAt: true },
      });
      if (!found) throw notFound();
      const { createdAt, ...segment } = found;
      const active = await tx.segmentMember.count({
        where: { ...members, subscriber: { status: 'ACTIVE' } },
      });
      const unsubscribed = await tx.segmentMember.count({
        where: { ...members, subscriber: { status: 'UNSUBSCRIBED' } },
      });
      // No row means no activity.
      const [rates] = await tx.$queryRaw<
        Partial<Record<RateField, number | null>>[]
      >(
        segmentRatesQuery(
          publicationId,
          [id],
          ['openRate', 'clickRate', 'clickToOpenRate'],
          asOf,
        ),
      );
      const monthlyChange = hasMonthlyChange(
        { type: segment.type, createdAt },
        monthStart,
      )
        ? ((
            await tx.$queryRaw<{ id: string; monthlyChange: number }[]>(
              segmentMonthlyChangesQuery(publicationId, [id], monthStart, asOf),
            )
          )[0]?.monthlyChange ?? 0)
        : null;
      const [allReaders] = await tx.$queryRaw<PublicationRates[]>(
        publicationRatesQuery(publicationId),
      );
      const [emailed] = await tx.$queryRaw<
        { id: string; lastEmailedAt: Date }[]
      >(segmentLastEmailedQuery(publicationId, [id]));
      const openRate = rates?.openRate ?? null;
      return {
        segment: withMetrics(
          segment,
          openRate,
          monthlyChange,
          emailed?.lastEmailedAt ?? null,
        ),
        active,
        unsubscribed,
        openRate,
        clickRate: rates?.clickRate ?? null,
        clickToOpenRate: rates?.clickToOpenRate ?? null,
        allReaders: {
          openRate: allReaders?.openRate ?? null,
          clickRate: allReaders?.clickRate ?? null,
        },
      };
    });
  }

  /** One page of the stored members, whatever their status, with their engagement. */
  members(
    publicationId: string,
    segmentId: string,
    { q, after }: SegmentMembersQuery,
  ) {
    const text = q && containing(q);
    return this.membership.read(publicationId, async (tx) => {
      const segment = await tx.segment.findUnique({
        where: { publicationId, id: segmentId },
        select: { id: true },
      });
      if (!segment) throw notFound();
      const rows = await tx.segmentMember.findMany({
        where: {
          publicationId,
          segmentId,
          ...(after && { subscriberId: { gt: after } }),
          ...(text && {
            subscriber: { OR: [{ name: text }, { email: text }] },
          }),
        },
        select: {
          subscriber: {
            select: {
              id: true,
              name: true,
              email: true,
              status: true,
              tier: true,
              source: true,
              subscribedAt: true,
              tags: { select: { tag: { select: { name: true } } } },
            },
          },
        },
        orderBy: { subscriberId: 'asc' },
        take: MEMBERS_PER_PAGE + 1,
      });
      const page = rows.slice(0, MEMBERS_PER_PAGE);
      const ids = page.map(({ subscriber }) => subscriber.id);
      const activity = ids.length
        ? await tx.$queryRaw<({ id: string } & MemberActivity)[]>(
            memberActivityQuery(publicationId, ids, new Date()),
          )
        : [];
      const byId = new Map(activity.map((row) => [row.id, row]));
      return {
        items: page.map(({ subscriber: { tags, ...subscriber } }) => ({
          ...subscriber,
          tags: [...new Set(tags.map(({ tag }) => tag.name.trim()))].sort(),
          ...byId.get(subscriber.id)!,
        })),
        next: rows.length > page.length ? ids.at(-1)! : null,
      };
    });
  }

  /**
   * Checks access again around the work. It may be gone after waiting in the
   * queue, or by the end: rows and names can be locked by another transaction.
   */
  private write<T>(
    actor: Membership,
    queue: 'calculation' | 'change',
    work: (tx: Prisma.TransactionClient) => Promise<T>,
    permission: Permission = 'subscribers.manage',
  ): Promise<T> {
    const { publicationId, userId } = actor;
    return this.membership[queue](publicationId, async (tx) => {
      const authorize = () =>
        requireMembership(tx, publicationId, userId, permission);
      await authorize();
      const result = await work(tx);
      await authorize();
      return result;
    });
  }

  async create(actor: Membership, input: CreateSegmentInput) {
    const { publicationId, userId: createdById } = actor;
    return this.write(
      actor,
      input.rules ? 'calculation' : 'change',
      async (tx) => {
        const created = await tx.segment.create({
          data: { publicationId, createdById, ...input },
          select: SEGMENT_SELECT,
        });
        if (!input.rules) return created;
        const { segment } = await this.membership.calculate(tx, {
          ...created,
          publicationId,
        });
        return segment;
      },
    ).catch(handleWriteError);
  }

  async update(actor: Membership, id: string, input: UpdateSegmentInput) {
    const { publicationId } = actor;
    const { version, ...changes } = input;
    // The editor sends the rules with every save, including a rename.
    const redefines = (stored: { type: SegmentType; rules: unknown }) =>
      (changes.type ?? stored.type) !== stored.type ||
      (!!changes.rules && !sameRules(changes.rules, stored.rules));

    /** Null when the change needs a calculation and this isn't one. Nothing is written. */
    const save =
      (calculation: boolean) => async (tx: Prisma.TransactionClient) => {
        const current = await this.membership.lock(tx, publicationId, id);
        if (!current) throw notFound();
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
        const changed = redefines(current);
        if (changed && !calculation) return null;
        const updated = await tx.segment.update({
          // Compare again in the write so simultaneous edits cannot both succeed.
          where: { publicationId, id, systemKey: null, version },
          data: {
            ...changes,
            version: { increment: 1 },
            // The new type may not allow the old schedule.
            ...(changed && { recalculateAfter: null }),
          },
          select: SEGMENT_SELECT,
        });
        if (!changed) return updated;
        const { segment } = await this.membership.calculate(tx, {
          ...updated,
          publicationId,
        });
        return segment;
      };
    try {
      // Read without the lock, only to choose a queue: a rename shouldn't wait
      // behind calculations. The decision is made again under the lock.
      const stored = await this.membership.read(publicationId, (tx) =>
        tx.segment.findUnique({
          where: { publicationId, id, systemKey: null },
          select: { version: true, type: true, rules: true },
        }),
      );
      if (!stored) throw notFound();
      if (version !== stored.version) throw conflict();
      const saved = redefines(stored)
        ? null
        : await this.write(actor, 'change', save(false));
      return saved ?? (await this.write(actor, 'calculation', save(true)));
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025'
      )
        throw conflict();
      handleWriteError(error);
    }
  }

  /** Refreshes a dynamic segment now, whatever its schedule. */
  async recalculate(actor: Membership, id: string) {
    const { publicationId } = actor;
    return this.write(actor, 'calculation', async (tx) => {
      const current = await this.membership.lock(tx, publicationId, id);
      if (!current) throw notFound();
      if (current.type !== 'DYNAMIC')
        throw apiError(
          400,
          'invalid_segment_type',
          'Only dynamic segments can be recalculated',
        );
      const { segment } = await this.membership.calculate(tx, current);
      return segment;
    });
  }

  async duplicate(actor: Membership, id: string) {
    const { publicationId, userId: createdById } = actor;
    return this.write(actor, 'calculation', async (tx) => {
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
      // The lock skips a subscriber being deleted, which would fail the foreign key.
      await tx.$executeRaw`
        INSERT INTO segment_members (publication_id, segment_id, subscriber_id)
        SELECT m.publication_id, ${copy.id}::uuid, s.id
        FROM segment_members m JOIN subscribers s ON s.id = m.subscriber_id
        WHERE m.publication_id = ${publicationId}::uuid AND m.segment_id = ${id}::uuid
        ORDER BY s.id FOR KEY SHARE OF s
      `;
      return tx.segment.findUniqueOrThrow({
        where: { publicationId, id: copy.id },
        select: SEGMENT_SELECT,
      });
    }).catch(handleWriteError);
  }

  async remove(actor: Membership, id: string) {
    const { publicationId } = actor;
    await this.write(actor, 'change', async (tx) => {
      // Fails as busy instead of waiting for a whole calculation.
      const current = await this.membership.lock(tx, publicationId, id);
      if (!current) throw notFound();
      await tx.segment.delete({ where: { publicationId, id } });
    });
  }

  bulkAction(
    actor: Membership,
    id: string,
    input: SegmentBulkActionInput,
  ): Promise<{ count: number }> {
    const permission: Permission =
      input.action === 'tag' || input.action === 'untag'
        ? 'subscribers.manage'
        : 'subscribers.remove';
    if (!hasPermission(actor.role, permission))
      throw apiError(
        403,
        'forbidden',
        'Your role in this publication does not allow this',
      );
    const { publicationId } = actor;
    return this.write(
      actor,
      'calculation',
      async (tx) => {
        // Lock the publication before the segment, matching imports and role changes.
        await lockPublication(tx, publicationId);
        await requireMembership(tx, publicationId, actor.userId, permission);
        const current = await this.membership.lock(tx, publicationId, id);
        if (!current) throw notFound();
        const count = await runBulkAction(tx, publicationId, id, input);
        return { count };
      },
      permission,
    );
  }
}
