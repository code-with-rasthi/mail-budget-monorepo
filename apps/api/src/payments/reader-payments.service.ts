import { Injectable } from '@nestjs/common';
import { lockAutomationRegistryShared } from '../automations/automation-registry-lock.js';
import { recordSignals } from '../automations/automation-signals.js';
import type { BillingPeriod, Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  markNewPaymentProblems,
  paymentProblemSignalEvent,
  samePaymentStates,
  withSameMillisecondRetry,
} from './payment-problem.js';
import { historyQuery, overviewQuery, type HistoryItem, type OverviewRow } from './payment-reports.js';
import type { PaymentHistoryQuery } from './payments.schemas.js';
import type { PaymentState } from './reader-payment-state.js';
import { lockSubscriberRow, PAYMENT_TX_OPTIONS } from './reader-subscriptions.service.js';
import { StripeGateway, type StripeWebhookEvent } from './stripe-gateway.js';

/** Keeps our copy of readers' Stripe invoices equal to what Stripe says. Never touches subscriber tier. */
@Injectable()
export class ReaderPaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stripe: StripeGateway,
  ) {}

  async overview(publicationId: string) {
    const { timezone } = await this.prisma.publication.findUniqueOrThrow({
      where: { id: publicationId }, select: { timezone: true },
    });
    const rows = await this.prisma.$queryRaw<OverviewRow[]>(overviewQuery(publicationId, new Date(), timezone));
    const current = rows.at(-1)!;
    const { paidReaders, atStart, during, totalReaders, cents, startCents, failed, nextAttemptAt } = current;
    const stopped = during - paidReaders;
    return {
      paidReaders: { now: paidReaders, changeThisMonth: paidReaders - atStart },
      totalReaders,
      monthlyEarnings: { cents, changeCents: cents - startCents, currency: 'USD' },
      stoppedThisMonth: {
        readers: stopped,
        percent: during ? Math.round(stopped * 1000 / during) / 10 : null,
      },
      months: rows.map(({ month, paidReaders }) => ({ month, paidReaders })),
      failedCards: { readers: failed, nextAttemptAt },
    };
  }

  async history(publicationId: string, query: PaymentHistoryQuery) {
    const rows = await this.prisma.$queryRaw<HistoryItem[]>(historyQuery(publicationId, query));
    const items = rows.slice(0, query.limit);
    return { items, next: rows.length > items.length ? items.at(-1)!.id : null };
  }

  async handleEvent({ account, subscriptionId, customerId }: StripeWebhookEvent) {
    if (!account) return;
    if (subscriptionId) return this.sync(account, subscriptionId);
    if (!customerId) return;
    // A charge has no invoice id in this Stripe API version, so re-read every saved subscription of this customer.
    const subscriptions = await this.prisma.readerSubscription.findMany({
      where: { stripeAccountId: account, stripeCustomerId: customerId },
      select: { stripeSubscriptionId: true },
    });
    let firstError: unknown;
    for (const { stripeSubscriptionId } of subscriptions) {
      try {
        await this.sync(account, stripeSubscriptionId);
      } catch (err) {
        firstError ??= err;
      }
    }
    if (firstError !== undefined) throw firstError;
  }

  /** Separated so tests can exercise same-millisecond invoice read ties deterministically. */
  protected now(): Date {
    return new Date();
  }

  /** Reads this subscription's invoices from Stripe now and saves them. Safe to repeat, in any order. */
  async sync(stripeAccountId: string, stripeSubscriptionId: string) {
    await withSameMillisecondRetry(async () => {
      const subscription = await this.prisma.readerSubscription.findUnique({
        where: { stripeSubscriptionId },
        select: { id: true, publicationId: true, subscriberId: true, stripeAccountId: true, billingPeriod: true },
      });
      // Only subscriptions we sold, on the account we sold them on. An invoice event can arrive
      // before checkout.session.completed creates the row; that later message syncs payments.
      if (subscription?.stripeAccountId !== stripeAccountId) return 'done';

      const askedAt = this.now();
      const payments = await this.stripe.readPayments(stripeAccountId, stripeSubscriptionId);
      if (!payments) return 'done';
      return this.save(subscription, payments, askedAt);
    });
  }

  private async save(
    subscription: { id: string; publicationId: string; subscriberId: string | null; billingPeriod: BillingPeriod },
    payments: PaymentState[],
    askedAt: Date,
  ): Promise<'done' | 'retry'> {
    return this.prisma.$transaction(async (tx) => {
      await lockAutomationRegistryShared(tx, subscription.publicationId);
      const subscriber = subscription.subscriberId
        ? await lockSubscriberRow(tx, subscription.subscriberId)
        : null;

      // Serializes writes for this subscription and rejects answers older than one already saved.
      const [lockedSub] = await tx.readerSubscription.updateManyAndReturn({
        where: { id: subscription.id, OR: [{ paymentsCheckedAt: null }, { paymentsCheckedAt: { lt: askedAt } }] },
        data: { paymentsCheckedAt: askedAt },
        select: { id: true, status: true, subscriberId: true },
      });
      if (!lockedSub) {
        const stored = await tx.readerSubscription.findUnique({
          where: { id: subscription.id },
          select: { paymentsCheckedAt: true },
        });
        if (stored?.paymentsCheckedAt?.getTime() === askedAt.getTime()) {
          const existing = await tx.readerPayment.findMany({
            where: { subscriptionId: subscription.id },
            select: {
              stripeInvoiceId: true,
              status: true,
              amountCents: true,
              refundedCents: true,
              currency: true,
              periodStart: true,
              periodEnd: true,
              attemptCount: true,
              nextAttemptAt: true,
              invoicedAt: true,
              paidAt: true,
            },
          });
          if (!samePaymentStates(existing, payments)) return 'retry' as const;
        }
        return 'done' as const;
      }

      const toInsert: Prisma.ReaderPaymentCreateManyInput[] = [];
      for (const { stripeInvoiceId, billingPeriod, ...rest } of payments) {
        const data = { ...rest, checkedAt: askedAt };
        const { count: updated } = await tx.readerPayment.updateMany({
          where: { stripeInvoiceId, subscriptionId: subscription.id },
          data,
        });
        // Never insert a $0 or never-seen voided invoice; saved ones were updated above.
        if (updated === 0 && rest.amountCents > 0 && rest.status !== 'VOID') {
          toInsert.push({
            ...data, publicationId: subscription.publicationId, subscriptionId: subscription.id,
            stripeInvoiceId, billingPeriod: billingPeriod ?? subscription.billingPeriod,
          });
        }
      }
      if (toInsert.length) await tx.readerPayment.createMany({ data: toInsert, skipDuplicates: true });

      const occurredAt = new Date();
      // Mark newly qualifying failed-card invoices even if no automation matches or the reader is inactive.
      const newlyMarked =
        lockedSub.status === 'PAST_DUE'
          ? await markNewPaymentProblems(tx, {
              publicationId: subscription.publicationId,
              subscriptionId: subscription.id,
              markedAt: occurredAt,
            })
          : [];

      if (
        newlyMarked.length &&
        lockedSub.subscriberId &&
        subscriber &&
        subscriber.status === 'ACTIVE'
      ) {
        await recordSignals(tx, {
          publicationId: subscription.publicationId,
          triggerType: 'PAYMENT_PROBLEM',
          triggerResourceId: null,
          events: newlyMarked.map((paymentId) =>
            paymentProblemSignalEvent(paymentId, subscriber, occurredAt),
          ),
        });
      }
      return 'done' as const;
    }, PAYMENT_TX_OPTIONS);
  }
}
