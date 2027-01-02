import { HttpException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Interval } from '@nestjs/schedule';
import type { Env } from '../config/env.js';
import { lockAutomationRegistryShared } from '../automations/automation-registry-lock.js';
import { Prisma } from '../generated/prisma/client.js';
import {
  REFRESH_MS,
  SegmentMembershipService,
  type LockedSegment,
} from './segment-membership.service.js';

const MINUTE = 60_000;
/** Segments per pass. The rest wait for the next one, oldest first. */
const BATCH = 20;
/** Background work can wait longer than a request for a large publication. */
const STATEMENT_MS = MINUTE;

type Claim = LockedSegment & {
  calculatedAt: Date | null;
  recalculateAfter: Date | null;
  updatedAt: Date;
};

const dueSegments = () => Prisma.sql`
  FROM segments g JOIN publications p ON p.id = g.publication_id
  WHERE g.type = 'DYNAMIC' AND g.system_key IS NULL AND p.deleted_at IS NULL
    AND (g.recalculate_after IS NULL OR g.recalculate_after <= ${new Date()})`;

/** For logs. Database messages can contain row values, so only the code is safe. */
export function errorCode(error: unknown): string {
  const source = error instanceof HttpException ? error.getResponse() : error;
  const { code } = (source ?? {}) as { code?: unknown };
  if (typeof code === 'string') return code;
  return error instanceof Error ? error.name : 'unknown';
}

/**
 * When to try again. A successful calculation is due exactly a day later, so any
 * other due time means the previous attempt failed too.
 */
export function retryAt(
  { calculatedAt, recalculateAfter, updatedAt }: Claim,
  error: unknown,
  now: number,
): Date {
  // Broken rules or a deleted post stay broken until someone edits the segment.
  if (error instanceof HttpException && error.getStatus() === 400)
    return new Date(now + REFRESH_MS);
  const due = calculatedAt && calculatedAt.getTime() + REFRESH_MS;
  if (!recalculateAfter || recalculateAfter.getTime() === due)
    return new Date(now + 5 * MINUTE);
  // Wait as long again as it has been failing: 1 hour, 2, 4 and so on up to a day.
  const failing = now - (due ?? updatedAt.getTime());
  return new Date(now + Math.min(REFRESH_MS, Math.max(60 * MINUTE, failing)));
}

/**
 * Keeps dynamic segments current. The row lock is the claim: it lasts as long as
 * the calculation, so replicas skip each other's segments and a crash frees them.
 */
@Injectable()
export class SegmentRefreshService {
  private readonly logger = new Logger(SegmentRefreshService.name);
  private readonly automatic: boolean;
  private running = false;

  constructor(
    private readonly membership: SegmentMembershipService,
    config: ConfigService<Env, true>,
  ) {
    this.automatic = config.get('NODE_ENV', { infer: true }) !== 'test';
  }

  @Interval(MINUTE)
  async tick() {
    if (!this.automatic) return;
    try {
      await this.run();
    } catch (error) {
      this.logger.error(`Segment refresh stopped: ${errorCode(error)}`);
    }
  }

  /** One pass over the due segments. */
  async run(): Promise<{ refreshed: number; failed: number }> {
    const result = { refreshed: 0, failed: 0 };
    if (this.running) return result;
    this.running = true;
    try {
      // Try a segment once a pass, even if saving its retry time failed.
      const tried: string[] = [];
      const busy: string[] = [];
      while (result.refreshed + result.failed < BATCH) {
        const next = await this.peek(tried, busy);
        if (!next) break;
        tried.push(next.id);
        try {
          const outcome = await this.membership.calculationSlot(
            next.publicationId,
            () => this.refresh(next.id, next.publicationId),
          );
          if (outcome) result[outcome]++;
        } catch (error) {
          // Requests are using this publication's turn. Leave it to the next pass.
          if (errorCode(error) !== 'segment_busy') throw error;
          busy.push(next.publicationId);
        }
      }
      return result;
    } finally {
      this.running = false;
    }
  }

  /**
   * The next due segment, without claiming it. Its publication's turn comes
   * first: a claim held while waiting would block that publication's requests.
   */
  private async peek(tried: string[], busy: string[]) {
    const [segment] = await this.membership.read(
      'worker',
      (tx) => tx.$queryRaw<{ id: string; publicationId: string }[]>`
        SELECT g.id, g.publication_id AS "publicationId" ${dueSegments()}
          AND g.id <> ALL(${tried}::uuid[]) AND g.publication_id <> ALL(${busy}::uuid[])
        ORDER BY g.recalculate_after NULLS FIRST, g.id
        LIMIT 1`,
    );
    return segment;
  }

  /** Null when another worker has the segment, or it is no longer due. */
  private async refresh(
    id: string,
    publicationId: string,
  ): Promise<'refreshed' | 'failed' | null> {
    const started = Date.now();
    const claimed: { segment?: Claim } = {};
    try {
      const changes = await this.membership.transaction(async (tx) => {
        await lockAutomationRegistryShared(tx, publicationId);
        const [segment] = await tx.$queryRaw<Claim[]>`
          SELECT g.id, g.publication_id AS "publicationId", g.type::text, g.rules, g.version,
            g.calculated_at AS "calculatedAt", g.recalculate_after AS "recalculateAfter",
            g.updated_at AS "updatedAt"
          ${dueSegments()} AND g.id = ${id}::uuid
          FOR NO KEY UPDATE OF g SKIP LOCKED`;
        if (!segment) return null;
        claimed.segment = segment;
        return this.membership.calculate(tx, segment);
      }, STATEMENT_MS);
      if (!changes) return null;
      const { segment, joined, left } = changes;
      this.logger.log(
        `Segment ${segment.id} refreshed in ${Date.now() - started}ms: ${segment._count.members} members, ${joined} joined, ${left} left`,
      );
      return 'refreshed';
    } catch (error) {
      // Without a claim the database itself is failing. Leave it to the next pass.
      if (!claimed.segment) throw error;
      await this.postpone(claimed.segment, error, Date.now() - started);
      return 'failed';
    }
  }

  /** The failed attempt rolled back, so the last good membership is still there. */
  private async postpone(claim: Claim, error: unknown, elapsed: number) {
    const retry = retryAt(claim, error, Date.now());
    this.logger.warn(
      `Segment ${claim.id} failed after ${elapsed}ms: ${errorCode(error)}. Next try ${retry.toISOString()}`,
    );
    try {
      // Only if nothing changed since the claim: never override a newer success or edit.
      await this.membership.transaction(
        (tx) => tx.$executeRaw`
          UPDATE segments SET recalculate_after = ${retry}
          WHERE publication_id = ${claim.publicationId}::uuid AND id = ${claim.id}::uuid
            AND type = 'DYNAMIC' AND version = ${claim.version}
            AND calculated_at IS NOT DISTINCT FROM ${claim.calculatedAt}::timestamptz
            AND recalculate_after IS NOT DISTINCT FROM ${claim.recalculateAfter}::timestamptz`,
      );
    } catch (failure) {
      this.logger.error(
        `Segment ${claim.id}: couldn't save the retry time: ${errorCode(failure)}`,
      );
    }
  }
}
