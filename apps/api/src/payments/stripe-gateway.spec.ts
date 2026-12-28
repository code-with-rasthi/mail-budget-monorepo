import type { ConfigService } from '@nestjs/config';
import Stripe from 'stripe';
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

function asyncItems<T>(items: T[]) {
  return {
    async *[Symbol.asyncIterator]() {
      for (const item of items) yield item;
    },
  };
}

describe('StripeGateway for a reader’s own plan', () => {
  const on = { stripeAccount: 'acct_1' };
  const cardPage = (id: string, more: object = {}) => ({
    id, mode: 'setup', metadata: { publinn_subscription_id: 'sub_1' },
    setup_intent: { payment_method: `pm_${id}` }, url: `https://checkout.test/${id}`,
    success_url: 'https://site.test/my-account?card=updated', ...more,
  });
  const cardError = () => new Stripe.errors.StripeCardError({ type: 'card_error', message: 'Declined' } as never);

  function setup({ status = 'active', invoice = null as object | null, metadata = {}, pages = [] as object[] } = {}) {
    const gateway = new StripeGateway({ get: () => 'sk_test_only_for_tests' } as unknown as ConfigService<never, true>);
    const { client } = gateway as unknown as { client: Stripe };
    vi.spyOn(client.subscriptions, 'retrieve').mockResolvedValue({
      id: 'sub_1', customer: 'cus_1', status, metadata, latest_invoice: invoice,
    } as never);
    return {
      gateway,
      list: vi.spyOn(client.checkout.sessions, 'list').mockReturnValue(asyncItems(pages) as never),
      create: vi.spyOn(client.checkout.sessions, 'create').mockResolvedValue({ url: 'https://checkout.test/new' } as never),
      update: vi.spyOn(client.subscriptions, 'update').mockResolvedValue({} as never),
      finalize: vi.spyOn(client.invoices, 'finalizeInvoice').mockResolvedValue({} as never),
      pay: vi.spyOn(client.invoices, 'pay').mockResolvedValue({} as never),
    };
  }

  it('cancels at the end of the period, on the owner’s account', async () => {
    const { gateway, update } = setup();
    await gateway.cancelAtPeriodEnd('acct_1', 'sub_1');
    expect(update).toHaveBeenCalledWith('sub_1', { cancel_at_period_end: true }, on);
  });

  const page = {
    subscriptionId: 'sub_1', customerId: 'cus_1', publicationName: 'Noma',
    successUrl: 'https://site.test/my-account?card=updated', cancelUrl: 'https://site.test/my-account',
  };
  it('opens a page that only takes a card, for this customer', async () => {
    const { gateway, create } = setup({ pages: [cardPage('other', { metadata: { publinn_subscription_id: 'sub_2' } })] });
    expect(await gateway.openCardPage('acct_1', page)).toBe('https://checkout.test/new');
    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      mode: 'setup', customer: 'cus_1', allowed_payment_method_types: ['card'],
      metadata: { publinn_subscription_id: 'sub_1' }, success_url: page.successUrl, cancel_url: page.cancelUrl,
    }), on);
  });

  it('uses a page that is still open again', async () => {
    const { gateway, create } = setup({ pages: [cardPage('cs_1')] });
    expect(await gateway.openCardPage('acct_1', page)).toBe('https://checkout.test/cs_1');
    expect(create).not.toHaveBeenCalled();
  });

  it('charges the subscription to the newest card, and pays nothing that is not due', async () => {
    const { gateway, update, pay } = setup({
      invoice: { id: 'in_1', status: 'paid' },
      pages: [cardPage('buy', { mode: 'subscription' }), cardPage('cs_2'), cardPage('cs_1')],
    });
    await gateway.useNewCard('acct_1', 'sub_1');
    expect(update).toHaveBeenCalledWith(
      'sub_1', { default_payment_method: 'pm_cs_2', metadata: { publinn_card_page_id: 'cs_2' } }, on,
    );
    expect(pay).not.toHaveBeenCalled();
  });

  it.each([
    ['past_due', 'open', 0],
    ['unpaid', 'draft', 1],
  ])('tries the payment of a %s subscription again', async (status, invoiceStatus, finalized) => {
    const { gateway, pay, finalize, update } = setup({
      status, invoice: { id: 'in_1', status: invoiceStatus }, pages: [cardPage('cs_1')],
    });
    await gateway.useNewCard('acct_1', 'sub_1');
    expect(finalize).toHaveBeenCalledTimes(finalized);
    expect(pay).toHaveBeenCalledWith('in_1', { payment_method: 'pm_cs_1' }, {
      ...on, idempotencyKey: 'publinn-card:cs_1:in_1', maxNetworkRetries: 5,
    });
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('keeps the new card when it is refused, but tries again after an outage', async () => {
    const options = { status: 'past_due', invoice: { id: 'in_1', status: 'open' }, pages: [cardPage('cs_1')] };
    const refused = setup(options);
    refused.pay.mockRejectedValue(cardError());
    await refused.gateway.useNewCard('acct_1', 'sub_1');
    expect(refused.update).toHaveBeenCalledTimes(1);

    const outage = setup(options);
    outage.pay.mockRejectedValue(new Stripe.errors.StripeConnectionError({ message: 'Down' } as never));
    await expect(outage.gateway.useNewCard('acct_1', 'sub_1')).rejects.toThrow();
    expect(outage.update).not.toHaveBeenCalled();
  });

  it.each([
    ['the card is already in use', { metadata: { publinn_card_page_id: 'cs_1' }, pages: [cardPage('cs_1')] }],
    ['no card was entered', {}],
    ['the subscription has ended', { status: 'canceled', pages: [cardPage('cs_1')] }],
  ])('does nothing when %s', async (_name, options) => {
    const { gateway, update, pay } = setup({ invoice: { id: 'in_1', status: 'open' }, ...options });
    await gateway.useNewCard('acct_1', 'sub_1');
    expect(update).not.toHaveBeenCalled();
    expect(pay).not.toHaveBeenCalled();
  });
});

describe('StripeGateway.readPayments', () => {
  const makeGateway = () =>
    new StripeGateway({
      get: (name: string) =>
        name === 'STRIPE_SECRET_KEY' ? 'sk_test_only_for_tests' : 'whsec_test',
    } as unknown as ConfigService<never, true>);

  const baseInvoice = (overrides: Record<string, unknown> = {}) => ({
    id: 'in_1',
    status: 'paid',
    amount_paid: 800,
    amount_due: 800,
    currency: 'usd',
    customer: 'cus_1',
    attempt_count: 1,
    next_payment_attempt: null,
    created: 1_700_000_000,
    status_transitions: { paid_at: 1_700_000_060 },
    lines: {
      has_more: false,
      data: [
        {
          period: { start: 1_700_000_000, end: 1_702_592_000 },
          parent: { type: 'subscription_item_details', subscription_item_details: { proration: false } },
        },
      ],
    },
    payments: {
      has_more: false,
      data: [{ payment: { type: 'payment_intent', payment_intent: 'pi_1' } }],
    },
    ...overrides,
  });

  it('expands data.payments, lists charges for paid invoices, and matches refunds', async () => {
    const gateway = makeGateway();
    const { client } = gateway as unknown as { client: Stripe };
    const listInvoices = vi
      .spyOn(client.invoices, 'list')
      .mockReturnValue(asyncItems([baseInvoice()]) as never);
    const listCharges = vi
      .spyOn(client.charges, 'list')
      .mockReturnValue(
        asyncItems([{ id: 'ch_1', payment_intent: 'pi_1', amount_refunded: 300 }]) as never,
      );

    const result = await gateway.readPayments('acct_1', 'sub_1');
    expect(listInvoices).toHaveBeenCalledWith(
      { subscription: 'sub_1', limit: 100, expand: ['data.payments'] },
      { stripeAccount: 'acct_1' },
    );
    expect(listCharges).toHaveBeenCalledWith(
      { customer: 'cus_1', limit: 100 },
      { stripeAccount: 'acct_1' },
    );
    expect(result).toHaveLength(1);
    expect(result![0]).toMatchObject({ stripeInvoiceId: 'in_1', amountCents: 800, refundedCents: 300 });
  });

  it('skips listing charges when no invoice was paid', async () => {
    const gateway = makeGateway();
    const { client } = gateway as unknown as { client: Stripe };
    vi.spyOn(client.invoices, 'list').mockReturnValue(
      asyncItems([
        baseInvoice({ status: 'open', amount_paid: 0, status_transitions: { paid_at: null } }),
        baseInvoice({ id: 'in_trial', status: 'paid', amount_paid: 0, amount_due: 0 }),
      ]) as never,
    );
    const listCharges = vi.spyOn(client.charges, 'list');

    const result = await gateway.readPayments('acct_1', 'sub_1');
    expect(listCharges).not.toHaveBeenCalled();
    expect(result).toHaveLength(2);
    expect(result![0].status).toBe('OPEN');
    expect(result![1]).toMatchObject({ stripeInvoiceId: 'in_trial', status: 'PAID', amountCents: 0 });
  });

  it('pages invoice lines and invoice payments with stripeAccount when has_more is true', async () => {
    const gateway = makeGateway();
    const { client } = gateway as unknown as { client: Stripe };
    const start = 1_700_000_000;
    const end = start + 365 * 86_400;
    vi.spyOn(client.invoices, 'list').mockReturnValue(
      asyncItems([
        baseInvoice({
          lines: { has_more: true, data: [] },
          payments: { has_more: true, data: [] },
        }),
      ]) as never,
    );
    const listLines = vi.spyOn(client.invoices, 'listLineItems').mockReturnValue(
      asyncItems([
        {
          period: { start, end },
          parent: { type: 'subscription_item_details', subscription_item_details: { proration: false } },
        },
      ]) as never,
    );
    const listInvoicePayments = vi.spyOn(client.invoicePayments, 'list').mockReturnValue(
      asyncItems([{ payment: { type: 'payment_intent', payment_intent: 'pi_paged' } }]) as never,
    );
    vi.spyOn(client.charges, 'list').mockReturnValue(
      asyncItems([{ id: 'ch_paged', payment_intent: 'pi_paged', amount_refunded: 250 }]) as never,
    );

    const result = await gateway.readPayments('acct_1', 'sub_1');
    expect(listLines).toHaveBeenCalledWith('in_1', { limit: 100 }, { stripeAccount: 'acct_1' });
    expect(listInvoicePayments).toHaveBeenCalledWith(
      { invoice: 'in_1', limit: 100 },
      { stripeAccount: 'acct_1' },
    );
    expect(result![0]).toMatchObject({
      billingPeriod: 'YEARLY',
      periodStart: new Date(start * 1000),
      periodEnd: new Date(end * 1000),
      refundedCents: 250,
    });
  });

  it('returns null when Stripe says the subscription does not exist', async () => {
    const gateway = makeGateway();
    const { client } = gateway as unknown as { client: Stripe };
    const missing = new Stripe.errors.StripeInvalidRequestError({
      message: 'No such subscription',
      code: 'resource_missing',
      type: 'invalid_request_error',
    });
    vi.spyOn(client.invoices, 'list').mockReturnValue({
      [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(missing) }),
    } as never);

    expect(await gateway.readPayments('acct_1', 'sub_missing')).toBeNull();
  });

  it.each(['lines', 'payments', 'charges'] as const)(
    'propagates resource_missing from nested %s calls instead of returning null',
    async (failingCall) => {
      const gateway = makeGateway();
      const { client } = gateway as unknown as { client: Stripe };
      const missing = new Stripe.errors.StripeInvalidRequestError({
        message: 'Missing nested resource',
        code: 'resource_missing',
        type: 'invalid_request_error',
      });
      const failAsync = {
        [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(missing) }),
      };

      vi.spyOn(client.invoices, 'list').mockReturnValue(
        asyncItems([
          baseInvoice({
            lines: { has_more: failingCall === 'lines', data: baseInvoice().lines.data },
            payments: { has_more: failingCall === 'payments', data: baseInvoice().payments.data },
          }),
        ]) as never,
      );
      if (failingCall === 'lines') {
        vi.spyOn(client.invoices, 'listLineItems').mockReturnValue(failAsync as never);
      } else if (failingCall === 'payments') {
        vi.spyOn(client.invoicePayments, 'list').mockReturnValue(failAsync as never);
      } else {
        vi.spyOn(client.charges, 'list').mockReturnValue(failAsync as never);
      }

      await expect(gateway.readPayments('acct_1', 'sub_1')).rejects.toThrow();
    },
  );
});

describe('StripeGateway.readEvent', () => {
  const secret = 'whsec_test';
  const signer = new Stripe('sk_test_only_for_tests').webhooks;
  const gateway = new StripeGateway({
    get: (name: string) => (name === 'STRIPE_SECRET_KEY' ? 'sk_test_only_for_tests' : secret),
  } as unknown as ConfigService<never, true>);

  const read = (type: string, object: object) => {
    const payload = JSON.stringify({
      id: 'evt_1',
      object: 'event',
      livemode: false,
      account: 'acct_1',
      type,
      data: { object },
    });
    const sig = signer.generateTestHeaderString({ payload, secret });
    return gateway.readEvent(Buffer.from(payload), sig);
  };

  it.each([
    'invoice.paid',
    'invoice.payment_failed',
    'invoice.updated',
    'invoice.voided',
    'invoice.marked_uncollectible',
  ])('reads the subscription id from %s', (type) => {
    expect(
      read(type, {
        id: 'in_1',
        parent: { type: 'subscription_details', subscription_details: { subscription: 'sub_1' } },
      }),
    ).toEqual({ type, livemode: false, account: 'acct_1', subscriptionId: 'sub_1' });
  });

  it('reads the customer id from charge.refunded', () => {
    expect(read('charge.refunded', { id: 'ch_1', customer: 'cus_1' })).toEqual({
      type: 'charge.refunded',
      livemode: false,
      account: 'acct_1',
      customerId: 'cus_1',
    });
  });
});

describe('StripeGateway.readPayout', () => {
  function setup() {
    const gateway = new StripeGateway({
      get: () => 'sk_test_only_for_tests',
    } as unknown as ConfigService<never, true>);
    const { client } = gateway as unknown as { client: Stripe };
    const balance = vi.spyOn(client.balance, 'retrieve').mockResolvedValue({
      available: [{ currency: 'usd', amount: 90 }, { currency: 'eur', amount: 20 }],
      pending: [
        { currency: 'usd', amount: 15 }, { currency: 'eur', amount: -20 },
        { currency: 'jpy', amount: -50 },
      ],
    } as never);
    const payouts = vi.spyOn(client.payouts, 'list');
    return { gateway, balance, payouts };
  }

  afterEach(() => { vi.useRealTimers(); });

  it.each(['pending', 'in_transit'])('finds the earliest arrival (%s) on a later page', async (status) => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-04-08T23:30:00Z') });
    const cutoff = Date.parse('2026-03-25T00:00:00Z') / 1000;
    const { gateway, balance, payouts } = setup();
    payouts.mockReturnValue(asyncItems([
      ...Array.from({ length: 97 }, () => ({ status: 'paid', arrival_date: cutoff })),
      { status: 'failed', arrival_date: cutoff },
      { status: 'canceled', arrival_date: cutoff },
      { status: 'pending', arrival_date: cutoff + 500, amount: 200, currency: 'usd' },
      { status, arrival_date: cutoff + 400, amount: 75, currency: 'jpy' },
      { status: 'in_transit', arrival_date: cutoff + 600, amount: 125, currency: 'usd' },
    ]) as never);
    expect(await gateway.readPayout('acct_test')).toEqual({
      payout: { amount: 75, currency: 'JPY', arrivesAt: new Date((cutoff + 400) * 1000) },
      balance: [{ currency: 'USD', amount: 105 }, { currency: 'JPY', amount: -50 }],
    });
    expect(payouts).toHaveBeenCalledWith({ limit: 100, arrival_date: { gte: cutoff } }, { stripeAccount: 'acct_test' });
    expect(balance).toHaveBeenCalledWith({}, { stripeAccount: 'acct_test' });
  });

  it('keeps the balance when nothing is on its way', async () => {
    const { gateway, payouts } = setup();
    payouts.mockReturnValue(asyncItems([]) as never);
    expect(await gateway.readPayout('acct_test')).toEqual({
      payout: null, balance: [{ currency: 'USD', amount: 105 }, { currency: 'JPY', amount: -50 }],
    });
  });
});
