import { Inject, Injectable } from '@nestjs/common';
import type { Membership } from '../access/access.decorators.js';
import { apiError } from '../common/errors.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { estimatedMonthlySignups, lookbackStart } from './automation-audience.js';
import { activeSignupAutomations, audienceSnapshot, CONFIRMATION_MINUTES, stale } from './automation-confirmations.js';
import type { PreflightInput } from './automation-drafts.schemas.js';
import { AutomationDraftsService, requireRevision } from './automation-drafts.service.js';
import { AutomationEmailChecksService } from './automation-email-checks.service.js';
import type { Provenance } from './automation-email-sources.service.js';
import { checksWelcomeConflict, previewLiveChanges, requirePublishState } from './automation-live-changes.js';
import { AutomationReadinessService, renderInputs } from './automation-readiness.service.js';
import { AUTOMATIONS_CLOCK } from './automations.service.js';
import type { StepLink } from './workflow-links.service.js';
import { deriveWorkflowSchedule } from './workflow-schedule.js';
import { validatePublishWorkflow, workflowIssue, type WorkflowIssue } from './workflow-validation.js';
import type { WorkflowGraph } from './workflow.schemas.js';

const MINUTE_MS = 60_000;
const MAX_CONFIRM_ATTEMPTS = 3;

function isSerializationFailure(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: unknown }).code;
  if (code === 'P2034' || code === '40001') return true;
  const cause = (err as { cause?: unknown }).cause;
  return cause ? isSerializationFailure(cause) : false;
}

/**
 * Email steps that a reader who isn't known to pay can reach. Someone is known to pay when
 * paying started the automation, or right after a check for it; after a wait it may have ended.
 */
export function stepsForFreeReaders(graph: WorkflowGraph, startsPaid = graph.trigger.type === 'STARTS_PAYING'): Set<string> {
  const byId = new Map(graph.steps.map((step) => [step.id, step]));
  const found = new Set<string>();
  const seen = new Set<string>();
  const todo: [string | null, boolean][] = [[graph.first, startsPaid]];
  while (todo.length) {
    const [id, paid] = todo.pop()!;
    const step = id && byId.get(id);
    if (!step || seen.has(`${id} ${paid}`)) continue;
    seen.add(`${id} ${paid}`);
    if (step.type === 'CHECK') {
      const isPaid = step.rule.type === 'PAID';
      todo.push([step.yes, paid || isPaid], [step.no, paid && !isPaid]);
    } else if (step.type !== 'END') {
      if (step.type === 'EMAIL' && !paid) found.add(step.id);
      todo.push([step.next, paid && step.type !== 'WAIT']);
    }
  }
  return found;
}

export function paidContentWarnings(
  graph: WorkflowGraph,
  emails: { stepId: string; source: Prisma.JsonValue }[],
  startsPaid?: boolean,
): WorkflowIssue[] {
  const forFree = stepsForFreeReaders(graph, startsPaid);
  return emails
    .filter(({ stepId, source }) => {
      const { variant, paidPost } = (source ?? {}) as Partial<Provenance>;
      return variant === 'FULL' && paidPost && forFree.has(stepId);
    })
    .map(({ stepId }) =>
      workflowIssue('paid_content_for_free_readers', 'This email was copied from a paid post and can reach readers who don’t pay', stepId),
    );
}

/**
 * Checks everything an automation needs before it can be turned on, and what turning it on
 * would do. It changes nothing but its own confirmations and sends nothing.
 */
@Injectable()
export class AutomationPreflightService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly drafts: AutomationDraftsService,
    private readonly emails: AutomationEmailChecksService,
    private readonly readiness: AutomationReadinessService,
    @Inject(AUTOMATIONS_CLOCK) private readonly now: () => Date,
  ) {}

  async preflight(m: Membership, automationId: string, input: PreflightInput) {
    const { publicationId } = m;
    const { row, graph, emails } = await this.drafts.forPreflight(publicationId, automationId, input.expectedRevision);
    requirePublishState(row.state, input.intent === 'PUBLISH_CHANGES');

    // The slow part, outside any transaction. Email revisions never change.
    const rendered = await renderInputs(this.prisma, publicationId);
    const content = await this.emails.check(graph, emails.map((email) => email.id), rendered);
    const warnings = paidContentWarnings(graph, emails);

    // Skip locked confirmations so cleanup never deletes one an activation is validating.
    await this.prisma.$executeRaw`
      DELETE FROM automation_confirmations
      WHERE id IN (
        SELECT id FROM automation_confirmations
        WHERE publication_id = ${publicationId}::uuid
          AND automation_id = ${automationId}::uuid
          AND expires_at <= ${this.now()}
        FOR UPDATE SKIP LOCKED
      )
    `;
    const { issues, ...result } = await this.confirm(m, automationId, input, graph, content, rendered.digest);
    return { revision: row.revision, intent: input.intent, ready: issues.length === 0, issues, warnings, ...result };
  }

  /** All that can change, and the confirmation of exactly that, from one view of the database. */
  private async confirm(
    m: Membership,
    automationId: string,
    input: PreflightInput,
    graph: WorkflowGraph,
    content: { issues: WorkflowIssue[]; links: StepLink[] },
    renderDigest: string,
  ) {
    for (let attempt = 0; attempt < MAX_CONFIRM_ATTEMPTS; attempt += 1) {
      try {
        return await this.confirmOnce(m, automationId, input, graph, content, renderDigest);
      } catch (err) {
        if (!isSerializationFailure(err)) throw err;
      }
    }
    throw stale('This automation changed during the check. Check it again.');
  }

  private confirmOnce(
    m: Membership,
    automationId: string,
    { expectedRevision, intent }: PreflightInput,
    graph: WorkflowGraph,
    content: { issues: WorkflowIssue[]; links: StepLink[] },
    renderDigest: string,
  ) {
    const { publicationId } = m;
    return this.prisma.$transaction(
      async (tx) => {
        const row = await tx.automation.findFirst({
          where: { id: automationId, publicationId, deletedAt: null },
          select: { revision: true, state: true, liveVersionId: true, liveVersion: { select: { graph: true } } },
        });
        if (!row) throw apiError(404, 'automation_not_found', 'Automation not found');
        requireRevision(row, expectedRevision, 'Load it again to check it.'); // changed during the checks
        const changes = intent === 'PUBLISH_CHANGES';
        requirePublishState(row.state, changes);

        if ((await renderInputs(tx, publicationId)).digest !== renderDigest)
          throw stale('Your publication’s name, logo or address changed during the check. Check the automation again.');
        const live = await this.readiness.check(tx, publicationId, graph, content.links);
        const issues = [...validatePublishWorkflow(graph).issues, ...live.issues, ...content.issues];
        const liveGraph = changes && row.liveVersion ? row.liveVersion.graph as unknown as WorkflowGraph : null;
        const changeScopes = liveGraph
          ? await previewLiveChanges(tx, { publicationId, automationId }, liveGraph, graph)
          : undefined;
        if (changes && !changeScopes?.NEW_ONLY.available)
          issues.push(workflowIssue('no_unpublished_changes', 'Save a change before publishing'));

        const checkedAt = this.now();
        const since = lookbackStart(checkedAt);
        const { welcomeEnabled, welcomeRevision, queued, recent } = await audienceSnapshot(
          tx, publicationId, graph, since, checkedAt,
          { queued: checksWelcomeConflict(liveGraph, graph), recent: !changes, automationId },
        );
        const signup = graph.trigger.type === 'SIGNUP';
        const otherSignup = signup ? await activeSignupAutomations(tx, publicationId, automationId) : null;
        const segmentId = graph.audience.type === 'SEGMENT' ? graph.audience.segmentId : null;
        const estimate = signup && (graph.audience.type === 'EVERYONE' || segmentId)
          ? await estimatedMonthlySignups(tx, publicationId, graph.audience.type === 'SEGMENT' ? graph.audience.segmentId : null, checkedAt)
          : { value: null, unavailableReason: signup ? ('audience_incomplete' as const) : ('not_a_signup_automation' as const) };

        const confirmation = !issues.length
          ? await tx.automationConfirmation.create({
              data: {
                publicationId, automationId, actorId: m.userId, intent, revision: expectedRevision,
                liveVersionId: row.liveVersionId,
                welcomeEnabled, welcomeRevision,
                queuedCount: queued?.count, queuedDigest: queued?.digest,
                otherSignupDigest: otherSignup?.digest ?? null,
                renderDigest,
                changeScopes,
                eligibleCount: recent?.eligible, alreadyWelcomedCount: recent?.alreadyWelcomed, eligibleDigest: recent?.digest,
                lookbackStart: since, checkedAt,
                expiresAt: new Date(checkedAt.getTime() + CONFIRMATION_MINUTES * MINUTE_MS),
              },
              select: { id: true, expiresAt: true },
            })
          : null;
        return {
          issues,
          emailCount: deriveWorkflowSchedule(graph).emailCount,
          linkChecks: live.linkChecks,
          ...(changeScopes && { changeScopes }),
          affectedReaders: {
            future: 0,
            last30Days: recent?.eligible ?? null,
            last30DaysNotWelcomed: recent && recent.eligible - recent.alreadyWelcomed,
          },
          estimatedMonthly: estimate.value,
          estimatedMonthlyUnavailableReason: estimate.unavailableReason,
          eligibleRecent: recent?.eligible ?? null,
          alreadyWelcomed: recent?.alreadyWelcomed ?? null,
          conflicts: {
            welcomeEmail:
              queued
                ? {
                    choices: ['REPLACE', 'BOTH'] as const,
                    queuedToCancel: queued.count,
                    sending: await tx.welcomeEmail.count({ where: { publicationId, status: 'SENDING' } }),
                  }
                : null,
            otherSignupAutomations: otherSignup?.items ?? [],
          },
          checkedAt: checkedAt.toISOString(),
          confirmationId: confirmation?.id ?? null,
          expiresAt: confirmation?.expiresAt.toISOString() ?? null,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15_000 },
    );
  }
}
