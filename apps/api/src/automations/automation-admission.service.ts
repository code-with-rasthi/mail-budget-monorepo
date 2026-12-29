import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Interval } from '@nestjs/schedule';
import type { Env } from '../config/env.js';
import {
  Prisma,
  type AutomationBatchKind,
  type AutomationEnrollmentEntryKind,
  type SubscriberStatus,
  type SubscriberTier,
} from '../generated/prisma/client.js';
import { lockPublication } from '../members/members.service.js';
import { isPaymentProblemUnresolved } from '../payments/payment-problem.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { blockedEmailsQuery } from '../subscribers/do-not-send.js';
import { completeAutomationBatchIfDrained } from './automation-audience.js';
import { freeOpensSince, refuted } from './automation-engagement-triggers.js';
import { cancelOpenSteps, endRunsWithoutConsent } from './automation-reconciliation.js';
import { lockAutomationRegistryShared } from './automation-registry-lock.js';
import { AUTOMATIONS_CLOCK } from './automations.service.js';
import type { WorkflowGraph } from './workflow.schemas.js';

type Tx = Prisma.TransactionClient;

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const LEASE_MS = 2 * MINUTE;
/** Waits between attempts, so five attempts in all. */
const RETRY_DELAYS = [15 * SECOND, MINUTE, 5 * MINUTE, 30 * MINUTE];
const MAX_ATTEMPTS = RETRY_DELAYS.length + 1;
const SIGNALS_PER_PASS = 50;
const BATCH_CHUNK = 100;

/** What a signal and a batch have in common: the published version readers enter. */
type Entry = {
  id: string;
  publicationId: string;
  automationId: string;
  versionId: string;
  generationId: string;
  generation: number;
};
type Signal = Entry & {
  sourceKind: string;
  eventKey: string;
  subscriberId: string;
  consentEpoch: number;
  occurredAt: Date;
  context: Prisma.JsonValue;
  attempts: number;
};
type Batch = Entry & { kind: AutomationBatchKind; createdAt: Date };
type Reader = { id: string; email: string; status: SubscriberStatus; tier: SubscriberTier; currentEpoch: number };
/** `consentEpoch` is the one captured with the event. */
type Candidate = Reader & {
  consentEpoch: number;
  eventKey: string;
  occurredAt: Date;
};
type Member = Reader & { consentEpoch: number; createdAt: Date; attempts: number };
type Admitted = { enrollmentId: string } | { skipReason: string };

const ENTRY_COLUMNS = Prisma.sql`
  x.id, x.publication_id AS "publicationId", x.automation_id AS "automationId", x.version_id AS "versionId",
  x.generation_id AS "generationId", x.generation`;

/**
 * Turns signals and batch members into enrollments. Each signal, and each chunk of a batch, is
 * one short transaction, so after a crash the rest is simply still pending.
 */
@Injectable()
export class AutomationAdmissionService implements OnModuleDestroy {
  private readonly logger = new Logger(AutomationAdmissionService.name);
  private running: Promise<void> | null = null;
  private stopping = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    @Inject(AUTOMATIONS_CLOCK) private readonly clock: () => Date,
  ) {}

  @Interval(2 * SECOND)
  async tick() {
    if (this.running || this.stopping || this.config.get('NODE_ENV', { infer: true }) === 'test') return;
    this.running = this.drain();
    await this.running;
    this.running = null;
  }

  /** Lets the current transaction finish before the database closes. */
  async onModuleDestroy() {
    this.stopping = true;
    await this.running;
  }

  private async drain() {
    try {
      while (!this.stopping && (await this.runPass())) {
        // keep going while there is work
      }
    } catch (err) {
      this.logger.error(`Automation admission worker: ${String(err)}`);
    }
  }

  /** Handles some signals and one chunk of a batch per publication. Returns how many readers it looked at. */
  async runPass(now = this.clock()): Promise<number> {
    if (!this.config.get('AUTOMATIONS_ADMISSION_ENABLED', { infer: true })) return 0;

    const leaseToken = randomUUID();
    const signals = await this.claimSignals(leaseToken, now);
    for (const [index, signal] of signals.entries()) {
      if (this.stopping) {
        await this.releaseSignals(signals.slice(index), leaseToken);
        return index;
      }
      await this.admitSignal(signal, leaseToken, now);
    }

    let members = 0;
    for (const batch of await this.dueBatches(now)) {
      if (this.stopping) break;
      try {
        members += await this.admitChunk(batch, now);
      } catch (err) {
        // Nothing was saved, so its members are still pending. Other publications go on.
        this.logger.error(`Automation batch ${batch.id}: ${String(err)}`);
      }
    }
    return signals.length + members;
  }

  /** The oldest due signals, taking turns between publications. */
  private claimSignals(leaseToken: string, now: Date) {
    return this.prisma.$queryRaw<Signal[]>`
      WITH due AS (
        SELECT d.id, row_number() OVER (PARTITION BY p.id ORDER BY d.available_at, d.id) AS turn, d.available_at
        FROM publications p
        CROSS JOIN LATERAL (
          SELECT s.id, s.available_at FROM automation_signals s
          WHERE s.publication_id = p.id
            AND s.status = 'PENDING'::"AutomationSignalStatus"
            AND s.available_at <= ${now}
            AND (s.leased_until IS NULL OR s.leased_until <= ${now})
            AND NOT EXISTS (
              SELECT 1 FROM automation_signals older
              JOIN automation_activation_generations g ON g.id = older.generation_id
              WHERE older.publication_id = s.publication_id AND older.automation_id = s.automation_id
                AND older.subscriber_id = s.subscriber_id AND older.consent_epoch = s.consent_epoch
                AND older.generation < s.generation AND older.status = 'PENDING'
                AND g.accepts_pinned_admissions
            )
          ORDER BY s.available_at, s.id
          LIMIT ${SIGNALS_PER_PASS}
          FOR UPDATE SKIP LOCKED
        ) d
      )
      UPDATE automation_signals x
      SET lease_token = ${leaseToken}::uuid,
          leased_until = ${new Date(now.getTime() + LEASE_MS)},
          attempts = x.attempts + 1
      WHERE x.id = ANY(ARRAY(SELECT id FROM due ORDER BY turn, available_at, id LIMIT ${SIGNALS_PER_PASS}))
      RETURNING ${ENTRY_COLUMNS}, x.source_kind AS "sourceKind", x.event_key AS "eventKey",
        x.subscriber_id AS "subscriberId", x.consent_epoch AS "consentEpoch",
        x.occurred_at AS "occurredAt", x.context, x.attempts`;
  }

  private async admitSignal(signal: Signal, leaseToken: string, now: Date) {
    const mine = { id: signal.id, status: 'PENDING', leaseToken } as const;
    const settled = { processedAt: now, leaseToken: null, leasedUntil: null };
    try {
      if (signal.attempts > MAX_ATTEMPTS) throw new Error('The server stopped several times.');
      await this.prisma.$transaction(async (tx) => {
        await lockAutomationRegistryShared(tx, signal.publicationId);
        const [reader] = await tx.$queryRaw<Reader[]>`
          SELECT id, email, status::text AS status, tier::text AS tier, automation_consent_epoch AS "currentEpoch"
          FROM subscribers
          WHERE publication_id = ${signal.publicationId}::uuid AND id = ${signal.subscriberId}::uuid
          FOR NO KEY UPDATE`;
        const [locked] = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM automation_signals
          WHERE id = ${signal.id}::uuid
            AND status = 'PENDING'::"AutomationSignalStatus"
            AND lease_token = ${leaseToken}::uuid
          FOR UPDATE`;
        // Deleted with its reader, or another worker took it over.
        if (!reader || !locked) return;

        const { consentEpoch, eventKey, occurredAt } = signal;
        const admitted = await this.admit(tx, signal, 'SIGNAL', [{ ...reader, consentEpoch, eventKey, occurredAt }], now);
        const result = admitted.get(reader.id)!;
        await tx.automationSignal.update({
          where: { id: signal.id },
          data: { ...settled, ...result, status: 'skipReason' in result ? 'SKIPPED' : 'ADMITTED', error: null },
        });
      });
    } catch (err) {
      const delay = RETRY_DELAYS[signal.attempts - 1];
      const error = String(err).slice(0, 500);
      this.logger.warn(`Automation signal ${signal.id}, attempt ${signal.attempts}: ${error}`);
      await this.prisma.automationSignal.updateMany({
        where: mine,
        data: delay
          ? { error, availableAt: new Date(now.getTime() + delay), leaseToken: null, leasedUntil: null }
          : { ...settled, error, status: 'FAILED' },
      });
    }
  }

  private async releaseSignals(signals: Signal[], leaseToken: string) {
    await this.prisma.automationSignal.updateMany({
      where: { id: { in: signals.map(({ id }) => id) }, status: 'PENDING', leaseToken },
      data: { leaseToken: null, leasedUntil: null, attempts: { decrement: 1 } },
    });
  }

  /** Each publication's oldest batch with something to do. One that only waits to try again lets later ones pass. */
  private dueBatches(now: Date) {
    const pending = Prisma.sql`
      SELECT 1 FROM automation_batch_members m
      WHERE m.publication_id = x.publication_id
        AND m.batch_id = x.id
        AND m.status = 'PENDING'::"AutomationBatchMemberStatus"`;
    return this.prisma.$queryRaw<Batch[]>`
      SELECT DISTINCT ON (x.publication_id) ${ENTRY_COLUMNS}, x.kind::text AS kind, x.created_at AS "createdAt"
      FROM automation_batches x
      WHERE x.status IN ('PENDING'::"AutomationBatchStatus", 'PROCESSING'::"AutomationBatchStatus")
        AND (EXISTS (${pending} AND (m.next_attempt_at IS NULL OR m.next_attempt_at <= ${now})) OR NOT EXISTS (${pending}))
      ORDER BY x.publication_id, x.created_at, x.id`;
  }

  /**
   * Admits up to 100 members that were never tried. After an error those are tried again one by
   * one, so a reader who always fails ends as FAILED without holding up the others.
   */
  private async admitChunk(batch: Batch, now: Date): Promise<number> {
    let members: Member[] = [];
    try {
      return await this.prisma.$transaction(async (tx) => {
        await lockAutomationRegistryShared(tx, batch.publicationId);
        members = await this.lockMembers(tx, batch, Prisma.sql`m.next_attempt_at IS NULL`, BATCH_CHUNK);
        if (!members.length) members = await this.lockMembers(tx, batch, Prisma.sql`m.next_attempt_at <= ${now}`, 1);
        await this.admitMembers(tx, batch, members, now);
        return members.length;
      });
    } catch (err) {
      if (!members.length) throw err;
      this.logger.warn(`Automation batch ${batch.id}, ${members.length} readers, attempt ${members[0].attempts + 1}: ${String(err)}`);
      await this.failMembers(batch, members, now);
      return members.length;
    }
  }

  private async lockMembers(tx: Tx, { publicationId, id: batchId }: Batch, due: Prisma.Sql, limit: number) {
    const members = await tx.$queryRaw<Member[]>`
      SELECT s.id, s.email, s.status::text AS status, s.tier::text AS tier, s.automation_consent_epoch AS "currentEpoch",
             s.created_at AS "createdAt", m.consent_epoch AS "consentEpoch", m.attempts
      FROM automation_batch_members m
      JOIN subscribers s ON s.id = m.subscriber_id
      WHERE m.publication_id = ${publicationId}::uuid
        AND m.batch_id = ${batchId}::uuid
        AND m.status = 'PENDING'::"AutomationBatchMemberStatus"
        AND ${due}
      ORDER BY s.id
      LIMIT ${limit}
      FOR NO KEY UPDATE OF s SKIP LOCKED`;
    // Another worker may have handled some of them just before their readers were locked.
    const pending = await tx.$queryRaw<{ id: string }[]>`
      SELECT m.subscriber_id AS id FROM automation_batch_members m
      WHERE m.publication_id = ${publicationId}::uuid
        AND m.batch_id = ${batchId}::uuid
        AND m.subscriber_id = ANY(${members.map(({ id }) => id)}::uuid[])
        AND m.status = 'PENDING'::"AutomationBatchMemberStatus"
        AND ${due}
      ORDER BY m.subscriber_id
      FOR UPDATE`;
    const ids = new Set(pending.map(({ id }) => id));
    return members.filter(({ id }) => ids.has(id));
  }

  private async admitMembers(tx: Tx, batch: Batch, members: Member[], now: Date) {
    const { publicationId, id: batchId } = batch;
    const candidates = members.map((member) => ({
      ...member,
      // A recent signup has the same key as its signal, so nobody enters twice for one signup.
      ...(batch.kind === 'BACKFILL_30D'
        ? { eventKey: `signup:${member.id}`, occurredAt: member.createdAt }
        : { eventKey: `manual:${batchId}:${member.id}`, occurredAt: batch.createdAt }),
    }));
    const admitted = await this.admit(tx, batch, batch.kind, candidates, now);
    const byResult = Map.groupBy(admitted, ([, result]) => ('skipReason' in result ? result.skipReason : null));
    for (const [skipReason, results] of byResult)
      await tx.automationBatchMember.updateMany({
        where: { publicationId, batchId, subscriberId: { in: results.map(([id]) => id) } },
        data: { status: skipReason ? 'SKIPPED' : 'ENROLLED', skipReason },
      });
    if (members.length)
      await tx.automationBatch.updateMany({
        where: { publicationId, id: batchId, status: 'PENDING' },
        data: { status: 'PROCESSING' },
      });
    await completeAutomationBatchIfDrained(tx, publicationId, batchId, now);
  }

  /** Members of one chunk have had the same number of attempts. */
  private async failMembers({ publicationId, id: batchId }: Batch, members: Member[], now: Date) {
    const { attempts } = members[0];
    const delay = RETRY_DELAYS[attempts];
    const subscriberId = { in: members.map(({ id }) => id) };
    await this.prisma.$transaction(async (tx) => {
      // Imports lock readers in the order of their file, but always the publication first.
      await lockPublication(tx, publicationId);
      await tx.$queryRaw`
        SELECT id FROM subscribers
        WHERE publication_id = ${publicationId}::uuid AND id = ANY(${subscriberId.in}::uuid[])
        ORDER BY id
        FOR NO KEY UPDATE`;
      const { count } = await tx.automationBatchMember.updateMany({
        where: { publicationId, batchId, subscriberId, status: 'PENDING', attempts },
        data: {
          attempts: attempts + 1,
          ...(delay
            ? { nextAttemptAt: new Date(now.getTime() + delay) }
            : { status: 'FAILED', skipReason: 'admission_error' }),
        },
      });
      if (delay || !count) return;
      await tx.automationBatch.updateMany({
        where: { publicationId, id: batchId },
        data: { failureSummary: 'Some readers couldn’t be added because of an error.' },
      });
      await completeAutomationBatchIfDrained(tx, publicationId, batchId, now);
    });
  }

  /**
   * Decides on readers whose rows the caller has locked, so the history check and the insert
   * can't race. The caller also holds the shared registry lock, so the generation can't close.
   */
  private async admit(
    tx: Tx,
    entry: Entry & Partial<Pick<Signal, 'sourceKind' | 'context'>>,
    entryKind: AutomationEnrollmentEntryKind,
    candidates: Candidate[],
    now: Date,
  ) {
    const results = new Map<string, Admitted>();
    if (!candidates.length) return results;
    const { publicationId, automationId, versionId, generationId, generation } = entry;
    const subscriberIds = candidates.map(({ id }) => id);

    // A run that lost its consent or belongs to a permanently canceled generation must not count as an overlap.
    await endRunsWithoutConsent(tx, subscriberIds, now);
    const staleCanceled = await tx.$queryRaw<{ id: string; reason: string; endedAt: Date }[]>`
      SELECT e.id,
             COALESCE(g.cancel_reason, 'generation_canceled') AS reason,
             LEAST(COALESCE(g.canceled_at, g.closed_at, ${now}), ${now}) AS "endedAt"
      FROM automation_enrollments e
      JOIN automation_activation_generations g ON g.id = e.generation_id
      WHERE e.publication_id = ${publicationId}::uuid
        AND e.automation_id = ${automationId}::uuid
        AND e.subscriber_id = ANY(${subscriberIds}::uuid[])
        AND e.status = 'RUNNING'::"AutomationEnrollmentStatus"
        AND (g.canceled OR (g.pending_cancel_until IS NOT NULL AND g.pending_cancel_until <= ${now}))
      ORDER BY e.id
      FOR UPDATE OF e`;
    if (staleCanceled.length) {
      const ids = staleCanceled.map((r) => r.id);
      await tx.$executeRaw`
        UPDATE automation_enrollments e
        SET status = 'REMOVED'::"AutomationEnrollmentStatus",
            ended_at = t.ended_at,
            reason = t.reason,
            current_step_id = NULL,
            next_run_at = NULL,
            hold_reason = NULL,
            held_at = NULL,
            lease_token = NULL,
            leased_until = NULL,
            revision = e.revision + 1,
            updated_at = ${now}
        FROM unnest(
          ${ids}::uuid[],
          ${staleCanceled.map((r) => r.reason)}::text[],
          ${staleCanceled.map((r) => r.endedAt)}::timestamptz[]
        ) AS t(id, reason, ended_at)
        WHERE e.id = t.id`;
      await cancelOpenSteps(tx, ids, now);
    }

    const source = await tx.automationActivationGeneration.findUniqueOrThrow({
      where: { id: generationId },
      select: {
        openedAt: true,
        closedAt: true,
        acceptsPinnedAdmissions: true,
        canceled: true,
        pendingCancelUntil: true,
        version: { select: { graph: true } },
        automation: { select: { state: true, deletedAt: true, publication: { select: { deletedAt: true } } } },
      },
    });
    const graph = source.version.graph as unknown as WorkflowGraph;
    const segmentId = graph.audience.type === 'SEGMENT' ? graph.audience.segmentId : null;
    const inAudience = segmentId
      ? new Set(
          (
            await tx.segmentMember.findMany({
              where: { publicationId, segmentId, subscriberId: { in: subscriberIds } },
              select: { subscriberId: true },
            })
          ).map((m) => m.subscriberId),
        )
      : null;
    const blocked = new Set(
      (await tx.$queryRaw<{ email: string }[]>(blockedEmailsQuery(publicationId, candidates.map(({ email }) => email)))).map(
        ({ email }) => email,
      ),
    );
    const history = Map.groupBy(
      await tx.automationEnrollment.findMany({
        where: { publicationId, automationId, subscriberId: { in: subscriberIds } },
        select: { subscriberId: true, status: true, eventKey: true, consentEpoch: true, occurredAt: true, endedAt: true },
      }),
      (run) => run.subscriberId,
    );
    // Manual entry into a signup automation reserves the same signup as a signal or backfill.
    if (entryKind === 'MANUAL_ADD' && graph.trigger.type === 'SIGNUP')
      candidates = candidates.map((reader) => ({ ...reader, eventKey: `signup:${reader.id}` }));
    // Adding readers by hand never repeats someone, whatever the automation's own rule says.
    const once = graph.reEntry === 'ONCE' || entryKind === 'MANUAL_ADD';

    const closed = source.automation.publication.deletedAt
      ? 'publication_deleted'
      : source.automation.deletedAt
        ? 'automation_deleted'
        : source.canceled || source.pendingCancelUntil !== null
          ? 'generation_canceled'
          : (source.closedAt && !source.acceptsPinnedAdmissions) || source.automation.state !== 'ON'
            ? 'generation_closed'
            : null;
    // An overlap is judged by when the event happened, so a late one gets the answer it would have
    // had on time. A run lasts from the event that started it until just before its end. One from
    // before the reader left and came back doesn't count.
    const overlaps = (run: { status: string; consentEpoch: number; occurredAt: Date; endedAt: Date | null }, reader: Candidate) =>
      run.status === 'RUNNING' ||
      (run.consentEpoch === reader.consentEpoch &&
        run.occurredAt <= reader.occurredAt &&
        (!run.endedAt || reader.occurredAt < run.endedAt));
    // A signal has one reader. Recheck facts that can change while it waits.
    const [reader] = candidates;
    const opensSince = entry.sourceKind === 'FREE_OPEN_THRESHOLD'
      ? await freeOpensSince(tx, { publicationId, automationId, generation, openedAt: source.openedAt })
      : source.openedAt;
    const untrue = entry.sourceKind
      ? await refuted(tx, { subscriberId: reader.id, consentEpoch: reader.consentEpoch, occurredAt: reader.occurredAt }, graph.trigger, opensSince)
      : null;
    const context = entry.context;
    const paymentId = context && typeof context === 'object' && !Array.isArray(context) ? context.paymentId : null;
    const resolvedPaymentProblem = entry.sourceKind === 'PAYMENT_PROBLEM' && (
      typeof paymentId !== 'string' ||
      !(await isPaymentProblemUnresolved(tx, { publicationId, subscriberId: reader.id, paymentId }))
    );

    const skipReason = (reader: Candidate) => {
      const runs = history.get(reader.id) ?? [];
      if (closed) return closed;
      if (reader.status !== 'ACTIVE') return 'subscriber_not_active';
      if (reader.currentEpoch !== reader.consentEpoch) return 'consent_changed';
      if (entry.sourceKind === 'FREE_OPEN_THRESHOLD' && reader.tier !== 'FREE') return 'subscriber_not_free';
      if (untrue) return untrue;
      if (blocked.has(reader.email)) return 'do_not_send';
      if (inAudience && !inAudience.has(reader.id)) return 'not_in_segment';
      if (resolvedPaymentProblem) return 'payment_problem_resolved';
      if (runs.some((run) => run.eventKey === reader.eventKey)) return 'duplicate_event';
      if (once && runs.length) return 'already_enrolled';
      if (runs.some((run) => overlaps(run, reader))) return 'already_inside';
      return null;
    };

    const entering: Candidate[] = [];
    for (const reader of candidates) {
      const reason = skipReason(reader);
      if (reason) results.set(reader.id, { skipReason: reason });
      else entering.push(reader);
    }
    const created = await tx.automationEnrollment.createManyAndReturn({
      data: entering.map(({ id: subscriberId, consentEpoch, eventKey, occurredAt }) => ({
        publicationId,
        automationId,
        versionId,
        generationId,
        generation,
        subscriberId,
        consentEpoch,
        eventKey,
        entryKind,
        entrySourceId: entry.id,
        occurredAt,
        enteredAt: now,
        currentStepId: graph.first,
        nextRunAt: now,
      })),
      select: { id: true, subscriberId: true },
    });
    for (const { id, subscriberId } of created) results.set(subscriberId, { enrollmentId: id });
    return results;
  }
}
