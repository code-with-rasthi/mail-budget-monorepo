import { Injectable } from '@nestjs/common';
import type { BillingPeriod, Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { PaymentState } from './reader-payment-state.js';
import { StripeGateway, type StripeWebhookEvent } from './stripe-gateway.js';

/** Keeps our copy of readers' Stripe invoices equal to what Stripe says. Never touches subscriber tier. */
@Injectable()
export class ReaderPaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stripe: StripeGateway,
  ) {}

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

  /** Reads this subscription's invoices from Stripe now and saves them. Safe to repeat, in any order. */
  async sync(stripeAccountId: string, stripeSubscriptionId: string) {
    const subscription = await this.prisma.readerSubscription.findUnique({
      where: { stripeSubscriptionId },
      select: { id: true, publicationId: true, stripeAccountId: true, billingPeriod: true },
    });
    // Only subscriptions we sold, on the account we sold them on. An invoice event can arrive
    // before checkout.session.completed creates the row; that later message syncs payments.
    if (subscription?.stripeAccountId !== stripeAccountId) return;

    const askedAt = new Date();
    const payments = await this.stripe.readPayments(stripeAccountId, stripeSubscriptionId);
    if (payments) await this.save(subscription, payments, askedAt);
  }

  private async save(
    subscription: { id: string; publicationId: string; billingPeriod: BillingPeriod },
    payments: PaymentState[],
    askedAt: Date,
  ) {
    const toInsert: Prisma.ReaderPaymentCreateManyInput[] = [];
    const toUpdate: { stripeInvoiceId: string; data: Prisma.ReaderPaymentUpdateManyMutationInput }[] = [];

    for (const { stripeInvoiceId, billingPeriod, ...rest } of payments) {
      const copy = { ...rest, billingPeriod: billingPeriod ?? subscription.billingPeriod, checkedAt: askedAt };
      // Never insert a $0 or never-seen voided invoice; a saved invoice that is later voided still updates.
      if (rest.amountCents > 0 && rest.status !== 'VOID') {
        toInsert.push({ ...copy, publicationId: subscription.publicationId, subscriptionId: subscription.id, stripeInvoiceId });
      }
      if (rest.amountCents > 0 || rest.status === 'VOID') toUpdate.push({ stripeInvoiceId, data: copy });
    }
    if (!toInsert.length && !toUpdate.length) return;
    // Fixed lock order prevents deadlocks when two deliveries arrive together.
    toUpdate.sort((a, b) => a.stripeInvoiceId.localeCompare(b.stripeInvoiceId));

    await this.prisma.$transaction(async (tx) => {
      if (toInsert.length) {
        // Skipped when the same message, delivered twice, was saved while we waited.
        await tx.readerPayment.createMany({ data: toInsert, skipDuplicates: true });
      }
      // An answer to an earlier question never replaces a later one.
      for (const { stripeInvoiceId, data } of toUpdate) {
        await tx.readerPayment.updateMany({
          where: { stripeInvoiceId, subscriptionId: subscription.id, checkedAt: { lte: askedAt } },
          data,
        });
      }
    });
  }
}
