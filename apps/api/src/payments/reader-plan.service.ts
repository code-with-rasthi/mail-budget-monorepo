import { Injectable } from '@nestjs/common';
import { apiError } from '../common/errors.js';
import type { ReaderSubscription, ReaderSubscriptionStatus } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ReaderCheckoutService } from './reader-checkout.service.js';
import { ReaderPaymentsService } from './reader-payments.service.js';
import { ENDED_STATUSES } from './reader-subscription-state.js';
import { ReaderSubscriptionsService } from './reader-subscriptions.service.js';
import { StripeGateway, type StripeWebhookEvent } from './stripe-gateway.js';

/** The page of the published website that finishes changing the card. */
const CARD_SAVED_PATH = '/my-account?card=updated';
const ACCOUNT_PATH = '/my-account';

/** What a reader can see and change, the ones that give access first. */
const SHOWN_STATUSES: ReaderSubscriptionStatus[] = ['ACTIVE', 'TRIALING', 'PAST_DUE', 'UNPAID', 'PAUSED'];

const planEnded = () => apiError(404, 'plan_not_found', 'This plan has already ended.');
const notManageable = () =>
  apiError(409, 'plan_not_manageable', 'This plan can’t be changed here right now.');

type Reader = { id: string; publicationId: string };

/** A reader's own paid plan on their account page: seeing it, changing the card, cancelling. */
@Injectable()
export class ReaderPlanService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stripe: StripeGateway,
    private readonly subscriptions: ReaderSubscriptionsService,
    private readonly payments: ReaderPaymentsService,
    private readonly checkout: ReaderCheckoutService,
  ) {}

  /** The reader's plan with the price they pay, or null. A free reader can have an unpaid one. */
  async current(subscriberId: string) {
    const rows = await this.prisma.readerSubscription.findMany({
      where: { subscriberId, status: { in: SHOWN_STATUSES } },
      orderBy: { createdAt: 'desc' },
    });
    const [row] = rows.toSorted(
      (a, b) => SHOWN_STATUSES.indexOf(a.status) - SHOWN_STATUSES.indexOf(b.status),
    );
    if (!row) return null;
    const { id, planName, priceCents, currency, billingPeriod, status, currentPeriodEnd, cancelsAt } = row;
    return {
      id,
      name: planName,
      priceCents,
      currency,
      billingPeriod,
      status,
      paymentFailed: status === 'PAST_DUE' || status === 'UNPAID',
      // A date that has passed means Stripe's answer is still on its way.
      renewsAt: !cancelsAt && currentPeriodEnd && currentPeriodEnd > new Date() ? currentPeriodEnd : null,
      cancelsAt,
      canManage: await this.connected(row),
    };
  }

  /** Stops the plan at the end of the paid period. Asking again changes nothing. */
  async cancel(reader: Reader, id: string) {
    const row = await this.latest(reader, id);
    if (ENDED_STATUSES.includes(row.status) || row.cancelAtPeriodEnd) return;
    await this.stripe.cancelAtPeriodEnd(row.stripeAccountId, row.stripeSubscriptionId);
    await this.subscriptions.sync(row.stripeAccountId, row.stripeSubscriptionId);
  }

  /** Stripe's page where the reader enters another card. */
  async cardPage(reader: Reader, id: string) {
    const row = await this.latest(reader, id);
    if (!SHOWN_STATUSES.includes(row.status)) throw planEnded();
    const publication = await this.prisma.publication.findUniqueOrThrow({
      where: { id: reader.publicationId },
      select: { id: true, slug: true, name: true },
    });
    const origin = await this.checkout.siteOrigin(publication);
    return {
      url: await this.stripe.openCardPage(row.stripeAccountId, {
        subscriptionId: row.stripeSubscriptionId,
        customerId: row.stripeCustomerId,
        publicationName: publication.name,
        successUrl: origin + CARD_SAVED_PATH,
        cancelUrl: origin + ACCOUNT_PATH,
      }),
    };
  }

  /** The reader is back from Stripe's page. Stripe's message may be late, so we don't wait for it. */
  async cardSaved(reader: Reader, id: string) {
    const { stripeAccountId, stripeSubscriptionId } = await this.own(reader, id);
    await this.stripe.useNewCard(stripeAccountId, stripeSubscriptionId);
    await this.subscriptions.sync(stripeAccountId, stripeSubscriptionId);
    await this.payments.sync(stripeAccountId, stripeSubscriptionId);
  }

  /** For readers who closed the page before coming back. The other handlers then save the result. */
  async handleEvent({ account, subscriptionId, newCard }: StripeWebhookEvent) {
    if (!newCard || !account || !subscriptionId) return;
    const row = await this.prisma.readerSubscription.findUnique({
      where: { stripeSubscriptionId: subscriptionId, stripeAccountId: account },
      select: { id: true },
    });
    if (row) await this.stripe.useNewCard(account, subscriptionId);
  }

  /** This reader's own subscription, as Stripe has it now. */
  private async latest(reader: Reader, id: string) {
    const row = await this.own(reader, id);
    await this.subscriptions.sync(row.stripeAccountId, row.stripeSubscriptionId);
    return this.own(reader, id);
  }

  private async own({ id: subscriberId }: Reader, id: string) {
    const row = await this.prisma.readerSubscription.findUnique({ where: { id, subscriberId } });
    if (!row) throw planEnded();
    if (!(await this.connected(row))) throw notManageable();
    return row;
  }

  /** Once an owner disconnects Publinn at Stripe, we can't change what their readers pay. */
  private async connected({ stripeAccountId }: Pick<ReaderSubscription, 'stripeAccountId'>) {
    if (!this.stripe.available) return false;
    const account = await this.prisma.stripeAccount.findUnique({
      where: { stripeAccountId },
      select: { status: true },
    });
    return account !== null && account.status !== 'CLOSED';
  }
}
