import { Inject, Injectable } from '@nestjs/common';
import type { Membership } from '../access/access.decorators.js';
import { hasPermission } from '../access/permissions.js';
import { apiError } from '../common/errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { disableLegacyWelcomeEmail } from '../publications/publications.service.js';
import { runCommand } from './automation-commands.js';
import { requireConfirmation, stale } from './automation-confirmations.js';
import type { ActivateAutomationInput } from './automation-drafts.schemas.js';
import { AUTOMATION_SELECT, AutomationDraftsService, requireRevision } from './automation-drafts.service.js';
import { linksFromDesign } from './automation-email-checks.service.js';
import { AutomationReadinessService } from './automation-readiness.service.js';
import { lockAutomationRegistryExclusive } from './automation-registry-lock.js';
import { AUTOMATIONS_CLOCK } from './automations.service.js';
import { validatePublishWorkflow, workflowIssue } from './workflow-validation.js';
import type { WorkflowGraph, WorkflowTrigger } from './workflow.schemas.js';

export function triggerResourceIdOf(trigger: WorkflowTrigger): string | null {
  switch (trigger.type) {
    case 'FORM_SUBMITTED':
      return trigger.formId;
    case 'SEGMENT_JOINED':
      return trigger.segmentId;
    case 'STARTS_PAYING':
    case 'STOPS_PAYING':
      return trigger.planId;
    case 'LINK_CLICKED':
      return trigger.sendId ?? trigger.postId ?? null;
    default:
      return null;
  }
}

/**
 * Turns a preflighted automation on atomically under the per-publication registry lock.
 * Publishes an immutable AutomationVersion, opens a monotonic activation generation,
 * resolves any legacy welcome conflict, and records the idempotent command result.
 * No external or rendering calls happen inside the transaction.
 */
@Injectable()
export class AutomationActivationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly drafts: AutomationDraftsService,
    private readonly readiness: AutomationReadinessService,
    @Inject(AUTOMATIONS_CLOCK) private readonly now: () => Date,
  ) {}

  activate(m: Membership, automationId: string, key: string | undefined, input: ActivateAutomationInput) {
    if (!hasPermission(m.role, 'posts.publish'))
      throw apiError(403, 'forbidden', 'Your role in this publication does not allow turning automations on');

    const { publicationId } = m;
    const request = {
      automationId: automationId.toLowerCase(),
      expectedRevision: input.expectedRevision,
      confirmationId: input.confirmationId,
      audience: input.audience,
      welcomePolicy: input.welcomePolicy ?? null,
    };

    return runCommand(this.prisma, m, { operation: 'ACTIVATE', key, request }, async (tx) => {
      if (input.audience !== 'FUTURE')
        throw apiError(422, 'audience_unavailable', 'Including signups from the last 30 days is not available yet');

      // Lock order: 1. per-publication registry (exclusive) -> 2. automation row (FOR UPDATE).
      await lockAutomationRegistryExclusive(tx, publicationId);
      await tx.$queryRaw`
        SELECT id FROM automations
        WHERE publication_id = ${publicationId}::uuid AND id = ${automationId}::uuid
        FOR UPDATE
      `;

      const row = await tx.automation.findFirst({
        where: { id: automationId, publicationId, deletedAt: null },
        select: { id: true, state: true, revision: true, draftGraph: true, firstActivatedAt: true },
      });
      if (!row) throw apiError(404, 'automation_not_found', 'Automation not found');
      requireRevision(row, input.expectedRevision, 'Load it again before turning it on.');
      if (row.state === 'ON') throw apiError(409, 'already_on', 'This automation is already on');

      const requestedPolicy = input.welcomePolicy ?? null;
      const now = this.now();
      const confirmation = await requireConfirmation(
        tx,
        m,
        row.id,
        {
          confirmationId: input.confirmationId,
          intent: 'ACTIVATE',
          audience: input.audience,
          welcomePolicy: requestedPolicy,
        },
        now,
      );

      const graph = row.draftGraph as unknown as WorkflowGraph;
      const hasWelcomeConflict = graph.trigger.type === 'SIGNUP' && confirmation.welcomeEnabled;
      if (hasWelcomeConflict && !requestedPolicy)
        throw apiError(
          422,
          'welcome_policy_required',
          'Choose whether to replace your welcome email or keep both on',
          [{ path: 'welcomePolicy', message: 'Choose REPLACE or BOTH' }],
        );
      if (!hasWelcomeConflict && requestedPolicy)
        throw apiError(
          422,
          'welcome_conflict_absent',
          'There is no active welcome email to replace or keep',
          [{ path: 'welcomePolicy', message: 'Omit welcomePolicy when there is no welcome email conflict' }],
        );

      // Re-check graph, email revisions and all mutable readiness dependencies under lock.
      const emailSteps = graph.steps.filter((step) => step.type === 'EMAIL');
      const emailRevIds = emailSteps.flatMap((step) => step.emailRevisionId ?? []);
      const revisions = emailRevIds.length
        ? await tx.automationEmailRevision.findMany({
            where: { publicationId, automationId: row.id, id: { in: emailRevIds } },
            select: { id: true, stepId: true, design: true },
          })
        : [];
      const revById = new Map(revisions.map((r) => [r.id, r]));
      const missingRevIssues = emailSteps.flatMap((step) => {
        if (!step.emailRevisionId) return [];
        const saved = revById.get(step.emailRevisionId);
        return saved && saved.stepId === step.id
          ? []
          : [workflowIssue('invalid_email_revision', 'Use an email that was saved for this step of this automation', step.id)];
      });
      const links = emailSteps.flatMap((step) => {
        const saved = step.emailRevisionId ? revById.get(step.emailRevisionId) : undefined;
        return saved ? linksFromDesign(saved.design, step.id) : [];
      });
      const publishIssues = validatePublishWorkflow(graph).issues;
      const liveIssues = (await this.readiness.check(tx, publicationId, graph, links)).issues;
      const issues = [...publishIssues, ...missingRevIssues, ...liveIssues];
      if (issues.length)
        throw apiError(
          422,
          'automation_not_ready',
          issues[0].message,
          issues.map(({ path, message }) => ({ path, message })),
          { issues },
        );

      let canceledWelcomes = 0;
      if (requestedPolicy === 'REPLACE') {
        const replaced = await disableLegacyWelcomeEmail(tx, publicationId, confirmation.welcomeRevision);
        if (!replaced.settings)
          throw stale('Your welcome email changed since you checked. Check the automation again.');
        canceledWelcomes = replaced.canceledWelcomes;
      }

      const [lastVersion, lastGen] = await Promise.all([
        tx.automationVersion.aggregate({ where: { automationId: row.id }, _max: { number: true } }),
        tx.automationActivationGeneration.aggregate({ where: { automationId: row.id }, _max: { generation: true } }),
      ]);
      const triggerResourceId = triggerResourceIdOf(graph.trigger);

      const version = await tx.automationVersion.create({
        data: {
          publicationId,
          automationId: row.id,
          number: (lastVersion._max.number ?? 0) + 1,
          schemaVersion: graph.schemaVersion,
          sourceRevision: row.revision,
          graph: row.draftGraph as Prisma.InputJsonValue,
          emailRevisionIds: emailRevIds,
          triggerType: graph.trigger.type,
          triggerResourceId,
          activationMetadata: {
            audience: input.audience,
            welcomePolicy: requestedPolicy,
            canceledWelcomes,
          },
          publishedById: m.userId,
        },
        select: { id: true, number: true },
      });

      const generation = await tx.automationActivationGeneration.create({
        data: {
          publicationId,
          automationId: row.id,
          generation: (lastGen._max.generation ?? 0) + 1,
          versionId: version.id,
          triggerType: graph.trigger.type,
          triggerResourceId,
          openedAt: now,
        },
        select: { id: true, generation: true, openedAt: true },
      });

      const updated = await tx.automation.update({
        where: { id: row.id },
        data: {
          state: 'ON',
          liveVersionId: version.id,
          firstActivatedAt: row.firstActivatedAt ?? now,
          lastActivatedAt: now,
          offReason: null,
          drainMode: null,
          revision: { increment: 1 },
          updatedById: m.userId,
        },
        select: AUTOMATION_SELECT,
      });

      await tx.automationConfirmation.delete({ where: { id: confirmation.id } });

      const view = await this.drafts.view(tx, publicationId, updated);
      return {
        ...view,
        generation: {
          id: generation.id,
          number: generation.generation,
          openedAt: generation.openedAt.toISOString(),
        },
        audience: input.audience,
        welcomePolicy: requestedPolicy,
        canceledWelcomes,
        batchId: null as string | null,
      };
    });
  }
}
