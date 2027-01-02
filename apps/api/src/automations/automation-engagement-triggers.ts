import { Prisma, type AutomationEngagement } from '../generated/prisma/client.js';
import { linkKey } from './automation-feedback.js';
import { lockAutomationRegistryShared } from './automation-registry-lock.js';
import type { WorkflowGraph, WorkflowTrigger } from './workflow.schemas.js';

type Tx = Prisma.TransactionClient;

/**
 * Maximum number of automation-to-automation click hops allowed in a causal chain.
 * Depth 0 is an external entry (newsletter click, signup, scan); clicks inside a depth-3
 * automation email cannot start a depth-4 automation.
 */
export const MAX_CLICK_CHAIN_DEPTH = 3;

const DAY_MS = 86_400_000;
/** Before looking again whether an automation email was accepted. */
const UNDECIDED_WAIT_MS = 60_000;
/** Skipped as `NOT_QUIET`, a QUIET signal was no quiet period after all. */
export const NOT_QUIET = 'not_quiet';

/**
 * System paths that must never trigger LINK_CLICKED automations:
 * unsubscribe, email preferences, and confirmation/stop links.
 */
const SYSTEM_LINK_PATH =
  /^\/(?:(?:v1\/public|subscribe)\/)?(?:unsubscribe|preferences|email-preferences|confirm|confirmation|confirm-subscription|automation-confirmations)(?:\/|$)|^\/contact-emails\/(?:confirm|stop)(?:\/|$)/i;

function decodePath(pathname: string): string {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return pathname;
  }
}

export function isSystemLinkPath(pathname: string): boolean {
  return SYSTEM_LINK_PATH.test(pathname) || SYSTEM_LINK_PATH.test(decodePath(pathname));
}

/** The complete clicked URL if it can start an automation. System links can't. */
export function triggerEligibleLink(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const link = value.trim();
  if (!/^https?:\/\/[^/\s]+/i.test(link) || /\s/.test(link) || !URL.canParse(link)) return null;
  const { pathname } = new URL(link);
  if (isSystemLinkPath(pathname)) return null;
  return link;
}

/**
 * Writes down that a reader opened an email or clicked a link in it, once per email and link, for
 * the scan worker to turn into signals. Call it in the transaction that saves the provider event,
 * with the reader locked. Not for bots, or while tracking is off. Leaves out readers who aren't
 * active, what happened before they last subscribed, and system links.
 */
export async function recordEngagement(
  tx: Tx,
  event: {
    publicationId: string;
    subscriberId: string;
    sourceKind: 'NEWSLETTER' | 'AUTOMATION';
    sourceId: string; // the newsletter send, or the automation delivery
    messageId: string;
    kind: 'OPENED' | 'CLICKED';
    link: unknown;
    occurredAt: Date;
    receivedAt: Date;
  },
) {
  const link = event.kind === 'CLICKED' ? triggerEligibleLink(event.link) : '';
  if (link === null) return;
  const { occurredAt } = event;
  await tx.$executeRaw`
    INSERT INTO automation_engagements AS e (
      id, publication_id, subscriber_id, source_kind, source_id, message_id, kind, link_key,
      consent_epoch, reader_free, occurred_at, last_occurred_at, next_attempt_at
    )
    SELECT gen_random_uuid(), s.publication_id, s.id, ${event.sourceKind}, ${event.sourceId}::uuid, ${event.messageId},
           ${event.kind}::"EmailEventType", ${link && linkKey(link)}, s.automation_consent_epoch, s.tier = 'FREE'::"SubscriberTier",
           ${occurredAt}::timestamptz, ${occurredAt}::timestamptz, ${event.receivedAt}::timestamptz
    FROM subscribers s
    WHERE s.publication_id = ${event.publicationId}::uuid
      AND s.id = ${event.subscriberId}::uuid
      AND s.status = 'ACTIVE'::"SubscriberStatus"
      AND (s.automation_consent_since IS NULL OR s.automation_consent_since <= ${occurredAt}::timestamptz)
    ON CONFLICT (subscriber_id, kind, message_id, link_key, consent_epoch) DO UPDATE
    SET occurred_at = LEAST(e.occurred_at, EXCLUDED.occurred_at),
        last_occurred_at = GREATEST(e.last_occurred_at, EXCLUDED.last_occurred_at),
        -- Only an earlier one can change which automations it starts.
        reader_free = e.reader_free AND (EXCLUDED.reader_free OR EXCLUDED.occurred_at >= e.occurred_at),
        next_attempt_at = CASE WHEN EXCLUDED.occurred_at < e.occurred_at THEN EXCLUDED.next_attempt_at ELSE e.next_attempt_at END`;
}

/** Finishes, in one go, what no automation listened for when it happened. Returns how many. */
export async function skipUnusedEngagements(tx: Tx, publicationId: string, now: Date, limit: number): Promise<number> {
  await lockAutomationRegistryShared(tx, publicationId);
  const [{ count }] = await tx.$queryRaw<{ count: number }[]>`
    WITH unused AS (
      SELECT e.id, e.kind FROM automation_engagements e
      WHERE e.publication_id = ${publicationId}::uuid
        AND e.next_attempt_at <= ${now}
        AND NOT EXISTS (
          SELECT 1 FROM automation_activation_generations g
          WHERE g.publication_id = e.publication_id
            AND g.trigger_type = CASE e.kind WHEN 'OPENED'::"EmailEventType" THEN 'FREE_OPEN_THRESHOLD' ELSE 'LINK_CLICKED' END
            AND g.opened_at <= e.occurred_at
            AND (g.closed_at IS NULL OR g.closed_at > e.occurred_at)
        )
      LIMIT ${limit}
      FOR UPDATE OF e SKIP LOCKED
    ), kept AS (
      UPDATE automation_engagements SET next_attempt_at = NULL
      WHERE id IN (SELECT id FROM unused WHERE kind = 'OPENED'::"EmailEventType")
    ), dropped AS (
      DELETE FROM automation_engagements
      WHERE id IN (SELECT id FROM unused WHERE kind = 'CLICKED'::"EmailEventType")
    )
    SELECT count(*)::int AS count FROM unused`;
  return count;
}

/**
 * Turns one open or click into signals for the automations that were on when it happened. Whether
 * they still are is up to admission. A click is done after that. An open stays while its reader
 * does: it counts towards later thresholds, and shows who isn't quiet.
 */
export async function routeEngagement(tx: Tx, key: { id: string; publicationId: string; subscriberId: string }, now: Date) {
  await lockAutomationRegistryShared(tx, key.publicationId);
  const [reader] = await tx.$queryRaw<{ epoch: number }[]>`
    SELECT automation_consent_epoch AS epoch FROM subscribers WHERE id = ${key.subscriberId}::uuid FOR NO KEY UPDATE`;
  await tx.$queryRaw`SELECT 1 FROM automation_engagements WHERE id = ${key.id}::uuid FOR UPDATE`;
  const where = { id: key.id };
  const row = await tx.automationEngagement.findUnique({ where: { ...where, nextAttemptAt: { lte: now } } });
  if (!reader || !row) return; // done by another worker
  if (row.consentEpoch !== reader.epoch) return tx.automationEngagement.delete({ where });

  if (row.sourceKind === 'AUTOMATION') {
    const email = await tx.automationDelivery.findUnique({
      where: { id: row.sourceId },
      select: { messageId: true, state: true, unmatchedEvents: { take: 1, select: { id: true } } },
    });
    const undecided = email?.messageId === null && (email.state === 'QUEUED' || email.state === 'SENDING' || email.unmatchedEvents.length);
    if (undecided) return tx.automationEngagement.update({ where, data: { nextAttemptAt: new Date(now.getTime() + UNDECIDED_WAIT_MS) } });
    if (email?.messageId !== row.messageId) return tx.automationEngagement.delete({ where });
  }

  if (row.kind === 'CLICKED') {
    await signalClick(tx, row, now);
    return tx.automationEngagement.delete({ where });
  }
  await tx.automationEngagement.update({ where, data: { nextAttemptAt: null } });
  await signalFreeOpens(tx, row, now);
}

/** The generations that were open when it happened, closed since or not. */
async function listening(tx: Tx, { publicationId, occurredAt }: AutomationEngagement, triggerType: 'LINK_CLICKED' | 'FREE_OPEN_THRESHOLD') {
  const generations = await tx.automationActivationGeneration.findMany({
    where: {
      publicationId,
      triggerType,
      openedAt: { lte: occurredAt },
      OR: [{ closedAt: null }, { closedAt: { gt: occurredAt } }],
    },
    select: { id: true, automationId: true, versionId: true, generation: true, openedAt: true, version: { select: { graph: true } } },
  });
  return generations.map(({ version, ...generation }) => ({
    ...generation,
    trigger: (version.graph as unknown as WorkflowGraph).trigger,
  }));
}

type Listener = Awaited<ReturnType<typeof listening>>[number];

async function signalClick(tx: Tx, row: AutomationEngagement, now: Date) {
  const { sourceId, subscriberId, occurredAt } = row;
  const newsletter = row.sourceKind === 'NEWSLETTER';
  const postId = newsletter
    ? (await tx.emailSend.findUnique({ where: { id: sourceId }, select: { postId: true } }))?.postId
    : undefined;
  const chain = newsletter ? [] : await causalChain(tx, sourceId);
  if (chain.length > MAX_CLICK_CHAIN_DEPTH) return;
  const targets = (await listening(tx, row, 'LINK_CLICKED')).filter(({ automationId, trigger }) => {
    if (trigger.type !== 'LINK_CLICKED' || chain.includes(automationId)) return false;
    if (trigger.url !== null && linkKey(trigger.url) !== row.linkKey) return false;
    if (!newsletter) return !trigger.sendId && !trigger.postId;
    return (!trigger.sendId || trigger.sendId === sourceId) && (!trigger.postId || trigger.postId === postId);
  });
  const eventKey = newsletter ? `click:nl:${sourceId}:${subscriberId}:${row.linkKey}` : `click:auto:${sourceId}:${row.linkKey}`;
  const context = { sourceKind: row.sourceKind, sourceId, causalChain: chain };
  for (const target of targets) await signal(tx, row, target, eventKey, occurredAt, context, now);
}

/** The automations that led to this email by clicks, its own last. */
async function causalChain(tx: Tx, deliveryId: string): Promise<string[]> {
  const { automationId, enrollment } = await tx.automationDelivery.findUniqueOrThrow({
    where: { id: deliveryId },
    select: { automationId: true, enrollment: { select: { entryKind: true, entrySourceId: true } } },
  });
  const origin =
    enrollment.entryKind === 'SIGNAL' && enrollment.entrySourceId
      ? await tx.automationSignal.findUnique({ where: { id: enrollment.entrySourceId }, select: { context: true } })
      : null;
  const before = (origin?.context as { causalChain?: string[] } | null | undefined)?.causalChain ?? [];
  return [...before, automationId];
}

/**
 * Start of the continuous ON run for a FREE_OPEN_THRESHOLD generation: walks back across
 * contiguous predecessors retired only by live changes (not turn-off or trigger swaps),
 * so editing an ON automation never discards opens already counted toward the threshold.
 */
export async function freeOpensSince(
  tx: Tx,
  gen: { publicationId: string; automationId: string; generation: number; openedAt: Date },
): Promise<Date> {
  const earlier = await tx.automationActivationGeneration.findMany({
    where: {
      publicationId: gen.publicationId,
      automationId: gen.automationId,
      generation: { lt: gen.generation },
    },
    orderBy: { generation: 'desc' },
    select: {
      triggerType: true,
      openedAt: true,
      closedAt: true,
      acceptsPinnedAdmissions: true,
      canceled: true,
      pendingCancelUntil: true,
    },
  });
  let since = gen.openedAt;
  for (const prev of earlier) {
    if (
      prev.triggerType !== 'FREE_OPEN_THRESHOLD' ||
      !prev.acceptsPinnedAdmissions ||
      prev.canceled ||
      prev.pendingCancelUntil !== null ||
      !prev.closedAt ||
      prev.closedAt.getTime() !== since.getTime()
    ) {
      break;
    }
    since = prev.openedAt;
  }
  return since;
}

async function signalFreeOpens(tx: Tx, row: AutomationEngagement, now: Date) {
  if (!row.readerFree) return;
  for (const target of await listening(tx, row, 'FREE_OPEN_THRESHOLD')) {
    const { trigger } = target;
    if (trigger.type !== 'FREE_OPEN_THRESHOLD') continue;
    const since = await freeOpensSince(tx, {
      publicationId: row.publicationId,
      automationId: target.automationId,
      generation: target.generation,
      openedAt: target.openedAt,
    });
    const reachedAt = await freeOpensReachedAt(tx, row, since, trigger.count);
    if (reachedAt)
      await signal(tx, row, target, `free_open_threshold:${row.subscriberId}:${trigger.count}`, reachedAt, { threshold: trigger.count }, now);
  }
}

type Period = { subscriberId: string; consentEpoch: number };

/** When a reader had opened `count` emails for the first time since `since`, while free. */
async function freeOpensReachedAt(tx: Tx, { subscriberId, consentEpoch }: Period, since: Date, count: number) {
  const last = await tx.automationEngagement.findFirst({
    where: { subscriberId, consentEpoch, kind: 'OPENED', readerFree: true, nextAttemptAt: null, occurredAt: { gte: since } },
    orderBy: { occurredAt: 'asc' },
    skip: count - 1,
    select: { occurredAt: true },
  });
  return last?.occurredAt;
}

/** Why what a signal says is no longer true, by what arrived since. Call it with the reader locked. */
export async function refuted(tx: Tx, signal: Period & { occurredAt: Date }, trigger: WorkflowTrigger, openedAt: Date) {
  if (trigger.type === 'QUIET') {
    const { subscriberId, consentEpoch, occurredAt } = signal;
    const quietSince = new Date(occurredAt.getTime() - trigger.days * DAY_MS);
    const open = await tx.automationEngagement.findFirst({
      where: { subscriberId, consentEpoch, kind: 'OPENED', lastOccurredAt: { gt: quietSince } },
      select: { id: true },
    });
    return open ? NOT_QUIET : null;
  }
  if (trigger.type === 'FREE_OPEN_THRESHOLD')
    return (await freeOpensReachedAt(tx, signal, openedAt, trigger.count)) ? null : 'opens_not_reached';
  return null;
}

/**
 * One signal per event and automation. A skipped one gets another chance when its generation was
 * over and a later one saw the event too, or when the opens it was missing have come.
 */
async function signal(
  tx: Tx,
  { publicationId, subscriberId, consentEpoch }: AutomationEngagement,
  { id: generationId, automationId, versionId, generation }: Listener,
  eventKey: string,
  occurredAt: Date,
  context: Prisma.InputJsonObject,
  now: Date,
) {
  await tx.$executeRaw`
    INSERT INTO automation_signals AS s (
      id, publication_id, automation_id, version_id, generation_id, generation, source_kind, event_key,
      subscriber_id, consent_epoch, occurred_at, context, available_at
    )
    SELECT gen_random_uuid(), ${publicationId}::uuid, ${automationId}::uuid, ${versionId}::uuid, ${generationId}::uuid, ${generation}::int,
           trigger_type, ${eventKey}, ${subscriberId}::uuid, ${consentEpoch}::int, ${occurredAt}::timestamptz,
           ${JSON.stringify(context)}::jsonb, ${now}::timestamptz
    FROM automation_activation_generations WHERE id = ${generationId}::uuid
    ON CONFLICT (publication_id, event_key, automation_id) DO UPDATE
    SET version_id = EXCLUDED.version_id, generation_id = EXCLUDED.generation_id, generation = EXCLUDED.generation,
        consent_epoch = EXCLUDED.consent_epoch, occurred_at = EXCLUDED.occurred_at, context = EXCLUDED.context,
        available_at = EXCLUDED.available_at, status = 'PENDING'::"AutomationSignalStatus",
        attempts = 0, skip_reason = NULL, processed_at = NULL
    WHERE (
      s.status = 'SKIPPED'::"AutomationSignalStatus"
      AND (s.skip_reason = 'opens_not_reached'
        OR s.skip_reason IN ('generation_closed', 'generation_canceled') AND s.generation_id <> EXCLUDED.generation_id)
    ) OR (
      s.status = 'PENDING'::"AutomationSignalStatus"
      AND s.generation_id <> EXCLUDED.generation_id
      AND EXISTS (
        SELECT 1 FROM automation_activation_generations old_g
        WHERE old_g.id = s.generation_id
          AND (old_g.canceled OR old_g.pending_cancel_until IS NOT NULL OR (old_g.closed_at IS NOT NULL AND NOT old_g.accepts_pinned_admissions))
      )
    )`;
}
