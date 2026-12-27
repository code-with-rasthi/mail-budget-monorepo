import { Logger } from '@nestjs/common';
import Stripe from 'stripe';
import { apiError } from '../common/errors.js';

const paymentsUnavailable = () =>
  apiError(503, 'payments_unavailable', 'Payments are not available yet.');

/**
 * What every use of Stripe shares: the key, the signature check and the errors.
 * Reader payments (StripeGateway) and Publinn's own plans (PublinnStripe) each build on
 * it, with their own webhook secret and their own calls.
 */
export abstract class StripeConnection {
  private readonly logger = new Logger(this.constructor.name);
  private readonly client: Stripe | null;

  constructor(
    key: string | undefined,
    private readonly webhookSecret: string | undefined,
  ) {
    this.client = key
      ? new Stripe(key, { timeout: 15_000, maxNetworkRetries: 2 })
      : null;
  }

  protected get connected() {
    return this.client !== null;
  }

  /** The signed message, checked over the exact bytes received. */
  protected verify(body: Buffer | undefined, signature: string | undefined) {
    if (!this.client || !this.webhookSecret) throw paymentsUnavailable();
    try {
      return this.client.webhooks.constructEvent(
        body ?? '',
        signature ?? '',
        this.webhookSecret,
      );
    } catch {
      throw apiError(400, 'invalid_signature', 'Invalid signature');
    }
  }

  /** A better answer than "we couldn't reach Stripe" for some errors. */
  protected explain(_err: Stripe.errors.StripeError): Error | undefined {
    return undefined;
  }

  protected async call<T>(request: (stripe: Stripe) => Promise<T>): Promise<T> {
    if (!this.client) throw paymentsUnavailable();
    try {
      return await request(this.client);
    } catch (err) {
      if (!(err instanceof Stripe.errors.StripeError)) throw err;
      // Not the message: it can quote account details.
      this.logger.error(
        `Stripe ${err.type} ${err.code ?? ''} ${err.requestId ?? ''}`,
      );
      throw (
        this.explain(err) ??
        apiError(
          502,
          'stripe_unavailable',
          'We couldn’t reach Stripe. Please try again in a moment.',
        )
      );
    }
  }
}
