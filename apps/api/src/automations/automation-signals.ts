import type { Prisma } from '../generated/prisma/client.js';

type Tx = Prisma.TransactionClient;

/**
 * Captures durable SIGNUP signals for every currently open SIGNUP activation generation of
 * the publication, inside the subscriber creation transaction. Call only for a genuinely
 * new eligible website subscriber while holding the shared automation registry lock.
 */
export async function recordSignupSignals(
  tx: Tx,
  input: {
    publicationId: string;
    subscriberId: string;
    consentEpoch: number;
    occurredAt: Date;
  },
): Promise<number> {
  const openGenerations = await tx.automationActivationGeneration.findMany({
    where: {
      publicationId: input.publicationId,
      triggerType: 'SIGNUP',
      closedAt: null,
      canceled: false,
      automation: { deletedAt: null, state: 'ON' },
    },
    select: { id: true, automationId: true, versionId: true, generation: true },
  });
  if (!openGenerations.length) return 0;

  const { count } = await tx.automationSignal.createMany({
    data: openGenerations.map((gen) => ({
      publicationId: input.publicationId,
      automationId: gen.automationId,
      versionId: gen.versionId,
      generationId: gen.id,
      generation: gen.generation,
      sourceKind: 'SIGNUP',
      eventKey: `signup:${input.subscriberId}`,
      subscriberId: input.subscriberId,
      consentEpoch: input.consentEpoch,
      occurredAt: input.occurredAt,
    })),
    skipDuplicates: true,
  });
  return count;
}
