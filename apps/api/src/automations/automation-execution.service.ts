import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Interval } from '@nestjs/schedule';
import type { Env } from '../config/env.js';
import {
  Prisma,
  type AutomationEnrollmentStatus,
  type SubscriberStatus,
  type SubscriberTier,
} from '../generated/prisma/client.js';
import { tierFor } from '../payments/reader-subscription-state.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lookupDoNotSendQuery } from '../subscribers/do-not-send.js';
import { AUTOMATIONS_CLOCK } from './automations.service.js';
import { computeWaitDueAt } from './workflow-schedule.js';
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
const RESUMED_PER_PASS = 1000;

/** The one hold that ends by itself: with its switch. Such runs have no next_run_at. */
const DISPATCH_DISABLED = 'dispatch_disabled';

type Claim = {
  id: string;
  publicationId: string;
  automationId: string;
  versionId: string;
  generationId: string;
  subscriberId: string;
  consentEpoch: number;
  currentStepId: string | null;
  revision: number;
  heldAt: Date | null;
  attempts: number;
  leaseToken: string;
};
type Reader = { email: string; status: SubscriberStatus; tier: SubscriberTier; currentEpoch: number };

/** What a step did. It is saved in the transaction that did it. */
type Outcome =
  | { state: 'COMPLETED'; next: string | null; decision?: 'yes' | 'no'; metadata?: Prisma.InputJsonObject }
  | { state: 'WAITING'; dueAt: Date; metadata?: Prisma.InputJsonObject }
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

  /** Claims some due runs and moves each as far as it goes now. Returns how many it claimed. */
  async runPass(now = this.clock()): Promise<number> {
    if (this.dispatchEnabled()) await this.resumeDispatch(now);
    const claims = await this.claim(now);
    for (const [index, claim] of claims.entries()) {
      if (this.stopping) {
        await this.release(claims.slice(index));
        break;
      }
      await this.run(claim, now);
    }
    return claims.length;
  }

  private dispatchEnabled() {
    return this.config.get('AUTOMATIONS_DISPATCH_ENABLED', { infer: true });
  }

  /** Makes runs that waited for the dispatch switch due again. */
  private async resumeDispatch(now: Date) {
    await this.prisma.$executeRaw`
      UPDATE automation_enrollments
      SET next_run_at = ${now}, revision = revision + 1, updated_at = ${now}
      WHERE id = ANY(ARRAY(
        SELECT id FROM automation_enrollments
        WHERE status = 'RUNNING'::"AutomationEnrollmentStatus"
          AND next_run_at IS NULL
          AND hold_reason = ${DISPATCH_DISABLED}
        ORDER BY id
        LIMIT ${RESUMED_PER_PASS}
        FOR UPDATE SKIP LOCKED
      ))`;
  }

  /** The runs that have been due the longest, taking turns between publications. */
  private async claim(now: Date): Promise<Claim[]> {
    const leaseToken = randomUUID();
    const rows = await this.prisma.$queryRaw<Omit<Claim, 'leaseToken'>[]>`
      WITH due AS (
        SELECT d.id, row_number() OVER (PARTITION BY p.id ORDER BY d.next_run_at, d.id) AS turn, d.next_run_at
        FROM publications p
        CROSS JOIN LATERAL (
          SELECT id, next_run_at FROM automation_enrollments
          WHERE publication_id = p.id
            AND status = 'RUNNING'::"AutomationEnrollmentStatus"
            AND next_run_at <= ${now}
            AND (leased_until IS NULL OR leased_until <= ${now})
          ORDER BY next_run_at, id
          LIMIT ${RUNS_PER_PASS}
          FOR UPDATE SKIP LOCKED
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
        e.consent_epoch AS "consentEpoch", e.current_step_id AS "currentStepId", e.revision,
        e.held_at AS "heldAt", e.attempts`;
    return rows.map((row) => ({ ...row, leaseToken }));
  }

  /** Gives runs back unchanged when the server stops. */
  private async release(claims: Claim[]) {
    for (const claim of claims)
      await this.save(this.prisma, claim, { leaseToken: null, leasedUntil: null, attempts: claim.attempts - 1 });
  }

  private async run(claim: Claim, now: Date) {
    let current: Claim | null = claim;
    for (let steps = 1; current; steps += 1) {
      const turn: Claim = current;
      try {
        if (turn.attempts > MAX_ATTEMPTS) throw new Error('The server stopped several times.');
        const keepLease = steps < STEPS_PER_TURN && !this.stopping;
        current = await this.prisma.$transaction((tx) => this.step(tx, turn, keepLease, now));
      } catch (err) {
        this.logger.warn(`Automation run ${turn.id}, step ${turn.currentStepId}, attempt ${turn.attempts}: ${String(err)}`);
        const delay = RETRY_DELAYS[turn.attempts - 1];
        if (delay)
          await this.save(this.prisma, turn, {
            nextRunAt: new Date(now.getTime() + delay),
            leaseToken: null,
            leasedUntil: null,
          });
        else await this.prisma.$transaction((tx) => this.end(tx, turn, 'FAILED', 'execution_error', now));
        return;
      }
    }
  }

  /** Runs one step. Returns the claim for the next one, or null when this run stops here for now. */
  private async step(tx: Tx, claim: Claim, keepLease: boolean, now: Date): Promise<Claim | null> {
    // Subscriber first, then enrollment: the order every other writer uses.
    const [reader] = await tx.$queryRaw<Reader[]>`
      SELECT email, status::text AS status, tier::text AS tier, automation_consent_epoch AS "currentEpoch"
      FROM subscribers
      WHERE publication_id = ${claim.publicationId}::uuid AND id = ${claim.subscriberId}::uuid
      FOR NO KEY UPDATE`;
    const [locked] = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM automation_enrollments
      WHERE id = ${claim.id}::uuid
        AND status = 'RUNNING'::"AutomationEnrollmentStatus"
        AND lease_token = ${claim.leaseToken}::uuid
        AND revision = ${claim.revision}
        AND current_step_id IS NOT DISTINCT FROM ${claim.currentStepId}
      FOR UPDATE`;
    if (!reader || !locked) return null;

    const source = await tx.automationActivationGeneration.findUniqueOrThrow({
      where: { id: claim.generationId },
      select: {
        canceled: true,
        automation: { select: { deletedAt: true, publication: { select: { deletedAt: true, timezone: true } } } },
      },
    });
    const { publication } = source.automation;
    if (publication.deletedAt) return this.end(tx, claim, 'EXITED', 'publication_deleted', now);
    if (source.automation.deletedAt) return this.end(tx, claim, 'REMOVED', 'automation_deleted', now);
    if (source.canceled) return this.end(tx, claim, 'REMOVED', 'generation_canceled', now);
    if (reader.status !== 'ACTIVE') return this.end(tx, claim, 'EXITED', reader.status.toLowerCase(), now);
    if (reader.currentEpoch !== claim.consentEpoch) return this.end(tx, claim, 'EXITED', 'consent_changed', now);
    if ((await tx.$queryRaw<unknown[]>(lookupDoNotSendQuery(claim.publicationId, reader.email))).length)
      return this.end(tx, claim, 'EXITED', 'do_not_send', now);

    if (claim.currentStepId === null) return this.end(tx, claim, 'COMPLETED', 'completed', now);
    const version = await tx.automationVersion.findUniqueOrThrow({ where: { id: claim.versionId }, select: { graph: true } });
    const step = (version.graph as unknown as WorkflowGraph).steps.find(({ id }) => id === claim.currentStepId);
    if (!step) return this.end(tx, claim, 'FAILED', 'step_not_found', now);

    const outcome = await this.perform(tx, claim, step, reader, publication.timezone, now);
    await this.record(tx, claim, step, outcome, now);
    switch (outcome.state) {
      case 'FAILED':
        return this.end(tx, claim, 'FAILED', outcome.reason, now);
      case 'COMPLETED':
        if (outcome.next === null) return this.end(tx, claim, 'COMPLETED', 'completed', now);
        await this.save(tx, claim, {
          currentStepId: outcome.next,
          nextRunAt: now,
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
      case 'HELD':
        await this.save(tx, claim, {
          holdReason: outcome.reason,
          heldAt: claim.heldAt ?? now,
          nextRunAt: outcome.reason === DISPATCH_DISABLED ? null : new Date(now.getTime() + HOLD_RECHECK_MS),
          attempts: 0,
          leaseToken: null,
          leasedUntil: null,
        });
        return null;
    }
  }

  private async perform(
    tx: Tx,
    { id: enrollmentId, publicationId, subscriberId }: Claim,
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
        const { dueAt, ...metadata } = computeWaitDueAt({ from: now, wait: step, publicationTimezone });
        return { state: 'WAITING', dueAt, metadata };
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
        // What is missing holds the run. It never counts as "no".
        if (rule.type === 'PAID') {
          if (!rule.planId) return decide(reader.tier === 'PAID');
          const plan = await tx.paidPlan.findFirst({
            where: { publicationId, id: rule.planId },
            select: { subscriptions: { where: { subscriberId }, select: { status: true } } },
          });
          if (!plan) return { state: 'HELD', reason: 'plan_not_found' };
          return decide(tierFor(plan.subscriptions.map(({ status }) => status)) === 'PAID');
        }
        if (rule.type === 'IN_SEGMENT') {
          const segment = await tx.segment.findFirst({
            where: { publicationId, id: rule.segmentId ?? undefined },
            select: { type: true, calculatedAt: true, members: { where: { subscriberId }, select: { subscriberId: true } } },
          });
          if (!rule.segmentId || !segment) return { state: 'HELD', reason: 'segment_not_found' };
          if (segment.type !== 'MANUAL' && !segment.calculatedAt) return { state: 'HELD', reason: 'segment_not_ready' };
          return decide(segment.members.length > 0);
        }
        return this.mailStep(step);
      }

      case 'EMAIL':
        return this.mailStep(step);
    }
  }

  /**
   * Where slice 4b adds sending, and the checks for opens and clicks. Until then the run stays
   * at the step with a reason that GET automation shows: nothing is skipped or marked as sent.
   */
  private mailStep(step: WorkflowStep): Outcome {
    if (step.type === 'CHECK') return { state: 'HELD', reason: 'engagement_check_unavailable' };
    return { state: 'HELD', reason: this.dispatchEnabled() ? 'email_step_unavailable' : DISPATCH_DISABLED };
  }

  private async record(tx: Tx, claim: Claim, step: WorkflowStep, outcome: Outcome, now: Date) {
    const result = {
      state: outcome.state,
      completedAt: outcome.state === 'COMPLETED' || outcome.state === 'FAILED' ? now : null,
      failureCode: 'reason' in outcome ? outcome.reason : null,
      ...('decision' in outcome && { decision: outcome.decision }),
      ...('dueAt' in outcome && { dueAt: outcome.dueAt }),
      ...('metadata' in outcome && { metadata: outcome.metadata }),
    };
    await tx.automationStepExecution.upsert({
      where: { enrollmentId_stepId: { enrollmentId: claim.id, stepId: step.id } },
      create: {
        publicationId: claim.publicationId,
        automationId: claim.automationId,
        enrollmentId: claim.id,
        stepId: step.id,
        stepType: step.type,
        resolvedVersionId: claim.versionId,
        resolvedEmailRevisionId: step.type === 'EMAIL' ? step.emailRevisionId : null,
        startedAt: now,
        ...result,
      },
      update: { ...result, attempts: { increment: 1 } },
    });
  }

  private async end(
    tx: Tx,
    claim: Claim,
    status: Exclude<AutomationEnrollmentStatus, 'RUNNING'>,
    reason: string,
    now: Date,
  ): Promise<null> {
    const mine = await this.save(tx, claim, {
      status,
      reason,
      endedAt: now,
      currentStepId: null,
      nextRunAt: null,
      holdReason: null,
      heldAt: null,
      leaseToken: null,
      leasedUntil: null,
    });
    if (mine)
      await tx.automationStepExecution.updateMany({
        where: { enrollmentId: claim.id, state: { in: ['WAITING', 'HELD'] } },
        data: { state: 'CANCELED', completedAt: now },
      });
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
