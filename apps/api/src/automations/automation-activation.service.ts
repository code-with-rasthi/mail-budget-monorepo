import { Inject, Injectable } from '@nestjs/common';
import type { Membership } from '../access/access.decorators.js';
import { hasPermission, type Permission } from '../access/permissions.js';
import { requireMembership } from '../access/publication-access.guard.js';
import { apiError } from '../common/errors.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { disableLegacyWelcomeEmail } from '../publications/publications.service.js';
import { contended } from '../segments/segment-errors.js';
import { insertRecentBackfillMembers } from './automation-audience.js';
import { runCommand } from './automation-commands.js';
import { requireConfirmation, stale } from './automation-confirmations.js';
import type { ActivateAutomationInput } from './automation-drafts.schemas.js';
import { AUTOMATION_SELECT, AutomationDraftsService, requireRevision } from './automation-drafts.service.js';
import { linksFromDesign } from './automation-email-checks.service.js';
import { AutomationReadinessService } from './automation-readiness.service.js';
import { lockAutomationRegistryExclusive } from './automation-registry-lock.js';
import { AUTOMATIONS_CLOCK } from './automations.service.js';
import type { StepLink } from './workflow-links.service.js';
import { validatePublishWorkflow, workflowIssue } from './workflow-validation.js';
import type { WorkflowGraph, WorkflowTrigger } from './workflow.schemas.js';

type Tx = Prisma.TransactionClient;

/** Designs read into memory per batch outside the exclusive lock. */
const DESIGN_BATCH = 5;
/** Brief waits outside the transaction after NOWAIT (55P03) or deadlock/serialization (40P01/P2034). */
const LOCK_RETRY_DELAYS = [25, 50, 100];

const ACTIVATE_PERMISSIONS = ['publication.update', 'posts.publish'] as const;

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

function collectGraphReferences(graph: WorkflowGraph) {
  const segments = new Set<string>();
  const tags = new Set<string>();
  const plans = new Set<string>();
  const forms = new Set<string>();
  const posts = new Set<string>();
  const sends = new Set<string>();
  const add = (set: Set<string>, id: string | null | undefined) => {
    if (id) set.add(id.toLowerCase());
  };

  if (graph.audience.type === 'SEGMENT') add(segments, graph.audience.segmentId);
  if (graph.trigger.type === 'SEGMENT_JOINED') add(segments, graph.trigger.segmentId);
  if (graph.trigger.type === 'FORM_SUBMITTED') add(forms, graph.trigger.formId);
  if (graph.trigger.type === 'STARTS_PAYING' || graph.trigger.type === 'STOPS_PAYING') add(plans, graph.trigger.planId);
  if (graph.trigger.type === 'LINK_CLICKED') {
    add(sends, graph.trigger.sendId);
    add(posts, graph.trigger.postId);
  }
  for (const step of graph.steps) {
    if (step.type === 'ADD_TAG') add(tags, step.tagId);
    else if (step.type === 'CHECK' && step.rule.type === 'IN_SEGMENT') add(segments, step.rule.segmentId);
    else if (step.type === 'CHECK' && step.rule.type === 'PAID') add(plans, step.rule.planId);
  }
  return {
    segments: [...segments].toSorted(),
    tags: [...tags].toSorted(),
    plans: [...plans].toSorted(),
    forms: [...forms].toSorted(),
    posts: [...posts].toSorted(),
    sends: [...sends].toSorted(),
  };
}

function articleSlugsFromLinks(links: StepLink[]): string[] {
  const slugs = new Set<string>();
  for (const link of links) {
    if (link.status !== 'unverified') continue;
    try {
      const pathname = decodeURIComponent(new URL(link.url).pathname).replace(/(?<=.)\/+$/, '');
      const match = /^\/articles\/([^/]+)$/.exec(pathname);
      if (match?.[1]) slugs.add(match[1]);
    } catch {
      // Invalid URLs are already reported by design validation.
    }
  }
  return [...slugs].toSorted();
}

/**
 * Turns a preflighted automation on atomically under the per-publication registry lock.
 * Preloads immutable email designs in bounded batches outside the lock. Inside the
 * transaction, takes the blocking registry lock first and every subsequent row lock with
 * NOWAIT so contention rolls back immediately (releasing signups and retries) and retries
 * outside the transaction before returning 409 `busy`.
 */
@Injectable()
export class AutomationActivationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly drafts: AutomationDraftsService,
    private readonly readiness: AutomationReadinessService,
    @Inject(AUTOMATIONS_CLOCK) private readonly now: () => Date,
  ) {}

  async activate(m: Membership, automationId: string, key: string | undefined, input: ActivateAutomationInput) {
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

    // Load immutable email designs and extract links in bounded batches OUTSIDE the
    // exclusive lock, skipping preload if this Idempotency-Key already committed.
    const preloadedLinks = !(await this.hasCommittedCommand(m, key))
      ? await this.preloadLinks(publicationId, automationId)
      : new Map<string, { stepId: string; links: StepLink[] }>();

    for (let attempt = 0; ; attempt += 1) {
      try {
        return await this.activateOnce(m, automationId, key, input, request, preloadedLinks);
      } catch (err) {
        if (!contended(err)) throw err;
        if (attempt >= LOCK_RETRY_DELAYS.length)
          throw apiError(409, 'busy', 'Something else is changing right now. Try again.');
        await new Promise((r) => setTimeout(r, LOCK_RETRY_DELAYS[attempt]));
      }
    }
  }

  private activateOnce(
    m: Membership,
    automationId: string,
    key: string | undefined,
    input: ActivateAutomationInput,
    request: Record<string, unknown>,
    preloadedLinks: ReadonlyMap<string, { stepId: string; links: StepLink[] }>,
  ) {
    const { publicationId } = m;
    return runCommand(
      this.prisma,
      m,
      { operation: 'ACTIVATE', key, request, permissions: ACTIVATE_PERMISSIONS },
      async (tx) => {
        // 1. Per-publication registry lock (blocking), then every row lock with NOWAIT so
        // activation never holds the registry lock while blocked on a slow import or edit.
        await lockAutomationRegistryExclusive(tx, publicationId);
        await tx.$queryRaw`
          SELECT id FROM publications
          WHERE id = ${publicationId}::uuid
          FOR NO KEY UPDATE NOWAIT
        `;
        await tx.$queryRaw`
          SELECT user_id FROM publication_members
          WHERE publication_id = ${publicationId}::uuid AND user_id = ${m.userId}::uuid
          FOR SHARE NOWAIT
        `;
        const liveMember = await requireMembership(tx, publicationId, m.userId, 'publication.update');
        if (!hasPermission(liveMember.role, 'posts.publish'))
          throw apiError(403, 'forbidden', 'Your role in this publication does not allow turning automations on');

        await tx.$queryRaw`
          SELECT id FROM automations
          WHERE publication_id = ${publicationId}::uuid AND id = ${automationId}::uuid
          FOR UPDATE NOWAIT
        `;

        const row = await tx.automation.findFirst({
          where: { id: automationId, publicationId, deletedAt: null },
          select: { id: true, state: true, revision: true, draftGraph: true, firstActivatedAt: true },
        });
        if (!row) throw apiError(404, 'automation_not_found', 'Automation not found');
        requireRevision(row, input.expectedRevision, 'Load it again before turning it on.');
        if (row.state === 'ON') throw apiError(409, 'already_on', 'This automation is already on');

        const graph = row.draftGraph as unknown as WorkflowGraph;
        if (input.audience === 'INCLUDE_LAST_30_DAYS' && graph.trigger.type !== 'SIGNUP')
          throw apiError(
            422,
            'audience_not_allowed',
            'Including signups from the last 30 days is only available for signup automations',
            [{ path: 'audience', message: 'Use FUTURE for this trigger' }],
          );

        const emailSteps = graph.steps.filter((step) => step.type === 'EMAIL');
        const emailRevIds = emailSteps.flatMap((step) => step.emailRevisionId ?? []);

        // Verify immutable email revision identity without loading design JSONB under lock.
        const revisions = emailRevIds.length
          ? await tx.automationEmailRevision.findMany({
              where: { publicationId, automationId: row.id, id: { in: emailRevIds } },
              select: { id: true, stepId: true },
            })
          : [];
        const revStepById = new Map(revisions.map((r) => [r.id, r.stepId]));
        const missingRevIssues = emailSteps.flatMap((step) =>
          step.emailRevisionId && revStepById.get(step.emailRevisionId) !== step.id
            ? [workflowIssue('invalid_email_revision', 'Use an email that was saved for this step of this automation', step.id)]
            : [],
        );

        // Never load design JSONB under the exclusive lock: if preloaded revisions do not
        // match the locked automation, refuse with 409 version_conflict.
        const links: StepLink[] = [];
        for (const step of emailSteps) {
          if (!step.emailRevisionId || revStepById.get(step.emailRevisionId) !== step.id) continue;
          const preloaded = preloadedLinks.get(step.emailRevisionId);
          if (!preloaded || preloaded.stepId !== step.id) {
            throw apiError(
              409,
              'version_conflict',
              'This automation changed before it could be turned on. Load it again.',
              undefined,
              { currentRevision: row.revision },
            );
          }
          links.push(...preloaded.links);
        }

        // Lock all mutable rows read by confirmation and readiness with NOWAIT before checking,
        // and hold these locks until commit so no dependency can change mid-activation.
        const requestedPolicy = input.welcomePolicy ?? null;
        await this.lockMutableDependencies(tx, publicationId, graph, links, requestedPolicy === 'REPLACE');

        const now = this.now();
        const confirmation = await requireConfirmation(
          tx,
          liveMember,
          row.id,
          {
            confirmationId: input.confirmationId,
            intent: 'ACTIVATE',
            audience: input.audience,
            welcomePolicy: requestedPolicy,
          },
          now,
        );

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
              canceledWelcomes: requestedPolicy === 'REPLACE' ? (confirmation.queuedCount ?? 0) : 0,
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
            welcomePolicy: requestedPolicy,
          },
          select: { id: true, generation: true, openedAt: true },
        });

        let batchId: string | null = null;
        let replacedQueuedIncluded = 0;
        if (input.audience === 'INCLUDE_LAST_30_DAYS') {
          const excludeAlreadyWelcomed = requestedPolicy === 'REPLACE';
          const eligibleCount = confirmation.eligibleCount ?? 0;
          const alreadyWelcomedCount = confirmation.alreadyWelcomedCount ?? 0;
          const expectedMembers = excludeAlreadyWelcomed ? eligibleCount - alreadyWelcomedCount : eligibleCount;
          const segmentId = graph.audience.type === 'SEGMENT' ? graph.audience.segmentId : null;
          const preSkipped =
            excludeAlreadyWelcomed && alreadyWelcomedCount > 0 ? { already_welcomed: alreadyWelcomedCount } : Prisma.DbNull;

          const batch = await tx.automationBatch.create({
            data: {
              publicationId,
              automationId: row.id,
              versionId: version.id,
              generationId: generation.id,
              generation: generation.generation,
              actorId: liveMember.userId,
              kind: 'BACKFILL_30D',
              requiredPermissions: [...ACTIVATE_PERMISSIONS],
              lookbackStart: confirmation.lookbackStart,
              cutoffAt: now,
              preSkipped,
            },
            select: { id: true },
          });

          // Set-based freeze BEFORE disableLegacyWelcomeEmail cancels QUEUED welcomes, so
          // replacedQueuedCount records the exact number of canceled-queued readers included,
          // and the same statement snapshot verifies the exact confirmed digest.
          const frozen = await insertRecentBackfillMembers(tx, {
            batchId: batch.id,
            publicationId,
            segmentId,
            since: confirmation.lookbackStart,
            excludeAlreadyWelcomed,
          });
          if (frozen.digest !== confirmation.eligibleDigest || frozen.insertedCount !== expectedMembers)
            throw stale('Your eligible readers changed since you checked. Check the automation again.', {
              eligibleRecent: frozen.eligibleCount,
              alreadyWelcomed: frozen.alreadyWelcomedCount,
            });

          replacedQueuedIncluded = requestedPolicy === 'REPLACE' ? frozen.replacedQueuedCount : 0;
          await tx.automationBatch.update({
            where: { id: batch.id },
            data: {
              totalCount: frozen.insertedCount,
              replacedQueuedCount: replacedQueuedIncluded,
              ...(frozen.insertedCount === 0 ? { status: 'COMPLETED', completedAt: now } : {}),
            },
          });
          batchId = batch.id;
        }

        let canceledWelcomes = 0;
        if (requestedPolicy === 'REPLACE') {
          const replaced = await disableLegacyWelcomeEmail(tx, publicationId, confirmation.welcomeRevision);
          if (!replaced.settings || replaced.canceledWelcomes !== (confirmation.queuedCount ?? 0))
            throw stale('Your welcome email or queued welcome emails changed since you checked. Check the automation again.');
          canceledWelcomes = replaced.canceledWelcomes;
        }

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

        const { count: deletedConf } = await tx.automationConfirmation.deleteMany({ where: { id: confirmation.id } });
        if (!deletedConf) throw stale('This check is no longer available. Check the automation again.');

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
          ...(batchId ? { replacedQueuedIncluded } : {}),
          batchId,
        };
      },
    );
  }

  /** Requester-scoped batch progress; enforces the original operation's permissions. */
  async getOperation(m: Membership, automationId: string, operationId: string) {
    if (!hasPermission(m.role, 'publication.update') && !hasPermission(m.role, 'subscribers.manage'))
      throw apiError(403, 'forbidden', 'Your role in this publication does not allow this');

    const batch = await this.prisma.automationBatch.findFirst({
      where: {
        id: operationId,
        publicationId: m.publicationId,
        automationId,
        actorId: m.userId,
        automation: { deletedAt: null },
      },
    });
    if (!batch) throw apiError(404, 'operation_not_found', 'Operation not found');

    for (const perm of batch.requiredPermissions as Permission[]) {
      if (!hasPermission(m.role, perm))
        throw apiError(403, 'forbidden', 'Your role in this publication does not allow this');
    }

    const groups = await this.prisma.automationBatchMember.groupBy({
      by: ['status', 'skipReason'],
      where: { batchId: batch.id },
      _count: true,
    });
    let pending = 0;
    let enrolled = 0;
    let failed = 0;
    let memberSkipped = 0;
    const skippedByReason: Record<string, number> = {};
    const preSkipped = (batch.preSkipped as Record<string, number> | null) ?? {};
    let preSkippedTotal = 0;
    for (const [reason, count] of Object.entries(preSkipped)) {
      if (count > 0) {
        skippedByReason[reason] = (skippedByReason[reason] ?? 0) + count;
        preSkippedTotal += count;
      }
    }
    for (const group of groups) {
      const n = group._count;
      if (group.status === 'PENDING') pending += n;
      else if (group.status === 'ENROLLED') enrolled += n;
      else if (group.status === 'FAILED') failed += n;
      else if (group.status === 'SKIPPED') {
        memberSkipped += n;
        const reason = group.skipReason ?? 'skipped';
        skippedByReason[reason] = (skippedByReason[reason] ?? 0) + n;
      }
    }
    const removedAfterFreeze = Math.max(0, batch.totalCount - (pending + enrolled + failed + memberSkipped));
    if (removedAfterFreeze > 0)
      skippedByReason.subscriber_deleted = (skippedByReason.subscriber_deleted ?? 0) + removedAfterFreeze;

    return {
      id: batch.id,
      automationId: batch.automationId,
      versionId: batch.versionId,
      generationId: batch.generationId,
      generation: batch.generation,
      kind: batch.kind,
      status: batch.status,
      total: batch.totalCount,
      pending,
      processed: enrolled + memberSkipped + failed + removedAfterFreeze,
      enrolled,
      failed,
      skipped: memberSkipped + removedAfterFreeze + preSkippedTotal,
      skippedByReason,
      replacedQueuedIncluded: batch.replacedQueuedCount,
      failureSummary: batch.failureSummary,
      lookbackStart: batch.lookbackStart?.toISOString() ?? null,
      cutoffAt: batch.cutoffAt?.toISOString() ?? null,
      createdAt: batch.createdAt.toISOString(),
      completedAt: batch.completedAt?.toISOString() ?? null,
    };
  }

  private async hasCommittedCommand(m: Membership, key: string | undefined): Promise<boolean> {
    if (!key) return false;
    const saved = await this.prisma.automationCommand.findUnique({
      where: {
        publicationId_actorId_operation_key: {
          publicationId: m.publicationId,
          actorId: m.userId,
          operation: 'ACTIVATE',
          key,
        },
      },
      select: { id: true },
    });
    return saved !== null;
  }

  private async preloadLinks(publicationId: string, automationId: string) {
    const out = new Map<string, { stepId: string; links: StepLink[] }>();
    const row = await this.prisma.automation.findFirst({
      where: { id: automationId, publicationId, deletedAt: null },
      select: { draftGraph: true },
    });
    if (!row) return out;
    const graph = row.draftGraph as unknown as WorkflowGraph;
    const ids = [...new Set(graph.steps.flatMap((step) => (step.type === 'EMAIL' && step.emailRevisionId ? [step.emailRevisionId] : [])))];
    for (let i = 0; i < ids.length; i += DESIGN_BATCH) {
      const batch = await this.prisma.automationEmailRevision.findMany({
        where: { publicationId, automationId, id: { in: ids.slice(i, i + DESIGN_BATCH) } },
        select: { id: true, stepId: true, design: true },
      });
      for (const rev of batch) out.set(rev.id, { stepId: rev.stepId, links: linksFromDesign(rev.design, rev.stepId) });
    }
    return out;
  }

  /**
   * Locks publication-scoped mutable dependencies read by confirmation and readiness with
   * NOWAIT in canonical order. Account billing/plan limits are intentionally not locked
   * (they can change after activation and the milestone 4 sender rechecks emailsPaused
   * before every send).
   */
  private async lockMutableDependencies(
    tx: Tx,
    publicationId: string,
    graph: WorkflowGraph,
    links: StepLink[],
    lockQueuedWelcomes: boolean,
  ) {
    // 5. domains (before email_settings to match SenderDomainsService.add/remove)
    await tx.$queryRaw`
      SELECT id FROM domains
      WHERE publication_id = ${publicationId}::uuid
      ORDER BY id
      FOR SHARE NOWAIT
    `;
    // 6. email_settings (mailingAddress, tracking, sender, welcome settings)
    await tx.$queryRaw`
      SELECT publication_id FROM email_settings
      WHERE publication_id = ${publicationId}::uuid
      FOR UPDATE NOWAIT
    `;
    // 7. websites (publishedVersion snapshot for internal links)
    await tx.$queryRaw`
      SELECT id FROM websites
      WHERE publication_id = ${publicationId}::uuid
      FOR SHARE NOWAIT
    `;

    const refs = collectGraphReferences(graph);
    // 8. segments (preserves repository's publication -> segment -> subscriber order)
    if (refs.segments.length) {
      await tx.$queryRaw`
        SELECT id FROM segments
        WHERE publication_id = ${publicationId}::uuid AND id = ANY(${refs.segments}::uuid[])
        ORDER BY id
        FOR SHARE NOWAIT
      `;
    }
    // 9. tags, paid_plans, forms, posts (including internal article links), email_sends
    if (refs.tags.length) {
      await tx.$queryRaw`
        SELECT id FROM tags
        WHERE publication_id = ${publicationId}::uuid AND id = ANY(${refs.tags}::uuid[])
        ORDER BY id
        FOR SHARE NOWAIT
      `;
    }
    if (refs.plans.length) {
      await tx.$queryRaw`
        SELECT id FROM paid_plans
        WHERE publication_id = ${publicationId}::uuid AND id = ANY(${refs.plans}::uuid[])
        ORDER BY id
        FOR SHARE NOWAIT
      `;
    }
    if (refs.forms.length) {
      await tx.$queryRaw`
        SELECT id FROM forms
        WHERE publication_id = ${publicationId}::uuid AND id = ANY(${refs.forms}::uuid[])
        ORDER BY id
        FOR SHARE NOWAIT
      `;
    }
    const slugs = articleSlugsFromLinks(links);
    if (refs.posts.length || slugs.length) {
      await tx.$queryRaw`
        SELECT p.id FROM posts p
        LEFT JOIN post_versions pv ON pv.id = p.published_version_id
        WHERE p.publication_id = ${publicationId}::uuid
          AND (
            p.id = ANY(${refs.posts}::uuid[])
            OR (p.published_version_id IS NOT NULL AND pv.slug = ANY(${slugs}::text[]))
          )
        ORDER BY p.id
        FOR SHARE OF p NOWAIT
      `;
    }
    if (refs.sends.length) {
      await tx.$queryRaw`
        SELECT id FROM email_sends
        WHERE publication_id = ${publicationId}::uuid AND id = ANY(${refs.sends}::uuid[])
        ORDER BY id
        FOR SHARE NOWAIT
      `;
    }
    if (lockQueuedWelcomes) {
      await tx.$queryRaw`
        SELECT subscriber_id FROM welcome_emails
        WHERE publication_id = ${publicationId}::uuid
          AND status = 'QUEUED'::"WelcomeEmailStatus"
        ORDER BY subscriber_id
        FOR UPDATE NOWAIT
      `;
    }
  }
}
