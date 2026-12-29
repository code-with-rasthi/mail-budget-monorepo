import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Interval } from '@nestjs/schedule';
import type { Env } from '../config/env.js';
import { RenderError } from '../email/newsletter-renderer.js';
import { MAIL_HANDOVER_MS, PublicationMailService } from '../email/publication-mail.service.js';
import type { Sender } from '../email/sender-domains.service.js';
import type { ReaderMessage } from '../email/subscriber-mailer.js';
import { Prisma, type AutomationDeliveryState } from '../generated/prisma/client.js';
import { lockPublication } from '../members/members.service.js';
import { isPaymentProblemUnresolved, paymentProblemOf } from '../payments/payment-problem.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { legalIssues } from './automation-email-checks.service.js';
import { AutomationReadinessService, renderInputs } from './automation-readiness.service.js';
import { applyUnmatched, DELIVERY_TAG } from './automation-feedback.js';
import { checkRun, DISPATCH_DISABLED, endRun, lockReader, type Reader } from './automation-runs.js';
import { lockAutomationRegistryShared } from './automation-registry-lock.js';
import { errorName, sendFailure } from './automation-send-errors.js';
import { AUTOMATIONS_CLOCK } from './automations.service.js';
import { sendableEmail } from './email-placeholders.js';
import { WORKFLOW_DEFAULTS, type WorkflowGraph } from './workflow.schemas.js';

type Tx = Prisma.TransactionClient;

const SECOND = 1000;
const MINUTE = 60 * SECOND;
/** Longer than rendering, waiting for a turn and sending one email can take. */
const LEASE_MS = 2 * MINUTE;
/** After the final gate: how late the provider may be asked, and how long that may take. Together under the lease. */
const TRANSPORT_MS = MINUTE;
/** Waits between attempts, so five attempts in all, as for the welcome email. */
const RETRY_DELAYS = [15 * SECOND, MINUTE, 5 * MINUTE, 30 * MINUTE];
const HOLD_RECHECK_MS = 5 * MINUTE;
const HOLD_AT_MOST_MS = WORKFLOW_DEFAULTS.billingHoldExpiryHours * 60 * MINUTE;
/** Longer than an email can be held, and as long as SES tries to deliver it. */
const UNMATCHED_KEPT_MS = 7 * 24 * 60 * MINUTE;
const CHUNK = 500;
/** Finished emails kept in memory. They are the same for every reader. */
const KEPT_RENDERS = 20;
/** Waits before saving again what became of an email the provider was asked to send. */
const SAVE_RETRIES = [50, 100, 200, 400, 1000];

type Job = {
  id: string;
  leaseToken: string;
  attempts: number;
  publicationId: string;
  automationId: string;
  subscriberId: string;
  stepId: string;
  executionId: string;
  runId: string;
  generationId: string;
  consentEpoch: number;
  heldAt: Date | null;
};
type Inputs = Awaited<ReturnType<typeof renderInputs>>;
/** Everything one email depends on. `key` changes with anything about its content, sender or reader. */
type Ready = {
  kind: 'ready';
  key: string;
  revisionId: string;
  priorHandoffRevisionId: string | null;
  versionId: string;
  next: string | null;
  reader: Reader;
  inputs: Inputs;
  sender: Sender;
  tracking: { trackOpens: boolean; trackClicks: boolean };
};
type Check =
  | Ready
  | { kind: 'done' } // the run ended, or the email isn't ours any more
  | { kind: 'again' }
  | { kind: 'hold'; reason: string }
  | { kind: 'sent' }
  | { kind: 'fail'; reason: string };
type Result =
  | { state: 'ACCEPTED'; messageId: string; next: string | null; revisionId: string }
  | { state: 'FAILED' | 'UNKNOWN'; reason: string; error: string };

const jobColumns = Prisma.sql`
  d.id, d.lease_token AS "leaseToken", d.attempts, d.publication_id AS "publicationId", d.automation_id AS "automationId",
  d.subscriber_id AS "subscriberId", d.step_id AS "stepId", d.execution_id AS "executionId",
  e.id AS "runId", e.generation_id AS "generationId", e.consent_epoch AS "consentEpoch",
  CASE WHEN e.hold_reason = ${DISPATCH_DISABLED} THEN NULL ELSE e.held_at END AS "heldAt"`;

/** The finished email is missing what the law wants. */
class HeldContent extends Error {}

/**
 * Sends the emails that AutomationExecutionService queued, one at a time. Rendering, waiting for
 * a turn and sending hold no locks. Once the message for the reader is ready, one transaction
 * checks everything again and turns it SENDING. After that only the transport is called, and it is
 * only sent again when the provider certainly didn't take it, so a crash can lose an email but
 * never repeat it.
 */
@Injectable()
export class AutomationSendingService implements OnModuleDestroy {
  private readonly logger = new Logger(AutomationSendingService.name);
  private readonly renders = new Map<string, { subject: string; html: string }>();
  private running: Promise<void> | null = null;
  private stopping = false;
  private lastPublication = '00000000-0000-0000-0000-000000000000';
  private keptUp: { at: number; dispatch: boolean } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    private readonly mail: PublicationMailService,
    private readonly readiness: AutomationReadinessService,
    @Inject(AUTOMATIONS_CLOCK) private readonly clock: () => Date,
  ) {}

  @Interval(2 * SECOND)
  async tick() {
    if (this.running || this.stopping || this.config.get('NODE_ENV', { infer: true }) === 'test') return;
    this.running = this.drain();
    await this.running;
    this.running = null;
  }

  /** Lets the email being sent finish and be saved before the database closes. */
  async onModuleDestroy() {
    this.stopping = true;
    await this.running;
  }

  private async drain() {
    try {
      while (!this.stopping && (await this.work())) {
        // keep going while emails are due
      }
    } catch (err) {
      this.logger.error(`Automation emails: ${errorName(err)}`);
    }
  }

  /** Claims one email that is due and handles it. False when there's none, or dispatch is off. */
  async work(at?: Date): Promise<boolean> {
    const clock = at ? () => at : this.clock;
    await this.keepUp(clock());
    if (!this.dispatchEnabled()) return false;
    const job = await this.claim(clock());
    if (!job) return false;
    try {
      await this.process(job, clock);
    } catch (err) {
      this.logger.warn(`Automation email ${job.id}, attempt ${job.attempts}: ${errorName(err)}`);
      // Only while it is still QUEUED. Once SENDING, it may have gone out.
      await this.retry(job, 'QUEUED', 'execution_error', `${errorName(err)}: Something went wrong before sending.`, clock());
    }
    return true;
  }

  private dispatchEnabled() {
    return this.config.get('AUTOMATIONS_DISPATCH_ENABLED', { infer: true });
  }

  /** Once a minute, and when the switch changed: interrupted emails, and the hold for the switch. */
  private async keepUp(now: Date) {
    const dispatch = this.dispatchEnabled();
    if (this.keptUp?.dispatch === dispatch && Math.abs(now.getTime() - this.keptUp.at) < MINUTE) return;
    await this.closeInterrupted(now);
    await this.closeProven(now);
    // Turning it on also clears `held_at`, so the time it was off doesn't count towards the 72 hours.
    const change = dispatch
      ? { from: Prisma.sql`hold_reason = ${DISPATCH_DISABLED}`, reason: null, heldAt: null }
      : { from: Prisma.sql`hold_reason IS DISTINCT FROM ${DISPATCH_DISABLED}`, reason: DISPATCH_DISABLED, heldAt: now };
    await this.prisma.$executeRaw`
      UPDATE automation_enrollments
      SET hold_reason = ${change.reason}, held_at = ${change.heldAt}::timestamptz, revision = revision + 1, updated_at = ${now}
      WHERE id = ANY(ARRAY(
        SELECT id FROM automation_enrollments
        WHERE status = 'RUNNING'::"AutomationEnrollmentStatus" AND next_run_at IS NULL AND ${change.from}
        FOR UPDATE SKIP LOCKED
      ))`;
    // In case anything is left: never the proof of an email that could still be sent.
    await this.prisma.automationUnmatchedEvent.deleteMany({
      where: { receivedAt: { lt: new Date(now.getTime() - UNMATCHED_KEPT_MS) }, delivery: { state: { notIn: ['QUEUED', 'SENDING'] } } },
    });
    this.keptUp = { at: now.getTime(), dispatch };
  }

  /** Emails whose process died while sending. They may have gone out. */
  private async closeInterrupted(now: Date) {
    for (;;) {
      const jobs = await this.prisma.$queryRaw<Job[]>`
        SELECT ${jobColumns}
        FROM automation_deliveries d
        JOIN automation_enrollments e ON e.id = d.enrollment_id
        WHERE d.state = 'SENDING'::"AutomationDeliveryState" AND d.leased_until <= ${now}
        ORDER BY d.leased_until
        LIMIT ${CHUNK}`;
      const result = { state: 'UNKNOWN', reason: 'send_unknown', error: 'The server stopped while sending.' } as const;
      for (const job of jobs) await this.settle(job, ['SENDING'], result, now);
      if (jobs.length < CHUNK) return;
    }
  }

  /**
   * Queued emails that went out after all, as an event shows. Nobody else does this while dispatch is off.
   * If the run ended first, only the email changes.
   */
  private async closeProven(now: Date) {
    const jobs = await this.prisma.$queryRaw<(Job & { canceled: boolean })[]>`
      SELECT ${jobColumns}, d.state = 'CANCELED'::"AutomationDeliveryState" AS canceled
      FROM automation_deliveries d
      JOIN automation_enrollments e ON e.id = d.enrollment_id
      WHERE d.id IN (SELECT delivery_id FROM automation_unmatched_events)
        AND d.state IN ('QUEUED'::"AutomationDeliveryState", 'CANCELED'::"AutomationDeliveryState")
        AND (d.leased_until IS NULL OR d.leased_until <= ${now})`;
    for (const job of jobs) {
      if (!job.canceled) await this.stopAt(job, { kind: 'sent' }, now);
      else
        await this.prisma.$transaction(async (tx) => {
          await lockReader(tx, job);
          await tx.$queryRaw`SELECT 1 FROM automation_deliveries WHERE id = ${job.id}::uuid FOR UPDATE`;
          await applyUnmatched(tx, job.id);
        });
    }
  }

  /** The email that has been due the longest, of the next publication that has one. */
  private async claim(now: Date): Promise<Job | undefined> {
    const [job] = await this.prisma.$queryRaw<Job[]>`
      UPDATE automation_deliveries d
      SET lease_token = ${randomUUID()}::uuid,
          leased_until = ${new Date(now.getTime() + LEASE_MS)},
          attempts = d.attempts + 1,
          updated_at = ${now}
      FROM automation_enrollments e
      WHERE e.id = d.enrollment_id
        AND d.id = ANY(ARRAY(
          SELECT due.id
          FROM publications p
          CROSS JOIN LATERAL (
            SELECT d.id FROM automation_deliveries d
            JOIN automation_enrollments e ON e.id = d.enrollment_id
            JOIN automation_activation_generations g ON g.id = e.generation_id
            WHERE d.publication_id = p.id
              AND d.state = 'QUEUED'::"AutomationDeliveryState"
              AND d.next_attempt_at <= ${now}
              AND (d.leased_until IS NULL OR d.leased_until <= ${now})
              AND (g.pending_cancel_until IS NULL OR g.pending_cancel_until <= ${now})
            ORDER BY d.next_attempt_at, d.id
            LIMIT 1
            FOR UPDATE OF d SKIP LOCKED
          ) due
          ORDER BY p.id > ${this.lastPublication}::uuid DESC, p.id
          LIMIT 1
        ))
      RETURNING ${jobColumns}`;
    if (job) this.lastPublication = job.publicationId;
    return job;
  }

  private async process(job: Job, clock: () => Date) {
    if (job.attempts > RETRY_DELAYS.length + 1) {
      const error = 'Gave up after the server stopped several times.';
      return this.settle(job, ['QUEUED'], { state: 'FAILED', reason: 'execution_error', error }, clock());
    }
    const before = await this.prisma.$transaction((tx) => this.check(tx, job, clock));
    if (before.kind !== 'ready') return this.stopAt(job, before, clock());

    let email;
    try {
      email = await this.render(job, before);
    } catch (err) {
      if (err instanceof RenderError)
        return this.settle(job, ['QUEUED'], { state: 'FAILED', reason: 'cannot_render', error: err.message }, clock());
      // Only this content: the web app is down or restarting, or can't build this one email.
      const reason = err instanceof HeldContent ? err.message : 'render_unavailable';
      return this.hold(job, reason, clock(), before);
    }
    const message = await this.mail.prepare(job.publicationId, before.sender, email, before.reader);
    await this.mail.turn();
    if (this.stopping) return this.release(job);

    let claimedAt!: Date;
    const gate = await this.prisma.$transaction(async (tx): Promise<Check> => {
      const now = await this.check(tx, job, clock);
      if (now.kind !== 'ready') return now;
      if (now.key !== before.key) return { kind: 'again' };
      claimedAt = clock();
      await tx.automationDelivery.update({
        where: { id: job.id },
        data: {
          state: 'SENDING',
          claimedAt,
          leasedUntil: new Date(claimedAt.getTime() + LEASE_MS),
          emailRevisionId: now.revisionId,
          ...now.tracking,
          opensIncomplete: false,
          clicksIncomplete: false,
        },
      });
      return now;
    });
    if (gate.kind !== 'ready') return this.stopAt(job, gate, clock());
    // Late, the reader may have left since, and a sweep may have closed the email.
    if (clock().getTime() - claimedAt.getTime() >= MAIL_HANDOVER_MS)
      return this.save(job, () => this.takeBack(job, clock(), gate.priorHandoffRevisionId));
    await this.handOver(job, gate, message, clock);
  }

  /** Everything that decides whether and what to send, under the locks. A run that is over ends here. */
  private async check(tx: Tx, job: Job, clock: () => Date): Promise<Check> {
    await lockAutomationRegistryShared(tx, job.publicationId); // whoever stops the automation holds it alone
    // Tracking can't be turned off between reading it here and the email being SENDING.
    await tx.$queryRaw`SELECT 1 FROM email_settings WHERE publication_id = ${job.publicationId}::uuid FOR SHARE`;
    const reader = await lockReader(tx, job);
    const [run] = await tx.$queryRaw<{ waiting: boolean; versionId: string; eventKey: string }[]>`
      SELECT status = 'RUNNING'::"AutomationEnrollmentStatus" AND current_step_id = ${job.stepId} AS waiting, version_id AS "versionId", event_key AS "eventKey"
      FROM automation_enrollments WHERE id = ${job.runId}::uuid FOR UPDATE`;
    const [mine] = await tx.$queryRaw<{ emailRevisionId: string | null }[]>`
      SELECT email_revision_id AS "emailRevisionId" FROM automation_deliveries
      WHERE id = ${job.id}::uuid AND state = 'QUEUED'::"AutomationDeliveryState" AND lease_token = ${job.leaseToken}::uuid
      FOR UPDATE`;
    if (!reader || !run || !mine) return { kind: 'done' };
    if (!run.waiting) {
      // A terminal run can still have an older queued delivery to clear.
      await tx.automationDelivery.update({ where: { id: job.id }, data: { state: 'CANCELED', leaseToken: null, leasedUntil: null } });
      return { kind: 'done' };
    }
    // SES says it accepted this email after all.
    if (await tx.automationUnmatchedEvent.count({ where: { deliveryId: job.id } })) return { kind: 'sent' };
    const { ended } = await checkRun(tx, job, reader);
    if (ended) {
      await endRun(tx, job.runId, ended, clock());
      return { kind: 'done' };
    }
    // Whoever saves a payment locks the reader too, so nobody is reminded of a payment that is settled.
    const paymentId = paymentProblemOf(run.eventKey);
    if (paymentId && !(await isPaymentProblemUnresolved(tx, { ...job, paymentId }))) {
      await endRun(tx, job.runId, { status: 'EXITED', reason: 'payment_problem_resolved' }, clock());
      return { kind: 'done' };
    }
    if (!this.dispatchEnabled()) return { kind: 'again' }; // keepUp gives it its hold

    const settings = await tx.emailSettings.findUnique({
      where: { publicationId: job.publicationId },
      select: { mailingAddress: true, trackOpens: true, trackClicks: true },
    });
    const [issue] = await this.readiness.sendingIssues(tx, job.publicationId, settings?.mailingAddress);
    if (issue) return { kind: 'hold', reason: issue.code };

    const { graph } = await tx.automationVersion.findUniqueOrThrow({ where: { id: run.versionId }, select: { graph: true } });
    const step = (graph as unknown as WorkflowGraph).steps.find(({ id }) => id === job.stepId);
    if (step?.type !== 'EMAIL' || !step.emailRevisionId) return { kind: 'fail', reason: 'email_not_found' };
    const override = mine.emailRevisionId ? null : await tx.automationEmailOverride.findFirst({
      where: { publicationId: job.publicationId, automationId: job.automationId, versionId: run.versionId, stepId: job.stepId },
      orderBy: { publishRevision: 'desc' },
      select: { emailRevisionId: true },
    });
    // A confirmed refusal can put the delivery back in the queue after its first handoff.
    const revisionId = mine.emailRevisionId ?? override?.emailRevisionId ?? step.emailRevisionId;
    const inputs = await renderInputs(tx, job.publicationId);
    const sender = await this.mail.senderFor(job.publicationId, tx);
    return {
      kind: 'ready',
      key: JSON.stringify([revisionId, inputs.digest, sender, reader.email, reader.name, reader.subscribedAt]),
      revisionId,
      priorHandoffRevisionId: mine.emailRevisionId,
      versionId: run.versionId,
      next: step.next,
      reader,
      inputs,
      sender,
      tracking: {
        trackOpens: this.readiness.recordsEvents && (settings?.trackOpens ?? true),
        trackClicks: this.readiness.recordsEvents && (settings?.trackClicks ?? true),
      },
    };
  }

  private stopAt(job: Job, check: Exclude<Check, Ready>, now: Date) {
    switch (check.kind) {
      case 'done':
        return;
      case 'again':
        return this.release(job);
      case 'hold':
        return this.hold(job, check.reason, now);
      case 'sent':
        return this.settle(job, ['QUEUED'], { state: 'UNKNOWN', reason: 'send_unknown', error: 'An event came while it was queued.' }, now);
      case 'fail':
        return this.settle(job, ['QUEUED'], { state: 'FAILED', reason: check.reason, error: check.reason }, now);
    }
  }

  private async render(job: Job, { revisionId, inputs }: Ready) {
    const key = `${job.automationId} ${revisionId} ${inputs.digest}`;
    const kept = this.renders.get(key);
    if (kept) return kept;
    const revision = await this.prisma.automationEmailRevision.findFirst({
      where: { id: revisionId, publicationId: job.publicationId, automationId: job.automationId, stepId: job.stepId },
      select: { subject: true, design: true },
    });
    if (!revision) throw new RenderError('The content of this email is gone.');
    const { subject, html } = sendableEmail(await this.mail.render(revision, inputs));
    // It was right when the automation was turned on, but the publication's address may have changed.
    const [issue] = legalIssues(html, job.stepId, inputs.mailingAddress);
    if (issue) throw new HeldContent(issue.code);
    const email = { subject: subject || inputs.name, html };
    if (this.renders.size >= KEPT_RENDERS) this.renders.delete(this.renders.keys().next().value!);
    this.renders.set(key, email);
    return email;
  }

  /** The email is SENDING now. Whatever happens, it is only queued again when it certainly didn't go out. */
  private async handOver(job: Job, { next, revisionId }: Ready, message: ReaderMessage, clock: () => Date) {
    try {
      const messageId = await this.mail.send(message, AbortSignal.timeout(TRANSPORT_MS), `${DELIVERY_TAG}=${job.id}`);
      const now = clock();
      // The provider may have been slow enough for another worker to call it unknown.
      await this.save(job, () => this.settle(job, ['SENDING', 'UNKNOWN'], { state: 'ACCEPTED', messageId, next, revisionId }, now));
    } catch (err) {
      const now = clock();
      const { kind, error } = sendFailure(err);
      this.logger.warn(`Automation email ${job.id}, attempt ${job.attempts}: ${error}`);
      await this.save(job, () => {
        if (kind === 'unknown') return this.settle(job, ['SENDING'], { state: 'UNKNOWN', reason: 'send_unknown', error }, now);
        if (kind === 'account') return this.hold(job, 'provider_unavailable', now, null, error);
        if (kind === 'retry') return this.retry(job, 'SENDING', 'send_failed', error, now);
        return this.settle(job, ['SENDING'], { state: 'FAILED', reason: 'send_rejected', error }, now);
      });
    }
  }

  /** Saves what became of a SENDING email, a few times if needed. Never throws: it can't be sent again. */
  private async save(job: Job, work: () => Promise<void>) {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await work();
      } catch (err) {
        // Left SENDING, it becomes UNKNOWN when its lease ends.
        if (attempt >= SAVE_RETRIES.length) return this.logger.error(`Couldn't save automation email ${job.id}: ${errorName(err)}`);
        await new Promise((resolve) => setTimeout(resolve, SAVE_RETRIES[attempt]));
      }
    }
  }

  /** Past the gate, but the provider was never asked. */
  private async takeBack(job: Job, now: Date, priorHandoffRevisionId: string | null) {
    const { count } = await this.requeue(job, ['SENDING'], {
      attempts: job.attempts - 1, claimedAt: null, emailRevisionId: priorHandoffRevisionId,
    });
    if (count) return;
    // Another worker called it unknown and ended its run. At least it is known now that it wasn't sent.
    const error = 'Stalled before the handover. Nothing was sent.';
    await this.settle(job, ['UNKNOWN'], { state: 'FAILED', reason: 'not_handed_over', error }, now);
  }

  /** Saves what became of an email together with the run's next position, or its end. */
  private async settle(job: Job, from: AutomationDeliveryState[], result: Result, now: Date) {
    const accepted = result.state === 'ACCEPTED';
    await this.prisma.$transaction(async (tx) => {
      await lockReader(tx, job);
      const [run] = await tx.$queryRaw<{
        waiting: boolean;
        finallyCanceled: boolean;
        cancelReason: string | null;
        canceledAt: Date | null;
        closedAt: Date | null;
        deletedAt: Date | null;
      }[]>`
        SELECT
          e.status = 'RUNNING'::"AutomationEnrollmentStatus" AND e.current_step_id = ${job.stepId} AS waiting,
          (g.canceled OR (g.pending_cancel_until IS NOT NULL AND g.pending_cancel_until <= ${now})) AS "finallyCanceled",
          g.cancel_reason AS "cancelReason",
          g.canceled_at AS "canceledAt",
          g.closed_at AS "closedAt",
          a.deleted_at AS "deletedAt"
        FROM automation_enrollments e
        JOIN automation_activation_generations g ON g.id = e.generation_id
        JOIN automations a ON a.id = e.automation_id
        WHERE e.id = ${job.runId}::uuid
        FOR UPDATE OF e`;
      const { count } = await tx.automationDelivery.updateMany({
        where: { id: job.id, leaseToken: job.leaseToken, state: { in: from } },
        data: {
          state: result.state,
          leasedUntil: null,
          error: accepted ? null : result.error,
          ...(accepted && { messageId: result.messageId, acceptedAt: now }),
        },
      });
      if (!count) return;
      await tx.automationStepExecution.update({
        where: { id: job.executionId },
        data: {
          state: accepted ? 'COMPLETED' : 'FAILED',
          completedAt: now,
          failureCode: accepted ? null : result.reason,
          ...(accepted && { resolvedEmailRevisionId: result.revisionId }),
        },
      });
      await applyUnmatched(tx, job.id);
      if (!run?.waiting) return;
      if (run.finallyCanceled) {
        const reason = run.deletedAt ? 'automation_deleted' : (run.cancelReason ?? 'generation_canceled');
        const cancelAt = run.canceledAt ?? run.closedAt ?? run.deletedAt ?? now;
        await endRun(tx, job.runId, { status: 'REMOVED', reason, endedAt: cancelAt < now ? cancelAt : now }, now);
      } else if (accepted && result.next !== null)
        await tx.automationEnrollment.update({
          where: { id: job.runId },
          data: { currentStepId: result.next, nextRunAt: now, holdReason: null, heldAt: null, attempts: 0, revision: { increment: 1 } },
        });
      else
        await endRun(tx, job.runId, accepted ? { status: 'COMPLETED', reason: 'completed' } : { status: 'FAILED', reason: result.reason }, now);
    });
    if (!accepted) this.logger.warn(`Automation email ${job.id} is ${result.state}: ${result.reason}`);
  }

  /** Gives an email back unchanged: the server stops, or it has to be rendered again. */
  private async release(job: Job) {
    await this.requeue(job, ['QUEUED'], { attempts: job.attempts - 1 });
  }

  private async retry(job: Job, from: 'QUEUED' | 'SENDING', reason: string, error: string, now: Date) {
    const delay = RETRY_DELAYS[job.attempts - 1];
    if (!delay) return this.settle(job, [from], { state: 'FAILED', reason, error }, now);
    await this.requeue(job, [from], { nextAttemptAt: new Date(now.getTime() + delay), claimedAt: null, error });
  }

  private requeue(job: Job, from: AutomationDeliveryState[], data: Prisma.AutomationDeliveryUpdateManyMutationInput) {
    return this.prisma.$transaction(async (tx) => {
      await lockAutomationRegistryShared(tx, job.publicationId);
      return this.putBack(tx, job, from, data);
    });
  }

  /** A reader may have been taken out while the provider was deciding whether to accept. */
  private async putBack(
    tx: Tx,
    job: Job,
    from: AutomationDeliveryState[],
    data: Prisma.AutomationDeliveryUpdateManyMutationInput,
  ) {
    await lockReader(tx, job);
    const [run] = await tx.$queryRaw<{ waiting: boolean }[]>`
      SELECT status = 'RUNNING'::"AutomationEnrollmentStatus" AND current_step_id = ${job.stepId} AS waiting
      FROM automation_enrollments WHERE id = ${job.runId}::uuid FOR UPDATE`;
    const waiting = run?.waiting === true;
    const { count } = await tx.automationDelivery.updateMany({
      where: { id: job.id, leaseToken: job.leaseToken, state: { in: from } },
      data: {
        ...(waiting ? data : { claimedAt: null }),
        state: waiting ? 'QUEUED' : 'CANCELED',
        leaseToken: null,
        leasedUntil: null,
      },
    });
    return { count, queued: waiting && count > 0 };
  }

  /**
   * What stops one email stops all of its publication, or all with the same `content`, so they are
   * held together and one of them is tried again after a while. An email that has been held for
   * 72 hours fails instead.
   */
  private async hold(job: Job, reason: string, now: Date, content: Ready | null = null, error?: string): Promise<void> {
    const expired = new Date(now.getTime() - HOLD_AT_MOST_MS);
    if (job.heldAt && job.heldAt <= expired) {
      const why = `Held for ${WORKFLOW_DEFAULTS.billingHoldExpiryHours} hours: ${reason}${error ? ` (${error})` : ''}`;
      return this.settle(job, ['QUEUED', 'SENDING'], { state: 'FAILED', reason: 'hold_expired', error: why }, now);
    }
    const recheckAt = new Date(now.getTime() + HOLD_RECHECK_MS);
    const contentScope = !content ? Prisma.empty
      : content.priorHandoffRevisionId ? Prisma.sql`AND id = ${job.runId}::uuid`
      : Prisma.sql`
        AND version_id = ${content.versionId}::uuid AND current_step_id = ${job.stepId}
        AND NOT EXISTS (
          SELECT 1 FROM automation_deliveries d
          WHERE d.enrollment_id = e.id AND d.step_id = e.current_step_id AND d.email_revision_id <> ${content.revisionId}::uuid
        )`;
    await this.prisma.$transaction(async (tx) => {
      await lockAutomationRegistryShared(tx, job.publicationId);
      await lockPublication(tx, job.publicationId);
      const { queued } = await this.putBack(tx, job, ['QUEUED', 'SENDING'], {
        attempts: job.attempts - 1,
        nextAttemptAt: recheckAt,
        claimedAt: null,
        ...(error && { error }),
      });
      if (!queued) return;
      // Only lock other runs that are free, since we already locked this delivery.
      const runs = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM automation_enrollments e
        WHERE publication_id = ${job.publicationId}::uuid
          AND status = 'RUNNING'::"AutomationEnrollmentStatus"
          AND next_run_at IS NULL
          ${contentScope}
          AND (held_at IS NULL OR held_at > ${expired} OR hold_reason = ${DISPATCH_DISABLED})
        ORDER BY id
        FOR UPDATE SKIP LOCKED`;
      const ids = runs.map(({ id }) => id);
      await tx.$executeRaw`
        UPDATE automation_enrollments
        SET hold_reason = ${reason},
            held_at = CASE WHEN hold_reason = ${DISPATCH_DISABLED} THEN ${now} ELSE COALESCE(held_at, ${now}) END,
            revision = revision + 1,
            updated_at = ${now}
        WHERE id = ANY(${ids}::uuid[]) AND hold_reason IS DISTINCT FROM ${reason}`;
      await tx.$executeRaw`
        UPDATE automation_deliveries d
        SET next_attempt_at = ${recheckAt}, updated_at = ${now}
        WHERE d.enrollment_id = ANY(${ids}::uuid[])
          AND d.state = 'QUEUED'::"AutomationDeliveryState"
          AND d.next_attempt_at < ${recheckAt}`;
    });
  }
}
