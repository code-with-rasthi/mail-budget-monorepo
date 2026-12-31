import { Inject, Injectable } from '@nestjs/common';
import type { Membership } from '../access/access.decorators.js';
import { hasPermission, type Permission } from '../access/permissions.js';
import { requireMembership } from '../access/publication-access.guard.js';
import { apiError } from '../common/errors.js';
import { Prisma, type SegmentType } from '../generated/prisma/client.js';
import { lockPublication } from '../members/members.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { runCommand } from './automation-commands.js';
import { CONFIRMATION_MINUTES, stale } from './automation-confirmations.js';
import { requireRevision } from './automation-drafts.service.js';
import { parseIfMatchRevision } from './automation-lifecycle.schemas.js';
import { POST_REGISTRY_LOCK_TIMEOUT, withLockRetry } from './automation-lifecycle.service.js';
import { resolveEmailRevisionId } from './automation-live-changes.js';
import { paidContentWarnings } from './automation-preflight.service.js';
import { selectReaders } from './automation-reader-selection.js';
import type { AddReadersInput, PreviewReadersInput, SendNextInput } from './automation-readers.schemas.js';
import { lockAutomationRegistryShared } from './automation-registry-lock.js';
import { checkRun, endRun, FENCED_FOR_UNDO, lockReader } from './automation-runs.js';
import { AUTOMATIONS_CLOCK } from './automations.service.js';
import { computeWaitDueAt } from './workflow-schedule.js';
import type { WorkflowGraph, WorkflowStep } from './workflow.schemas.js';

type Tx = Prisma.TransactionClient;
type Wait = Extract<WorkflowStep, { type: 'WAIT' }>;

const MINUTE = 60_000;
const MANAGE = ['subscribers.manage'] as const;
const MANAGE_AND_SEND = ['subscribers.manage', 'posts.publish'] as const;

const automationNotFound = () => apiError(404, 'automation_not_found', 'Automation not found');
const conflict = (code: string, message: string, details?: Record<string, unknown>) =>
  apiError(409, code, message, undefined, details);

/** What a person does with single readers of an automation: adding them, sending the next email now, taking one out. */
@Injectable()
export class AutomationReadersService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(AUTOMATIONS_CLOCK) private readonly clock: () => Date,
  ) {}

  /** Counts who would enter, and remembers it for `add`. Changes nothing for the readers. */
  async preview(m: Membership, automationId: string, source: PreviewReadersInput) {
    const { publicationId } = m;
    await this.prisma.$executeRaw`
      DELETE FROM automation_reader_selections
      WHERE id IN (
        SELECT id FROM automation_reader_selections
        WHERE publication_id = ${publicationId}::uuid AND expires_at <= ${this.clock()}
        FOR UPDATE SKIP LOCKED
      )`;
    return this.prisma.$transaction(
      async (tx) => {
        await this.recheckMember(tx, m, MANAGE);
        await tx.$queryRaw`
          SELECT 1 FROM automations WHERE publication_id = ${publicationId}::uuid AND id = ${automationId}::uuid FOR KEY SHARE`;
        const { revision, versionId, audienceId, graph } = await this.requireOn(tx, publicationId, automationId);
        await this.requireSource(tx, publicationId, source);
        const { counts, digest, freeEntering } = await selectReaders(tx, { publicationId, automationId, source, audienceId });
        const warnings = graph.trigger.type === 'STARTS_PAYING' && freeEntering > 0
          ? paidContentWarnings(graph, await tx.automationEmailRevision.findMany({
              where: {
                publicationId, automationId,
                id: { in: graph.steps.flatMap((step) => step.type === 'EMAIL' ? step.emailRevisionId ?? [] : []) },
              },
              select: { stepId: true, source: true },
            }), false)
          : [];

        const now = this.clock();
        const selection = digest
          ? await tx.automationReaderSelection.create({
              data: {
                publicationId, automationId, versionId, actorId: m.userId, ...source, digest,
                expiresAt: new Date(now.getTime() + CONFIRMATION_MINUTES * MINUTE),
              },
              select: { id: true, expiresAt: true },
            })
          : null;
        return {
          revision, ...counts, selectionId: selection?.id ?? null, expiresAt: selection?.expiresAt.toISOString() ?? null,
          ...(warnings.length ? { warnings } : {}),
        };
      },
      { timeout: 15_000 },
    );
  }

  /** Puts the readers of a preview in a batch, if they are still the same. AutomationAdmissionService lets them in. */
  async add(m: Membership, automationId: string, key: string | undefined, { expectedRevision, selectionId }: AddReadersInput) {
    const { publicationId } = m;
    const request = { automationId: automationId.toLowerCase(), expectedRevision, selectionId };
    return withLockRetry((lockTimeoutMs) =>
      runCommand(this.prisma, m, { operation: 'ADD_READERS', key, request, permissions: MANAGE_AND_SEND }, async (tx) => {
        await this.lockRegistry(tx, publicationId, lockTimeoutMs);
        // Imports and bulk deletes, which lock many readers, take it first too.
        await lockPublication(tx, publicationId);
        await this.recheckMember(tx, m, MANAGE_AND_SEND);
        await tx.$queryRaw`
          SELECT 1 FROM automations WHERE publication_id = ${publicationId}::uuid AND id = ${automationId}::uuid FOR SHARE`;
        const { revision, versionId, audienceId } = await this.requireOn(tx, publicationId, automationId);
        requireRevision({ revision }, expectedRevision, 'Load it again before adding readers.');

        // Consume the selection with the batch. A failed confirmation rolls back the deletion.
        const [selection] = await tx.$queryRaw<{
          versionId: string;
          expiresAt: Date;
          subscriberId: string | null;
          segmentId: string | null;
          digest: string;
        }[]>`
          DELETE FROM automation_reader_selections
          WHERE id = ${selectionId}::uuid AND publication_id = ${publicationId}::uuid
            AND automation_id = ${automationId}::uuid AND actor_id = ${m.userId}::uuid
          RETURNING version_id AS "versionId", expires_at AS "expiresAt", subscriber_id AS "subscriberId",
                    segment_id AS "segmentId", digest`;
        const now = this.clock();
        if (!selection) throw apiError(404, 'selection_not_found', 'Choose the readers again before you add them');
        if (selection.expiresAt <= now) throw stale('This selection has expired. Choose the readers again.');
        if (selection.versionId !== versionId)
          throw stale('This automation’s live version changed since you chose the readers. Choose them again.');

        // Turning off closes the generation under the exclusive registry lock.
        const { id: generationId, generation } = await tx.automationActivationGeneration.findFirstOrThrow({
          where: { publicationId, automationId, versionId, closedAt: null, canceled: false },
          orderBy: { generation: 'desc' },
          select: { id: true, generation: true },
        });
        const batch = await tx.automationBatch.create({
          data: {
            publicationId, automationId, versionId, generationId, generation,
            actorId: m.userId,
            kind: 'MANUAL_ADD',
            requiredPermissions: [...MANAGE_AND_SEND],
            createdAt: now,
          },
          select: { id: true },
        });
        const { counts, digest } = await selectReaders(tx, {
          publicationId, automationId, source: selection, audienceId, batchId: batch.id,
        });
        if (digest !== selection.digest)
          throw stale('These readers changed since you chose them. Check the new numbers and try again.', counts);
        await tx.automationBatch.update({
          where: { id: batch.id },
          data: { totalCount: counts.entering, preSkipped: counts.skipped ? counts.skippedByReason : Prisma.DbNull },
          select: { id: true },
        });
        return { operationId: batch.id, automationId, revision, ...counts };
      }),
    );
  }

  /** Ends the waits in front of a reader's next email. The workers then send it, as if they had ended by themselves. */
  async sendNext(m: Membership, automationId: string, enrollmentId: string, key: string | undefined, input: SendNextInput) {
    const { expectedEnrollmentRevision, expectedStepId } = input;
    const request = { automationId: automationId.toLowerCase(), enrollmentId: enrollmentId.toLowerCase(), ...input };
    return withLockRetry((lockTimeoutMs) =>
      runCommand(this.prisma, m, { operation: 'SEND_NEXT', key, request, permissions: MANAGE_AND_SEND }, async (tx) => {
        const { run, reader, now } = await this.lockRun(tx, m, automationId, enrollmentId, expectedEnrollmentRevision, MANAGE_AND_SEND, lockTimeoutMs);
        const { ended, timezone } = await checkRun(tx, run, reader);
        if (ended?.reason === FENCED_FOR_UNDO)
          throw conflict('automation_paused', 'This automation was just turned off. Undo that first, or leave it off.');
        if (ended) throw conflict('reader_not_inside', 'This reader is no longer in the automation');
        if (run.leasedUntil && run.leasedUntil > now)
          throw conflict('busy', 'This reader is moving to the next step right now. Try again.');

        const { graph } = await tx.automationVersion.findUniqueOrThrow({ where: { id: run.versionId }, select: { graph: true } });
        const { waits, email } = nextEmail(graph as unknown as WorkflowGraph, run.currentStepId);
        if (email.id !== expectedStepId)
          throw conflict('next_email_changed', 'Another email is next for this reader now', { nextEmailStepId: email.id });

        const emailRevisionId = await resolveEmailRevisionId(tx, {
          publicationId: run.publicationId,
          automationId: run.automationId,
          versionId: run.versionId,
          stepId: email.id,
          fallbackRevisionId: email.emailRevisionId,
        });
        for (const wait of waits) await this.endWait(tx, run, wait, timezone, now);
        const { revision } = await tx.automationEnrollment.update({
          where: { id: run.id },
          data: {
            currentStepId: email.id, nextRunAt: now, holdReason: null, heldAt: null,
            leaseToken: null, leasedUntil: null, attempts: 0, revision: { increment: 1 },
          },
          select: { revision: true },
        });
        return { enrollmentId: run.id, revision, stepId: email.id, emailRevisionId, dueAt: now.toISOString() };
      }),
    );
  }

  /** Ends one run. The reader stays subscribed, and what was sent stays on record. */
  async takeOut(m: Membership, automationId: string, enrollmentId: string, key: string | undefined, ifMatch: string | undefined) {
    const expectedRevision = parseIfMatchRevision(ifMatch);
    const request = { automationId: automationId.toLowerCase(), enrollmentId: enrollmentId.toLowerCase(), expectedRevision };
    return withLockRetry((lockTimeoutMs) =>
      runCommand(this.prisma, m, { operation: 'TAKE_OUT', key, request, permissions: MANAGE }, async (tx) => {
        const { run, now } = await this.lockRun(tx, m, automationId, enrollmentId, expectedRevision, MANAGE, lockTimeoutMs);
        // This also takes the claim away from a worker, so what it holds is never sent.
        await endRun(tx, run.id, { status: 'REMOVED', reason: 'taken_out' }, now);
        const sending = await tx.automationDelivery.count({ where: { enrollmentId: run.id, state: 'SENDING' } });
        return {
          enrollmentId: run.id,
          revision: run.revision + 1,
          status: 'REMOVED' as const,
          endedAt: now.toISOString(),
          emailBeingSent: sending > 0,
        };
      }),
    );
  }

  /** Shared, as the workers hold it: nobody can turn the automation off, delete it or undo that meanwhile. */
  private async lockRegistry(tx: Tx, publicationId: string, lockTimeoutMs: number) {
    await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '${lockTimeoutMs}ms'`);
    await lockAutomationRegistryShared(tx, publicationId);
    await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '${POST_REGISTRY_LOCK_TIMEOUT}'`);
  }

  /** Their role may have changed while this waited. It can't any more until this commits. */
  private async recheckMember(tx: Tx, { publicationId, userId }: Membership, permissions: readonly Permission[]) {
    await tx.$queryRaw`
      SELECT 1 FROM publication_members WHERE publication_id = ${publicationId}::uuid AND user_id = ${userId}::uuid FOR SHARE`;
    const { role } = await requireMembership(tx, publicationId, userId, permissions[0]);
    if (!permissions.every((permission) => hasPermission(role, permission)))
      throw apiError(403, 'forbidden', 'Your role in this publication does not allow this');
  }

  private async requireOn(tx: Tx, publicationId: string, automationId: string) {
    const row = await tx.automation.findFirst({
      where: { id: automationId, publicationId, deletedAt: null },
      select: { state: true, revision: true, liveVersion: { select: { id: true, graph: true } } },
    });
    if (!row) throw automationNotFound();
    if (row.state !== 'ON' || !row.liveVersion) throw conflict('not_on', 'Turn this automation on before adding readers');
    const graph = row.liveVersion.graph as unknown as WorkflowGraph;
    if (graph.trigger.type === 'PAYMENT_PROBLEM')
      throw conflict('manual_add_requires_payment_problem', 'This automation starts when an invoice payment fails. Readers can’t be added by hand.');
    const { audience } = graph;
    return {
      graph,
      revision: row.revision,
      versionId: row.liveVersion.id,
      audienceId: audience.type === 'SEGMENT' ? audience.segmentId : null,
    };
  }

  private async requireSource(tx: Tx, publicationId: string, { subscriberId, segmentId }: PreviewReadersInput) {
    if (subscriberId) {
      const [subscriber] = await tx.$queryRaw<unknown[]>`
        SELECT 1 FROM subscribers WHERE publication_id = ${publicationId}::uuid AND id = ${subscriberId}::uuid FOR KEY SHARE`;
      if (!subscriber) throw apiError(404, 'subscriber_not_found', 'Subscriber not found');
      return;
    }
    const [segment] = await tx.$queryRaw<{ type: SegmentType; calculatedAt: Date | null }[]>`
      SELECT type, calculated_at AS "calculatedAt" FROM segments
      WHERE publication_id = ${publicationId}::uuid AND id = ${segmentId}::uuid FOR KEY SHARE`;
    if (!segment) throw apiError(404, 'segment_not_found', 'Segment not found');
    if (segment.type !== 'MANUAL' && !segment.calculatedAt)
      throw conflict('segment_not_ready', 'This segment is still being calculated. Try again shortly.');
  }

  /** A run that is going on, with its reader, both locked in the order the workers use. */
  private async lockRun(
    tx: Tx,
    m: Membership,
    automationId: string,
    enrollmentId: string,
    expectedRevision: number,
    permissions: readonly Permission[],
    lockTimeoutMs: number,
  ) {
    const { publicationId } = m;
    await this.lockRegistry(tx, publicationId, lockTimeoutMs);
    await this.recheckMember(tx, m, permissions);
    const where = { id: enrollmentId, publicationId, automationId };
    const automation = await tx.automation.count({ where: { id: automationId, publicationId, deletedAt: null } });
    if (!automation) throw automationNotFound();
    const notFound = () => apiError(404, 'enrollment_not_found', 'This reader is not in the automation');
    const found = await tx.automationEnrollment.findFirst({ where });
    const reader = found && (await lockReader(tx, found));
    if (!reader) throw notFound();
    await tx.$queryRaw`SELECT 1 FROM automation_enrollments WHERE id = ${enrollmentId}::uuid FOR UPDATE`;
    const run = await tx.automationEnrollment.findFirst({
      where,
      include: { generationRef: { select: { canceled: true, pendingCancelUntil: true } } },
    });
    if (!run) throw notFound();
    const now = this.clock();
    const { canceled, pendingCancelUntil } = run.generationRef;
    if (run.status !== 'RUNNING' || canceled || (pendingCancelUntil && pendingCancelUntil <= now))
      throw conflict('reader_not_inside', 'This reader is no longer in the automation');
    if (run.revision !== expectedRevision)
      throw conflict('version_conflict', 'This reader moved on since you looked. Load the list again.', { currentRevision: run.revision });
    return { run, reader, now };
  }

  /** Close a wait without extending the observation window used by later checks. */
  private async endWait(
    tx: Tx,
    run: { id: string; publicationId: string; automationId: string; versionId: string; enteredAt: Date },
    wait: Wait,
    publicationTimezone: string,
    now: Date,
  ) {
    const where = { enrollmentId_stepId: { enrollmentId: run.id, stepId: wait.id } };
    const started = await tx.automationStepExecution.findUnique({ where, select: { startedAt: true, dueAt: true, metadata: true } });
    let from = started?.startedAt ?? run.enteredAt;
    let plannedDueAt = started?.dueAt;
    let metadata = started?.metadata as Prisma.JsonObject | null;
    if (!plannedDueAt) {
      // As in AutomationExecutionService, a wait starts when the previous step completed.
      const previous = await tx.automationStepExecution.findFirst({
        where: { enrollmentId: run.id, state: 'COMPLETED' },
        orderBy: { completedAt: 'desc' },
        select: { completedAt: true },
      });
      from = previous?.completedAt ?? run.enteredAt;
      const { dueAt, ...schedule } = computeWaitDueAt({ from, wait, publicationTimezone });
      plannedDueAt = dueAt;
      metadata = schedule;
    }
    const ended = {
      state: 'COMPLETED', dueAt: plannedDueAt < now ? plannedDueAt : now, completedAt: now,
      metadata: { ...metadata, endedByHand: true, plannedDueAt: plannedDueAt.toISOString() },
    } as const;
    await tx.automationStepExecution.upsert({
      where,
      update: ended,
      create: {
        publicationId: run.publicationId,
        automationId: run.automationId,
        enrollmentId: run.id,
        stepId: wait.id,
        stepType: 'WAIT',
        resolvedVersionId: run.versionId,
        startedAt: from,
        ...ended,
      },
    });
  }
}

/** The email that only waits stand in front of. Refuses when something else has to happen first, or nothing has to. */
function nextEmail(graph: WorkflowGraph, from: string | null) {
  const waits: Wait[] = [];
  for (let id = from; id !== null; ) {
    const step = graph.steps.find((s) => s.id === id);
    if (step?.type === 'EMAIL') {
      if (!waits.length) throw conflict('email_already_due', 'This email is already due, so it goes out as soon as it can');
      return { waits, email: step };
    }
    if (step?.type === 'CHECK' || step?.type === 'ADD_TAG')
      throw conflict('next_email_unclear', 'A check or a tag comes before the next email, so it can’t be sent early', { stepId: step.id });
    if (step?.type !== 'WAIT') break;
    waits.push(step);
    id = step.next;
  }
  throw conflict('no_next_email', 'No more emails are planned for this reader');
}
