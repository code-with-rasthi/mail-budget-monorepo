import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Interval } from '@nestjs/schedule';
import type { Env } from '../config/env.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AutomationReadinessService } from './automation-readiness.service.js';
import { lockAutomationRegistryShared } from './automation-registry-lock.js';
import {
  addCalendarDaysToDate,
  anniversarySignupRange,
  endOfLocalDate,
  localDateString,
  resolveScanTimezone,
  startOfLocalDate,
} from './automation-scan-dates.js';
import { AUTOMATIONS_CLOCK } from './automations.service.js';
import type { WorkflowGraph } from './workflow.schemas.js';

type Tx = Prisma.TransactionClient;

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const DAY_MS = 86_400_000;
const LEASE_MS = 2 * MINUTE;
const RETRY_DELAYS = [15 * SECOND, MINUTE, 5 * MINUTE, 30 * MINUTE];
const SCANS_PER_PASS = 5;
export const DEFAULT_SCAN_CHUNK_SIZE = 1000;
export const DEFAULT_CHUNKS_PER_PASS = 10;
/** Sentinel meaning open tracking has been continuously enabled since publication creation. */
const UNINTERRUPTED_SINCE = new Date(0);

type ScanClaim = {
  generationId: string;
  publicationId: string;
  automationId: string;
  versionId: string;
  generation: number;
  triggerType: 'QUIET' | 'SPECIAL_DATE';
  openedAt: Date;
  graph: unknown;
  timezone: string;
  watermarkDate: string | null;
  activeDate: string | null;
  cursorSubscriberId: string | null;
  lastOpenTrackingEpoch: number;
  observableSince: Date | null;
  attempts: number;
  leaseToken: string;
};

type ChunkResult = {
  scannedCount: number;
  lastId: string | null;
  insertedCount: number;
};

type LiveState = {
  closedAt: Date | null;
  canceled: boolean;
  state: string;
  automationDeletedAt: Date | null;
  publicationDeletedAt: Date | null;
  timezone: string;
  trackOpens: boolean | null;
  openTrackingEpoch: number;
};

/**
 * Runs daily time-based trigger scans (QUIET and SPECIAL_DATE) using persisted watermarks,
 * keyset-paginated chunks, multi-worker leases and idempotent signal keys.
 * Holds the shared registry lock only for one bounded chunk at a time so 50k+ reader scans
 * neither exhaust memory nor starve activation or welcome settings.
 */
@Injectable()
export class AutomationScanService implements OnModuleDestroy {
  private readonly logger = new Logger(AutomationScanService.name);
  private running: Promise<void> | null = null;
  private stopping = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    private readonly readiness: AutomationReadinessService,
    @Inject(AUTOMATIONS_CLOCK) private readonly clock: () => Date,
  ) {}

  @Interval(MINUTE)
  async tick() {
    if (this.running || this.stopping || this.config.get('NODE_ENV', { infer: true }) === 'test') return;
    this.running = this.drain();
    await this.running;
    this.running = null;
  }

  async onModuleDestroy() {
    this.stopping = true;
    await this.running;
  }

  private async drain() {
    try {
      while (!this.stopping && (await this.runPass())) {
        // keep going while scans have due chunks or catch-up days
      }
    } catch (err) {
      this.logger.error(`Automation scan worker: ${String(err)}`);
    }
  }

  /**
   * Claims due QUIET and SPECIAL_DATE scans and advances them in bounded chunks.
   * Returns the number of chunks/days processed (0 when everything is caught up).
   */
  async runPass(
    at?: Date,
    options?: { chunkSize?: number; chunksPerPass?: number },
  ): Promise<number> {
    const now = at ?? this.clock();
    const chunkSize = Math.max(1, options?.chunkSize ?? DEFAULT_SCAN_CHUNK_SIZE);
    const chunksPerPass = Math.max(1, options?.chunksPerPass ?? DEFAULT_CHUNKS_PER_PASS);

    await this.syncOpenScans(now);
    const claims = await this.claim(now);
    let worked = 0;

    for (const [index, claim] of claims.entries()) {
      if (this.stopping) {
        await this.releaseUnstarted(claims.slice(index));
        break;
      }
      worked += await this.processScan(claim, now, chunkSize, chunksPerPass);
    }
    return worked;
  }

  /** Ensures every currently open QUIET or SPECIAL_DATE generation has a persisted scan row. */
  private async syncOpenScans(now: Date) {
    const recordsEvents = this.readiness.recordsEvents;
    await this.prisma.$executeRaw`
      INSERT INTO automation_trigger_scans (
        generation_id, publication_id, automation_id, trigger_type,
        last_open_tracking_epoch, observable_since, next_run_at, updated_at
      )
      SELECT
        g.id,
        g.publication_id,
        g.automation_id,
        g.trigger_type,
        COALESCE(pt.open_tracking_epoch, 0),
        CASE
          WHEN g.trigger_type <> 'QUIET' THEN NULL
          WHEN es.track_opens IS FALSE OR NOT ${recordsEvents} THEN NULL
          WHEN COALESCE(pt.open_tracking_epoch, 0) = 0 THEN ${UNINTERRUPTED_SINCE}::timestamptz
          ELSE ${now}::timestamptz
        END,
        ${now}::timestamptz,
        ${now}::timestamptz
      FROM automation_activation_generations g
      JOIN automations a ON a.publication_id = g.publication_id AND a.id = g.automation_id
      JOIN publications p ON p.id = g.publication_id
      LEFT JOIN email_settings es ON es.publication_id = g.publication_id
      LEFT JOIN automation_publication_tracking pt ON pt.publication_id = g.publication_id
      WHERE g.trigger_type IN ('QUIET', 'SPECIAL_DATE')
        AND g.closed_at IS NULL
        AND g.canceled = false
        AND a.deleted_at IS NULL
        AND a.state = 'ON'::"AutomationState"
        AND p.deleted_at IS NULL
      ON CONFLICT (generation_id) DO NOTHING
    `;
  }

  /** Claims due scans across publications using FOR UPDATE SKIP LOCKED. */
  private async claim(now: Date): Promise<ScanClaim[]> {
    const leaseToken = randomUUID();
    const leasedUntil = new Date(now.getTime() + LEASE_MS);
    const rows = await this.prisma.$queryRaw<Omit<ScanClaim, 'leaseToken'>[]>`
      WITH due AS (
        SELECT
          d.generation_id,
          row_number() OVER (PARTITION BY p.id ORDER BY d.next_run_at, d.generation_id) AS turn,
          d.next_run_at
        FROM publications p
        CROSS JOIN LATERAL (
          SELECT s.generation_id, s.next_run_at
          FROM automation_trigger_scans s
          JOIN automation_activation_generations g
            ON g.publication_id = s.publication_id
           AND g.automation_id = s.automation_id
           AND g.id = s.generation_id
          JOIN automations a
            ON a.publication_id = g.publication_id
           AND a.id = g.automation_id
          WHERE s.publication_id = p.id
            AND p.deleted_at IS NULL
            AND g.closed_at IS NULL
            AND g.canceled = false
            AND a.deleted_at IS NULL
            AND a.state = 'ON'::"AutomationState"
            AND (s.leased_until IS NULL OR s.leased_until <= ${now}::timestamptz)
            AND (s.active_date IS NOT NULL OR s.next_run_at <= ${now}::timestamptz)
          ORDER BY s.next_run_at, s.generation_id
          LIMIT ${SCANS_PER_PASS}
          FOR UPDATE OF s SKIP LOCKED
        ) d
      )
      UPDATE automation_trigger_scans s
      SET lease_token = ${leaseToken}::uuid,
          leased_until = ${leasedUntil}::timestamptz,
          attempts = s.attempts + 1,
          updated_at = ${now}::timestamptz
      FROM automation_activation_generations g
      JOIN automation_versions v
        ON v.publication_id = g.publication_id
       AND v.automation_id = g.automation_id
       AND v.id = g.version_id
      JOIN publications p ON p.id = g.publication_id
      WHERE s.generation_id = g.id
        AND s.generation_id = ANY(ARRAY(SELECT generation_id FROM due ORDER BY turn, next_run_at, generation_id LIMIT ${SCANS_PER_PASS}))
      RETURNING
        s.generation_id AS "generationId",
        s.publication_id AS "publicationId",
        s.automation_id AS "automationId",
        g.version_id AS "versionId",
        g.generation,
        s.trigger_type AS "triggerType",
        g.opened_at AS "openedAt",
        v.graph,
        p.timezone,
        s.watermark_date AS "watermarkDate",
        s.active_date AS "activeDate",
        s.cursor_subscriber_id AS "cursorSubscriberId",
        s.last_open_tracking_epoch AS "lastOpenTrackingEpoch",
        s.observable_since AS "observableSince",
        s.attempts
    `;
    return rows.map((row) => ({ ...row, leaseToken }));
  }

  private async releaseUnstarted(claims: ScanClaim[]) {
    for (const claim of claims) {
      await this.prisma.automationTriggerScan.updateMany({
        where: { generationId: claim.generationId, leaseToken: claim.leaseToken },
        data: { leaseToken: null, leasedUntil: null, attempts: Math.max(0, claim.attempts - 1) },
      });
    }
  }

  private async processScan(
    claim: ScanClaim,
    now: Date,
    chunkSize: number,
    chunksPerPass: number,
  ): Promise<number> {
    let worked = 0;
    let currentWatermark = claim.watermarkDate;
    let currentActiveDate = claim.activeDate;
    let currentCursor = claim.cursorSubscriberId;
    let currentEpoch = claim.lastOpenTrackingEpoch;
    let currentObservableSince = claim.observableSince;
    let leaseHeld = true;

    try {
      for (let step = 0; step < chunksPerPass && !this.stopping; step += 1) {
        const isLastStep = step === chunksPerPass - 1;
        const outcome = await this.prisma.$transaction(async (tx) => {
          await lockAutomationRegistryShared(tx, claim.publicationId);
          const [locked] = await tx.$queryRaw<{ generationId: string }[]>`
            SELECT generation_id AS "generationId"
            FROM automation_trigger_scans
            WHERE generation_id = ${claim.generationId}::uuid
              AND lease_token = ${claim.leaseToken}::uuid
            FOR UPDATE
          `;
          if (!locked) return { kind: 'lost' as const };

          const [live] = await tx.$queryRaw<LiveState[]>`
            SELECT
              g.closed_at AS "closedAt",
              g.canceled,
              a.state::text AS state,
              a.deleted_at AS "automationDeletedAt",
              p.deleted_at AS "publicationDeletedAt",
              p.timezone,
              es.track_opens AS "trackOpens",
              COALESCE(pt.open_tracking_epoch, 0) AS "openTrackingEpoch"
            FROM automation_activation_generations g
            JOIN automations a ON a.publication_id = g.publication_id AND a.id = g.automation_id
            JOIN publications p ON p.id = g.publication_id
            LEFT JOIN email_settings es ON es.publication_id = g.publication_id
            LEFT JOIN automation_publication_tracking pt ON pt.publication_id = g.publication_id
            WHERE g.id = ${claim.generationId}::uuid
          `;
          if (
            !live ||
            live.closedAt !== null ||
            live.canceled ||
            live.state !== 'ON' ||
            live.automationDeletedAt !== null ||
            live.publicationDeletedAt !== null
          ) {
            await tx.automationTriggerScan.update({
              where: { generationId: claim.generationId },
              data: { leaseToken: null, leasedUntil: null, attempts: 0, updatedAt: now },
            });
            return { kind: 'closed' as const };
          }

          const timeZone = resolveScanTimezone(live.timezone);
          const today = localDateString(now, timeZone);
          const tomorrowStart = startOfLocalDate(addCalendarDaysToDate(today, 1), timeZone);
          const effectiveWatermark =
            currentWatermark ?? addCalendarDaysToDate(localDateString(claim.openedAt, timeZone), -1);

          // QUIET: verify continuous open tracking before processing any day or chunk.
          if (claim.triggerType === 'QUIET') {
            const trackingOn = this.readiness.recordsEvents && live.trackOpens !== false;
            if (!trackingOn) {
              await tx.automationTriggerScan.update({
                where: { generationId: claim.generationId },
                data: {
                  observableSince: null,
                  lastOpenTrackingEpoch: live.openTrackingEpoch,
                  watermarkDate: effectiveWatermark < today ? today : effectiveWatermark,
                  activeDate: null,
                  cursorSubscriberId: null,
                  leaseToken: null,
                  leasedUntil: null,
                  nextRunAt: tomorrowStart,
                  attempts: 0,
                  lastError: null,
                  updatedAt: now,
                },
              });
              return { kind: 'skipped' as const, worked: 1 };
            }
            if (live.openTrackingEpoch !== currentEpoch || currentObservableSince === null) {
              await tx.automationTriggerScan.update({
                where: { generationId: claim.generationId },
                data: {
                  observableSince: now,
                  lastOpenTrackingEpoch: live.openTrackingEpoch,
                  watermarkDate: effectiveWatermark < today ? today : effectiveWatermark,
                  activeDate: null,
                  cursorSubscriberId: null,
                  leaseToken: null,
                  leasedUntil: null,
                  nextRunAt: tomorrowStart,
                  attempts: 0,
                  lastError: null,
                  updatedAt: now,
                },
              });
              return { kind: 'skipped' as const, worked: 1 };
            }
          }

          const activeDate =
            currentActiveDate ?? (effectiveWatermark < today ? addCalendarDaysToDate(effectiveWatermark, 1) : null);
          if (!activeDate || activeDate > today) {
            await tx.automationTriggerScan.update({
              where: { generationId: claim.generationId },
              data: {
                watermarkDate: effectiveWatermark,
                activeDate: null,
                cursorSubscriberId: null,
                leaseToken: null,
                leasedUntil: null,
                nextRunAt: tomorrowStart,
                attempts: 0,
                lastError: null,
                updatedAt: now,
              },
            });
            return { kind: 'idle' as const };
          }

          const chunk = await this.scanChunk(
            tx,
            claim,
            activeDate,
            today,
            timeZone,
            currentCursor,
            currentObservableSince,
            now,
            chunkSize,
          );

          const dayFinished = chunk.scannedCount < chunkSize;
          const nextWatermark = dayFinished ? activeDate : effectiveWatermark;
          const nextActiveDate = dayFinished ? null : activeDate;
          const nextCursor = dayFinished ? null : chunk.lastId;
          const caughtUp = dayFinished && nextWatermark >= today;
          const releaseNow = caughtUp || isLastStep;

          await tx.automationTriggerScan.update({
            where: { generationId: claim.generationId },
            data: {
              watermarkDate: nextWatermark,
              activeDate: nextActiveDate,
              cursorSubscriberId: nextCursor,
              lastOpenTrackingEpoch: live.openTrackingEpoch,
              observableSince: currentObservableSince,
              leaseToken: releaseNow ? null : claim.leaseToken,
              leasedUntil: releaseNow ? null : new Date(now.getTime() + LEASE_MS),
              nextRunAt: caughtUp ? tomorrowStart : now,
              attempts: 0,
              lastError: null,
              updatedAt: now,
            },
          });

          return {
            kind: 'chunk' as const,
            nextWatermark,
            nextActiveDate,
            nextCursor,
            nextEpoch: live.openTrackingEpoch,
            released: releaseNow,
          };
        });

        if (outcome.kind === 'lost' || outcome.kind === 'closed' || outcome.kind === 'idle') {
          leaseHeld = false;
          break;
        }
        if (outcome.kind === 'skipped') {
          worked += outcome.worked;
          leaseHeld = false;
          break;
        }

        worked += 1;
        currentWatermark = outcome.nextWatermark;
        currentActiveDate = outcome.nextActiveDate;
        currentCursor = outcome.nextCursor;
        currentEpoch = outcome.nextEpoch;
        if (outcome.released) {
          leaseHeld = false;
          break;
        }
      }

      // If we stopped mid-pass (shutdown), release the lease while preserving activeDate + cursor.
      if (leaseHeld) {
        await this.prisma.automationTriggerScan.updateMany({
          where: { generationId: claim.generationId, leaseToken: claim.leaseToken },
          data: { leaseToken: null, leasedUntil: null, nextRunAt: now, attempts: 0, updatedAt: now },
        });
      }
      return worked;
    } catch (err) {
      const error = String(err).slice(0, 500);
      const delay = RETRY_DELAYS[Math.min(claim.attempts - 1, RETRY_DELAYS.length - 1)];
      this.logger.warn(`Automation scan ${claim.generationId} (${claim.triggerType}), attempt ${claim.attempts}: ${error}`);
      await this.prisma.automationTriggerScan.updateMany({
        where: { generationId: claim.generationId, leaseToken: claim.leaseToken },
        data: {
          leaseToken: null,
          leasedUntil: null,
          nextRunAt: new Date(now.getTime() + delay),
          lastError: error,
          updatedAt: now,
        },
      });
      return worked;
    }
  }

  private async scanChunk(
    tx: Tx,
    claim: ScanClaim,
    activeDate: string,
    today: string,
    timeZone: string,
    cursor: string | null,
    observableSince: Date | null,
    now: Date,
    chunkSize: number,
  ): Promise<ChunkResult> {
    const graph = claim.graph as WorkflowGraph;
    if (claim.triggerType === 'QUIET') {
      if (graph.trigger.type !== 'QUIET') return { scannedCount: 0, lastId: null, insertedCount: 0 };
      const days = graph.trigger.days;
      const dayEnd = endOfLocalDate(activeDate, timeZone);
      const asOf = activeDate === today ? now : dayEnd < now ? dayEnd : now;
      const windowStart = new Date(asOf.getTime() - days * DAY_MS);

      if (!observableSince || observableSince > windowStart) {
        return { scannedCount: 0, lastId: null, insertedCount: 0 };
      }

      const cursorFilter = cursor ? Prisma.sql`AND s.id > ${cursor}::uuid` : Prisma.empty;
      const chunkRows = await tx.$queryRaw<
        { id: string; status: string; subscribedAt: Date; consentEpoch: number }[]
      >`
        SELECT s.id, s.status::text AS status, s.subscribed_at AS "subscribedAt",
               s.automation_consent_epoch AS "consentEpoch"
        FROM subscribers s
        WHERE s.publication_id = ${claim.publicationId}::uuid
          ${cursorFilter}
        ORDER BY s.publication_id ASC, s.id ASC
        LIMIT ${chunkSize}
      `;
      if (!chunkRows.length) return { scannedCount: 0, lastId: null, insertedCount: 0 };

      const lastId = chunkRows[chunkRows.length - 1].id;
      const activeRows = chunkRows.filter((r) => r.status === 'ACTIVE' && r.subscribedAt <= windowStart);
      if (!activeRows.length) return { scannedCount: chunkRows.length, lastId, insertedCount: 0 };

      const activeIds = activeRows.map((r) => r.id);
      const activeEpochs = activeRows.map((r) => r.consentEpoch);

      const [res] = await tx.$queryRaw<{ insertedCount: number }[]>`
        WITH active_chunk AS (
          SELECT id, consent_epoch
          FROM unnest(${activeIds}::uuid[], ${activeEpochs}::int[]) AS t(id, consent_epoch)
        ),
        nl_stats AS (
          SELECT
            d.subscriber_id,
            bool_or(
              d.sent_at >= ${windowStart}::timestamptz AND d.sent_at <= ${asOf}::timestamptz
              AND d.bounced_at IS NULL
              AND m.track_opens IS TRUE AND NOT m.opens_incomplete
            ) AS has_trackable,
            bool_or(
              d.sent_at >= ${windowStart}::timestamptz AND d.sent_at <= ${asOf}::timestamptz
              AND (m.track_opens IS NOT TRUE OR m.opens_incomplete)
            ) AS has_gap,
            max(
              CASE
                WHEN m.track_opens IS NOT FALSE AND d.opened_at <= ${now}::timestamptz
                THEN CASE WHEN d.last_opened_at <= ${now}::timestamptz THEN d.last_opened_at ELSE d.opened_at END
              END
            ) AS last_open_at
          FROM email_deliveries d
          JOIN email_sends m ON m.id = d.send_id
          WHERE d.subscriber_id = ANY(${activeIds}::uuid[])
            AND m.publication_id = ${claim.publicationId}::uuid
            AND d.sent_at IS NOT NULL
            AND d.sent_at <= ${now}::timestamptz
          GROUP BY d.subscriber_id
        ),
        auto_stats AS (
          SELECT
            ad.subscriber_id,
            bool_or(
              ad.accepted_at >= ${windowStart}::timestamptz AND ad.accepted_at <= ${asOf}::timestamptz
              AND ad.bounced_at IS NULL
              AND ad.track_opens IS TRUE AND NOT ad.opens_incomplete
            ) AS has_trackable,
            bool_or(
              ad.accepted_at >= ${windowStart}::timestamptz AND ad.accepted_at <= ${asOf}::timestamptz
              AND (NOT ad.track_opens OR ad.opens_incomplete)
            ) AS has_gap,
            max(
              CASE
                WHEN ad.track_opens IS TRUE AND ad.opened_at <= ${now}::timestamptz
                THEN CASE WHEN ad.last_opened_at <= ${now}::timestamptz THEN ad.last_opened_at ELSE ad.opened_at END
              END
            ) AS last_open_at
          FROM automation_deliveries ad
          WHERE ad.publication_id = ${claim.publicationId}::uuid
            AND ad.subscriber_id = ANY(${activeIds}::uuid[])
            AND ad.state = 'ACCEPTED'::"AutomationDeliveryState"
            AND ad.accepted_at IS NOT NULL
            AND ad.accepted_at <= ${now}::timestamptz
          GROUP BY ad.subscriber_id
        ),
        prev_quiet AS (
          SELECT
            sig.subscriber_id,
            max(sig.occurred_at) AS last_quiet_at
          FROM automation_signals sig
          WHERE sig.publication_id = ${claim.publicationId}::uuid
            AND sig.subscriber_id = ANY(${activeIds}::uuid[])
            AND sig.automation_id = ${claim.automationId}::uuid
            AND sig.source_kind = 'QUIET'
          GROUP BY sig.subscriber_id
        ),
        candidates AS (
          SELECT
            c.id AS subscriber_id,
            c.consent_epoch,
            CASE
              WHEN nl.last_open_at IS NULL THEN au.last_open_at
              WHEN au.last_open_at IS NULL THEN nl.last_open_at
              ELSE GREATEST(nl.last_open_at, au.last_open_at)
            END AS last_open_at,
            pq.last_quiet_at
          FROM active_chunk c
          LEFT JOIN nl_stats nl ON nl.subscriber_id = c.id
          LEFT JOIN auto_stats au ON au.subscriber_id = c.id
          LEFT JOIN prev_quiet pq ON pq.subscriber_id = c.id
          WHERE (COALESCE(nl.has_trackable, false) OR COALESCE(au.has_trackable, false))
            AND NOT COALESCE(nl.has_gap, false)
            AND NOT COALESCE(au.has_gap, false)
        ),
        quiet_readers AS (
          SELECT
            subscriber_id,
            consent_epoch,
            CASE
              WHEN last_open_at IS NULL THEN 'quiet:' || subscriber_id::text || ':' || ${days}::text || ':never'
              ELSE 'quiet:' || subscriber_id::text || ':' || ${days}::text || ':' || (round(extract(epoch FROM last_open_at) * 1000))::bigint::text
            END AS event_key
          FROM candidates
          WHERE (last_open_at IS NULL OR last_open_at <= ${windowStart}::timestamptz)
            AND (last_quiet_at IS NULL OR (last_open_at IS NOT NULL AND last_open_at > last_quiet_at))
        ),
        inserted AS (
          INSERT INTO automation_signals (
            id, publication_id, automation_id, version_id, generation_id, generation,
            source_kind, event_key, subscriber_id, consent_epoch, occurred_at,
            context, status, available_at, created_at
          )
          SELECT
            gen_random_uuid(),
            ${claim.publicationId}::uuid,
            ${claim.automationId}::uuid,
            ${claim.versionId}::uuid,
            ${claim.generationId}::uuid,
            ${claim.generation}::int,
            'QUIET',
            q.event_key,
            q.subscriber_id,
            q.consent_epoch,
            ${asOf}::timestamptz,
            jsonb_build_object('days', ${days}::int, 'scanDate', ${activeDate}::text),
            'PENDING'::"AutomationSignalStatus",
            ${now}::timestamptz,
            ${now}::timestamptz
          FROM quiet_readers q
          ON CONFLICT (publication_id, event_key, automation_id) DO NOTHING
          RETURNING id
        )
        SELECT (SELECT count(*)::int FROM inserted) AS "insertedCount"
      `;
      return { scannedCount: chunkRows.length, lastId, insertedCount: res?.insertedCount ?? 0 };
    }

    // SPECIAL_DATE (first signup anniversary only)
    if (graph.trigger.type !== 'SPECIAL_DATE' || graph.trigger.occasion !== 'SIGNUP_ANNIVERSARY') {
      return { scannedCount: 0, lastId: null, insertedCount: 0 };
    }
    const range = anniversarySignupRange(activeDate, timeZone);
    if (!range) return { scannedCount: 0, lastId: null, insertedCount: 0 };

    const dayStart = startOfLocalDate(activeDate, timeZone);
    const baseOccurred = dayStart < claim.openedAt ? claim.openedAt : dayStart;
    const occurredAt = baseOccurred <= now ? baseOccurred : now;

    const cursorFilter = cursor ? Prisma.sql`AND s.id > ${cursor}::uuid` : Prisma.empty;
    const [res] = await tx.$queryRaw<ChunkResult[]>`
      WITH chunk AS MATERIALIZED (
        SELECT s.id, s.status, s.automation_consent_epoch
        FROM subscribers s
        WHERE s.publication_id = ${claim.publicationId}::uuid
          AND s.subscribed_at >= ${range.from}::timestamptz
          AND s.subscribed_at < ${range.to}::timestamptz
          ${cursorFilter}
        ORDER BY s.publication_id ASC, s.id ASC
        LIMIT ${chunkSize}
      ),
      inserted AS (
        INSERT INTO automation_signals (
          id, publication_id, automation_id, version_id, generation_id, generation,
          source_kind, event_key, subscriber_id, consent_epoch, occurred_at,
          context, status, available_at, created_at
        )
        SELECT
          gen_random_uuid(),
          ${claim.publicationId}::uuid,
          ${claim.automationId}::uuid,
          ${claim.versionId}::uuid,
          ${claim.generationId}::uuid,
          ${claim.generation}::int,
          'SPECIAL_DATE',
          'special_date:SIGNUP_ANNIVERSARY:' || c.id::text || ':' || ${activeDate}::text,
          c.id,
          c.automation_consent_epoch,
          ${occurredAt}::timestamptz,
          jsonb_build_object('occasion', 'SIGNUP_ANNIVERSARY', 'localDate', ${activeDate}::text, 'timeZone', ${timeZone}::text),
          'PENDING'::"AutomationSignalStatus",
          ${now}::timestamptz,
          ${now}::timestamptz
        FROM chunk c
        WHERE c.status = 'ACTIVE'::"SubscriberStatus"
        ON CONFLICT (publication_id, event_key, automation_id) DO NOTHING
        RETURNING id
      )
      SELECT
        (SELECT count(*)::int FROM chunk) AS "scannedCount",
        (SELECT id::text FROM chunk ORDER BY id DESC LIMIT 1) AS "lastId",
        (SELECT count(*)::int FROM inserted) AS "insertedCount"
    `;
    return res ?? { scannedCount: 0, lastId: null, insertedCount: 0 };
  }
}
