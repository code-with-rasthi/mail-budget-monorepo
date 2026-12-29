import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { Mailer } from '@nestjs/mail';
import type { Membership } from '../access/access.decorators.js';
import { hasPermission } from '../access/permissions.js';
import { apiError } from '../common/errors.js';
import { EmailConfig } from '../email/email.config.js';
import { RenderError } from '../email/newsletter-renderer.js';
import { PublicationMailService } from '../email/publication-mail.service.js';
import { refuseTests, testMessage } from '../email/test-emails.js';
import type { AutomationDeliveryState, Prisma } from '../generated/prisma/client.js';
import { lockPublication } from '../members/members.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { isRepeated, runCommand } from './automation-commands.js';
import { AutomationDraftsService, invalid } from './automation-drafts.service.js';
import { AutomationEmailChecksService } from './automation-email-checks.service.js';
import { AutomationReadinessService, renderInputs } from './automation-readiness.service.js';
import { errorName, sendFailure } from './automation-send-errors.js';
import type { TestAutomationInput } from './automation-tests.schemas.js';
import { AUTOMATIONS_CLOCK } from './automations.service.js';
import { sendableEmail } from './email-placeholders.js';
import { testSchedule } from './workflow-schedule.js';
import { validatePublishWorkflow } from './workflow-validation.js';

type Tx = Prisma.TransactionClient;

const MINUTE = 60_000;
/** Longer than rendering, waiting for a turn and sending one email can take. */
const LEASE_MS = 2 * MINUTE;
const TRANSPORT_MS = MINUTE;
/** How often an email is tried that couldn't even be prepared, and how long after each other. */
const MAX_ATTEMPTS = 10;
const RETRY_MS = MINUTE;
const KEPT_MS = 7 * 24 * 60 * MINUTE;

/** Why an email of a test wasn't sent, in words for its requester. Never the provider's own. */
const TEST_FAILURES = {
  too_many_tests: 'Too many test emails went to other people. Try again later, or send the test to yourself.',
  address_blocked: 'This address can’t be emailed: it bounced, reported spam or is on your do-not-send list.',
  cannot_render: 'We couldn’t build this email.',
  not_prepared: 'Something went wrong on our side before sending. Start a new test.',
  send_failed: 'The email provider didn’t take this email. Start a new test.',
  send_unknown: 'We can’t tell whether this email went out, so it isn’t sent again.',
  automation_deleted: 'The automation was deleted.',
  access_lost: 'You no longer had access to this automation.',
};
type TestFailure = keyof typeof TEST_FAILURES;

type Job = {
  id: string;
  publicationId: string;
  requesterId: string;
  leaseToken: string;
  attempts: number;
};

/** Cancels what tests still have to send. An email that is being sent can't be stopped. */
export async function stopTests(tx: Tx, where: { id: string } | { automationId: string }, failure: TestFailure, now: Date) {
  const waiting = { ...where, nextAttemptAt: { not: null } };
  const runs = await tx.automationTestRun.updateManyAndReturn({
    where: waiting,
    data: { nextAttemptAt: null, leaseToken: null, leasedUntil: null, finishedAt: now },
    select: { id: true },
  });
  await tx.automationTestMessage.updateMany({
    where: { runId: { in: runs.map(({ id }) => id) }, state: 'QUEUED' },
    data: { state: 'CANCELED', failure },
  });
}

/**
 * Tests of an automation's draft: every email once, to a few addresses, now or after the real
 * waits. Nothing here touches readers, runs or counts. A run sends one email at a time. Each is
 * handed to the provider at most once, so a crash can lose a test email but never repeat it.
 */
@Injectable()
export class AutomationTestsService implements OnModuleDestroy {
  private readonly logger = new Logger(AutomationTestsService.name);
  private running: Promise<void> | null = null;
  private stopping = false;
  private cleanedAt = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: EmailConfig,
    private readonly mailer: Mailer,
    private readonly mail: PublicationMailService,
    private readonly drafts: AutomationDraftsService,
    private readonly emails: AutomationEmailChecksService,
    private readonly readiness: AutomationReadinessService,
    @Inject(AUTOMATIONS_CLOCK) private readonly clock: () => Date,
  ) {}

  async start(m: Membership, automationId: string, key: string | undefined, input: TestAutomationInput) {
    const { publicationId, userId } = m;
    const { expectedRevision, to, timing } = input;
    if (this.config.mode === 'off')
      throw apiError(503, 'email_unavailable', 'Email sending is not configured on this server.');
    const { email } = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true } });
    const others = to.filter((address) => address !== email.toLowerCase());
    // The slow part, outside the transaction. It holds for this revision, which is checked again below.
    if (!(await isRepeated(this.prisma, m, 'TEST', key))) await this.requireReady(publicationId, automationId, expectedRevision);

    return runCommand(
      this.prisma,
      m,
      {
        operation: 'TEST',
        key,
        request: { automationId: automationId.toLowerCase(), ...input },
        permissions: others.length ? ['publication.update', 'posts.publish'] : ['publication.update'],
      },
      async (tx) => {
        await lockPublication(tx, publicationId);
        await tx.$queryRaw`
          SELECT 1 FROM automations WHERE publication_id = ${publicationId}::uuid AND id = ${automationId}::uuid FOR SHARE`;
        const { row, graph } = await this.drafts.forPreflight(publicationId, automationId, expectedRevision, tx);
        const { timezone } = await tx.publication.findUniqueOrThrow({ where: { id: publicationId }, select: { timezone: true } });
        const now = this.clock();
        const emails = testSchedule(graph, now, { skipWaits: timing === 'NOW', publicationTimezone: timezone });
        const refusal = await refuseTests(tx, publicationId, emails.flatMap(({ dueAt }) => others.map((address) => ({ email: address, at: dueAt }))), now);
        if (refusal) throw apiError(refusal.status, refusal.code, refusal.message);

        const messages = emails.flatMap(({ stepId, emailRevisionId, dueAt }) =>
          to.map((address) => ({ stepId, emailRevisionId: emailRevisionId!, dueAt, email: address })),
        );
        const dueTimes = emails.map(({ dueAt }) => dueAt.getTime());
        const run = await tx.automationTestRun.create({
          data: {
            publicationId,
            automationId: row.id,
            requesterId: userId,
            timing,
            nextAttemptAt: new Date(Math.min(...dueTimes)),
            createdAt: now,
            messages: { createMany: { data: messages.map((message, position) => ({ ...message, position })) } },
          },
          select: { id: true },
        });
        return {
          testRunId: run.id,
          messageCount: messages.length,
          estimatedLastSendAt: new Date(Math.max(...dueTimes)).toISOString(),
        };
      },
    );
  }

  /** The checks of turning an automation on, but only what they say about its emails. */
  private async requireReady(publicationId: string, automationId: string, expectedRevision: number) {
    const { graph, emails } = await this.drafts.forPreflight(publicationId, automationId, expectedRevision);
    const steps = new Set(graph.steps.flatMap((step) => (step.type === 'EMAIL' ? step.id : [])));
    if (!steps.size) throw apiError(422, 'no_emails', 'Add an email to this automation to test it');
    const content = await this.emails.check(graph, emails.map(({ id }) => id), await renderInputs(this.prisma, publicationId));
    const live = await this.readiness.check(this.prisma, publicationId, graph, content.links);
    const issues = [...validatePublishWorkflow(graph).issues, ...content.issues, ...live.issues].filter(
      ({ stepId }) => stepId && steps.has(stepId),
    );
    if (issues.length) throw invalid('email_not_ready', issues, '', 422);
  }

  async get(m: Membership, automationId: string, runId: string) {
    const run = await this.prisma.automationTestRun.findFirst({
      where: { id: runId, automationId, publicationId: m.publicationId, requesterId: m.userId, automation: { deletedAt: null } },
      include: { messages: { orderBy: [{ dueAt: 'asc' }, { position: 'asc' }], include: { emailRevision: { select: { subject: true } } } } },
    });
    if (!run) throw apiError(404, 'test_not_found', 'Test not found');
    const count = (...states: AutomationDeliveryState[]) => run.messages.filter(({ state }) => states.includes(state)).length;
    return {
      testRunId: run.id,
      timing: run.timing,
      finished: run.finishedAt !== null,
      startedAt: run.createdAt.toISOString(),
      finishedAt: run.finishedAt?.toISOString() ?? null,
      messageCount: run.messages.length,
      sent: count('ACCEPTED'),
      waiting: count('QUEUED', 'SENDING'),
      notSent: count('FAILED', 'CANCELED', 'UNKNOWN'),
      estimatedLastSendAt: run.messages.at(-1)!.dueAt.toISOString(),
      messages: run.messages.map((message) => ({
        stepId: message.stepId,
        emailRevisionId: message.emailRevisionId,
        subject: message.emailRevision.subject,
        to: message.email,
        dueAt: message.dueAt.toISOString(),
        state: message.state,
        sentAt: message.sentAt?.toISOString() ?? null,
        failure: message.failure ? { code: message.failure, message: TEST_FAILURES[message.failure as TestFailure] } : null,
      })),
    };
  }

  @Interval(2_000)
  async tick() {
    if (this.running || this.stopping || this.config.mode === 'test') return;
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
      this.logger.error(`Automation tests: ${errorName(err)}`);
    }
  }

  /** Claims one test with an email due and handles that email. False when there's none. */
  async work(at?: Date): Promise<boolean> {
    if (this.config.mode === 'off') return false;
    const clock = at ? () => at : this.clock;
    await this.clean(clock());
    const job = await this.claim(clock());
    if (!job) return false;
    try {
      await this.process(job, clock);
    } catch (err) {
      this.logger.warn(`Automation test ${job.id}, attempt ${job.attempts}: ${errorName(err)}`);
      // The email is still QUEUED, or SENDING if only saving failed: then the next claim closes it.
      await this.release(job, { nextAttemptAt: new Date(clock().getTime() + RETRY_MS) });
    }
    return true;
  }

  private async clean(now: Date) {
    if (Math.abs(now.getTime() - this.cleanedAt) < MINUTE) return;
    this.cleanedAt = now.getTime();
    await this.prisma.automationTestRun.deleteMany({ where: { finishedAt: { lt: new Date(now.getTime() - KEPT_MS) } } });
  }

  private async claim(now: Date): Promise<Job | undefined> {
    const [job] = await this.prisma.$queryRaw<Job[]>`
      UPDATE automation_test_runs
      SET lease_token = ${randomUUID()}::uuid, leased_until = ${new Date(now.getTime() + LEASE_MS)}, attempts = attempts + 1
      WHERE id = ANY(ARRAY(
        SELECT id FROM automation_test_runs
        WHERE next_attempt_at <= ${now} AND (leased_until IS NULL OR leased_until <= ${now})
        ORDER BY next_attempt_at, id
        LIMIT 1
        FOR UPDATE SKIP LOCKED
      ))
      RETURNING id, publication_id AS "publicationId", requester_id AS "requesterId", lease_token AS "leaseToken", attempts`;
    return job;
  }

  private async process(job: Job, clock: () => Date) {
    const messages = this.prisma.automationTestMessage;
    // Its server stopped while sending. It may have gone out.
    await messages.updateMany({ where: { runId: job.id, state: 'SENDING' }, data: { state: 'UNKNOWN', failure: 'send_unknown' } });
    const message = await messages.findFirst({
      where: { runId: job.id, state: 'QUEUED' },
      orderBy: [{ dueAt: 'asc' }, { position: 'asc' }],
      select: { id: true, email: true, dueAt: true, emailRevision: { select: { subject: true, design: true } } },
    });
    if (!message || message.dueAt > clock()) return this.prisma.$transaction((tx) => this.advance(tx, job, clock()));
    if (job.attempts > MAX_ATTEMPTS) return this.settle(job, message.id, ['QUEUED'], { state: 'FAILED', failure: 'not_prepared' }, clock());

    const inputs = await renderInputs(this.prisma, job.publicationId);
    let email;
    try {
      email = sendableEmail(await this.mail.render(message.emailRevision, inputs));
    } catch (err) {
      if (!(err instanceof RenderError)) throw err; // the web app is down or restarting
      return this.settle(job, message.id, ['QUEUED'], { state: 'FAILED', failure: 'cannot_render' }, clock());
    }
    await this.mail.turn();
    if (this.stopping) return this.release(job, { attempts: job.attempts - 1 });

    const gate = await this.prisma.$transaction((tx) => this.gate(tx, job, message, clock()));
    if (!gate) return;
    let result: { state: AutomationDeliveryState; failure: TestFailure | null };
    try {
      await this.mailer.send({
        ...testMessage({ subject: email.subject || inputs.name, html: email.html }, gate.sender, { email: message.email, name: gate.name }, this.config.webOrigin),
        retry: false,
        signal: AbortSignal.timeout(TRANSPORT_MS),
      });
      result = { state: 'ACCEPTED', failure: null };
    } catch (err) {
      const { kind, error } = sendFailure(err);
      this.logger.warn(`Automation test ${job.id}: ${error}`);
      result = kind === 'unknown' ? { state: 'UNKNOWN', failure: 'send_unknown' } : { state: 'FAILED', failure: 'send_failed' };
    }
    // A slow provider may have let another worker call it unknown.
    await this.settle(job, message.id, ['SENDING', 'UNKNOWN'], result, clock());
  }

  /** Checks everything again, counts the email and marks it SENDING. Null when it doesn't go out. */
  private async gate(tx: Tx, job: Job, message: { id: string; email: string }, now: Date) {
    const { publicationId, requesterId } = job;
    await lockPublication(tx, publicationId); // the quota, the team and deleting an automation wait for it
    const [mine] = await tx.$queryRaw<unknown[]>`
      SELECT 1 FROM automation_test_runs r JOIN automation_test_messages t ON t.run_id = r.id
      WHERE r.id = ${job.id}::uuid AND r.lease_token = ${job.leaseToken}::uuid
        AND t.id = ${message.id}::uuid AND t.state = 'QUEUED'::"AutomationDeliveryState"
      FOR UPDATE`;
    if (!mine) return null;
    const member = await tx.publicationMember.findUnique({
      where: { publicationId_userId: { publicationId, userId: requesterId }, status: 'ACTIVE', publication: { deletedAt: null } },
      select: { role: true, user: { select: { email: true, name: true } } },
    });
    const own = member?.user.email.toLowerCase() === message.email;
    if (!member || !hasPermission(member.role, 'publication.update') || !(own || hasPermission(member.role, 'posts.publish'))) {
      await stopTests(tx, { id: job.id }, 'access_lost', now);
      return null;
    }
    if (!own) {
      const refusal = await refuseTests(tx, publicationId, [{ email: message.email, at: now }], now);
      if (refusal) {
        await tx.automationTestMessage.update({ where: { id: message.id }, data: { state: 'FAILED', failure: refusal.code } });
        await this.advance(tx, job, now);
        return null;
      }
      await tx.testEmail.create({ data: { publicationId, userId: requesterId, email: message.email, createdAt: now } });
    }
    await tx.automationTestMessage.update({ where: { id: message.id }, data: { state: 'SENDING' } });
    await tx.automationTestRun.update({ where: { id: job.id }, data: { attempts: 0, leasedUntil: new Date(now.getTime() + LEASE_MS) } });
    return { sender: await this.mail.senderFor(publicationId, tx), name: own ? member.user.name : null };
  }

  private async settle(
    job: Job,
    messageId: string,
    from: AutomationDeliveryState[],
    result: { state: AutomationDeliveryState; failure: TestFailure | null },
    now: Date,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM automation_test_runs WHERE id = ${job.id}::uuid FOR UPDATE`;
      await tx.automationTestMessage.updateMany({
        where: { id: messageId, state: { in: from } },
        data: { ...result, sentAt: result.state === 'ACCEPTED' ? now : null },
      });
      await this.advance(tx, job, now);
    });
  }

  /** Gives the test back with the time of its next email, or finishes it. */
  private async advance(tx: Tx, job: Job, now: Date) {
    const next = await tx.automationTestMessage.findFirst({
      where: { runId: job.id, state: 'QUEUED' },
      orderBy: { dueAt: 'asc' },
      select: { dueAt: true },
    });
    await tx.automationTestRun.updateMany({
      where: { id: job.id, leaseToken: job.leaseToken },
      data: {
        // Not before now, so that tests take turns.
        nextAttemptAt: next && (next.dueAt > now ? next.dueAt : now),
        finishedAt: next ? null : now,
        attempts: 0,
        leaseToken: null,
        leasedUntil: null,
      },
    });
  }

  private async release(job: Job, data: { nextAttemptAt?: Date; attempts?: number }) {
    await this.prisma.automationTestRun.updateMany({
      where: { id: job.id, leaseToken: job.leaseToken },
      data: { ...data, leaseToken: null, leasedUntil: null },
    });
  }
}
