import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { lockAutomationRegistryShared } from '../automations/automation-registry-lock.js';
import { recordSignals } from '../automations/automation-signals.js';
import type {
  Prisma,
  ReaderSubscriptionStatus,
  SubscriberStatus,
} from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  paymentProblemSignalEvent,
  paymentTierTransitions,
} from './payment-problem.js';
import { ENDED_STATUSES, tierFor } from './reader-subscription-state.js';
import { StripeGateway, type StripeWebhookEvent } from './stripe-gateway.js';

const DAY_MS = 24 * 60 * 60_000;
const SUBSCRIPTION_EVENTS = new Set([
  'checkout.session.completed',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'customer.subscription.paused',
  'customer.subscription.resumed',
]);

export type LockedSubscriberRow = {
  id: string;
  status: SubscriberStatus;
  automationConsentEpoch: number;
};

/**
 * Waits for other changes to this reader in canonical lock order (before reader_subscriptions
 * and reader_payments). Null when the reader no longer exists.
 */
export async function lockSubscriberRow(
  tx: Prisma.TransactionClient,
  id: string,
): Promise<LockedSubscriberRow | null> {
  const [row] = await tx.$queryRaw<LockedSubscriberRow[]>`
    SELECT id, status::text AS status, automation_consent_epoch AS "automationConsentEpoch"
    FROM subscribers
    WHERE id = ${id}::uuid
    FOR NO KEY UPDATE
  `;
  return row ?? null;
}

/** Waits for other changes to this reader. False when the reader no longer exists. */
export async function lockSubscriber(tx: Prisma.TransactionClient, id: string) {
  return (await lockSubscriberRow(tx, id)) !== null;
}

/** Keeps our copy of readers' subscriptions, and `Subscriber.tier`, equal to what Stripe says. */
@Injectable()
export class ReaderSubscriptionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stripe: StripeGateway,
  ) {}

  /** A subscription that has not ended, so the reader must not buy another one. */
  async hasRunning(db: Pick<Prisma.TransactionClient, 'readerSubscription'>, subscriberId: string) {
    const running = await db.readerSubscription.findFirst({
      where: { subscriberId, status: { notIn: ENDED_STATUSES } },
      select: { id: true },
    });
    return running !== null;
  }

  async handleEvent({ type, account, subscriptionId, checkoutId }: StripeWebhookEvent) {
    if (!account || !subscriptionId || !SUBSCRIPTION_EVENTS.has(type)) return;
    // The owner may sell other things with the same Stripe account.
    if (!checkoutId && !(await this.find(subscriptionId))) return;
    await this.sync(account, subscriptionId);
  }

  /** Reads the subscription from Stripe now and saves it. Safe to repeat, in any order. */
  async sync(stripeAccountId: string, stripeSubscriptionId: string) {
    const askedAt = new Date();
    const answer = await this.stripe.readSubscription(stripeAccountId, stripeSubscriptionId);
    if (!answer) return;
    const { checkoutId, state } = answer;
    const saved = await this.find(stripeSubscriptionId);
    const checkout =
      !saved && z.uuid().safeParse(checkoutId).success
        ? await this.prisma.readerCheckout.findUnique({ where: { id: checkoutId! } })
        : null;
    // Another account can write anything in its own metadata; only the one we sent the reader to counts.
    const origin = saved ?? checkout;
    if (origin?.stripeAccountId !== stripeAccountId) return;

    await this.prisma.$transaction(async (tx) => {
      await lockAutomationRegistryShared(tx, origin.publicationId);
      const subscriber = origin.subscriberId
        ? await lockSubscriberRow(tx, origin.subscriberId)
        : null;
      const subscriberId = subscriber?.id ?? null;

      const beforeSubs = subscriberId
        ? await tx.readerSubscription.findMany({
            where: { subscriberId },
            select: { stripeSubscriptionId: true, planId: true, status: true },
          })
        : [];
      const beforeThis = beforeSubs.find((s) => s.stripeSubscriptionId === stripeSubscriptionId);

      const copy = { ...state, checkedAt: askedAt };
      let savedSub:
        | { id: string; status: ReaderSubscriptionStatus; transitionSeq: number }
        | undefined;
      if (checkout) {
        // Skipped when the same message, delivered twice, was saved while we waited.
        const [created] = await tx.readerSubscription.createManyAndReturn({
          data: {
            ...copy,
            publicationId: checkout.publicationId,
            subscriberId,
            planId: checkout.planId,
            planName: checkout.planName,
            stripeAccountId,
            stripeSubscriptionId,
            transitionSeq: 1,
            nextCheckAt: new Date(askedAt.getTime() + DAY_MS),
          },
          skipDuplicates: true,
          select: { id: true, status: true, transitionSeq: true },
        });
        savedSub = created;
        await tx.readerCheckout.updateMany({
          where: { id: checkout.id, closedAt: null },
          data: { closedAt: new Date() },
        });
      }
      if (!savedSub) {
        // An answer to an earlier question never replaces a later one.
        const [updated] = await tx.readerSubscription.updateManyAndReturn({
          where: { stripeSubscriptionId, checkedAt: { lte: askedAt } },
          data: { ...copy, transitionSeq: { increment: 1 } },
          select: { id: true, status: true, transitionSeq: true },
        });
        savedSub = updated;
      }
      if (!savedSub || !subscriberId || !subscriber) return;

      const afterSubs = await tx.readerSubscription.findMany({
        where: { subscriberId },
        select: { planId: true, status: true },
      });
      const tier = tierFor(afterSubs.map(({ status }) => status));
      // Only the tier: paying says nothing about wanting emails.
      await tx.subscriber.updateMany({
        where: { id: subscriberId, tier: { not: tier } },
        data: { tier },
      });

      if (subscriber.status !== 'ACTIVE') return;

      const transitions = paymentTierTransitions(beforeSubs, afterSubs);
      for (const { triggerType, planId } of transitions) {
        await recordSignals(tx, {
          publicationId: origin.publicationId,
          triggerType,
          triggerResourceId: planId,
          events: [
            {
              eventKey: `${triggerType.toLowerCase()}:${savedSub.id}:${planId ?? 'any'}:${savedSub.transitionSeq}`,
              subscriberId,
              consentEpoch: subscriber.automationConsentEpoch,
              occurredAt: askedAt,
            },
          ],
        });
      }

      // Reconcile PAYMENT_PROBLEM when the subscription enters PAST_DUE after an OPEN failed invoice arrived first.
      if (beforeThis?.status !== 'PAST_DUE' && savedSub.status === 'PAST_DUE') {
        const failedInvoices = await tx.readerPayment.findMany({
          where: {
            publicationId: origin.publicationId,
            subscriptionId: savedSub.id,
            status: 'OPEN',
            attemptCount: { gt: 0 },
          },
          select: { id: true },
        });
        if (failedInvoices.length) {
          await recordSignals(tx, {
            publicationId: origin.publicationId,
            triggerType: 'PAYMENT_PROBLEM',
            triggerResourceId: null,
            events: failedInvoices.map(({ id }) =>
              paymentProblemSignalEvent(id, subscriber, askedAt),
            ),
          });
        }
      }
    });
  }

  private find(stripeSubscriptionId: string) {
    return this.prisma.readerSubscription.findUnique({ where: { stripeSubscriptionId } });
  }
}
