import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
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

/** Waits for other changes to this reader. False when the reader no longer exists. */
export async function lockSubscriber(tx: Prisma.TransactionClient, id: string) {
  const rows = await tx.$queryRaw<unknown[]>`
    SELECT id FROM subscribers WHERE id = ${id}::uuid FOR UPDATE
  `;
  return rows.length > 0;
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
      const subscriberId =
        origin.subscriberId && (await lockSubscriber(tx, origin.subscriberId))
          ? origin.subscriberId
          : null;
      const copy = { ...state, checkedAt: askedAt };
      if (checkout) {
        // Skipped when the same message, delivered twice, was saved while we waited.
        await tx.readerSubscription.createMany({
          data: {
            ...copy,
            publicationId: checkout.publicationId,
            subscriberId,
            planId: checkout.planId,
            planName: checkout.planName,
            stripeAccountId,
            stripeSubscriptionId,
            nextCheckAt: new Date(askedAt.getTime() + DAY_MS),
          },
          skipDuplicates: true,
        });
        await tx.readerCheckout.updateMany({
          where: { id: checkout.id, closedAt: null },
          data: { closedAt: new Date() },
        });
      }
      // An answer to an earlier question never replaces a later one.
      await tx.readerSubscription.updateMany({
        where: { stripeSubscriptionId, checkedAt: { lte: askedAt } },
        data: copy,
      });
      if (!subscriberId) return;
      const all = await tx.readerSubscription.findMany({
        where: { subscriberId },
        select: { status: true },
      });
      const tier = tierFor(all.map(({ status }) => status));
      // Only the tier: paying says nothing about wanting emails.
      await tx.subscriber.updateMany({
        where: { id: subscriberId, tier: { not: tier } },
        data: { tier },
      });
    });
  }

  private find(stripeSubscriptionId: string) {
    return this.prisma.readerSubscription.findUnique({ where: { stripeSubscriptionId } });
  }
}
