import { Inject, Injectable } from '@nestjs/common';
import { apiError } from '../common/errors.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  addDeliveryTotals,
  attentionOffReason,
  computeRateMetric,
  emptyDeliveryTotals,
  loadAllEmailsFinishedCount,
  loadAutomationPerEmailStats,
  loadNewsletterBenchmark,
  loadRunCounts,
  monthComparisonWindows,
  pickWeakestStep,
  reachableEmailStepIds,
  type ComparableStep,
  type DeliveryTotals,
  type StepRevisionStats,
} from './automation-metrics.js';
import { AUTOMATIONS_CLOCK } from './automations.service.js';
import { deriveWorkflowSchedule } from './workflow-schedule.js';
import type { WorkflowGraph, WorkflowStep } from './workflow.schemas.js';

const DRAFT_REASON = 'draft' as const;
const NEVER_ACTIVATED_REASON = 'never_activated' as const;

type EmailStep = Extract<WorkflowStep, { type: 'EMAIL' }>;

const emailStepsOf = (graph: WorkflowGraph) =>
  graph.steps.filter((step): step is EmailStep => step.type === 'EMAIL');

@Injectable()
export class AutomationResultsService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(AUTOMATIONS_CLOCK) private readonly now: () => Date,
  ) {}

  async getResults(publicationId: string, automationId: string) {
    const asOf = this.now();

    return this.prisma.$transaction(
      async (tx) => {
        const automation = await tx.automation.findFirst({
          where: { id: automationId, publicationId, deletedAt: null },
          select: {
            id: true,
            name: true,
            state: true,
            revision: true,
            draftGraph: true,
            liveVersionId: true,
            liveVersion: { select: { id: true, number: true, graph: true } },
            firstActivatedAt: true,
            lastActivatedAt: true,
            offReason: true,
            drainMode: true,
          },
        });
        if (!automation) throw apiError(404, 'automation_not_found', 'Automation not found');
        const publication = await tx.publication.findUniqueOrThrow({
          where: { id: publicationId },
          select: { timezone: true },
        });

        const windows = monthComparisonWindows(asOf, publication.timezone);
        const monthPeriod = {
          timeZone: windows.timeZone,
          from: windows.currentStart.toISOString(),
          to: windows.currentEnd.toISOString(),
          previousFrom: windows.previousStart.toISOString(),
          previousTo: windows.previousEnd.toISOString(),
        };

        const draftGraph = automation.draftGraph as unknown as WorkflowGraph;
        const liveGraph = automation.liveVersion
          ? (automation.liveVersion.graph as unknown as WorkflowGraph)
          : null;
        const referenceGraph = liveGraph ?? draftGraph;
        const schedule = deriveWorkflowSchedule(referenceGraph, {
          publicationTimezone: publication.timezone,
        });
        const draftEmailIds = new Set(emailStepsOf(draftGraph).map((step) => step.id));
        const referenceEmailById = new Map(emailStepsOf(referenceGraph).map((step) => [step.id, step]));

        if (automation.state === 'DRAFT') {
          const revIds = emailStepsOf(draftGraph).flatMap((step) => step.emailRevisionId ?? []);
          const revisions = revIds.length
            ? await tx.automationEmailRevision.findMany({
                where: { publicationId, automationId, id: { in: revIds } },
                select: { id: true, stepId: true, revision: true, subject: true, preheader: true },
              })
            : [];
          const revById = new Map(revisions.map((r) => [r.id, r]));
          const scheduledIds = new Set(schedule.emails.map((e) => e.stepId));
          const orderedDraftSteps = [
            ...schedule.emails.map((item) => ({
              stepId: item.stepId,
              ordinal: item.ordinal,
              offset: {
                days: item.offsetDays,
                hours: item.offsetHours,
                hasCalendarRules: item.hasCalendarRules,
                ambiguous: item.ambiguousOffset,
                conditional: item.conditional,
              },
            })),
            ...emailStepsOf(draftGraph)
              .filter((s) => !scheduledIds.has(s.id))
              .map((s) => ({ stepId: s.id, ordinal: null, offset: null })),
          ];

          return {
            automationId: automation.id,
            name: automation.name,
            state: automation.state,
            revision: automation.revision,
            firstActivatedAt: null,
            lastActivatedAt: null,
            activityState: 'draft' as const,
            health: 'draft' as const,
            attentionReason: null,
            offReason: automation.offReason,
            drainMode: automation.drainMode,
            draining: null,
            drainingCount: null,
            hasConditionalPaths: schedule.emails.some((e) => e.conditional),
            summary: {
              insideNow: null,
              completed: null,
              completedThisMonth: null,
              completedPreviousMonth: null,
              completedMonthDelta: null,
              allEmailsFinished: null,
              held: null,
              failed: null,
              failures: null,
              accepted: null,
              delivered: null,
              opened: null,
              openedUnavailableReason: DRAFT_REASON,
              clicked: null,
              clickedUnavailableReason: DRAFT_REASON,
              newsletterBenchmark: {
                openRate: null,
                openRateUnavailableReason: DRAFT_REASON,
                clickRate: null,
                clickRateUnavailableReason: DRAFT_REASON,
                period: null,
              },
              monthPeriod,
              unavailableReason: DRAFT_REASON,
            },
            weakestStep: null,
            weakestStepUnavailableReason: DRAFT_REASON,
            emails: orderedDraftSteps.map((entry) => {
              const step = referenceEmailById.get(entry.stepId);
              const rev = step?.emailRevisionId ? revById.get(step.emailRevisionId) ?? null : null;
              return {
                stepId: entry.stepId,
                ordinal: entry.ordinal,
                removed: false,
                editable: true,
                emailRevisionId: rev?.id ?? null,
                emailRevision: rev?.revision ?? null,
                subject: rev?.subject ?? '',
                preheader: rev?.preheader ?? '',
                offset: entry.offset,
                accepted: null,
                delivered: null,
                opened: null,
                openEligibleDelivered: null,
                openRate: null,
                openRateUnavailableReason: DRAFT_REASON,
                clicked: null,
                clickEligibleDelivered: null,
                clickRate: null,
                clickRateUnavailableReason: DRAFT_REASON,
                revisions: [],
              };
            }),
          };
        }

        const runsLookup = await loadRunCounts(tx, publicationId, { automationId, monthWindow: windows });
        const perStepRevStats = await loadAutomationPerEmailStats(tx, publicationId, automationId, windows.currentEnd);
        const versions = await tx.automationVersion.findMany({
          where: { publicationId, automationId },
          select: { id: true, graph: true },
        });
        const anyEnrollment = await tx.automationEnrollment.findFirst({
          where: { publicationId, automationId },
          select: { id: true },
        });
        const newsletter = automation.firstActivatedAt
          ? await loadNewsletterBenchmark(tx, publicationId, {
              from: automation.firstActivatedAt,
              to: windows.currentEnd,
            })
          : null;

        const runCount = runsLookup(automationId);
        const versionEmailSets = versions.map((v) => {
          const stepIds = reachableEmailStepIds(v.graph as unknown as WorkflowGraph);
          return { versionId: v.id, stepIds, stepCount: stepIds.length };
        });
        const allEmailsFinished =
          runCount.completed > 0
            ? await loadAllEmailsFinishedCount(tx, publicationId, automationId, versionEmailSets)
            : 0;

        // Collect all emailRevisionIds we need metadata for (current steps + historically sent revisions).
        const neededRevisionIds = new Set<string>();
        for (const step of emailStepsOf(referenceGraph)) {
          if (step.emailRevisionId) neededRevisionIds.add(step.emailRevisionId);
        }
        for (const row of perStepRevStats) {
          if (row.emailRevisionId) neededRevisionIds.add(row.emailRevisionId);
        }
        const revisionRows = neededRevisionIds.size
          ? await tx.automationEmailRevision.findMany({
              where: { publicationId, automationId, id: { in: [...neededRevisionIds] } },
              select: { id: true, stepId: true, revision: true, subject: true, preheader: true },
            })
          : [];
        const revById = new Map(revisionRows.map((r) => [r.id, r]));

        const statsByStep = new Map<string, StepRevisionStats[]>();
        const automationTotals = emptyDeliveryTotals();
        for (const row of perStepRevStats) {
          addDeliveryTotals(automationTotals, row);
          const list = statsByStep.get(row.stepId) ?? [];
          list.push(row);
          statsByStep.set(row.stepId, list);
        }

        const scheduledIds = new Set(schedule.emails.map((e) => e.stepId));
        const currentStepEntries = [
          ...schedule.emails.map((item) => ({
            stepId: item.stepId,
            ordinal: item.ordinal,
            removed: false,
            offset: {
              days: item.offsetDays,
              hours: item.offsetHours,
              hasCalendarRules: item.hasCalendarRules,
              ambiguous: item.ambiguousOffset,
              conditional: item.conditional,
            },
          })),
          ...emailStepsOf(referenceGraph)
            .filter((s) => !scheduledIds.has(s.id))
            .map((s) => ({ stepId: s.id, ordinal: null as number | null, removed: false, offset: null })),
        ];
        const currentStepIdSet = new Set(currentStepEntries.map((e) => e.stepId));

        // Historical steps removed from the current graph still appear with their totals.
        const removedStepEntries = [...statsByStep.entries()]
          .filter(([stepId]) => !currentStepIdSet.has(stepId))
          .map(([stepId, rows]) => {
            const firstAcceptedAt = rows.reduce(
              (earliest, r) => (r.firstAcceptedAt < earliest ? r.firstAcceptedAt : earliest),
              rows[0].firstAcceptedAt,
            );
            return { stepId, firstAcceptedAt };
          })
          .toSorted((a, b) => a.firstAcceptedAt.getTime() - b.firstAcceptedAt.getTime() || a.stepId.localeCompare(b.stepId))
          .map(({ stepId }) => ({ stepId, ordinal: null as number | null, removed: true, offset: null }));

        const comparableSteps: ComparableStep[] = [];
        const emails = [...currentStepEntries, ...removedStepEntries].map((entry) => {
          const revStats = statsByStep.get(entry.stepId) ?? [];
          const totals: DeliveryTotals = emptyDeliveryTotals();
          for (const row of revStats) addDeliveryTotals(totals, row);

          const open = computeRateMetric({
            delivered: totals.delivered,
            eligible: totals.openEligible,
            hit: totals.opened,
            untracked: totals.openUntracked,
            incomplete: totals.openIncomplete,
          });
          const click = computeRateMetric({
            delivered: totals.delivered,
            eligible: totals.clickEligible,
            hit: totals.clicked,
            untracked: totals.clickUntracked,
            incomplete: totals.clickIncomplete,
          });

          const revisionBreakdown = revStats
            .filter((r): r is StepRevisionStats & { emailRevisionId: string } => r.emailRevisionId !== null)
            .map((r) => {
              const meta = revById.get(r.emailRevisionId);
              const revOpen = computeRateMetric({
                delivered: r.delivered,
                eligible: r.openEligible,
                hit: r.opened,
                untracked: r.openUntracked,
                incomplete: r.openIncomplete,
              });
              const revClick = computeRateMetric({
                delivered: r.delivered,
                eligible: r.clickEligible,
                hit: r.clicked,
                untracked: r.clickUntracked,
                incomplete: r.clickIncomplete,
              });
              return {
                emailRevisionId: r.emailRevisionId,
                emailRevision: meta?.revision ?? 0,
                subject: meta?.subject ?? '',
                accepted: r.accepted,
                delivered: r.delivered,
                opened: revOpen.count,
                openEligibleDelivered: revOpen.eligibleDelivered,
                openRate: revOpen.rate,
                openRateUnavailableReason: revOpen.unavailableReason,
                clicked: revClick.count,
                clickEligibleDelivered: revClick.eligibleDelivered,
                clickRate: revClick.rate,
                clickRateUnavailableReason: revClick.unavailableReason,
              };
            })
            .toSorted((a, b) => a.emailRevision - b.emailRevision || a.emailRevisionId.localeCompare(b.emailRevisionId));

          const refStep = referenceEmailById.get(entry.stepId);
          const currentRev = refStep?.emailRevisionId
            ? revById.get(refStep.emailRevisionId) ?? null
            : revisionBreakdown.length
              ? revById.get(revisionBreakdown[revisionBreakdown.length - 1].emailRevisionId) ?? null
              : null;

          const editable = !entry.removed && draftEmailIds.has(entry.stepId);
          const subject = currentRev?.subject ?? '';

          comparableSteps.push({
            stepId: entry.stepId,
            ordinal: entry.ordinal,
            subject,
            editable,
            openRate: open.rate,
            rawOpenRate: open.rawRate,
            openEligibleDelivered: open.eligibleDelivered,
          });

          return {
            stepId: entry.stepId,
            ordinal: entry.ordinal,
            removed: entry.removed,
            editable,
            emailRevisionId: currentRev?.id ?? null,
            emailRevision: currentRev?.revision ?? null,
            subject,
            preheader: currentRev?.preheader ?? '',
            offset: entry.offset,
            accepted: totals.accepted,
            delivered: totals.delivered,
            opened: open.count,
            openEligibleDelivered: open.eligibleDelivered,
            openRate: open.rate,
            openRateUnavailableReason: open.unavailableReason,
            clicked: click.count,
            clickEligibleDelivered: click.eligibleDelivered,
            clickRate: click.rate,
            clickRateUnavailableReason: click.unavailableReason,
            revisions: revisionBreakdown,
          };
        });

        const totalOpen = computeRateMetric({
          delivered: automationTotals.delivered,
          eligible: automationTotals.openEligible,
          hit: automationTotals.opened,
          untracked: automationTotals.openUntracked,
          incomplete: automationTotals.openIncomplete,
        });
        const totalClick = computeRateMetric({
          delivered: automationTotals.delivered,
          eligible: automationTotals.clickEligible,
          hit: automationTotals.clicked,
          untracked: automationTotals.clickUntracked,
          incomplete: automationTotals.clickIncomplete,
        });

        const { weakestStep, reason: weakestStepUnavailableReason } = pickWeakestStep(comparableSteps);
        const attentionReason = attentionOffReason(automation.offReason) ?? runCount.holdReason;
        const hasActivity =
          anyEnrollment !== null ||
          runCount.inside > 0 ||
          runCount.completed > 0 ||
          runCount.failed > 0 ||
          automationTotals.accepted > 0;

        return {
          automationId: automation.id,
          name: automation.name,
          state: automation.state,
          revision: automation.revision,
          firstActivatedAt: automation.firstActivatedAt?.toISOString() ?? null,
          lastActivatedAt: automation.lastActivatedAt?.toISOString() ?? null,
          activityState: hasActivity ? ('has_activity' as const) : ('empty' as const),
          health: attentionReason !== null ? ('needs_attention' as const) : ('healthy' as const),
          attentionReason,
          offReason: automation.offReason,
          drainMode: automation.drainMode,
          draining: runCount.drainingCount > 0,
          drainingCount: runCount.drainingCount,
          hasConditionalPaths:
            schedule.emails.some((e) => e.conditional) || allEmailsFinished !== runCount.completed,
          summary: {
            insideNow: runCount.inside,
            completed: runCount.completed,
            completedThisMonth: runCount.completedThisMonth,
            completedPreviousMonth: runCount.completedPreviousMonth,
            completedMonthDelta: runCount.completedThisMonth - runCount.completedPreviousMonth,
            allEmailsFinished,
            held: runCount.held,
            failed: runCount.failed,
            failures: runCount.failures,
            accepted: automationTotals.accepted,
            delivered: automationTotals.delivered,
            opened: totalOpen.rate,
            openedUnavailableReason: totalOpen.unavailableReason,
            clicked: totalClick.rate,
            clickedUnavailableReason: totalClick.unavailableReason,
            newsletterBenchmark:
              newsletter && automation.firstActivatedAt
                ? {
                    openRate: newsletter.open.rate,
                    openRateUnavailableReason: newsletter.open.unavailableReason,
                    clickRate: newsletter.click.rate,
                    clickRateUnavailableReason: newsletter.click.unavailableReason,
                    period: {
                      from: automation.firstActivatedAt.toISOString(),
                      to: windows.currentEnd.toISOString(),
                    },
                  }
                : {
                    openRate: null,
                    openRateUnavailableReason: NEVER_ACTIVATED_REASON,
                    clickRate: null,
                    clickRateUnavailableReason: NEVER_ACTIVATED_REASON,
                    period: null,
                  },
            monthPeriod,
            unavailableReason: null,
          },
          weakestStep,
          weakestStepUnavailableReason,
          emails,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }
}
