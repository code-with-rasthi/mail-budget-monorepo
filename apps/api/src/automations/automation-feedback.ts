import { createHash } from 'node:crypto';
import type { AutomationDelivery, EmailEventType, Prisma } from '../generated/prisma/client.js';
import {
  recordFreeOpenThresholdSignals,
  recordLinkClickSignals,
} from './automation-engagement-triggers.js';
import type { WorkflowGraph } from './workflow.schemas.js';

type Tx = Prisma.TransactionClient;

/** The SES message tag with the delivery's id, for events that come before the message id is saved. */
export const DELIVERY_TAG = 'automation_delivery';

/** More than a reader could cause while an email is being saved. */
const MOST_UNMATCHED = 100;

export type AutomationFeedback = {
  messageId: string;
  /** Null when the event only proves that the provider accepted the email. */
  type: EmailEventType | null;
  url: string | null;
  sentAt: Date;
  occurredAt: Date;
  receivedAt: Date;
};

export const linkKey = (url: string) => createHash('sha256').update(url).digest('hex');

/**
 * Applies a provider event to an automation email. The caller locked the reader, as whoever sends
 * the email or runs its checks does. Safe to repeat, and in any order.
 */
export async function recordFeedback(tx: Tx, deliveryId: string, event: AutomationFeedback) {
  // Whoever ends the run may not have the reader. Waiting for them here keeps a late observation out.
  await tx.$queryRaw`
    SELECT 1 FROM automation_enrollments
    WHERE id = (SELECT enrollment_id FROM automation_deliveries WHERE id = ${deliveryId}::uuid)
    FOR NO KEY UPDATE`;
  await tx.$queryRaw`SELECT 1 FROM automation_deliveries WHERE id = ${deliveryId}::uuid FOR UPDATE`;
  const delivery = await tx.automationDelivery.findUnique({ where: { id: deliveryId } });
  if (!delivery) return;
  if (delivery.messageId) {
    if (delivery.messageId === event.messageId) await apply(tx, delivery, event);
    return;
  }
  if (delivery.state === 'QUEUED' || delivery.state === 'SENDING') return keep(tx, delivery, event);
  await apply(tx, await proveAccepted(tx, delivery, event), event);
}

/** Applies what came early, once an email is no longer being sent. Call it with the reader and email locked. */
export async function applyUnmatched(tx: Tx, deliveryId: string) {
  const where = { deliveryId };
  const events = await tx.automationUnmatchedEvent.findMany({ where, orderBy: { id: 'asc' } });
  if (!events.length) return;
  for (const event of events) {
    let delivery = await tx.automationDelivery.findUniqueOrThrow({ where: { id: deliveryId } }); // as the last one left it
    if (!delivery.messageId) delivery = await proveAccepted(tx, delivery, event);
    if (delivery.messageId === event.messageId) delivery = (await apply(tx, delivery, event)) ?? delivery;
  }
  await tx.automationUnmatchedEvent.deleteMany({ where });
}

async function keep(tx: Tx, delivery: AutomationDelivery, event: AutomationFeedback) {
  const { id: deliveryId, publicationId } = delivery;
  const { messageId, occurredAt } = event;
  const { type, url } = (await counts(tx, delivery, event.type)) ? event : { type: null, url: null };
  const kept = await tx.automationUnmatchedEvent.findMany({ where: { deliveryId }, take: MOST_UNMATCHED });
  const same = kept.some(
    (k) => k.messageId === messageId && k.type === type && k.url === url && k.occurredAt.getTime() === occurredAt.getTime(),
  );
  if (same) return;
  if (kept.length < MOST_UNMATCHED)
    await tx.automationUnmatchedEvent.create({ data: { ...event, type, url, deliveryId, publicationId } });
  // Lost, so a check can't take what it doesn't see for a "no".
  else await tx.automationDelivery.update({ where: { id: deliveryId }, data: { opensIncomplete: true, clicksIncomplete: true } });
}

/** Opens and clicks count as for newsletters: tracked when it was sent, and not turned off since. */
async function counts(tx: Tx, { publicationId, trackOpens, trackClicks }: AutomationDelivery, type: EmailEventType | null) {
  if (type !== 'OPENED' && type !== 'CLICKED') return true;
  const now = await tx.emailSettings.findUnique({ where: { publicationId }, select: { trackOpens: true, trackClicks: true } });
  return type === 'OPENED' ? !!trackOpens && now?.trackOpens !== false : !!trackClicks && now?.trackClicks !== false;
}

/** We didn't know, or thought it wasn't sent. Its run ended with that and stays so. */
function proveAccepted(tx: Tx, { id }: AutomationDelivery, { messageId, sentAt }: AutomationFeedback) {
  return tx.automationDelivery.update({
    where: { id },
    data: { state: 'ACCEPTED', messageId, acceptedAt: sentAt, error: null },
  });
}

async function apply(tx: Tx, delivery: AutomationDelivery, { type, url, occurredAt, receivedAt }: AutomationFeedback) {
  const { id: deliveryId, publicationId } = delivery;
  const first = (known: Date | null) => (known && known <= occurredAt ? known : occurredAt);
  const save = (data: Prisma.AutomationDeliveryUpdateInput) => tx.automationDelivery.update({ where: { id: deliveryId }, data });
  switch (type) {
    case 'DELIVERED':
      return save({ deliveredAt: first(delivery.deliveredAt) });
    case 'BOUNCED':
      return save({ bouncedAt: first(delivery.bouncedAt) });
    case 'COMPLAINED':
      return save({ complainedAt: first(delivery.complainedAt) });
    case 'OPENED':
    case 'CLICKED': {
      const opened = type === 'OPENED';
      if (!(await counts(tx, delivery, type))) return;
      const isFirstOpen = opened && delivery.openedAt === null;
      const last = delivery.lastOpenedAt;
      const updated = await save(
        opened
          ? { openedAt: first(delivery.openedAt), lastOpenedAt: last && last > occurredAt ? last : occurredAt }
          : { clickedAt: first(delivery.clickedAt) },
      );
      const key = opened ? '' : linkKey(url!);
      let isFirstClick = false;
      if (!opened) {
        const created = await tx.automationClick.createMany({
          data: [{ publicationId, deliveryId, url: url!, linkKey: key, clickedAt: occurredAt }],
          skipDuplicates: true,
        });
        isFirstClick = created.count > 0;
        await tx.automationClick.updateMany({
          where: { deliveryId, linkKey: key, clickedAt: { gt: occurredAt } },
          data: { clickedAt: occurredAt },
        });
      }
      if ((await openChecks(tx, delivery.enrollmentId, delivery.stepId)).some((rule) => rule.type === type && (!rule.key || rule.key === key)))
        await tx.automationObservation.createMany({
          data: [{ publicationId, deliveryId, kind: type, linkKey: key, occurredAt, receivedAt }],
          skipDuplicates: true,
        });
      if (isFirstOpen)
        await recordFreeOpenThresholdSignals(tx, { publicationId, subscriberId: delivery.subscriberId, sourceKind: 'AUTOMATION', deliveryKey: deliveryId, occurredAt });
      else if (isFirstClick && url)
        await recordLinkClickSignals(tx, { publicationId, subscriberId: delivery.subscriberId, url, occurredAt, source: { kind: 'AUTOMATION', deliveryId, automationId: delivery.automationId, enrollmentId: delivery.enrollmentId } });
      return updated;
    }
  }
}

/** What the checks of a running run that aren't decided yet ask about one of its emails. */
async function openChecks(tx: Tx, enrollmentId: string, emailStepId: string) {
  const run = await tx.automationEnrollment.findUnique({
    where: { id: enrollmentId },
    select: {
      status: true,
      version: { select: { graph: true } },
      steps: { where: { stepType: 'CHECK', state: 'COMPLETED' }, select: { stepId: true } },
    },
  });
  if (run?.status !== 'RUNNING') return [];
  const decided = new Set(run.steps.map(({ stepId }) => stepId));
  return (run.version.graph as unknown as WorkflowGraph).steps.flatMap((step) => {
    if (step.type !== 'CHECK' || decided.has(step.id)) return [];
    const { rule } = step;
    if ((rule.type !== 'OPENED' && rule.type !== 'CLICKED') || rule.emailStepId !== emailStepId) return [];
    return { type: rule.type, key: rule.type === 'CLICKED' && rule.linkUrl ? linkKey(rule.linkUrl) : null };
  });
}

/** After a check is decided: drops what no other check of the run asks about. */
export async function forgetObservations(tx: Tx, enrollmentId: string, emailStepId: string) {
  const kinds = (await openChecks(tx, enrollmentId, emailStepId)).map(({ type }) => type);
  await tx.automationObservation.deleteMany({
    where: { delivery: { enrollmentId, stepId: emailStepId }, kind: { notIn: kinds } },
  });
}
