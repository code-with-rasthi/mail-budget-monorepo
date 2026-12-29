import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Interval } from '@nestjs/schedule';
import type { Env } from '../config/env.js';
import { receivesEmailEvents } from '../email/email.config.js';
import {
  Prisma,
  type AutomationEnrollmentStatus,
  type ReaderSubscriptionStatus,
} from '../generated/prisma/client.js';
import { tierFor } from '../payments/reader-subscription-state.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { cancelOpenSteps, endRunsWithoutConsent } from './automation-reconciliation.js';
import { forgetObservations, linkKey } from './automation-feedback.js';
import { resolveEmailRevisionId } from './automation-live-changes.js';
import { lockAutomationRegistryShared } from './automation-registry-lock.js';
import { checkRun, DISPATCH_DISABLED, FENCED_FOR_UNDO, lockReader, type Reader } from './automation-runs.js';
import { AUTOMATIONS_CLOCK } from './automations.service.js';
import { computeWaitDueAt } from './workflow-schedule.js';
import { validatePublishWorkflow } from './workflow-validation.js';
import type { WorkflowGraph, WorkflowStep } from './workflow.schemas.js';

type Tx = Prisma.TransactionClient;

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const LEASE_MS = 2 * MINUTE;
/** Waits between attempts, so five attempts in all. */
const RETRY_DELAYS = [15 * SECOND, MINUTE, 5 * MINUTE, 30 * MINUTE];
const MAX_ATTEMPTS = RETRY_DELAYS.length + 1;
/** Held runs are looked at rarely, so thousands of them never crowd out due work. */
const HOLD_RECHECK_MS = 60 * MINUTE;
const RUNS_PER_PASS = 25;
/** Steps one run may take in a pass before others get a turn. */
const STEPS_PER_TURN = 10;
/** Runs that lost their consent past the API are looked for this often, some at a time. */
const CONSENT_CHECK_MS = MINUTE;
const CONSENT_CHUNK = 500;

type Claim = {
  id: string;
  publicationId: string;
  automationId: string;
  versionId: string;
  generationId: string;
  subscriberId: string;
  consentEpoch: number;
  enteredAt: Date;
  currentStepId: string | null;
  revision: number;
  heldAt: Date | null;
  attempts: number;
  leaseToken: string;
};

type EngagementRule = Extract<Extract<WorkflowStep, { type: 'CHECK' }>['rule'], { type: 'OPENED' | 'CLICKED' }>;

/** What a step did. It is saved in the transaction that did it. */
type Outcome =
  | { state: 'COMPLETED'; next: string | null; decision?: 'yes' | 'no'; metadata?: Prisma.InputJsonObject }
  | { state: 'WAITING'; from?: Date; dueAt: Date; metadata?: Prisma.InputJsonObject }
  | { state: 'QUEUED' } // an email: AutomationSendingService takes over until it is sent
  | { state: 'HELD'; reason: string }
  | { state: 'FAILED'; reason: string };

/**
 * Moves enrollments through their steps. A run is claimed with a lease, and each step is one
 * transaction that saves the outcome and the next position together. Every write needs the same
 * lease token, revision, step and status, so a worker that lost its lease can't change anything.
 */
@Injectable()
export class AutomationExecutionService implements OnModuleDestroy {
  private readonly logger = new Logger(AutomationExecutionService.name);
  private running: Promise<void> | null = null;
  private stopping = false;
  private consentCheckedAt = 0;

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

  /** Lets the current step finish before the database closes. */
  async onModuleDestroy() {
    this.stopping = true;
    await this.running;
  }

  private async drain() {
    try {
      while (!this.stopping && (await this.runPass())) {
        // keep going while runs are due
      }
    } catch (err) {
      this.logger.error(`Automation worker: ${String(err)}`);
    }
  }

  /**
   * Claims some due runs and moves each as far as it goes now. Returns how many it claimed.
   * Tests can fix the time with `at`. Otherwise each step reads the clock when it starts.
   */
  async runPass(at?: Date): Promise<number> {
    const clock = at ? () => at : this.clock;
    const now = clock();
    await this.endLostConsent(now);
    const claims = await this.claim(now);
    for (const claim of claims) await this.run(claim, clock);
    return claims.length;
  }

  /**
   * The API ends runs when a reader leaves. This catches changes made straight in the database,
   * also for runs that wait long or are parked. The counts leave such runs out right away.
   */
  private async endLostConsent(now: Date) {
    if (Math.abs(now.getTime() - this.consentCheckedAt) < CONSENT_CHECK_MS) return;
    const lost = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT DISTINCT s.id
      FROM automation_enrollments e
      JOIN subscribers s ON s.id = e.subscriber_id
      WHERE e.status = 'RUNNING'::"AutomationEnrollmentStatus"
        AND (s.status <> 'ACTIVE'::"SubscriberStatus" OR s.automation_consent_epoch <> e.consent_epoch)
      LIMIT ${CONSENT_CHUNK}`;
    if (lost.length)
      await this.prisma.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM subscribers
          WHERE id = ANY(${lost.map(({ id }) => id)}::uuid[])
          ORDER BY id
          FOR NO KEY UPDATE SKIP LOCKED`;
        await endRunsWithoutConsent(tx, locked.map(({ id }) => id), now);
      });
    // A full chunk means there may be more, so the next pass looks again.
    if (lost.length < CONSENT_CHUNK) this.consentCheckedAt = now.getTime();
  }

  /** The runs that have been due the longest, taking turns between publications. */
  private async claim(now: Date): Promise<Claim[]> {
    const leaseToken = randomUUID();
    const rows = await this.prisma.$queryRaw<Omit<Claim, 'leaseToken'>[]>`
      WITH due AS (
        SELECT d.id, row_number() OVER (PARTITION BY p.id ORDER BY d.next_run_at, d.id) AS turn, d.next_run_at
        FROM publications p
        CROSS JOIN LATERAL (
          SELECT e.id, e.next_run_at FROM automation_enrollments e
          JOIN automation_activation_generations g ON g.id = e.generation_id
          WHERE e.publication_id = p.id
            AND e.status = 'RUNNING'::"AutomationEnrollmentStatus"
            AND e.next_run_at <= ${now}
            AND (e.leased_until IS NULL OR e.leased_until <= ${now})
            AND (g.pending_cancel_until IS NULL OR g.pending_cancel_until <= ${now})
          ORDER BY e.next_run_at, e.id
          LIMIT ${RUNS_PER_PASS}
          FOR UPDATE OF e SKIP LOCKED
        ) d
      )
      UPDATE automation_enrollments e
      SET lease_token = ${leaseToken}::uuid,
          leased_until = ${new Date(now.getTime() + LEASE_MS)},
          attempts = e.attempts + 1,
          revision = e.revision + 1,
          updated_at = ${now}
      WHERE e.id = ANY(ARRAY(SELECT id FROM due ORDER BY turn, next_run_at, id LIMIT ${RUNS_PER_PASS}))
      RETURNING e.id, e.publication_id AS "publicationId", e.automation_id AS "automationId",
        e.version_id AS "versionId", e.generation_id AS "generationId", e.subscriber_id AS "subscriberId",
        e.consent_epoch AS "consentEpoch", e.entered_at AS "enteredAt", e.current_step_id AS "currentStepId", e.revision,
        e.held_at AS "heldAt", e.attempts`;
    return rows.map((row) => ({ ...row, leaseToken }));
  }

  /** Gives a run back unchanged when the server stops. */
  private async release(claim: Claim) {
    await this.save(this.prisma, claim, { leaseToken: null, leasedUntil: null, attempts: claim.attempts - 1 });
  }

  private async run(claim: Claim, clock: () => Date) {
    let current: Claim | null = claim;
    for (let steps = 1; current; steps += 1) {
      const turn: Claim = current;
      if (this.stopping) return this.release(turn);
      try {
        if (turn.attempts > MAX_ATTEMPTS) throw new Error('The server stopped several times.');
        current = await this.prisma.$transaction((tx) => this.step(tx, turn, steps < STEPS_PER_TURN, clock));
      } catch (err) {
        this.logger.warn(`Automation run ${turn.id}, step ${turn.currentStepId}, attempt ${turn.attempts}: ${String(err)}`);
        const now = clock();
        const delay = RETRY_DELAYS[turn.attempts - 1];
        if (delay)
          await this.save(this.prisma, turn, {
            nextRunAt: new Date(now.getTime() + delay),
            leaseToken: null,
            leasedUntil: null,
          });
        else
          await this.prisma.$transaction(async (tx) => {
            await lockReader(tx, turn);
            await this.end(tx, turn, 'FAILED', 'execution_error', now);
          });
        return;
      }
    }
  }

  /** Runs one step. Returns the claim for the next one, or null when this run stops here for now. */
  private async step(tx: Tx, claim: Claim, keepLease: boolean, clock: () => Date): Promise<Claim | null> {
    await lockAutomationRegistryShared(tx, claim.publicationId);
    const reader = await lockReader(tx, claim);
    const [locked] = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM automation_enrollments
      WHERE id = ${claim.id}::uuid
        AND status = 'RUNNING'::"AutomationEnrollmentStatus"
        AND lease_token = ${claim.leaseToken}::uuid
        AND revision = ${claim.revision}
        AND current_step_id IS NOT DISTINCT FROM ${claim.currentStepId}
      FOR UPDATE`;
    if (!reader || !locked) return null;
    const now = clock(); // after any wait for the locks

    const { ended, timezone } = await checkRun(tx, claim, reader);
    if (ended) {
      const endedAt = ended.endedAt && ended.endedAt < now ? ended.endedAt : now;
      if (ended.reason === FENCED_FOR_UNDO) {
        const gen = await tx.automationActivationGeneration.findUnique({
          where: { id: claim.generationId },
          select: {
            pendingCancelUntil: true,
            canceledAt: true,
            closedAt: true,
            cancelReason: true,
            automation: { select: { deletedAt: true } },
          },
        });
        if (gen?.pendingCancelUntil && now < gen.pendingCancelUntil) {
          await this.save(tx, claim, { leaseToken: null, leasedUntil: null, attempts: claim.attempts - 1 });
          return null;
        }
        const finalReason = gen?.automation.deletedAt
          ? 'automation_deleted'
          : (gen?.cancelReason ?? 'generation_canceled');
        const cancelAt = gen?.canceledAt ?? gen?.closedAt ?? gen?.automation.deletedAt ?? now;
        return this.end(tx, claim, 'REMOVED', finalReason, now, cancelAt < now ? cancelAt : now);
      }
      return this.end(tx, claim, ended.status, ended.reason, now, endedAt);
    }
    if (claim.currentStepId === null) return this.end(tx, claim, 'COMPLETED', 'completed', now);
    const version = await tx.automationVersion.findUniqueOrThrow({ where: { id: claim.versionId }, select: { graph: true } });
    const graph = version.graph as unknown as WorkflowGraph;
    const step = graph.steps.find(({ id }) => id === claim.currentStepId);
    if (!step) return this.end(tx, claim, 'FAILED', 'step_not_found', now);

    const outcome = await this.perform(tx, claim, graph, step, reader, timezone, now);
    const done = clock(); // a tag may have waited for a lock
    await this.record(tx, claim, step, outcome, now, done);
    if (outcome.state === 'COMPLETED' && step.type === 'CHECK' && 'emailStepId' in step.rule && step.rule.emailStepId)
      await forgetObservations(tx, claim.id, step.rule.emailStepId);
    switch (outcome.state) {
      case 'FAILED':
        return this.end(tx, claim, 'FAILED', outcome.reason, done);
      case 'COMPLETED':
        if (outcome.next === null) return this.end(tx, claim, 'COMPLETED', 'completed', done);
        await this.save(tx, claim, {
          currentStepId: outcome.next,
          nextRunAt: done,
          holdReason: null,
          heldAt: null,
          attempts: keepLease ? 1 : 0,
          ...(!keepLease && { leaseToken: null, leasedUntil: null }),
        });
        return keepLease
          ? { ...claim, currentStepId: outcome.next, revision: claim.revision + 1, heldAt: null, attempts: 1 }
          : null;
      case 'WAITING':
        await this.save(tx, claim, { nextRunAt: outcome.dueAt, attempts: 0, leaseToken: null, leasedUntil: null });
        return null;
      case 'QUEUED': {
        const parked = !this.config.get('AUTOMATIONS_DISPATCH_ENABLED', { infer: true });
        await this.save(tx, claim, {
          nextRunAt: null,
          holdReason: parked ? DISPATCH_DISABLED : null,
          heldAt: parked ? now : null,
          attempts: 0,
          leaseToken: null,
          leasedUntil: null,
        });
        return null;
      }
      case 'HELD':
        await this.save(tx, claim, {
          holdReason: outcome.reason,
          heldAt: claim.heldAt ?? now,
          nextRunAt: new Date(now.getTime() + HOLD_RECHECK_MS),
          attempts: 0,
          leaseToken: null,
          leasedUntil: null,
        });
        return null;
    }
  }

  private async perform(
    tx: Tx,
    { id: enrollmentId, publicationId, subscriberId, enteredAt }: Claim,
    graph: WorkflowGraph,
    step: WorkflowStep,
    reader: Reader,
    publicationTimezone: string,
    now: Date,
  ): Promise<Outcome> {
    switch (step.type) {
      case 'END':
        return { state: 'COMPLETED', next: null };

      case 'WAIT': {
        const started = await tx.automationStepExecution.findUnique({
          where: { enrollmentId_stepId: { enrollmentId, stepId: step.id } },
          select: { dueAt: true },
        });
        // Calculated once: a later change of the publication's timezone doesn't move it.
        if (started?.dueAt)
          return started.dueAt <= now ? { state: 'COMPLETED', next: step.next } : { state: 'WAITING', dueAt: started.dueAt };
        // From the end of the step before it, for an email when the provider accepted it. A late worker
        // doesn't move it.
        const previous = await tx.automationStepExecution.findFirst({
          where: { enrollmentId, state: 'COMPLETED' },
          orderBy: { completedAt: 'desc' },
          select: { completedAt: true },
        });
        const from = previous?.completedAt ?? enteredAt;
        const { dueAt, ...metadata } = computeWaitDueAt({ from, wait: step, publicationTimezone });
        return { state: 'WAITING', from, dueAt, metadata };
      }

      case 'ADD_TAG': {
        // Locked so the tag can't be deleted before this commits.
        const [tag] = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM tags
          WHERE publication_id = ${publicationId}::uuid AND id = ${step.tagId}::uuid
          FOR KEY SHARE`;
        if (!tag) return { state: 'FAILED', reason: 'tag_not_found' };
        await tx.subscriberTag.createMany({ data: [{ publicationId, subscriberId, tagId: tag.id }], skipDuplicates: true });
        return { state: 'COMPLETED', next: step.next };
      }

      case 'CHECK': {
        const { rule } = step;
        const decide = (yes: boolean): Outcome => ({
          state: 'COMPLETED',
          decision: yes ? 'yes' : 'no',
          next: yes ? step.yes : step.no,
        });
        // What is missing holds the run. It never counts as "no", so the plan or segment and the
        // reader's place in it are read in one statement: it can't be deleted in between.
        if (rule.type === 'PAID') {
          if (!rule.planId) return decide(reader.tier === 'PAID');
          const [plan] = await tx.$queryRaw<{ statuses: ReaderSubscriptionStatus[] }[]>`
            SELECT ARRAY(
              SELECT r.status::text FROM reader_subscriptions r
              WHERE r.plan_id = p.id AND r.subscriber_id = ${subscriberId}::uuid
            ) AS statuses
            FROM paid_plans p
            WHERE p.publication_id = ${publicationId}::uuid AND p.id = ${rule.planId}::uuid`;
          if (!plan) return { state: 'HELD', reason: 'plan_not_found' };
          return decide(tierFor(plan.statuses) === 'PAID');
        }
        if (rule.type === 'IN_SEGMENT') {
          const [segment] = await tx.$queryRaw<{ ready: boolean; member: boolean }[]>`
            SELECT g.type = 'MANUAL'::"SegmentType" OR g.calculated_at IS NOT NULL AS ready,
                   EXISTS (
                     SELECT 1 FROM segment_members m
                     WHERE m.publication_id = g.publication_id AND m.segment_id = g.id AND m.subscriber_id = ${subscriberId}::uuid
                   ) AS member
            FROM segments g
            WHERE g.publication_id = ${publicationId}::uuid AND g.id = ${rule.segmentId}::uuid`;
          if (!segment) return { state: 'HELD', reason: 'segment_not_found' };
          if (!segment.ready) return { state: 'HELD', reason: 'segment_not_ready' };
          return decide(segment.member);
        }
        const answer = await this.engaged(tx, enrollmentId, graph, step.id, rule, now);
        return typeof answer === 'boolean' ? decide(answer) : answer;
      }

      case 'EMAIL':
        return { state: 'QUEUED' };
    }
  }

  /**
   * Whether the reader opened or clicked while the check's wait lasted, however late the worker is.
   * Without a wait, from the acceptance until the check was first looked at. Nothing seen is only a
   * "no" if we would have seen it.
   */
  private async engaged(
    tx: Tx,
    enrollmentId: string,
    graph: WorkflowGraph,
    stepId: string,
    rule: EngagementRule,
    now: Date,
  ): Promise<boolean | Extract<Outcome, { state: 'HELD' }>> {
    const waitStepId = rule.waitStepId ?? validatePublishWorkflow(graph).waitBindings.get(stepId);
    const [email, steps] = [
      await tx.automationDelivery.findFirst({ where: { enrollmentId, stepId: rule.emailStepId ?? '', state: 'ACCEPTED' } }),
      await tx.automationStepExecution.findMany({
        where: { enrollmentId, stepId: { in: [stepId, ...(waitStepId ? [waitStepId] : [])] } },
        select: { stepId: true, startedAt: true, dueAt: true },
      }),
    ];
    const wait = steps.find((s) => s.stepId === waitStepId);
    if (!email?.acceptedAt || (waitStepId && !wait?.dueAt)) return { state: 'HELD', reason: 'engagement_check_unavailable' };
    const looked = steps.find((s) => s.stepId === stepId)?.startedAt ?? now;
    const occurredAt = wait?.dueAt ? { gte: wait.startedAt, lt: wait.dueAt } : { gte: email.acceptedAt, lte: looked };
    const seen = await tx.automationObservation.findFirst({
      where: { deliveryId: email.id, kind: rule.type, occurredAt, ...(rule.type === 'CLICKED' && rule.linkUrl && { linkKey: linkKey(rule.linkUrl) }) },
      select: { id: true },
    });
    if (seen) return true;
    const [what, tracked, incomplete] =
      rule.type === 'OPENED' ? ['open', email.trackOpens, email.opensIncomplete] : ['click', email.trackClicks, email.clicksIncomplete];
    if (!tracked) return { state: 'HELD', reason: `${what}_tracking_off` };
    // The missing events may still be waiting for a server that can read them.
    return incomplete || !receivesEmailEvents(this.config) ? { state: 'HELD', reason: `${what}_tracking_interrupted` } : false;
  }

  private async record(tx: Tx, claim: Claim, step: WorkflowStep, outcome: Outcome, startedAt: Date, done: Date) {
    const queued = outcome.state === 'QUEUED';
    const result = {
      state: queued ? ('WAITING' as const) : outcome.state,
      completedAt: outcome.state === 'COMPLETED' || outcome.state === 'FAILED' ? done : null,
      failureCode: 'reason' in outcome ? outcome.reason : null,
      ...('decision' in outcome && { decision: outcome.decision }),
      ...('dueAt' in outcome && { dueAt: outcome.dueAt }),
      ...(queued && { dueAt: startedAt }),
      ...('metadata' in outcome && { metadata: outcome.metadata }),
    };
    const resolvedEmailRevisionId =
      step.type === 'EMAIL'
        ? await resolveEmailRevisionId(tx, {
            publicationId: claim.publicationId,
            automationId: claim.automationId,
            versionId: claim.versionId,
            stepId: step.id,
            fallbackRevisionId: step.emailRevisionId,
          })
        : null;
    const { id: executionId } = await tx.automationStepExecution.upsert({
      where: { enrollmentId_stepId: { enrollmentId: claim.id, stepId: step.id } },
      create: {
        publicationId: claim.publicationId,
        automationId: claim.automationId,
        enrollmentId: claim.id,
        stepId: step.id,
        stepType: step.type,
        resolvedVersionId: claim.versionId,
        resolvedEmailRevisionId,
        startedAt: ('from' in outcome && outcome.from) || startedAt,
        ...result,
      },
      update: { ...result, attempts: { increment: 1 } },
      select: { id: true },
    });
    if (queued)
      await tx.automationDelivery.create({
        data: {
          publicationId: claim.publicationId,
          automationId: claim.automationId,
          stepId: step.id,
          enrollmentId: claim.id,
          executionId,
          subscriberId: claim.subscriberId,
          nextAttemptAt: startedAt,
        },
      });
  }

  private async end(
    tx: Tx,
    claim: Claim,
    status: Exclude<AutomationEnrollmentStatus, 'RUNNING'>,
    reason: string,
    now: Date,
    endedAt = now,
  ): Promise<null> {
    const mine = await this.save(tx, claim, {
      status,
      reason,
      endedAt,
      currentStepId: null,
      nextRunAt: null,
      holdReason: null,
      heldAt: null,
      leaseToken: null,
      leasedUntil: null,
    });
    if (mine) await cancelOpenSteps(tx, [claim.id], now);
    return null;
  }

  /** Writes only while the claim still holds. */
  private async save(db: Tx, claim: Claim, data: Prisma.AutomationEnrollmentUncheckedUpdateManyInput): Promise<boolean> {
    const { count } = await db.automationEnrollment.updateMany({
      where: {
        id: claim.id,
        status: 'RUNNING',
        leaseToken: claim.leaseToken,
        revision: claim.revision,
        currentStepId: claim.currentStepId,
      },
      data: { ...data, revision: { increment: 1 } },
    });
    return count > 0;
  }
}
