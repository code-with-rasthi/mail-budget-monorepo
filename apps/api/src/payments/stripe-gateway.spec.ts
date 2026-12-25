import type { ConfigService } from '@nestjs/config';
import type Stripe from 'stripe';
import { StripeGateway, type CheckoutPage } from './stripe-gateway.js';

const page: CheckoutPage = {
  checkoutId: 'checkout-1', publicationName: 'Noma', planName: 'Plus', billingPeriod: 'MONTHLY', priceCents: 800,
  currency: 'USD', trialDays: 7, feePercent: 0, email: 'reader@example.test',
  expiresAt: new Date(1_800_000_000_000),
  successUrl: 'https://site.test/subscribe/done', cancelUrl: 'https://site.test/subscribe/plan',
};

describe('StripeGateway.createCheckout', () => {
  async function sent(changes: Partial<CheckoutPage> = {}) {
    const gateway = new StripeGateway({
      get: (name: string) => (name === 'STRIPE_SECRET_KEY' ? 'sk_test_only_for_tests' : undefined),
    } as unknown as ConfigService<never, true>);
    const { client } = gateway as unknown as { client: Stripe };
    const create = vi
      .spyOn(client.checkout.sessions, 'create')
      .mockResolvedValue({ id: 'cs_1', url: 'https://checkout.test' } as never);
    await gateway.createCheckout('acct_1', { ...page, ...changes });
    const [params, options] = create.mock.calls[0];
    return { params: params!, options };
  }

  it('sells on the owner’s account, with a card first and our ids attached', async () => {
    const { params, options } = await sent();
    expect(options).toEqual({
      stripeAccount: 'acct_1', idempotencyKey: 'publinn-checkout:checkout-1',
    });
    expect(params).toMatchObject({
      mode: 'subscription', payment_method_collection: 'always', client_reference_id: 'checkout-1',
      allowed_payment_method_types: ['card'], branding_settings: { display_name: 'Noma' },
      subscription_data: { trial_period_days: 7, metadata: { publinn_checkout_id: 'checkout-1' } },
    });
    expect(params.line_items![0].price_data).toMatchObject({
      currency: 'usd', unit_amount: 800, recurring: { interval: 'month' },
    });
  });

  it('leaves out an empty trial and a fee of 0', async () => {
    const { params } = await sent({ trialDays: 0, billingPeriod: 'YEARLY' });
    expect(params.subscription_data).toEqual({ metadata: { publinn_checkout_id: 'checkout-1' } });
    expect(params.line_items![0].price_data!.recurring).toEqual({ interval: 'year' });
  });

  it('asks for Publinn’s share when there is one', async () => {
    const { params } = await sent({ feePercent: 2.5 });
    expect(params.subscription_data!.application_fee_percent).toBe(2.5);
  });
});
