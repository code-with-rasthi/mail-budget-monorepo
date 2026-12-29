import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import type { Membership } from '../access/access.decorators.js';
import { hasPermission } from '../access/permissions.js';
import { apiError } from '../common/errors.js';
import { decodeCursor, literalContains, toPage } from '../common/pagination.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { describeAttentionReason } from './automation-attention.js';
import { resolveEmailRevisionIds } from './automation-live-changes.js';
import { computeWaitChainDueAt, inspectNextStep } from './automation-next-step.js';
import type { ListReadersQuery } from './automation-readers.schemas.js';
import { resolveScheduleTimezone } from './workflow-schedule.js';
import type { WorkflowGraph } from './workflow.schemas.js';

const uuidCheck = z.uuid();

type ReaderRow = {
  enrollmentId: string;
  revision: number;
  versionId: string;
  versionNumber: number;
  draining: boolean;
  enteredAt: Date;
  currentStepId: string | null;
  nextRunAt: Date | null;
  holdReason: string | null;
  heldAt: Date | null;
  subscriberId: string;
  subscriberName: string | null;
  subscriberEmail: string;
  subscribedAt: Date;
};

type StepExecutionRow = {
  enrollmentId: string;
  stepId: string;
  state: string;
  dueAt: Date | null;
  startedAt: Date;
  completedAt: Date | null;
  metadata: Prisma.JsonValue;
};

type DeliveryRow = {
  enrollmentId: string;
  stepId: string;
  emailRevisionId: string | null;
  state: string;
  nextAttemptAt: Date;
  attempts: number;
  trackOpens: boolean;
  opensIncomplete: boolean;
  deliveredAt: Date | null;
  openedAt: Date | null;
};

export type ReaderAction = 'SEND_NEXT' | 'TAKE_OUT';
export type ReaderStatus = 'WAITING' | 'DUE' | 'SENDING' | 'HELD';
export type ReaderWaitingReason =
  | 'waiting_for_email'
  | 'check_comes_first'
  | 'tag_comes_first'
  | 'email_due'
  | 'email_sending'
  | 'email_retrying'
  | 'finishing';

const WAITING_MESSAGES: Record<ReaderWaitingReason, string> = {
  waiting_for_email: 'Waiting for the next email.',
  check_comes_first: 'A check comes first. It decides what happens next.',
  tag_comes_first: 'A tag is added before the next email, so it can’t be sent early.',
  email_due: 'The next email is due and goes out as soon as it can.',
  email_sending: 'The next email is being sent now.',
  email_retrying: 'The next email couldn’t be sent yet. It will be tried again.',
  finishing: 'No more emails are planned for this reader.',
};

function decodeReaderCursor(cursor: string) {
  const decoded = decodeCursor(cursor, ['enteredAt', 'id'] as const);
  const enteredAt = new Date(decoded.enteredAt);
  if (Number.isNaN(enteredAt.getTime()) || !uuidCheck.safeParse(decoded.id).success) {
    throw apiError(400, 'invalid_cursor', 'Invalid page cursor');
  }
  return { enteredAt, id: decoded.id };
}

/**
 * Lists readers currently inside an automation (`GET /:automationId/readers`).
 * Uses the exact same active-inside criteria as the automation list/detail counts,
 * resolves next steps and wait schedules through the shared engine helpers, and
 * batch-resolves live email overrides and subjects for the whole page at once.
 */
@Injectable()
export class AutomationReadersListService {
  constructor(private readonly prisma: PrismaService) {}

  async list(m: Membership, automationId: string, query: ListReadersQuery) {
    const after = query.cursor ? decodeReaderCursor(query.cursor) : null;
    const { publicationId } = m;
    const canSendNext = hasPermission(m.role, 'posts.publish');

    const snapshot = await this.prisma.$transaction(
      async (tx) => {
        const automation = await tx.automation.findFirst({
          where: { id: automationId, publicationId, deletedAt: null },
          select: { id: true, publication: { select: { timezone: true } } },
        });
        if (!automation) throw apiError(404, 'automation_not_found', 'Automation not found');

        const cursorFilter = after
          ? Prisma.sql`AND (e.entered_at, e.id) < (${after.enteredAt}::timestamptz, ${after.id}::uuid)`
          : Prisma.empty;
        const searchPattern = query.search ? `%${literalContains(query.search).contains}%` : null;
        const searchFilter = searchPattern
          ? Prisma.sql`AND (s.email ILIKE ${searchPattern} ESCAPE '\\' OR s.name ILIKE ${searchPattern} ESCAPE '\\')`
          : Prisma.empty;

        const rows = await tx.$queryRaw<ReaderRow[]>`
          SELECT
            e.id AS "enrollmentId",
            e.revision,
            e.version_id AS "versionId",
            v.number AS "versionNumber",
            g.draining,
            e.entered_at AS "enteredAt",
            e.current_step_id AS "currentStepId",
            e.next_run_at AS "nextRunAt",
            e.hold_reason AS "holdReason",
            e.held_at AS "heldAt",
            s.id AS "subscriberId",
            s.name AS "subscriberName",
            s.email AS "subscriberEmail",
            s.subscribed_at AS "subscribedAt"
          FROM automation_enrollments e
          JOIN automation_activation_generations g ON g.id = e.generation_id
          JOIN automation_versions v ON v.id = e.version_id
          JOIN subscribers s ON s.id = e.subscriber_id
          WHERE e.publication_id = ${publicationId}::uuid
            AND e.automation_id = ${automationId}::uuid
            AND e.status = 'RUNNING'::"AutomationEnrollmentStatus"
            AND NOT g.canceled
            AND g.pending_cancel_until IS NULL
            AND s.status = 'ACTIVE'::"SubscriberStatus"
            AND s.automation_consent_epoch = e.consent_epoch
            ${cursorFilter}
            ${searchFilter}
          ORDER BY e.entered_at DESC, e.id DESC
          LIMIT ${query.limit + 1}
        `;

        const pageRows = rows.slice(0, query.limit);
        if (!pageRows.length) {
          return {
            rows,
            timezone: automation.publication.timezone,
            graphs: new Map<string, WorkflowGraph>(),
            stepsByEnrollment: new Map<string, StepExecutionRow[]>(),
            deliveriesByEnrollment: new Map<string, DeliveryRow[]>(),
            overrides: new Map<string, string | null>(),
            subjects: new Map<string, string>(),
          };
        }

        const enrollmentIds = pageRows.map((row) => row.enrollmentId);
        const versionIds = [...new Set(pageRows.map((row) => row.versionId))];

        const [versions, stepRows, deliveryRows] = await Promise.all([
          tx.automationVersion.findMany({
            where: { publicationId, automationId, id: { in: versionIds } },
            select: { id: true, graph: true },
          }),
          tx.$queryRaw<StepExecutionRow[]>`
            SELECT
              x.enrollment_id AS "enrollmentId",
              x.step_id AS "stepId",
              x.state::text AS state,
              x.due_at AS "dueAt",
              x.started_at AS "startedAt",
              x.completed_at AS "completedAt",
              x.metadata
            FROM automation_step_executions x
            WHERE x.publication_id = ${publicationId}::uuid
              AND x.enrollment_id = ANY(${enrollmentIds}::uuid[])
          `,
          tx.$queryRaw<DeliveryRow[]>`
            SELECT
              d.enrollment_id AS "enrollmentId",
              d.step_id AS "stepId",
              d.email_revision_id AS "emailRevisionId",
              d.state::text AS state,
              d.next_attempt_at AS "nextAttemptAt",
              -- A worker that has the email counted this attempt already.
              d.attempts - CASE WHEN d.lease_token IS NULL THEN 0 ELSE 1 END AS attempts,
              d.track_opens AS "trackOpens",
              d.opens_incomplete AS "opensIncomplete",
              d.delivered_at AS "deliveredAt",
              d.opened_at AS "openedAt"
            FROM automation_deliveries d
            WHERE d.publication_id = ${publicationId}::uuid
              AND d.enrollment_id = ANY(${enrollmentIds}::uuid[])
          `,
        ]);

        const graphs = new Map(versions.map((v) => [v.id, v.graph as unknown as WorkflowGraph]));
        const stepsByEnrollment = Map.groupBy(stepRows, (row) => row.enrollmentId);
        const deliveriesByEnrollment = Map.groupBy(deliveryRows, (row) => row.enrollmentId);

        // Collect all unique (versionId, emailStepId) pairs on the page to resolve overrides once.
        const overrideKeys: { versionId: string; stepId: string; fallbackRevisionId: string | null }[] = [];
        const pinnedRevisionIds = new Set<string>();
        for (const row of pageRows) {
          const graph = graphs.get(row.versionId);
          if (!graph) continue;
          const next = inspectNextStep(graph, row.currentStepId);
          if (next.kind !== 'email') continue;
          const currentDelivery = deliveriesByEnrollment.get(row.enrollmentId)?.find((d) => d.stepId === next.step.id);
          if (currentDelivery?.emailRevisionId) {
            pinnedRevisionIds.add(currentDelivery.emailRevisionId);
          } else {
            overrideKeys.push({
              versionId: row.versionId,
              stepId: next.step.id,
              fallbackRevisionId: next.step.emailRevisionId,
            });
          }
        }

        const overrides = await resolveEmailRevisionIds(tx, { publicationId, automationId }, overrideKeys);
        const revisionIds = new Set<string>(pinnedRevisionIds);
        for (const revId of overrides.values()) {
          if (revId) revisionIds.add(revId);
        }

        const emailRevisions = revisionIds.size
          ? await tx.automationEmailRevision.findMany({
              where: { publicationId, automationId, id: { in: [...revisionIds] } },
              select: { id: true, subject: true },
            })
          : [];
        const subjects = new Map(emailRevisions.map((rev) => [rev.id, rev.subject]));

        return {
          rows,
          timezone: automation.publication.timezone,
          graphs,
          stepsByEnrollment,
          deliveriesByEnrollment,
          overrides,
          subjects,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );

    const defaultZone = resolveScheduleTimezone({ publicationTimezone: snapshot.timezone });

    return toPage(
      snapshot.rows,
      query.limit,
      (row) => ({ enteredAt: row.enteredAt.toISOString(), id: row.enrollmentId }),
      (row) => {
        const graph = snapshot.graphs.get(row.versionId);
        const currentStepObj = graph && row.currentStepId ? graph.steps.find((s) => s.id === row.currentStepId) : undefined;
        const steps = snapshot.stepsByEnrollment.get(row.enrollmentId) ?? [];
        const deliveries = snapshot.deliveriesByEnrollment.get(row.enrollmentId) ?? [];

        let delivered = 0;
        let opened = 0;
        for (const d of deliveries) {
          if (d.state === 'ACCEPTED' && d.deliveredAt !== null && d.trackOpens && !d.opensIncomplete) {
            delivered += 1;
            if (d.openedAt !== null) opened += 1;
          }
        }

        const currentStepExec = row.currentStepId ? steps.find((s) => s.stepId === row.currentStepId) ?? null : null;
        let lastCompletedAt: Date | null = null;
        for (const s of steps) {
          if (s.state === 'COMPLETED' && s.completedAt && (!lastCompletedAt || s.completedAt > lastCompletedAt)) {
            lastCompletedAt = s.completedAt;
          }
        }

        const next = graph ? inspectNextStep(graph, row.currentStepId) : { kind: 'end' as const, waits: [], tags: [], step: null };
        const waitTiming = computeWaitChainDueAt({
          waits: next.waits,
          firstWaitExecution: currentStepExec,
          lastCompletedAt,
          enteredAt: row.enteredAt,
          publicationTimezone: snapshot.timezone,
        });

        const timeZone = waitTiming?.timeZone ?? defaultZone.timeZone;
        const timeZoneSource = waitTiming?.timeZoneSource ?? defaultZone.source;

        const delivery = next.kind === 'email' ? deliveries.find((d) => d.stepId === next.step.id) : undefined;
        const sending = delivery?.state === 'SENDING';
        const retrying = delivery?.state === 'QUEUED' && delivery.attempts > 0;
        // Without a wait it is due already: since the step began, or at its next attempt.
        const dueAt = (
          waitTiming?.dueAt ??
          (retrying && !row.holdReason ? delivery.nextAttemptAt : currentStepExec?.startedAt) ??
          row.nextRunAt ??
          row.enteredAt
        ).toISOString();

        const nextStep = { type: next.step?.type ?? null, stepId: next.step?.id ?? null, dueAt };
        let nextEmail: { stepId: string; emailRevisionId: string | null; subject: string; dueAt: string } | null = null;
        if (next.kind === 'email') {
          const emailRevisionId =
            delivery?.emailRevisionId ??
            snapshot.overrides.get(`${row.versionId}:${next.step.id}`) ??
            next.step.emailRevisionId;
          nextEmail = {
            stepId: next.step.id,
            emailRevisionId,
            subject: (emailRevisionId && snapshot.subjects.get(emailRevisionId)) || '',
            dueAt,
          };
        }

        const hold = row.holdReason
          ? {
              reason: row.holdReason,
              heldAt: row.heldAt?.toISOString() ?? null,
              ...describeAttentionReason(row.holdReason),
            }
          : null;

        const status: ReaderStatus = hold ? 'HELD' : next.waits.length ? 'WAITING' : sending ? 'SENDING' : 'DUE';
        let waitingReason: ReaderWaitingReason | null = null;
        if (!hold) {
          if (next.kind === 'check') waitingReason = 'check_comes_first';
          else if (next.kind === 'end') waitingReason = 'finishing';
          else if (next.tags.length) waitingReason = 'tag_comes_first';
          else if (next.waits.length) waitingReason = 'waiting_for_email';
          else waitingReason = sending ? 'email_sending' : retrying ? 'email_retrying' : 'email_due';
        }

        // What send next accepts: only waits stand in front of the email.
        const canExpedite = canSendNext && next.kind === 'email' && next.waits.length > 0 && !next.tags.length;
        const allowedActions: ReaderAction[] = [...(canExpedite ? (['SEND_NEXT'] as const) : []), 'TAKE_OUT'];

        return {
          enrollmentId: row.enrollmentId,
          revision: row.revision,
          versionId: row.versionId,
          versionNumber: row.versionNumber,
          draining: row.draining,
          enteredAt: row.enteredAt.toISOString(),
          subscriber: {
            id: row.subscriberId,
            name: row.subscriberName,
            email: row.subscriberEmail,
            subscribedAt: row.subscribedAt.toISOString(),
          },
          currentStep: {
            stepId: row.currentStepId,
            type: currentStepObj?.type ?? null,
          },
          nextEmail,
          nextStep,
          timeZone,
          timeZoneSource,
          opened,
          delivered,
          status,
          waitingReason,
          waitingMessage: waitingReason ? WAITING_MESSAGES[waitingReason] : null,
          hold,
          allowedActions,
        };
      },
    );
  }
}
