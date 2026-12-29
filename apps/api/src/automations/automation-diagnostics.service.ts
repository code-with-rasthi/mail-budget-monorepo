import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Interval } from '@nestjs/schedule';
import type { Env } from '../config/env.js';
import { receivesEmailEvents } from '../email/email.config.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { isFormConfirmationReady } from './automation-form-trigger.js';
import { DISPATCH_DISABLED } from './automation-runs.js';
import { AUTOMATIONS_CLOCK } from './automations.service.js';

const EVERY_MS = 5 * 60_000;
const SUPPRESSION_EXIT_REASONS = [
  'unsubscribed',
  'bounced',
  'complained',
  'suppressed',
  'consent_changed',
  'do_not_send',
] as const;
const SUPPRESSION_SKIP_REASONS = ['subscriber_not_active', 'consent_changed', 'do_not_send'] as const;

export interface AutomationDiagnosticsSnapshot {
  measuredAt: string;
  switches: {
    admissionEnabled: boolean;
    dispatchEnabled: boolean;
    formConfirmationEnabled: boolean;
  };
  oldestDueAgeSeconds: {
    overall: number | null;
    signals: number | null;
    enrollments: number | null;
    deliveries: number | null;
    batches: number | null;
  };
  queueDepth: {
    total: number;
    pendingSignals: number;
    dueSignals: number;
    pendingBatchMembers: number;
    dueEnrollments: number;
    queuedDeliveries: number;
    sendingDeliveries: number;
    pendingEngagements: number;
    pendingFormEvents: number;
    queuedFormProofs: number;
  };
  unknownSends: {
    deliveries: number;
    failedRuns: number;
  };
  suppressedSends: {
    canceledDeliveries: number;
    exitedRuns: number;
    skippedSignals: number;
    skippedBatchMembers: number;
    bouncedDeliveries: number;
    complainedDeliveries: number;
  };
  eventMatchingLag: {
    eventsConfigured: boolean;
    queueEmptyAgeSeconds: number | null;
    unmatchedEventCount: number;
    oldestUnmatchedAgeSeconds: number | null;
    pendingEngagementCount: number;
    oldestPendingEngagementAgeSeconds: number | null;
  };
  batchFailures: {
    batchesWithFailures: number;
    failedMembers: number;
    failedSignals: number;
    failedRuns: number;
    failedFormProofs: number;
    failedRunsByReason: Record<string, number>;
  };
  holds: {
    total: number;
    byReason: Record<string, number>;
    oldestHeldAgeSeconds: number | null;
    oldestNonDispatchHeldAgeSeconds: number | null;
  };
}

function ageSeconds(now: Date, since: Date | null): number | null {
  if (!since) return null;
  return Math.max(0, Math.floor((now.getTime() - since.getTime()) / 1000));
}

function maxNullable(values: (number | null)[]): number | null {
  let best: number | null = null;
  for (const v of values) {
    if (v !== null && (best === null || v > best)) best = v;
  }
  return best;
}

/**
 * What an operator watches before and after turning automations on, over all publications, as one line of
 * JSON in the log every five minutes. Only numbers and reason codes: no readers, publications or
 * test emails. The numbers of finished work (unknown, suppressed and failed) are totals so far.
 */
@Injectable()
export class AutomationDiagnosticsService implements OnModuleDestroy {
  private readonly logger = new Logger(AutomationDiagnosticsService.name);
  private running: Promise<void> | null = null;
  private stopping = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    @Inject(AUTOMATIONS_CLOCK) private readonly clock: () => Date,
  ) {}

  @Interval(EVERY_MS)
  async tick() {
    if (this.running || this.stopping || this.config.get('NODE_ENV', { infer: true }) === 'test') return;
    this.running = this.logSnapshot().then(() => undefined).catch((err) => {
      this.logger.warn(`Automation diagnostics failed: ${err instanceof Error ? err.name : 'Error'}`);
    });
    await this.running;
    this.running = null;
  }

  async onModuleDestroy() {
    this.stopping = true;
    await this.running;
  }

  async logSnapshot(now = this.clock()): Promise<AutomationDiagnosticsSnapshot> {
    const snap = await this.snapshot(now);
    this.logger.log(JSON.stringify({ event: 'automations.diagnostics', ...snap }));
    return snap;
  }

  /** One transaction, so it is one moment and takes one connection. */
  async snapshot(now = this.clock()): Promise<AutomationDiagnosticsSnapshot> {
    const [
      [signals],
      [batches],
      [enrollmentsDue],
      [deliveries],
      [suppressed],
      [events],
      [forms],
      holdRows,
      failedRunRows,
    ] = await this.prisma.$transaction([
      this.prisma.$queryRaw<
        {
          pending: number;
          due: number;
          oldestDue: Date | null;
          failed: number;
          suppressedSkipped: number;
        }[]
      >`
        SELECT
          count(*) FILTER (WHERE status = 'PENDING'::"AutomationSignalStatus")::int AS pending,
          count(*) FILTER (WHERE status = 'PENDING'::"AutomationSignalStatus" AND available_at <= ${now})::int AS due,
          min(available_at) FILTER (WHERE status = 'PENDING'::"AutomationSignalStatus" AND available_at <= ${now}) AS "oldestDue",
          count(*) FILTER (WHERE status = 'FAILED'::"AutomationSignalStatus")::int AS failed,
          count(*) FILTER (
            WHERE status = 'SKIPPED'::"AutomationSignalStatus"
              AND skip_reason = ANY(${[...SUPPRESSION_SKIP_REASONS]}::text[])
          )::int AS "suppressedSkipped"
        FROM automation_signals
      `,
      this.prisma.$queryRaw<
        {
          pendingMembers: number;
          oldestDueBatch: Date | null;
          batchesWithFailures: number;
          failedMembers: number;
          suppressedSkippedMembers: number;
        }[]
      >`
        SELECT
          (
            SELECT count(*)::int
            FROM automation_batch_members m
            JOIN automation_batches b ON b.publication_id = m.publication_id AND b.id = m.batch_id
            WHERE m.status = 'PENDING'::"AutomationBatchMemberStatus"
              AND b.status IN ('PENDING'::"AutomationBatchStatus", 'PROCESSING'::"AutomationBatchStatus")
          ) AS "pendingMembers",
          (
            SELECT min(COALESCE(m.next_attempt_at, b.created_at))
            FROM automation_batch_members m
            JOIN automation_batches b ON b.publication_id = m.publication_id AND b.id = m.batch_id
            WHERE m.status = 'PENDING'::"AutomationBatchMemberStatus"
              AND b.status IN ('PENDING'::"AutomationBatchStatus", 'PROCESSING'::"AutomationBatchStatus")
              AND (m.next_attempt_at IS NULL OR m.next_attempt_at <= ${now})
          ) AS "oldestDueBatch",
          (
            SELECT count(*)::int
            FROM automation_batches
            WHERE status = 'FAILED'::"AutomationBatchStatus" OR failure_summary IS NOT NULL
          ) AS "batchesWithFailures",
          (
            SELECT count(*)::int
            FROM automation_batch_members
            WHERE status = 'FAILED'::"AutomationBatchMemberStatus"
          ) AS "failedMembers",
          (
            SELECT count(*)::int
            FROM automation_batch_members
            WHERE status = 'SKIPPED'::"AutomationBatchMemberStatus"
              AND skip_reason = ANY(${[...SUPPRESSION_SKIP_REASONS]}::text[])
          ) AS "suppressedSkippedMembers"
      `,
      this.prisma.$queryRaw<
        {
          dueEnrollments: number;
          oldestDueEnrollment: Date | null;
        }[]
      >`
        SELECT
          count(*)::int AS "dueEnrollments",
          min(e.next_run_at) AS "oldestDueEnrollment"
        FROM automation_enrollments e
        JOIN automation_activation_generations g ON g.id = e.generation_id
        WHERE e.status = 'RUNNING'::"AutomationEnrollmentStatus"
          AND e.hold_reason IS NULL
          AND e.next_run_at IS NOT NULL
          AND e.next_run_at <= ${now}
          AND NOT g.canceled
          AND g.pending_cancel_until IS NULL
      `,
      this.prisma.$queryRaw<
        {
          queuedDeliveries: number;
          oldestDueDelivery: Date | null;
          sendingDeliveries: number;
          unknownDeliveries: number;
          bouncedDeliveries: number;
          complainedDeliveries: number;
        }[]
      >`
        SELECT
          count(*) FILTER (
            WHERE d.state = 'QUEUED'::"AutomationDeliveryState"
              AND e.status = 'RUNNING'::"AutomationEnrollmentStatus"
              AND NOT g.canceled
              AND g.pending_cancel_until IS NULL
          )::int AS "queuedDeliveries",
          min(d.next_attempt_at) FILTER (
            WHERE d.state = 'QUEUED'::"AutomationDeliveryState"
              AND e.status = 'RUNNING'::"AutomationEnrollmentStatus"
              AND e.hold_reason IS NULL
              AND NOT g.canceled
              AND g.pending_cancel_until IS NULL
              AND d.next_attempt_at <= ${now}
          ) AS "oldestDueDelivery",
          count(*) FILTER (WHERE d.state = 'SENDING'::"AutomationDeliveryState")::int AS "sendingDeliveries",
          count(*) FILTER (WHERE d.state = 'UNKNOWN'::"AutomationDeliveryState")::int AS "unknownDeliveries",
          count(*) FILTER (WHERE d.bounced_at IS NOT NULL)::int AS "bouncedDeliveries",
          count(*) FILTER (WHERE d.complained_at IS NOT NULL)::int AS "complainedDeliveries"
        FROM automation_deliveries d
        JOIN automation_enrollments e ON e.id = d.enrollment_id
        JOIN automation_activation_generations g ON g.id = e.generation_id
      `,
      this.prisma.$queryRaw<
        {
          exitedRuns: number;
          canceledDeliveries: number;
        }[]
      >`
        SELECT
          (
            SELECT count(*)::int
            FROM automation_enrollments
            WHERE status = 'EXITED'::"AutomationEnrollmentStatus"
              AND reason = ANY(${[...SUPPRESSION_EXIT_REASONS]}::text[])
          ) AS "exitedRuns",
          (
            SELECT count(*)::int
            FROM automation_deliveries d
            JOIN automation_enrollments e ON e.id = d.enrollment_id
            WHERE d.state = 'CANCELED'::"AutomationDeliveryState"
              AND e.status = 'EXITED'::"AutomationEnrollmentStatus"
              AND e.reason = ANY(${[...SUPPRESSION_EXIT_REASONS]}::text[])
          ) AS "canceledDeliveries"
      `,
      this.prisma.$queryRaw<
        {
          queueEmptyAt: Date | null;
          unmatchedEventCount: number;
          oldestUnmatchedAt: Date | null;
          pendingEngagementCount: number;
          oldestPendingEngagementAt: Date | null;
        }[]
      >`
        SELECT
          (SELECT empty_at FROM email_event_reading WHERE id = 1) AS "queueEmptyAt",
          (SELECT count(*)::int FROM automation_unmatched_events) AS "unmatchedEventCount",
          (SELECT min(received_at) FROM automation_unmatched_events) AS "oldestUnmatchedAt",
          (SELECT count(*)::int FROM automation_engagements WHERE next_attempt_at IS NOT NULL) AS "pendingEngagementCount",
          -- When it happened: an attempt that fails moves next_attempt_at.
          (SELECT min(last_occurred_at) FROM automation_engagements WHERE next_attempt_at IS NOT NULL) AS "oldestPendingEngagementAt"
      `,
      this.prisma.$queryRaw<
        {
          pendingFormEvents: number;
          queuedFormProofs: number;
          failedFormProofs: number;
        }[]
      >`
        SELECT
          (SELECT count(*)::int FROM automation_form_events WHERE status = 'PENDING'::"AutomationFormEventStatus") AS "pendingFormEvents",
          (
            SELECT count(*)::int
            FROM automation_form_proofs
            WHERE status IN ('QUEUED'::"AutomationFormProofStatus", 'SENDING'::"AutomationFormProofStatus")
          ) AS "queuedFormProofs",
          (SELECT count(*)::int FROM automation_form_proofs WHERE status = 'FAILED'::"AutomationFormProofStatus") AS "failedFormProofs"
      `,
      this.prisma.$queryRaw<{ reason: string; count: number; oldestHeldAt: Date | null }[]>`
        SELECT
          e.hold_reason AS reason,
          count(*)::int AS count,
          min(e.held_at) AS "oldestHeldAt"
        FROM automation_enrollments e
        JOIN automations a ON a.publication_id = e.publication_id AND a.id = e.automation_id AND a.deleted_at IS NULL
        JOIN automation_activation_generations g ON g.id = e.generation_id
        JOIN subscribers s ON s.id = e.subscriber_id
        WHERE e.status = 'RUNNING'::"AutomationEnrollmentStatus"
          AND e.hold_reason IS NOT NULL
          AND NOT g.canceled
          AND g.pending_cancel_until IS NULL
          AND s.status = 'ACTIVE'::"SubscriberStatus"
          AND s.automation_consent_epoch = e.consent_epoch
        GROUP BY e.hold_reason
        ORDER BY count DESC, e.hold_reason ASC
      `,
      this.prisma.$queryRaw<{ reason: string | null; count: number }[]>`
        SELECT reason, count(*)::int AS count
        FROM automation_enrollments
        WHERE status = 'FAILED'::"AutomationEnrollmentStatus"
        GROUP BY reason
        ORDER BY count DESC, reason ASC
      `,
    ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });

    const signalsAge = ageSeconds(now, signals?.oldestDue ?? null);
    const enrollmentsAge = ageSeconds(now, enrollmentsDue?.oldestDueEnrollment ?? null);
    const deliveriesAge = ageSeconds(now, deliveries?.oldestDueDelivery ?? null);
    const batchesAge = ageSeconds(now, batches?.oldestDueBatch ?? null);

    const holdsByReason: Record<string, number> = {};
    let totalHolds = 0;
    let oldestHeldAt: Date | null = null;
    let oldestNonDispatchHeldAt: Date | null = null;
    for (const row of holdRows) {
      holdsByReason[row.reason] = row.count;
      totalHolds += row.count;
      if (row.oldestHeldAt && (!oldestHeldAt || row.oldestHeldAt < oldestHeldAt)) {
        oldestHeldAt = row.oldestHeldAt;
      }
      if (
        row.reason !== DISPATCH_DISABLED &&
        row.oldestHeldAt &&
        (!oldestNonDispatchHeldAt || row.oldestHeldAt < oldestNonDispatchHeldAt)
      ) {
        oldestNonDispatchHeldAt = row.oldestHeldAt;
      }
    }

    const failedRunsByReason: Record<string, number> = {};
    let failedRuns = 0;
    let failedRunsSendUnknown = 0;
    for (const row of failedRunRows) {
      const code = row.reason ?? 'execution_error';
      failedRunsByReason[code] = (failedRunsByReason[code] ?? 0) + row.count;
      failedRuns += row.count;
      if (code === 'send_unknown') failedRunsSendUnknown += row.count;
    }

    const pendingSignals = signals?.pending ?? 0;
    const dueSignals = signals?.due ?? 0;
    const pendingBatchMembers = batches?.pendingMembers ?? 0;
    const dueEnrollments = enrollmentsDue?.dueEnrollments ?? 0;
    const queuedDeliveries = deliveries?.queuedDeliveries ?? 0;
    const sendingDeliveries = deliveries?.sendingDeliveries ?? 0;

    return {
      measuredAt: now.toISOString(),
      switches: {
        admissionEnabled: this.config.get('AUTOMATIONS_ADMISSION_ENABLED', { infer: true }),
        dispatchEnabled: this.config.get('AUTOMATIONS_DISPATCH_ENABLED', { infer: true }),
        formConfirmationEnabled: isFormConfirmationReady(this.config),
      },
      oldestDueAgeSeconds: {
        overall: maxNullable([signalsAge, enrollmentsAge, deliveriesAge, batchesAge]),
        signals: signalsAge,
        enrollments: enrollmentsAge,
        deliveries: deliveriesAge,
        batches: batchesAge,
      },
      queueDepth: {
        total: pendingSignals + pendingBatchMembers + dueEnrollments + queuedDeliveries + sendingDeliveries,
        pendingSignals,
        dueSignals,
        pendingBatchMembers,
        dueEnrollments,
        queuedDeliveries,
        sendingDeliveries,
        pendingEngagements: events?.pendingEngagementCount ?? 0,
        pendingFormEvents: forms?.pendingFormEvents ?? 0,
        queuedFormProofs: forms?.queuedFormProofs ?? 0,
      },
      unknownSends: {
        deliveries: deliveries?.unknownDeliveries ?? 0,
        failedRuns: failedRunsSendUnknown,
      },
      suppressedSends: {
        canceledDeliveries: suppressed?.canceledDeliveries ?? 0,
        exitedRuns: suppressed?.exitedRuns ?? 0,
        skippedSignals: signals?.suppressedSkipped ?? 0,
        skippedBatchMembers: batches?.suppressedSkippedMembers ?? 0,
        bouncedDeliveries: deliveries?.bouncedDeliveries ?? 0,
        complainedDeliveries: deliveries?.complainedDeliveries ?? 0,
      },
      eventMatchingLag: {
        eventsConfigured: receivesEmailEvents(this.config),
        queueEmptyAgeSeconds: ageSeconds(now, events?.queueEmptyAt ?? null),
        unmatchedEventCount: events?.unmatchedEventCount ?? 0,
        oldestUnmatchedAgeSeconds: ageSeconds(now, events?.oldestUnmatchedAt ?? null),
        pendingEngagementCount: events?.pendingEngagementCount ?? 0,
        oldestPendingEngagementAgeSeconds: ageSeconds(now, events?.oldestPendingEngagementAt ?? null),
      },
      batchFailures: {
        batchesWithFailures: batches?.batchesWithFailures ?? 0,
        failedMembers: batches?.failedMembers ?? 0,
        failedSignals: signals?.failed ?? 0,
        failedRuns,
        failedFormProofs: forms?.failedFormProofs ?? 0,
        failedRunsByReason,
      },
      holds: {
        total: totalHolds,
        byReason: holdsByReason,
        oldestHeldAgeSeconds: ageSeconds(now, oldestHeldAt),
        oldestNonDispatchHeldAgeSeconds: ageSeconds(now, oldestNonDispatchHeldAt),
      },
    };
  }
}
