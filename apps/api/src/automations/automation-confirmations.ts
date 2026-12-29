import { createHash } from 'node:crypto';
import type { Membership } from '../access/access.decorators.js';
import { apiError } from '../common/errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { queuedWelcomes, recentSignups } from './automation-audience.js';
import type { PreflightIntent } from './automation-drafts.schemas.js';
import { renderInputs } from './automation-readiness.service.js';
import type { WorkflowGraph } from './workflow.schemas.js';

type Tx = Prisma.TransactionClient;

export const CONFIRMATION_MINUTES = 15;

/** Active SIGNUP automations (besides `excludeAutomationId`) and a digest of their ids + live versions. */
export async function activeSignupAutomations(tx: Tx, publicationId: string, excludeAutomationId: string) {
  const rows = await tx.automation.findMany({
    where: {
      publicationId,
      deletedAt: null,
      state: 'ON',
      id: { not: excludeAutomationId },
      liveVersion: { is: { triggerType: 'SIGNUP' } },
    },
    select: { id: true, name: true, liveVersionId: true },
    orderBy: { id: 'asc' },
  });
  const digest = createHash('sha256')
    .update(rows.map((a) => `${a.id}:${a.liveVersionId ?? ''}`).join(','))
    .digest('hex');
  return {
    items: rows.map(({ id, name }) => ({ id, name })),
    versions: rows.map(({ id, liveVersionId }) => ({ id, liveVersionId })),
    digest,
  };
}

/**
 * Everything about readers and the old welcome email that a confirmation holds on to.
 * Going through the readers takes time, so only the lists named in `needed` are read.
 */
export async function audienceSnapshot(
  tx: Tx,
  publicationId: string,
  graph: WorkflowGraph,
  since: Date,
  cutoff: Date,
  needed: { queued: boolean; recent: boolean; checkAfterCutoff?: boolean; automationId?: string },
) {
  const settings = await tx.emailSettings.findUnique({
    where: { publicationId },
    select: { welcomeEmailEnabled: true, welcomeEmailRevision: true },
  });
  const signup = graph.trigger.type === 'SIGNUP';
  const segmentId = graph.audience.type === 'SEGMENT' ? graph.audience.segmentId : null;
  const welcomeEnabled = settings?.welcomeEmailEnabled ?? false;
  return {
    welcomeEnabled,
    welcomeRevision: settings?.welcomeEmailRevision ?? 0,
    /** Null when there is no welcome email to replace. */
    queued: needed.queued && signup && welcomeEnabled ? await queuedWelcomes(tx, publicationId) : null,
    /** Only a signup automation can take in the signups of the last 30 days. */
    recent:
      needed.recent && signup && (graph.audience.type === 'EVERYONE' || segmentId)
        ? await recentSignups(tx, publicationId, segmentId, since, cutoff, {
            checkAfterCutoff: needed.checkAfterCutoff,
            automationId: needed.automationId,
            reEntry: graph.reEntry,
          })
        : null,
  };
}

/**
 * Loads a preflight's confirmation and checks that what the person saw is still true. Call
 * it in the transaction that activates, with the automation and the publication's signups
 * locked, and after the committed-command lookup. Nobody else's confirmation can be used.
 *
 * The recent signups only matter when they are included, and the queued welcome emails
 * only when they would be canceled. `liveVersionId` is still always null; compare it here
 * once automations have live versions. What can change without the draft changing is not
 * part of a confirmation: call AutomationReadinessService.check again as well.
 */
export async function requireConfirmation(
  tx: Tx,
  m: Membership,
  automationId: string,
  choice: {
    confirmationId: string;
    intent: PreflightIntent;
    audience: 'FUTURE' | 'INCLUDE_LAST_30_DAYS';
    welcomePolicy: 'REPLACE' | 'BOTH' | null;
    /** Skip scanning recent signups when the caller immediately verifies the same digest during the set-based insert. */
    skipRecentCheck?: boolean;
  },
  now = new Date(),
) {
  const { publicationId } = m;
  // Lock the confirmation with NOWAIT so concurrent expired-confirmation cleanup skips it
  // (SKIP LOCKED) and cannot delete it while activation is using it.
  const [locked] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM automation_confirmations
    WHERE id = ${choice.confirmationId}::uuid
      AND publication_id = ${publicationId}::uuid
      AND automation_id = ${automationId}::uuid
      AND actor_id = ${m.userId}::uuid
      AND intent = ${choice.intent}
    FOR UPDATE NOWAIT
  `;
  if (!locked) throw apiError(404, 'confirmation_not_found', 'Check the automation again before you turn it on');
  const confirmation = await tx.automationConfirmation.findUnique({ where: { id: locked.id } });
  if (!confirmation) throw stale('This check is no longer available. Check the automation again.');
  if (confirmation.expiresAt <= now) throw stale('This check has expired. Check the automation again.');

  const automation = await tx.automation.findFirst({
    where: { id: automationId, publicationId, deletedAt: null },
    select: { revision: true, liveVersionId: true, draftGraph: true },
  });
  if (!automation) throw apiError(404, 'automation_not_found', 'Automation not found');
  if (automation.revision !== confirmation.revision)
    throw apiError(409, 'version_conflict', 'This automation changed since you checked it. Check it again.', undefined, {
      currentRevision: automation.revision,
    });
  if (automation.liveVersionId !== confirmation.liveVersionId)
    throw stale('This automation’s live version changed since you checked it. Check it again.');

  const { digest: renderDigest } = await renderInputs(tx, publicationId);
  if (renderDigest !== confirmation.renderDigest)
    throw stale('Your publication’s name, logo or address changed since you checked. Check the automation again.');
  const recent = choice.audience === 'INCLUDE_LAST_30_DAYS' && !choice.skipRecentCheck;
  const queued = choice.welcomePolicy === 'REPLACE';
  const graph = automation.draftGraph as unknown as WorkflowGraph;
  const current = await audienceSnapshot(
    tx,
    publicationId,
    graph,
    confirmation.lookbackStart,
    confirmation.checkedAt,
    { queued, recent, checkAfterCutoff: true, automationId },
  );
  if (
    current.welcomeEnabled !== confirmation.welcomeEnabled ||
    current.welcomeRevision !== confirmation.welcomeRevision ||
    (queued &&
      ((current.queued?.digest ?? null) !== confirmation.queuedDigest ||
        (current.queued?.count ?? null) !== confirmation.queuedCount)) ||
    (recent &&
      (!current.recent ||
        current.recent.afterCutoff > 0 ||
        current.recent.digest !== confirmation.eligibleDigest ||
        current.recent.eligible !== confirmation.eligibleCount ||
        current.recent.alreadyWelcomed !== confirmation.alreadyWelcomedCount))
  ) {
    const staleRecent =
      current.recent ??
      (choice.audience === 'INCLUDE_LAST_30_DAYS' && graph.trigger.type === 'SIGNUP'
        ? await recentSignups(
            tx,
            publicationId,
            graph.audience.type === 'SEGMENT' ? graph.audience.segmentId : null,
            confirmation.lookbackStart,
            confirmation.checkedAt,
            { checkAfterCutoff: true, automationId, reEntry: graph.reEntry },
          )
        : null);
    throw stale('Your readers or your welcome email changed since you checked. Check the automation again.', {
      welcomeEnabled: current.welcomeEnabled,
      queuedWelcomes: current.queued?.count ?? null,
      eligibleRecent: staleRecent ? staleRecent.eligible + staleRecent.afterCutoff : null,
      alreadyWelcomed: staleRecent ? staleRecent.alreadyWelcomed + staleRecent.afterCutoffWelcomed : null,
    });
  }
  if (graph.trigger.type === 'SIGNUP' && confirmation.otherSignupDigest !== null) {
    const otherSignup = await activeSignupAutomations(tx, publicationId, automationId);
    if (otherSignup.digest !== confirmation.otherSignupDigest)
      throw stale('Other active signup automations changed since you checked. Check the automation again.', {
        otherSignupAutomations: otherSignup.items,
      });
  }
  return confirmation;
}

export const stale = (message: string, details?: Record<string, unknown>) =>
  apiError(409, 'preflight_stale', message, undefined, details);
