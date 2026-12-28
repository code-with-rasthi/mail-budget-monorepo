import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Stripe from 'stripe';
import { apiError } from '../common/errors.js';
import type { Env } from '../config/env.js';
import type { BillingPeriod } from '../generated/prisma/client.js';
import { paymentStates, type PaymentState } from './reader-payment-state.js';
import { subscriptionState, type SubscriptionState } from './reader-subscription-state.js';
import { StripeConnection } from './stripe-connection.js';
import { stripeState, type StripeState } from './stripe-state.js';

export interface StripeWebhookEvent {
  type: string;
  livemode: boolean;
  /** The connected account it is about; events about our own account have none. */
  account?: string;
  /** The reader's subscription it is about, if it is about one. */
  subscriptionId?: string;
  /** The Stripe customer it is about, when the event names no subscription (e.g. a refund). */
  customerId?: string;
  /** Our `ReaderCheckout` id. Subscriptions sold by others have none. */
  checkoutId?: string;
  /** The reader entered another card for this subscription. */
  newCard?: boolean;
}

export interface CheckoutPage {
  checkoutId: string;
  publicationName: string;
  planName: string;
  billingPeriod: BillingPeriod;
  priceCents: number;
  currency: string;
  trialDays: number;
  /** Publinn's share, in percent. */
  feePercent: number;
  email: string;
  expiresAt: Date;
  successUrl: string;
  cancelUrl: string;
}

export interface CardPage {
  subscriptionId: string;
  customerId: string;
  publicationName: string;
  successUrl: string;
  cancelUrl: string;
}

const CHECKOUT_ID = 'publinn_checkout_id';
/** On a page for another card: the subscription it is for. */
const SUBSCRIPTION_ID = 'publinn_subscription_id';
/** On a subscription: the last such page whose card we have put to use. */
const CARD_PAGE_ID = 'publinn_card_page_id';

const idOf = (value: string | { id: string } | null | undefined) =>
  typeof value === 'string' ? value : value?.id;

async function collect<T>(list: AsyncIterable<T>): Promise<T[]> {
  const items: T[] = [];
  for await (const item of list) items.push(item);
  return items;
}

/** Which subscription or customer a message is about. Its other contents may be old, so they are not used. */
function subject(event: Stripe.Event): Omit<StripeWebhookEvent, 'type' | 'livemode' | 'account'> {
  switch (event.type) {
    case 'checkout.session.completed': {
      const { mode, subscription, metadata } = event.data.object;
      if (mode === 'setup') return { subscriptionId: metadata?.[SUBSCRIPTION_ID], newCard: true };
      return {
        subscriptionId: typeof subscription === 'string' ? subscription : subscription?.id,
        checkoutId: metadata?.[CHECKOUT_ID],
      };
    }
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
    case 'customer.subscription.paused':
    case 'customer.subscription.resumed': {
      const { id, metadata } = event.data.object;
      return { subscriptionId: id, checkoutId: metadata?.[CHECKOUT_ID] };
    }
    case 'invoice.paid':
    case 'invoice.payment_failed':
    case 'invoice.updated':
    case 'invoice.voided':
    case 'invoice.marked_uncollectible': {
      return { subscriptionId: idOf(event.data.object.parent?.subscription_details?.subscription) };
    }
    case 'charge.refunded': {
      return { customerId: idOf(event.data.object.customer) };
    }
    default:
      return {};
  }
}

/**
 * Every call to Stripe about readers paying owners goes through here, so tests can replace
 * it. What owners pay Publinn is in src/publinn-billing.
 */
@Injectable()
export class StripeGateway extends StripeConnection {
  constructor(config: ConfigService<Env, true>) {
    super(
      config.get('STRIPE_SECRET_KEY', { infer: true }),
      config.get('STRIPE_WEBHOOK_SECRET', { infer: true }),
    );
  }

  get available() {
    return this.connected;
  }

  /**
   * An account that takes direct charges and has the full Stripe Dashboard.
   * Stripe collects identity and bank details, charges its fees to the account
   * and carries its negative balances. The same idempotency key returns the
   * same account, so a double click can't make two.
   */
  async createAccount(userId: string, country: string, idempotencyKey: string) {
    const account = await this.call((stripe) =>
      stripe.v2.core.accounts.create(
        {
          dashboard: 'full',
          identity: { country },
          configuration: {
            merchant: { capabilities: { card_payments: { requested: true } } },
          },
          defaults: {
            responsibilities: {
              fees_collector: 'stripe',
              losses_collector: 'stripe',
            },
          },
          metadata: { publinn_user_id: userId },
        },
        { idempotencyKey },
      ),
    );
    return account.id;
  }

  async readState(stripeAccountId: string): Promise<StripeState> {
    return stripeState(
      await this.call((stripe) =>
        stripe.v2.core.accounts.retrieve(stripeAccountId, {
          include: ['configuration.merchant', 'requirements'],
        }),
      ),
    );
  }

  async readPayout(stripeAccount: string) {
    return this.call(async (stripe) => {
      const { available, pending } = await stripe.balance.retrieve({}, { stripeAccount });
      const totals = new Map<string, number>();
      for (const { currency, amount } of [...available, ...pending])
        totals.set(currency, (totals.get(currency) ?? 0) + amount);

      // Stripe orders by creation date and doesn't document an in_transit filter.
      const cutoff = new Date().setUTCHours(0, 0, 0, 0) / 1000 - 14 * 86_400;
      const payouts = stripe.payouts.list({ limit: 100, arrival_date: { gte: cutoff } }, { stripeAccount });
      let first: Stripe.Payout | undefined;
      for await (const payout of payouts) {
        if (payout.status !== 'pending' && payout.status !== 'in_transit') continue;
        if (!first || payout.arrival_date < first.arrival_date) first = payout;
      }
      return {
        payout: first ? {
          amount: first.amount,
          currency: first.currency.toUpperCase(),
          arrivesAt: new Date(first.arrival_date * 1000),
        } : null,
        balance: [...totals]
          .filter(([, amount]) => amount !== 0)
          .map(([currency, amount]) => ({ currency: currency.toUpperCase(), amount })),
      };
    });
  }

  /** A single-use link to Stripe's own page. It works for a few minutes. */
  async onboardingLink(
    stripeAccountId: string,
    urls: { returnUrl: string; refreshUrl: string },
  ) {
    const link = await this.call((stripe) =>
      stripe.v2.core.accountLinks.create({
        account: stripeAccountId,
        use_case: {
          type: 'account_onboarding',
          account_onboarding: {
            // Everything in one go, so payouts don't stop at a later deadline.
            collection_options: { fields: 'eventually_due' },
            return_url: urls.returnUrl,
            refresh_url: urls.refreshUrl,
          },
        },
      }),
    );
    return link.url;
  }

  /**
   * Stripe's payment page on the owner's account, so the money goes straight to
   * them. The same checkout id returns the same page.
   */
  async createCheckout(stripeAccount: string, page: CheckoutPage) {
    const metadata = { [CHECKOUT_ID]: page.checkoutId };
    const session = await this.call((stripe) =>
      stripe.checkout.sessions.create(
        {
          mode: 'subscription',
          // Cards, Apple Pay and Google Pay. Bank payments can take days to confirm; Link offers them too.
          allowed_payment_method_types: ['card'],
          wallet_options: { link: { display: 'never' } },
          // Readers know the publication, not the name on its owner's Stripe account.
          branding_settings: { display_name: page.publicationName },
          // Everyone pays the plan's own price, in its own currency.
          adaptive_pricing: { enabled: false },
          payment_method_collection: 'always',
          line_items: [
            {
              quantity: 1,
              price_data: {
                currency: page.currency.toLowerCase(),
                unit_amount: page.priceCents,
                recurring: { interval: page.billingPeriod === 'YEARLY' ? 'year' : 'month' },
                product_data: { name: page.planName },
              },
            },
          ],
          subscription_data: {
            metadata,
            ...(page.trialDays ? { trial_period_days: page.trialDays } : {}),
            ...(page.feePercent ? { application_fee_percent: page.feePercent } : {}),
          },
          metadata,
          client_reference_id: page.checkoutId,
          customer_email: page.email,
          expires_at: Math.floor(page.expiresAt.getTime() / 1000),
          success_url: page.successUrl,
          cancel_url: page.cancelUrl,
        },
        { stripeAccount, idempotencyKey: `publinn-checkout:${page.checkoutId}` },
      ),
    );
    return { id: session.id, url: session.url! };
  }

  async readCheckout(stripeAccount: string, sessionId: string) {
    const { status, url, subscription } = await this.call((stripe) =>
      stripe.checkout.sessions.retrieve(sessionId, {}, { stripeAccount }),
    );
    return {
      status,
      url,
      subscriptionId: typeof subscription === 'string' ? subscription : (subscription?.id ?? null),
    };
  }

  /** Nobody can pay on this page any more. Does nothing if it was already paid or expired. */
  async expireCheckout(stripeAccount: string, sessionId: string) {
    await this.call(async (stripe) => {
      try {
        await stripe.checkout.sessions.expire(sessionId, {}, { stripeAccount });
      } catch (err) {
        if (!(err instanceof Stripe.errors.StripeInvalidRequestError)) throw err;
      }
    });
  }

  /** The subscription as it is now, or null if this account doesn't have it. */
  async readSubscription(
    stripeAccount: string,
    subscriptionId: string,
  ): Promise<{ checkoutId?: string; state: SubscriptionState } | null> {
    return this.call(async (stripe) => {
      try {
        const found = await stripe.subscriptions.retrieve(subscriptionId, {}, { stripeAccount });
        return { checkoutId: found.metadata[CHECKOUT_ID], state: subscriptionState(found) };
      } catch (err) {
        if (err instanceof Stripe.errors.StripeError && err.code === 'resource_missing') return null;
        throw err;
      }
    });
  }

  /** The reader keeps what they paid for, and is not charged for another period. */
  async cancelAtPeriodEnd(stripeAccount: string, subscriptionId: string) {
    await this.call((stripe) =>
      stripe.subscriptions.update(subscriptionId, { cancel_at_period_end: true }, { stripeAccount }),
    );
  }

  /** Stripe's page to enter another card. A page that is still open is used again. */
  async openCardPage(stripeAccount: string, page: CardPage): Promise<string> {
    return this.call(async (stripe) => {
      const { customerId: customer, successUrl, cancelUrl } = page;
      const open = stripe.checkout.sessions.list({ customer, status: 'open', limit: 100 }, { stripeAccount });
      for await (const { mode, metadata, url, success_url } of open) {
        if (mode === 'setup' && metadata?.[SUBSCRIPTION_ID] === page.subscriptionId && url && success_url === successUrl)
          return url;
      }
      const session = await stripe.checkout.sessions.create(
        {
          mode: 'setup',
          customer,
          allowed_payment_method_types: ['card'],
          wallet_options: { link: { display: 'never' } },
          branding_settings: { display_name: page.publicationName },
          metadata: { [SUBSCRIPTION_ID]: page.subscriptionId },
          success_url: successUrl,
          cancel_url: cancelUrl,
        },
        { stripeAccount },
      );
      return session.url!;
    });
  }

  /**
   * Charges this subscription to the card the reader entered last, and tries a failed payment
   * again with it. Stripe does neither by itself. Safe to repeat: each card is used once.
   */
  async useNewCard(stripeAccount: string, subscriptionId: string) {
    await this.call(async (stripe) => {
      const subscription = await stripe.subscriptions.retrieve(
        subscriptionId, { expand: ['latest_invoice'] }, { stripeAccount },
      );
      const { status, metadata, latest_invoice: invoice } = subscription;
      if (status === 'canceled' || status === 'incomplete_expired') return;

      // Newest first.
      const pages = stripe.checkout.sessions.list(
        { customer: idOf(subscription.customer)!, status: 'complete', limit: 100, expand: ['data.setup_intent'] },
        { stripeAccount },
      );
      let page: Stripe.Checkout.Session | undefined;
      for await (const found of pages) {
        if (found.mode !== 'setup' || found.metadata?.[SUBSCRIPTION_ID] !== subscriptionId) continue;
        page = found;
        break;
      }
      const setup = page?.setup_intent;
      const card = typeof setup === 'object' ? idOf(setup?.payment_method) : undefined;
      if (!page || !card || metadata[CARD_PAGE_ID] === page.id) return;

      if ((status === 'past_due' || status === 'unpaid') && typeof invoice === 'object' && invoice)
        await this.payInvoice(stripe, stripeAccount, invoice, card, page.id);
      await stripe.subscriptions.update(
        subscriptionId,
        { default_payment_method: card, metadata: { [CARD_PAGE_ID]: page.id } },
        { stripeAccount },
      );
    });
  }

  /** One try per card. A card that is refused too leaves the invoice open. */
  private async payInvoice(
    stripe: Stripe, stripeAccount: string, invoice: Stripe.Invoice, card: string, pageId: string,
  ) {
    try {
      // After Stripe gives up on a subscription, it leaves the newest invoice a draft.
      if (invoice.status === 'draft')
        await stripe.invoices.finalizeInvoice(invoice.id, { auto_advance: false }, { stripeAccount });
      else if (invoice.status !== 'open') return;
      await stripe.invoices.pay(
        invoice.id,
        { payment_method: card },
        // The reader and Stripe's message often arrive together: the second waits for the first.
        { stripeAccount, idempotencyKey: `publinn-card:${pageId}:${invoice.id}`, maxNetworkRetries: 5 },
      );
    } catch (err) {
      const refused =
        err instanceof Stripe.errors.StripeCardError || err instanceof Stripe.errors.StripeInvalidRequestError;
      if (!refused) throw err;
    }
  }

  /** Every invoice of this subscription and its refunds, or null if this account doesn't have it. */
  async readPayments(
    stripeAccount: string,
    subscriptionId: string,
  ): Promise<PaymentState[] | null> {
    return this.call(async (stripe) => {
      let invoices: Stripe.Invoice[];
      try {
        invoices = await collect(
          stripe.invoices.list(
            { subscription: subscriptionId, limit: 100, expand: ['data.payments'] },
            { stripeAccount },
          ),
        );
      } catch (err) {
        if (err instanceof Stripe.errors.StripeError && err.code === 'resource_missing') return null;
        throw err;
      }
      for (const invoice of invoices) {
        if (invoice.payments?.has_more) {
          invoice.payments.data = await collect(
            stripe.invoicePayments.list({ invoice: invoice.id, limit: 100 }, { stripeAccount }),
          );
        }
        if (invoice.lines.has_more) {
          invoice.lines.data = await collect(
            stripe.invoices.listLineItems(invoice.id, { limit: 100 }, { stripeAccount }),
          );
        }
      }
      const customers = new Set(
        invoices
          .filter((i) => i.status === 'paid' && i.amount_paid > 0)
          .map((i) => idOf(i.customer))
          .filter((id): id is string => Boolean(id)),
      );
      const charges: Stripe.Charge[] = [];
      for (const customer of customers) {
        charges.push(
          ...(await collect(stripe.charges.list({ customer, limit: 100 }, { stripeAccount }))),
        );
      }
      return paymentStates(invoices, charges);
    });
  }

  /** Checks Stripe's signature over the exact bytes received. */
  readEvent(
    body: Buffer | undefined,
    signature: string | undefined,
  ): StripeWebhookEvent {
    const event = this.verify(body, signature);
    const { type, livemode, account } = event;
    return { type, livemode, account, ...subject(event) };
  }

  protected override explain(err: Stripe.errors.StripeError) {
    if (err.statusCode !== 400 || !/country/i.test(err.message)) return;
    const message =
      'Stripe can’t set up payments for this country yet. Choose another country.';
    return apiError(400, 'country_not_supported', message, [
      { path: 'country', message },
    ]);
  }
}
