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
  completedAt: Date | null;
  metadata: Prisma.JsonValue;
};

type DeliveryRow = {
  enrollmentId: string;
  stepId: string;
  emailRevisionId: string | null;
  state: string;
  nextAttemptAt: Date;
  claimedAt: Date | null;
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
  check_comes_first: 'A check comes before the next email.',
  tag_comes_first: 'A tag step comes before the next email.',
  email_due: 'The next email is due and queued to send.',
  email_sending: 'The next email is being sent now.',
  email_retrying: 'The next email is waiting to retry after a temporary delivery error.',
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
              d.claimed_at AS "claimedAt",
              d.attempts,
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
          const currentDelivery = next.alreadyDue
            ? deliveriesByEnrollment.get(row.enrollmentId)?.find((d) => d.stepId === next.email.id)
            : undefined;
          if (currentDelivery?.emailRevisionId) {
            pinnedRevisionIds.add(currentDelivery.emailRevisionId);
          } else {
            overrideKeys.push({
              versionId: row.versionId,
              stepId: next.email.id,
              fallbackRevisionId: next.email.emailRevisionId,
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

        const next = graph ? inspectNextStep(graph, row.currentStepId) : { kind: 'end' as const, waits: [], step: null };
        const waitTiming = computeWaitChainDueAt({
          waits: next.waits,
          firstWaitExecution: currentStepExec,
          lastCompletedAt,
          enteredAt: row.enteredAt,
          publicationTimezone: snapshot.timezone,
        });

        const timeZone = waitTiming?.timeZone ?? defaultZone.timeZone;
        const timeZoneSource = waitTiming?.timeZoneSource ?? defaultZone.source;

        const currentDelivery =
          next.kind === 'email' && next.alreadyDue
            ? deliveries.find((d) => d.stepId === next.email.id) ?? null
            : null;

        let nextEmail: { stepId: string; emailRevisionId: string | null; subject: string; dueAt: string } | null = null;
        let nextStep: { type: 'EMAIL' | 'CHECK' | 'ADD_TAG' | 'END' | null; stepId: string | null; dueAt: string | null };

        if (next.kind === 'email') {
          const emailRevisionId =
            currentDelivery?.emailRevisionId ??
            snapshot.overrides.get(`${row.versionId}:${next.email.id}`) ??
            next.email.emailRevisionId;
          const dueAtDate = next.alreadyDue
            ? currentDelivery?.state === 'SENDING'
              ? (currentDelivery.claimedAt ?? currentStepExec?.dueAt ?? row.nextRunAt ?? row.enteredAt)
              : (currentDelivery?.nextAttemptAt ?? currentStepExec?.dueAt ?? row.nextRunAt ?? row.enteredAt)
            : waitTiming!.dueAt;
          const dueAt = dueAtDate.toISOString();
          nextEmail = {
            stepId: next.email.id,
            emailRevisionId,
            subject: (emailRevisionId && snapshot.subjects.get(emailRevisionId)) || '',
            dueAt,
          };
          nextStep = { type: 'EMAIL', stepId: next.email.id, dueAt };
        } else if (next.kind === 'check') {
          const dueAt = (waitTiming?.dueAt ?? row.nextRunAt)?.toISOString() ?? null;
          nextStep = { type: 'CHECK', stepId: next.step.id, dueAt };
        } else if (next.kind === 'tag') {
          const dueAt = (waitTiming?.dueAt ?? row.nextRunAt)?.toISOString() ?? null;
          nextStep = { type: 'ADD_TAG', stepId: next.step.id, dueAt };
        } else {
          const dueAt = (waitTiming?.dueAt ?? row.nextRunAt)?.toISOString() ?? null;
          nextStep = { type: next.step ? 'END' : null, stepId: next.step?.id ?? null, dueAt };
        }

        const hold = row.holdReason
          ? {
              reason: row.holdReason,
              heldAt: row.heldAt?.toISOString() ?? null,
              ...describeAttentionReason(row.holdReason),
            }
          : null;

        let status: ReaderStatus;
        let waitingReason: ReaderWaitingReason | null;
        if (hold) {
          status = 'HELD';
          waitingReason = null;
        } else if (next.kind === 'email' && next.alreadyDue) {
          if (currentDelivery?.state === 'SENDING') {
            status = 'SENDING';
            waitingReason = 'email_sending';
          } else if (currentDelivery && currentDelivery.attempts > 0) {
            status = 'DUE';
            waitingReason = 'email_retrying';
          } else {
            status = 'DUE';
            waitingReason = 'email_due';
          }
        } else if (next.kind === 'email') {
          status = 'WAITING';
          waitingReason = 'waiting_for_email';
        } else if (next.kind === 'check') {
          status = next.waits.length ? 'WAITING' : 'DUE';
          waitingReason = 'check_comes_first';
        } else if (next.kind === 'tag') {
          status = next.waits.length ? 'WAITING' : 'DUE';
          waitingReason = 'tag_comes_first';
        } else {
          status = next.waits.length ? 'WAITING' : 'DUE';
          waitingReason = 'finishing';
        }

        const allowedActions: ReaderAction[] = [
          ...(next.kind === 'email' && !next.alreadyDue && canSendNext ? (['SEND_NEXT'] as const) : []),
          'TAKE_OUT',
        ];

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
