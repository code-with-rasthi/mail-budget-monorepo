import type { Membership } from '../access/access.decorators.js';
import { apiError } from '../common/errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { queuedWelcomes, recentSignups } from './automation-audience.js';
import type { PreflightIntent } from './automation-drafts.schemas.js';
import type { WorkflowGraph } from './workflow.schemas.js';

type Tx = Prisma.TransactionClient;

export const CONFIRMATION_MINUTES = 15;

/** Everything about readers and the old welcome email that a confirmation holds on to. */
export async function audienceSnapshot(tx: Tx, publicationId: string, graph: WorkflowGraph, since: Date) {
  const settings = await tx.emailSettings.findUnique({
    where: { publicationId },
    select: { welcomeEmailEnabled: true, welcomeEmailRevision: true },
  });
  const signup = graph.trigger.type === 'SIGNUP';
  const segmentId = graph.audience.type === 'SEGMENT' ? graph.audience.segmentId : null;
  return {
    welcomeEnabled: settings?.welcomeEmailEnabled ?? false,
    welcomeRevision: settings?.welcomeEmailRevision ?? 0,
    queued: await queuedWelcomes(tx, publicationId),
    /** Only a signup automation can take in the signups of the last 30 days. */
    recent:
      signup && (graph.audience.type === 'EVERYONE' || segmentId)
        ? await recentSignups(tx, publicationId, segmentId, since)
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
 * once automations have live versions. Sender, plan, tracking and references are not part of
 * a confirmation: check them again.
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
  },
  now = new Date(),
) {
  const { publicationId } = m;
  const confirmation = await tx.automationConfirmation.findFirst({
    where: { id: choice.confirmationId, publicationId, automationId, actorId: m.userId, intent: choice.intent },
  });
  if (!confirmation) throw apiError(404, 'confirmation_not_found', 'Check the automation again before you turn it on');
  if (confirmation.expiresAt <= now) throw stale('This check has expired. Check the automation again.');

  const automation = await tx.automation.findFirst({
    where: { id: automationId, publicationId, deletedAt: null },
    select: { revision: true, draftGraph: true },
  });
  if (!automation) throw apiError(404, 'automation_not_found', 'Automation not found');
  if (automation.revision !== confirmation.revision)
    throw apiError(409, 'version_conflict', 'This automation changed since you checked it. Check it again.', undefined, {
      currentRevision: automation.revision,
    });

  const current = await audienceSnapshot(
    tx, publicationId, automation.draftGraph as unknown as WorkflowGraph, confirmation.lookbackStart,
  );
  if (
    current.welcomeEnabled !== confirmation.welcomeEnabled ||
    current.welcomeRevision !== confirmation.welcomeRevision ||
    (choice.welcomePolicy === 'REPLACE' && current.queued.digest !== confirmation.queuedDigest) ||
    (choice.audience === 'INCLUDE_LAST_30_DAYS' &&
      (!current.recent || current.recent.digest !== confirmation.eligibleDigest))
  )
    throw stale('Your readers or your welcome email changed since you checked. Check the automation again.', {
      welcomeEnabled: current.welcomeEnabled,
      queuedWelcomes: current.queued.count,
      eligibleRecent: current.recent?.eligible ?? null,
      alreadyWelcomed: current.recent?.alreadyWelcomed ?? null,
    });
  return confirmation;
}

const stale = (message: string, details?: Record<string, unknown>) =>
  apiError(409, 'preflight_stale', message, undefined, details);
