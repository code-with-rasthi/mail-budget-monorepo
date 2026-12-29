import { Prisma } from '../generated/prisma/client.js';
import type { TriggerType } from './workflow.schemas.js';

type Tx = Prisma.TransactionClient;

export type AutomationSignalEvent = {
  eventKey: string;
  subscriberId: string;
  consentEpoch: number;
  occurredAt: Date;
  context?: Prisma.InputJsonObject;
};

/**
 * Captures durable automation signals for every currently open activation generation matching
 * `(publicationId, triggerType, triggerResourceId)` through the indexed open-trigger binding.
 * Call inside the same transaction as the domain change while holding the shared automation
 * registry lock. Payment amounts, Stripe IDs and account details must never be passed here.
 */
export async function recordSignals(
  tx: Tx,
  input: {
    publicationId: string;
    triggerType: TriggerType;
    triggerResourceId?: string | null;
    events: readonly AutomationSignalEvent[];
  },
): Promise<number> {
  if (!input.events.length) return 0;
  const openGenerations = await tx.automationActivationGeneration.findMany({
    where: {
      publicationId: input.publicationId,
      triggerType: input.triggerType,
      triggerResourceId: input.triggerResourceId ?? null,
      closedAt: null,
      canceled: false,
      automation: { deletedAt: null, state: 'ON' },
    },
    select: { id: true, automationId: true, versionId: true, generation: true },
  });
  if (!openGenerations.length) return 0;

  const { count } = await tx.automationSignal.createMany({
    data: openGenerations.flatMap((gen) =>
      input.events.map((event) => ({
        publicationId: input.publicationId,
        automationId: gen.automationId,
        versionId: gen.versionId,
        generationId: gen.id,
        generation: gen.generation,
        sourceKind: input.triggerType,
        eventKey: event.eventKey,
        subscriberId: event.subscriberId,
        consentEpoch: event.consentEpoch,
        occurredAt: event.occurredAt,
        availableAt: event.occurredAt,
        ...(event.context !== undefined ? { context: event.context } : {}),
      })),
    ),
    skipDuplicates: true,
  });
  return count;
}

/**
 * Set-wise SQL INSERT for high-volume sources (such as segment membership diffs and manual
 * imports) so signals are written in the same statement without materializing rows in JS.
 * `eventsQuery` must select `(event_key, subscriber_id, consent_epoch, occurred_at)`.
 * Call only inside a transaction holding the shared automation registry lock.
 */
export function recordSignalsFromQuerySql(input: {
  publicationId: string;
  triggerType: TriggerType;
  triggerResourceId?: string | null;
  eventsQuery: Prisma.Sql;
}): Prisma.Sql {
  const resourceFilter = input.triggerResourceId
    ? Prisma.sql`g.trigger_resource_id = ${input.triggerResourceId}::uuid`
    : Prisma.sql`g.trigger_resource_id IS NULL`;
  return Prisma.sql`
    INSERT INTO automation_signals (
      id, publication_id, automation_id, version_id, generation_id, generation,
      source_kind, event_key, subscriber_id, consent_epoch, occurred_at, available_at
    )
    SELECT
      gen_random_uuid(),
      g.publication_id,
      g.automation_id,
      g.version_id,
      g.id,
      g.generation,
      ${input.triggerType},
      e.event_key,
      e.subscriber_id,
      e.consent_epoch,
      e.occurred_at,
      e.occurred_at
    FROM automation_activation_generations g
    JOIN automations a
      ON a.publication_id = g.publication_id AND a.id = g.automation_id
    CROSS JOIN (${input.eventsQuery}) e
    WHERE g.publication_id = ${input.publicationId}::uuid
      AND g.trigger_type = ${input.triggerType}
      AND ${resourceFilter}
      AND g.closed_at IS NULL
      AND NOT g.canceled
      AND a.deleted_at IS NULL
      AND a.state = 'ON'::"AutomationState"
    ON CONFLICT (publication_id, event_key, automation_id) DO NOTHING
  `;
}

/**
 * Captures durable SIGNUP signals for every currently open SIGNUP activation generation of
 * the publication, inside the subscriber creation transaction. Call only for a genuinely
 * new eligible website subscriber while holding the shared automation registry lock.
 */
export function recordSignupSignals(
  tx: Tx,
  input: {
    publicationId: string;
    subscriberId: string;
    consentEpoch: number;
    occurredAt: Date;
  },
): Promise<number> {
  return recordSignals(tx, {
    publicationId: input.publicationId,
    triggerType: 'SIGNUP',
    triggerResourceId: null,
    events: [
      {
        eventKey: `signup:${input.subscriberId}`,
        subscriberId: input.subscriberId,
        consentEpoch: input.consentEpoch,
        occurredAt: input.occurredAt,
      },
    ],
  });
}
