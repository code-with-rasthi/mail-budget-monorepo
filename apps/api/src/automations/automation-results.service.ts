import { Inject, Injectable } from '@nestjs/common';
import { apiError } from '../common/errors.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { buildAutomationAttention, recentFailures } from './automation-attention.js';
import {
  countAllEmailsFinished,
  loadEmailTotals,
  loadNewsletterTotals,
  loadRunCounts,
  monthComparisonWindows,
  monthPeriodView,
  pickWeakestStep,
  sumTotals,
  totalsView,
} from './automation-metrics.js';
import { AUTOMATIONS_CLOCK } from './automations.service.js';
import { deriveWorkflowSchedule } from './workflow-schedule.js';
import type { WorkflowGraph } from './workflow.schemas.js';

type Tx = Prisma.TransactionClient;

const emailStepsOf = (graph: WorkflowGraph) => graph.steps.flatMap((step) => (step.type === 'EMAIL' ? [step] : []));

const unmeasuredTotals = (reason: 'draft' | 'never_activated') => ({
  accepted: null,
  delivered: null,
  opened: null,
  openEligibleDelivered: null,
  openRate: null,
  openRateUnavailableReason: reason,
  clicked: null,
  clickEligibleDelivered: null,
  clickRate: null,
  clickRateUnavailableReason: reason,
});

/** What an automation did so far, over all its versions. */
@Injectable()
export class AutomationResultsService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(AUTOMATIONS_CLOCK) private readonly now: () => Date,
  ) {}

  getResults(publicationId: string, automationId: string) {
    // One snapshot, so the totals and the emails agree.
    return this.prisma.$transaction((tx) => this.read(tx, publicationId, automationId), {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    });
  }

  private async read(tx: Tx, publicationId: string, automationId: string) {
    const own = { publicationId, automationId };
    const row = await tx.automation.findFirst({
      where: { id: automationId, publicationId, deletedAt: null },
      include: { liveVersion: { select: { graph: true } } },
    });
    if (!row) throw apiError(404, 'automation_not_found', 'Automation not found');
    const { timezone } = await tx.publication.findUniqueOrThrow({ where: { id: publicationId }, select: { timezone: true } });
    const months = monthComparisonWindows(this.now(), timezone);

    const draft = row.draftGraph as unknown as WorkflowGraph;
    // The emails as last published. A draft, or a copy that was never turned on, only has its own.
    const graph = row.liveVersion ? (row.liveVersion.graph as unknown as WorkflowGraph) : draft;
    const schedule = deriveWorkflowSchedule(graph, { publicationTimezone: timezone });
    const versions = await tx.automationVersion.findMany({ where: own, select: { id: true, graph: true } });
    const versionEmails = versions.map((version) => ({
      versionId: version.id,
      emails: deriveWorkflowSchedule(version.graph as unknown as WorkflowGraph).emails,
    }));

    const unmeasured = row.state === 'DRAFT' ? ('draft' as const) : null;
    const runs = (await loadRunCounts(tx, publicationId, { automationId, months }))(automationId);
    const sent = await loadEmailTotals(tx, publicationId, automationId);
    const allEmailsFinished = await countAllEmailsFinished(
      tx,
      publicationId,
      automationId,
      versionEmails.map(({ versionId, emails }) => ({ versionId, stepIds: emails.map((email) => email.stepId) })),
    );
    const anyRun = await tx.automationEnrollment.findFirst({ where: own, select: { id: true } });

    // The same time as the automation's own rate covers.
    const period = row.firstActivatedAt && { from: row.firstActivatedAt, to: months.current.to };
    const newsletters = period
      ? totalsView(await loadNewsletterTotals(tx, publicationId, period))
      : unmeasuredTotals(unmeasured ?? 'never_activated');

    const editable = new Set(emailStepsOf(draft).map((step) => step.id));
    const configured = new Map(emailStepsOf(graph).map((step) => [step.id, step.emailRevisionId]));
    const scheduled = new Map(schedule.emails.map((email) => [email.stepId, email]));
    // As they are scheduled, then those of a draft that aren't connected, then removed ones as they were first sent.
    const removed = sent
      .filter(({ stepId }) => !configured.has(stepId))
      .toSorted((a, b) => a.firstAcceptedAt.getTime() - b.firstAcceptedAt.getTime());
    const stepIds = new Set([...scheduled.keys(), ...configured.keys(), ...removed.map(({ stepId }) => stepId)]);

    const revisions = new Map(
      (
        await tx.automationEmailRevision.findMany({
          where: { ...own, id: { in: [...configured.values(), ...sent.map((s) => s.emailRevisionId)].filter((id) => id !== null) } },
          select: { id: true, revision: true, subject: true, preheader: true },
        })
      ).map((revision) => [revision.id, revision]),
    );

    const steps = [...stepIds].map((stepId) => {
      const isRemoved = !configured.has(stepId);
      const sentRevisions = sent
        .flatMap((totals) => {
          const revision = totals.stepId === stepId && revisions.get(totals.emailRevisionId ?? '');
          return revision ? [{ revision, totals }] : [];
        })
        .toSorted((a, b) => a.revision.revision - b.revision.revision);
      const shown = isRemoved ? sentRevisions.at(-1)?.revision : revisions.get(configured.get(stepId) ?? '');
      const plan = scheduled.get(stepId);
      return {
        stepId,
        ordinal: plan?.ordinal ?? null,
        removed: isRemoved,
        editable: !isRemoved && editable.has(stepId),
        emailRevisionId: shown?.id ?? null,
        emailRevision: shown?.revision ?? null,
        subject: shown?.subject ?? '',
        preheader: shown?.preheader ?? '',
        offset: plan
          ? {
              days: plan.offsetDays,
              hours: plan.offsetHours,
              hasCalendarRules: plan.hasCalendarRules,
              ambiguous: plan.ambiguousOffset,
              conditional: plan.conditional,
            }
          : null,
        totals: sumTotals(sent.filter((totals) => totals.stepId === stepId)),
        revisions: sentRevisions.map(({ revision, totals }) => ({
          emailRevisionId: revision.id,
          emailRevision: revision.revision,
          subject: revision.subject,
          ...totalsView(totals),
        })),
      };
    });

    const { weakestStep, reason } = pickWeakestStep(steps);
    const recentlyFailed = await recentFailures(tx, publicationId, [automationId], this.now());
    const { attentionReason, attention } = buildAutomationAttention({ ...row, holds: runs.holds, failures: recentlyFailed(automationId) });
    const measured = <T>(value: T) => (unmeasured ? null : value);
    return {
      automationId: row.id,
      name: row.name,
      state: row.state,
      revision: row.revision,
      firstActivatedAt: row.firstActivatedAt?.toISOString() ?? null,
      lastActivatedAt: row.lastActivatedAt?.toISOString() ?? null,
      activityState: unmeasured ?? (anyRun ? ('has_activity' as const) : ('empty' as const)),
      health: unmeasured ?? (attentionReason ? ('needs_attention' as const) : ('healthy' as const)),
      attentionReason,
      attention,
      offReason: row.offReason,
      drainMode: row.drainMode,
      draining: measured(runs.drainingCount > 0),
      drainingCount: measured(runs.drainingCount),
      // In any version, so it says when "completed" can be more than "all emails finished".
      hasConditionalPaths: [schedule, ...versionEmails].some(({ emails }) => emails.some((email) => email.conditional)),
      summary: {
        insideNow: measured(runs.inside),
        completed: measured(runs.completed),
        completedThisMonth: measured(runs.completedThisMonth),
        completedPreviousMonth: measured(runs.completedPreviousMonth),
        completedMonthDelta: measured(runs.completedThisMonth - runs.completedPreviousMonth),
        allEmailsFinished: measured(allEmailsFinished),
        held: measured(runs.held),
        failed: measured(runs.failed),
        failures: measured(runs.failures),
        ...(unmeasured ? unmeasuredTotals(unmeasured) : totalsView(sumTotals(sent))),
        newsletterBenchmark: {
          openRate: newsletters.openRate,
          openRateUnavailableReason: newsletters.openRateUnavailableReason,
          clickRate: newsletters.clickRate,
          clickRateUnavailableReason: newsletters.clickRateUnavailableReason,
          period: period && { from: period.from.toISOString(), to: period.to.toISOString() },
        },
        monthPeriod: monthPeriodView(months),
        unavailableReason: unmeasured,
      },
      weakestStep,
      weakestStepUnavailableReason: unmeasured ?? reason,
      emails: steps.map(({ totals, revisions: sentRevisions, ...step }) => ({
        ...step,
        ...(unmeasured ? unmeasuredTotals(unmeasured) : totalsView(totals)),
        revisions: sentRevisions,
      })),
    };
  }
}
