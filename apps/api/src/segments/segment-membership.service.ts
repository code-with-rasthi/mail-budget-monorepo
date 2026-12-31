import { Injectable } from '@nestjs/common';
import { apiError } from '../common/errors.js';
import type { Prisma, SegmentType } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PreviewSlots } from './preview-slots.js';
import { calculationError, segmentBusy } from './segment-errors.js';
import { membershipDiffQuery } from './segment-membership-query.js';
import { SegmentRulesService } from './segment-rules.service.js';
import { segmentRulesSchema } from './segments.schemas.js';

export const REFRESH_MS = 24 * 60 * 60_000;
const LOCK_MS = 3_000;
const STATEMENT_MS = 20_000;

export const SEGMENT_SELECT = {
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

export type LockedSegment = {
  id: string;
  publicationId: string;
  type: SegmentType;
  rules: Prisma.JsonValue;
  version: number;
  calculatedAt: Date | null;
};

type Definition = Omit<LockedSegment, 'version'>;

/** Calculates and stores segment membership inside the caller's transaction. */
@Injectable()
export class SegmentMembershipService {
  // See PreviewSlots for how these add up. One calculation per publication: a
  // second would mostly wait for the first one's row lock.
  private readonly calculations = new PreviewSlots(2, 1, 3, segmentBusy);
  private readonly changes = new PreviewSlots(1, 1, 8, segmentBusy);
  private readonly reads = new PreviewSlots(2, 1, 8, segmentBusy);

  constructor(
    private readonly prisma: PrismaService,
    private readonly rules: SegmentRulesService,
  ) {}

  /** A transaction with bounded waits. Expected failures become API errors. */
  async transaction<T>(
    work: (tx: Prisma.TransactionClient) => Promise<T>,
    statementMs = STATEMENT_MS,
    isolationLevel?: Prisma.TransactionIsolationLevel,
  ): Promise<T> {
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT set_config('statement_timeout', ${String(statementMs)}, true),
            set_config('lock_timeout', ${String(LOCK_MS)}, true)`;
          return work(tx);
        },
        // PostgreSQL cancels a slow statement before Prisma gives up on it.
        { timeout: statementMs + 10_000, isolationLevel },
      );
    } catch (error) {
      throw calculationError(error);
    }
  }

  /** For requests that evaluate rules, copy members or transfer segment CSVs, which can take seconds. */
  calculation<T>(
    publicationId: string,
    work: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.calculationSlot(publicationId, () => this.transaction(work));
  }

  /** For other changes. They are quick, but may wait for a segment's row lock. */
  change<T>(
    publicationId: string,
    work: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.changes.run(publicationId, () => this.transaction(work));
  }

  /** Takes the publication's turn to calculate. The worker shares it with requests. */
  calculationSlot<T>(
    publicationId: string,
    work: () => Promise<T>,
  ): Promise<T> {
    return this.calculations.run(publicationId, work);
  }

  /** For short reads, which all see one snapshot. */
  read<T>(
    key: string,
    work: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.reads.run(key, () =>
      this.transaction(work, STATEMENT_MS, 'RepeatableRead'),
    );
  }

  /**
   * Serializes writes on one user-created segment and reads its latest
   * definition. NO KEY: publishing locks segments FOR KEY SHARE to read stored
   * membership and must not wait behind a calculation.
   */
  async lock(
    tx: Prisma.TransactionClient,
    publicationId: string,
    id: string,
  ): Promise<LockedSegment | undefined> {
    const [segment] = await tx.$queryRaw<LockedSegment[]>`
      SELECT id, publication_id AS "publicationId", type::text, rules, version,
        calculated_at AS "calculatedAt"
      FROM segments
      WHERE publication_id = ${publicationId}::uuid AND id = ${id}::uuid
        AND system_key IS NULL
      FOR NO KEY UPDATE`;
    return segment;
  }

  /**
   * The caller must hold the segment's row lock, or have just created it.
   * When `emitSignals` is true (default for already-calculated segments), the caller
   * must also have taken the shared automation registry lock before locking the segment.
   */
  async calculate(
    tx: Prisma.TransactionClient,
    definition: Definition,
    options?: { emitSignals?: boolean },
  ) {
    const { publicationId, id, type } = definition;
    const emitSignals = options?.emitSignals ?? definition.calculatedAt !== null;
    const rules = segmentRulesSchema.safeParse(definition.rules);
    if (!rules.success)
      throw apiError(
        400,
        'invalid_segment_rules',
        'The saved rules are no longer valid. Edit the segment and try again.',
      );
    await this.rules.validateReferences(publicationId, rules.data, tx);
    const asOf = new Date();
    const [changes] = await tx.$queryRaw<{ joined: number; left: number }[]>(
      membershipDiffQuery(publicationId, id, rules.data, asOf, { emitSignals }),
    );
    // The diff has its own snapshot, so a post or field may have gone since the
    // first check. That would empty the segment. Failing here rolls it back.
    await this.rules.validateReferences(publicationId, rules.data, tx);
    // A separate statement, so the member count includes the changes above.
    const segment = await tx.segment.update({
      where: { publicationId, id },
      data: {
        calculatedAt: asOf,
        recalculateAfter:
          type === 'DYNAMIC' ? new Date(asOf.getTime() + REFRESH_MS) : null,
      },
      select: SEGMENT_SELECT,
    });
    return { segment, ...changes };
  }
}
