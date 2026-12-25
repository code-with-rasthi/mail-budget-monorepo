import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Stripe from 'stripe';
import { apiError } from '../common/errors.js';
import type { Env } from '../config/env.js';
import { subscriptionState, type SubscriptionState } from './reader-subscription-state.js';
import { stripeState, type StripeState } from './stripe-state.js';

export interface StripeWebhookEvent {
  type: string;
  livemode: boolean;
  /** The connected account it is about; events about our own account have none. */
  account?: string;
  /** The reader's subscription it is about, if it is about one. */
  subscriptionId?: string;
  /** Our `ReaderCheckout` id. Subscriptions sold by others have none. */
  checkoutId?: string;
}

const CHECKOUT_ID = 'publinn_checkout_id';

/** Which subscription a message is about. Its other contents may be old, so they are not used. */
function subject(event: Stripe.Event): Pick<StripeWebhookEvent, 'subscriptionId' | 'checkoutId'> {
  switch (event.type) {
    case 'checkout.session.completed': {
      const { subscription, metadata } = event.data.object;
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
    default:
      return {};
  }
}

const paymentsUnavailable = () =>
  apiError(503, 'payments_unavailable', 'Payments are not available yet.');

/** Every call to Stripe goes through here, so tests can replace it. */
@Injectable()
export class StripeGateway {
  private readonly logger = new Logger(StripeGateway.name);
  private readonly client: Stripe | null;
  private readonly webhookSecret: string | undefined;

  constructor(config: ConfigService<Env, true>) {
    const key = config.get('STRIPE_SECRET_KEY', { infer: true });
    this.client = key
      ? new Stripe(key, { timeout: 15_000, maxNetworkRetries: 2 })
      : null;
    this.webhookSecret = config.get('STRIPE_WEBHOOK_SECRET', { infer: true });
  }

  get available() {
    return this.client !== null;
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

  /** Checks Stripe's signature over the exact bytes received. */
  readEvent(
    body: Buffer | undefined,
    signature: string | undefined,
  ): StripeWebhookEvent {
    if (!this.client || !this.webhookSecret) throw paymentsUnavailable();
    try {
      const event = this.client.webhooks.constructEvent(
        body ?? '',
        signature ?? '',
        this.webhookSecret,
      );
      const { type, livemode, account } = event;
      return { type, livemode, account, ...subject(event) };
    } catch {
      throw apiError(400, 'invalid_signature', 'Invalid signature');
    }
  }

  private async call<T>(request: (stripe: Stripe) => Promise<T>): Promise<T> {
    if (!this.client) throw paymentsUnavailable();
    try {
      return await request(this.client);
    } catch (err) {
      if (!(err instanceof Stripe.errors.StripeError)) throw err;
      // Not the message: it can quote account details.
      this.logger.error(
        `Stripe ${err.type} ${err.code ?? ''} ${err.requestId ?? ''}`,
      );
      if (err.statusCode === 400 && /country/i.test(err.message)) {
        const message =
          'Stripe can’t set up payments for this country yet. Choose another country.';
        throw apiError(400, 'country_not_supported', message, [
          { path: 'country', message },
        ]);
      }
      throw apiError(
        502,
        'stripe_unavailable',
        'We couldn’t reach Stripe. Please try again in a moment.',
      );
    }
  }
}
