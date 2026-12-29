import { createHash } from 'node:crypto';
import type { Prisma } from '../generated/prisma/client.js';
import type { WorkflowGraph } from './workflow.schemas.js';

type Tx = Prisma.TransactionClient;

/**
 * Maximum number of automation-to-automation click hops allowed in a causal chain.
 * Depth 0 is an external entry (newsletter click, signup, scan); clicks inside a depth-3
 * automation email cannot start a depth-4 automation.
 */
export const MAX_CLICK_CHAIN_DEPTH = 3;

const MAX_LINK_LENGTH = 2000;

/**
 * System paths that must never trigger LINK_CLICKED automations:
 * unsubscribe, email preferences, and confirmation/stop links.
 */
const SYSTEM_LINK_PATH =
  /^\/(?:(?:v1\/public|subscribe)\/)?(?:unsubscribe|preferences|email-preferences|confirm|confirmation|confirm-subscription|automation-confirmations)(?:\/|$)|^\/contact-emails\/(?:confirm|stop)(?:\/|$)/i;

const linkHash = (url: string) => createHash('sha256').update(url).digest('hex');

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

/** Validates and normalizes a clicked URL for LINK_CLICKED triggers, ignoring system links. */
export function triggerEligibleLink(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const link = value.trim();
  if (!/^https?:\/\/[^/\s]+/i.test(link) || /\s/.test(link) || !URL.canParse(link)) return null;
  const { pathname } = new URL(link);
  if (isSystemLinkPath(pathname)) return null;
  return link.slice(0, MAX_LINK_LENGTH);
}

export type LinkClickSource =
  | { kind: 'NEWSLETTER'; sendId: string; postId: string | null }
  | { kind: 'AUTOMATION'; deliveryId: string; automationId: string; enrollmentId: string };

export type LinkClickInput = {
  publicationId: string;
  subscriberId: string;
  url: string;
  occurredAt: Date;
  source: LinkClickSource;
};

type CausalContext = {
  causalDepth?: unknown;
  causalChain?: unknown;
};

/**
 * Captures durable LINK_CLICKED signals in the same transaction as an accepted email click.
 * Caller holds the subscriber lock (and shared registry lock when outside settle()).
 * Deduplicates per delivery and link, ignores system links and inactive readers, prevents
 * self-triggers and indirect cycles, and enforces MAX_CLICK_CHAIN_DEPTH.
 */
export async function recordLinkClickSignals(tx: Tx, input: LinkClickInput): Promise<number> {
  const cleanUrl = triggerEligibleLink(input.url);
  if (!cleanUrl) return 0;

  const settings = await tx.emailSettings.findUnique({
    where: { publicationId: input.publicationId },
    select: { trackClicks: true },
  });
  if (settings?.trackClicks === false) return 0;

  const reader = await tx.subscriber.findFirst({
    where: { publicationId: input.publicationId, id: input.subscriberId },
    select: { status: true, automationConsentEpoch: true },
  });
  if (!reader || reader.status !== 'ACTIVE') return 0;

  const { source } = input;
  const resourceFilter: Prisma.AutomationActivationGenerationWhereInput =
    source.kind === 'NEWSLETTER'
      ? {
          OR: [
            { triggerResourceId: null },
            { triggerResourceId: source.sendId },
            ...(source.postId ? [{ triggerResourceId: source.postId }] : []),
          ],
        }
      : { triggerResourceId: null };

  const openGenerations = await tx.automationActivationGeneration.findMany({
    where: {
      publicationId: input.publicationId,
      triggerType: 'LINK_CLICKED',
      closedAt: null,
      canceled: false,
      openedAt: { lte: input.occurredAt },
      automation: { deletedAt: null, state: 'ON' },
      ...resourceFilter,
    },
    select: {
      id: true,
      automationId: true,
      versionId: true,
      generation: true,
      version: { select: { graph: true } },
    },
  });
  if (!openGenerations.length) return 0;

  let nextDepth = 0;
  let nextChain: string[] = [];
  if (source.kind === 'AUTOMATION') {
    const enrollment = await tx.automationEnrollment.findUnique({
      where: { id: source.enrollmentId },
      select: { entryKind: true, entrySourceId: true },
    });
    let parentDepth = 0;
    let parentChain: string[] = [];
    if (enrollment?.entryKind === 'SIGNAL' && enrollment.entrySourceId) {
      const origin = await tx.automationSignal.findUnique({
        where: { id: enrollment.entrySourceId },
        select: { context: true },
      });
      const ctx = (origin?.context ?? null) as CausalContext | null;
      if (typeof ctx?.causalDepth === 'number' && Number.isInteger(ctx.causalDepth) && ctx.causalDepth >= 0) {
        parentDepth = ctx.causalDepth;
      }
      if (Array.isArray(ctx?.causalChain)) {
        parentChain = ctx.causalChain.filter((id): id is string => typeof id === 'string');
      }
    }
    nextDepth = parentDepth + 1;
    if (nextDepth > MAX_CLICK_CHAIN_DEPTH) return 0;
    nextChain = [...parentChain, source.automationId];
  }

  const matched = openGenerations.filter((gen) => {
    const trigger = (gen.version.graph as unknown as WorkflowGraph).trigger;
    if (trigger.type !== 'LINK_CLICKED') return false;
    if (trigger.url !== null && trigger.url !== cleanUrl) return false;
    if (source.kind === 'NEWSLETTER') {
      if (trigger.sendId && trigger.sendId !== source.sendId) return false;
      if (trigger.postId && trigger.postId !== source.postId) return false;
      return true;
    }
    if (trigger.sendId || trigger.postId) return false;
    if (gen.automationId === source.automationId) return false;
    if (nextChain.includes(gen.automationId)) return false;
    return true;
  });
  if (!matched.length) return 0;

  const hash = linkHash(cleanUrl);
  const eventKey =
    source.kind === 'NEWSLETTER'
      ? `click:nl:${source.sendId}:${input.subscriberId}:${hash}`
      : `click:auto:${source.deliveryId}:${hash}`;

  const context: Prisma.InputJsonObject =
    source.kind === 'NEWSLETTER'
      ? {
          sourceKind: 'NEWSLETTER',
          sendId: source.sendId,
          postId: source.postId,
          url: cleanUrl,
          causalDepth: 0,
          causalChain: [],
        }
      : {
          sourceKind: 'AUTOMATION',
          deliveryId: source.deliveryId,
          sourceAutomationId: source.automationId,
          url: cleanUrl,
          causalDepth: nextDepth,
          causalChain: nextChain,
        };

  const { count } = await tx.automationSignal.createMany({
    data: matched.map((gen) => ({
      publicationId: input.publicationId,
      automationId: gen.automationId,
      versionId: gen.versionId,
      generationId: gen.id,
      generation: gen.generation,
      sourceKind: 'LINK_CLICKED',
      eventKey,
      subscriberId: input.subscriberId,
      consentEpoch: reader.automationConsentEpoch,
      occurredAt: input.occurredAt,
      availableAt: input.occurredAt,
      context,
    })),
    skipDuplicates: true,
  });
  return count;
}

export type FreeOpenInput = {
  publicationId: string;
  subscriberId: string;
  sourceKind: 'NEWSLETTER' | 'AUTOMATION';
  deliveryKey: string;
  occurredAt: Date;
};

/**
 * Records a first eligible email open while the reader is FREE and emits a
 * FREE_OPEN_THRESHOLD signal once when distinct post-activation opens reach the threshold.
 * Caller must hold a serializing lock on the subscriber row (FOR NO KEY UPDATE).
 */
export async function recordFreeOpenThresholdSignals(tx: Tx, input: FreeOpenInput): Promise<number> {
  const settings = await tx.emailSettings.findUnique({
    where: { publicationId: input.publicationId },
    select: { trackOpens: true },
  });
  if (settings?.trackOpens === false) return 0;

  const reader = await tx.subscriber.findFirst({
    where: { publicationId: input.publicationId, id: input.subscriberId },
    select: { status: true, tier: true, automationConsentEpoch: true },
  });
  if (!reader || reader.status !== 'ACTIVE' || reader.tier !== 'FREE') return 0;

  const openGenerations = await tx.automationActivationGeneration.findMany({
    where: {
      publicationId: input.publicationId,
      triggerType: 'FREE_OPEN_THRESHOLD',
      closedAt: null,
      canceled: false,
      openedAt: { lte: input.occurredAt },
      automation: { deletedAt: null, state: 'ON' },
    },
    select: {
      id: true,
      automationId: true,
      versionId: true,
      generation: true,
      openedAt: true,
      version: { select: { graph: true } },
    },
  });
  if (!openGenerations.length) return 0;

  const targets = openGenerations.flatMap((gen) => {
    const trigger = (gen.version.graph as unknown as WorkflowGraph).trigger;
    if (trigger.type !== 'FREE_OPEN_THRESHOLD') return [];
    const threshold = trigger.count;
    return [
      {
        ...gen,
        threshold,
        eventKey: `free_open_threshold:${input.subscriberId}:${threshold}`,
      },
    ];
  });
  if (!targets.length) return 0;

  // Skip automations that already recorded this reader's crossing for that threshold.
  const existing = await tx.automationSignal.findMany({
    where: {
      publicationId: input.publicationId,
      subscriberId: input.subscriberId,
      automationId: { in: targets.map((t) => t.automationId) },
      eventKey: { in: [...new Set(targets.map((t) => t.eventKey))] },
    },
    select: { automationId: true, eventKey: true },
  });
  const alreadySignaled = new Set(existing.map((e) => `${e.automationId}:${e.eventKey}`));
  const pending = targets.filter((t) => !alreadySignaled.has(`${t.automationId}:${t.eventKey}`));
  if (!pending.length) return 0;

  await tx.automationFreeOpen.createMany({
    data: [
      {
        publicationId: input.publicationId,
        subscriberId: input.subscriberId,
        sourceKind: input.sourceKind,
        deliveryKey: input.deliveryKey,
        openedAt: input.occurredAt,
      },
    ],
    skipDuplicates: true,
  });

  const crossed: Prisma.AutomationSignalCreateManyInput[] = [];
  for (const gen of pending) {
    const stats = await tx.automationFreeOpen.aggregate({
      where: {
        publicationId: input.publicationId,
        subscriberId: input.subscriberId,
        openedAt: { gte: gen.openedAt },
      },
      _count: true,
      _max: { openedAt: true },
    });
    if (stats._count >= gen.threshold) {
      crossed.push({
        publicationId: input.publicationId,
        automationId: gen.automationId,
        versionId: gen.versionId,
        generationId: gen.id,
        generation: gen.generation,
        sourceKind: 'FREE_OPEN_THRESHOLD',
        eventKey: gen.eventKey,
        subscriberId: input.subscriberId,
        consentEpoch: reader.automationConsentEpoch,
        occurredAt: stats._max.openedAt ?? input.occurredAt,
        availableAt: stats._max.openedAt ?? input.occurredAt,
        context: {
          threshold: gen.threshold,
          distinctOpens: stats._count,
          sourceKind: input.sourceKind,
          deliveryKey: input.deliveryKey,
        },
      });
    }
  }
  if (!crossed.length) return 0;

  const { count } = await tx.automationSignal.createMany({
    data: crossed,
    skipDuplicates: true,
  });
  return count;
}
