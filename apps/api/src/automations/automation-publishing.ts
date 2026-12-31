import type { Prisma } from '../generated/prisma/client.js';
import type { WorkflowGraph, WorkflowTrigger } from './workflow.schemas.js';

type Tx = Prisma.TransactionClient;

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

export async function freezeVersion(
  tx: Tx,
  key: { publicationId: string; automationId: string },
  graph: WorkflowGraph,
  sourceRevision: number,
  publishedById: string,
  activationMetadata: Prisma.InputJsonValue,
  inheritedWelcomePolicy = false,
) {
  const { _max } = await tx.automationVersion.aggregate({ where: key, _max: { number: true } });
  return tx.automationVersion.create({
    data: {
      ...key,
      number: (_max.number ?? 0) + 1,
      schemaVersion: graph.schemaVersion,
      sourceRevision,
      graph: graph as Prisma.InputJsonValue,
      emailRevisionIds: graph.steps.flatMap((step) => step.type === 'EMAIL' && step.emailRevisionId ? [step.emailRevisionId] : []),
      triggerType: graph.trigger.type,
      triggerResourceId: triggerResourceIdOf(graph.trigger),
      activationMetadata,
      inheritedWelcomePolicy,
      publishedById,
    },
    select: { id: true, number: true, triggerType: true, triggerResourceId: true },
  });
}

export async function openGeneration(
  tx: Tx,
  key: { publicationId: string; automationId: string },
  version: { id: string; triggerType: string; triggerResourceId: string | null },
  openedAt: Date,
  welcomePolicy: string | null,
) {
  const { _max } = await tx.automationActivationGeneration.aggregate({ where: key, _max: { generation: true } });
  return tx.automationActivationGeneration.create({
    data: {
      ...key,
      generation: (_max.generation ?? 0) + 1,
      versionId: version.id,
      triggerType: version.triggerType,
      triggerResourceId: version.triggerResourceId,
      openedAt,
      welcomePolicy,
    },
    select: { id: true, generation: true, openedAt: true },
  });
}

export async function retireGenerationForPublish(
  tx: Tx,
  key: { publicationId: string; automationId: string },
  now: Date,
) {
  await tx.automationActivationGeneration.updateMany({
    where: { ...key, closedAt: null },
    data: { closedAt: now, acceptsPinnedAdmissions: true },
  });
}
