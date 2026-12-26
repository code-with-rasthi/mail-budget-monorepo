import type { ConfigService } from '@nestjs/config';
import Stripe from 'stripe';
import { PublinnStripe } from './publinn-stripe.js';
import type { PublinnSubscriptionState } from './publinn-subscription-state.js';

const SECRET = 'whsec_only_for_tests';
const plan = { id: 'tree', name: 'Tree', priceCents: 750, currency: 'EUR' };
const state = {
  id: 'sub_1',
  itemId: 'si_1',
  scheduleId: null,
  cardId: 'pm_1',
} as PublinnSubscriptionState;
const missing = () =>
  new Stripe.errors.StripeInvalidRequestError({
    code: 'resource_missing',
    message: 'No such thing',
    type: 'invalid_request_error',
  });

function items<T>(all: T[]) {
  return {
    async *[Symbol.asyncIterator]() {
      for (const item of all) yield item;
    },
  } as never;
}

/** The real calls, with Stripe's answers written down. Nothing goes over the network. */
function gateway({
  prices = [] as object[],
  product = { name: 'Tree', active: true } as object | null,
} = {}) {
  const own = new PublinnStripe({
    get: (name: string) =>
      name === 'STRIPE_SECRET_KEY' ? 'sk_test_only_for_tests' : SECRET,
  } as unknown as ConfigService<never, true>);
  const { client } = own as unknown as { client: Stripe };
  const answer = (value: object) => value as never;
  return {
    own,
    client,
    readProduct: product
      ? vi.spyOn(client.products, 'retrieve').mockResolvedValue(answer(product))
      : vi.spyOn(client.products, 'retrieve').mockRejectedValue(missing()),
    createProduct: vi
      .spyOn(client.products, 'create')
      .mockResolvedValue(answer({})),
    updateProduct: vi
      .spyOn(client.products, 'update')
      .mockResolvedValue(answer({})),
    listPrices: vi.spyOn(client.prices, 'list').mockReturnValue(items(prices)),
    createPrice: vi
      .spyOn(client.prices, 'create')
      .mockResolvedValue(answer({ id: 'price_new' })),
    update: vi
      .spyOn(client.subscriptions, 'update')
      .mockResolvedValue(answer({})),
  };
}
const month = { interval: 'month', interval_count: 1 };

describe('prices come from the plans file', () => {
  const page = {
    checkoutId: 'checkout-1',
    customerId: 'cus_1',
    plan,
    expiresAt: new Date(1_800_000_000_000),
    successUrl: 'https://app.test/a',
    cancelUrl: 'https://app.test/b',
  };
  async function buy(stripe: ReturnType<typeof gateway>) {
    const create = vi
      .spyOn(stripe.client.checkout.sessions, 'create')
      .mockResolvedValue({ id: 'cs_1', url: 'https://checkout.test' } as never);
    await stripe.own.openPage(page);
    return create.mock.calls[0];
  }

  it('makes the product and price when they are first needed', async () => {
    const stripe = gateway({ product: null });
    const [params, options] = await buy(stripe);
    expect(stripe.createProduct).toHaveBeenCalledWith({
      id: 'publinn_plan_tree',
      name: 'Tree',
    });
    expect(stripe.createPrice).toHaveBeenCalledWith(
      {
        product: 'publinn_plan_tree',
        currency: 'eur',
        unit_amount: 750,
        recurring: { interval: 'month' },
      },
      { idempotencyKey: 'publinn-price:publinn_plan_tree:eur:750' },
    );
    expect(params).toMatchObject({
      mode: 'subscription',
      customer: 'cus_1',
      line_items: [{ price: 'price_new', quantity: 1 }],
      subscription_data: {
        metadata: { publinn_plan_checkout_id: 'checkout-1' },
      },
    });
    // On Publinn's own account: no connected account anywhere.
    expect(options).toEqual({
      idempotencyKey: 'publinn-plan-checkout:checkout-1',
    });
  });

  it('uses the price that is there, and only that amount per month', async () => {
    const stripe = gateway({
      prices: [
        { id: 'price_old', unit_amount: 500, recurring: month },
        {
          id: 'price_year',
          unit_amount: 750,
          recurring: { interval: 'year', interval_count: 1 },
        },
        { id: 'price_right', unit_amount: 750, recurring: month },
      ],
    });
    const [params] = await buy(stripe);
    expect(params!.line_items).toEqual([{ price: 'price_right', quantity: 1 }]);
    expect(stripe.createPrice).not.toHaveBeenCalled();
    expect(stripe.updateProduct).not.toHaveBeenCalled();
  });

  it('follows a new name in the file', async () => {
    const stripe = gateway({ product: { name: 'Bush', active: true } });
    await buy(stripe);
    expect(stripe.updateProduct).toHaveBeenCalledWith('publinn_plan_tree', {
      name: 'Tree',
      active: true,
    });
  });
});

it('an upgrade is charged at once and held back until it is paid', async () => {
  const { own, update } = gateway({
    prices: [{ id: 'price_1', unit_amount: 750, recurring: month }],
  });
  await own.upgrade(state, plan, 1_800_000_000, 'key');
  expect(update).toHaveBeenCalledWith(
    'sub_1',
    {
      items: [{ id: 'si_1', price: 'price_1' }],
      payment_behavior: 'pending_if_incomplete',
      proration_behavior: 'always_invoice',
      proration_date: 1_800_000_000,
    },
    { idempotencyKey: 'publinn-plan-upgrade:key' },
  );
});

describe('a smaller plan for later', () => {
  function schedule(stripe: ReturnType<typeof gateway>) {
    const { subscriptionSchedules } = stripe.client;
    vi.spyOn(subscriptionSchedules, 'create').mockResolvedValue({
      id: 'sched_1',
      phases: [
        {
          start_date: 1,
          end_date: 2,
          items: [{ price: 'price_now', quantity: 1 }],
        },
      ],
    } as never);
    return {
      update: vi
        .spyOn(subscriptionSchedules, 'update')
        .mockResolvedValue({} as never),
      release: vi
        .spyOn(subscriptionSchedules, 'release')
        .mockResolvedValue({} as never),
    };
  }

  it('keeps this month as it is and pays nothing back', async () => {
    const stripe = gateway({
      prices: [{ id: 'price_1', unit_amount: 750, recurring: month }],
    });
    const { update, release } = schedule(stripe);
    await stripe.own.changeLater(state, plan);
    expect(update.mock.calls[0]).toEqual([
      'sched_1',
      expect.objectContaining({
        end_behavior: 'release',
        proration_behavior: 'none',
        phases: [
          {
            items: [{ price: 'price_now', quantity: 1 }],
            start_date: 1,
            end_date: 2,
            default_payment_method: 'pm_1',
          },
          expect.objectContaining({
            items: [{ price: 'price_1', quantity: 1 }],
            proration_behavior: 'none',
          }),
        ],
      }),
    ]);
    expect(release).not.toHaveBeenCalled();
  });

  it('leaves no half-made schedule behind', async () => {
    const stripe = gateway({
      prices: [{ id: 'price_1', unit_amount: 750, recurring: month }],
    });
    const { update, release } = schedule(stripe);
    update.mockRejectedValue(missing());
    await expect(stripe.own.changeLater(state, plan)).rejects.toMatchObject({
      status: 502,
    });
    expect(release).toHaveBeenCalledWith('sched_1');
  });
});

it('the portal takes cards only, and can’t change, pause or cancel a plan', async () => {
  const { own, client } = gateway();
  vi.spyOn(client.billingPortal.configurations, 'list').mockReturnValue(
    items([{ id: 'bpc_by_hand', metadata: {} }]),
  );
  const create = vi
    .spyOn(client.billingPortal.configurations, 'create')
    .mockResolvedValue({ id: 'bpc_1' } as never);
  const open = vi
    .spyOn(client.billingPortal.sessions, 'create')
    .mockResolvedValue({ url: 'https://portal.test' } as never);
  vi.spyOn(client.paymentMethodConfigurations, 'create').mockResolvedValue({
    id: 'pmc_1',
    name: 'Publinn plans: cards',
    card: { available: true },
    us_bank_account: { available: true },
    klarna: { available: false },
  } as never);
  const limit = vi
    .spyOn(client.paymentMethodConfigurations, 'update')
    .mockResolvedValue({ id: 'pmc_1' } as never);
  await own.portal('cus_1', 'https://app.test');
  expect(limit).toHaveBeenCalledWith('pmc_1', {
    us_bank_account: { display_preference: { preference: 'off' } },
    card: { display_preference: { preference: 'on' } },
  });
  expect(create.mock.calls[0][0]!.features).toMatchObject({
    payment_method_update: { payment_method_configuration: 'pmc_1' },
    subscription_update: { enabled: false },
    subscription_cancel: { enabled: false },
    subscription_pause: { enabled: false },
  });
  expect(open).toHaveBeenCalledWith({
    customer: 'cus_1',
    configuration: 'bpc_1',
    return_url: 'https://app.test',
  });
});

it('an invoice that somebody else voided a moment ago is no problem', async () => {
  const { own, client } = gateway();
  vi.spyOn(client.invoices, 'list').mockReturnValue(items([{ id: 'in_1' }]));
  vi.spyOn(client.invoices, 'voidInvoice').mockRejectedValue(missing());
  const now = vi.spyOn(client.invoices, 'retrieve');
  now.mockResolvedValue({ status: 'void' } as never);
  await own.voidOpenInvoices('sub_1');
  now.mockResolvedValue({ status: 'open' } as never);
  await expect(own.voidOpenInvoices('sub_1')).rejects.toThrow();
});

it('reads which subscription a message is about', () => {
  const { own, client } = gateway();
  const read = (type: string, object: object) => {
    const payload = JSON.stringify({
      id: 'evt',
      object: 'event',
      livemode: false,
      type,
      data: { object },
    });
    const signature = client.webhooks.generateTestHeaderString({
      payload,
      secret: SECRET,
    });
    return own.readEvent(Buffer.from(payload), signature);
  };
  expect(
    read('checkout.session.completed', {
      subscription: 'sub_1',
      metadata: { publinn_plan_checkout_id: 'c' },
    }),
  ).toMatchObject({ subscriptionId: 'sub_1', checkoutId: 'c' });
  expect(
    read('invoice.payment_failed', {
      parent: { subscription_details: { subscription: 'sub_1' } },
    }),
  ).toMatchObject({ subscriptionId: 'sub_1' });
  expect(
    read('subscription_schedule.released', {
      subscription: null,
      released_subscription: 'sub_1',
    }),
  ).toMatchObject({ subscriptionId: 'sub_1' });
  expect(read('customer.updated', { id: 'cus_1' })).toMatchObject({
    customerId: 'cus_1',
  });
  expect(read('payout.paid', { id: 'po_1' })).toEqual({ livemode: false });
});
