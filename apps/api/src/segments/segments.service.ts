import { Injectable } from '@nestjs/common';
import type { Membership } from '../access/access.decorators.js';
import { requireMembership } from '../access/publication-access.guard.js';
import { apiError } from '../common/errors.js';
import { Prisma, type SegmentType } from '../generated/prisma/client.js';
import { nameTaken } from './segment-errors.js';
import {
  SEGMENT_SELECT,
  SegmentMembershipService,
} from './segment-membership.service.js';
import { SegmentRulesService } from './segment-rules.service.js';
import {
  sameRules,
  type CreateSegmentInput,
  type UpdateSegmentInput,
} from './segments.schemas.js';

const notFound = () => apiError(404, 'segment_not_found', 'Segment not found');
const conflict = () =>
  apiError(
    409,
    'version_conflict',
    'The segment changed. Reopen it and try again.',
  );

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
    // Prisma's contains maps to ILIKE. Treat search input as literal text.
    const contains = q?.replace(/[\\%_]/g, '\\$&');
    return this.membership.read(publicationId, (tx) =>
      tx.segment.findMany({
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
        select: SEGMENT_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
    );
  }

  overview(publicationId: string, id: string) {
    const members = { publicationId, segmentId: id };
    return this.membership.read(publicationId, async (tx) => {
      const segment = await tx.segment.findUnique({
        where: { publicationId, id },
        select: SEGMENT_SELECT,
      });
      if (!segment) throw notFound();
      return {
        segment,
        active: await tx.segmentMember.count({
          where: { ...members, subscriber: { status: 'ACTIVE' } },
        }),
        unsubscribed: await tx.segmentMember.count({
          where: { ...members, subscriber: { status: 'UNSUBSCRIBED' } },
        }),
        openRate: null,
        clickRate: null,
        clickToOpenRate: null,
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
  ): Promise<T> {
    const { publicationId, userId } = actor;
    return this.membership[queue](publicationId, async (tx) => {
      const authorize = () =>
        requireMembership(tx, publicationId, userId, 'subscribers.manage');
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
}
