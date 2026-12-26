import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Stripe from 'stripe';
import type { Env } from '../config/env.js';
import { StripeConnection } from '../payments/stripe-connection.js';
import type { PlanForSale } from '../publinn-plans/plan-catalog.js';
import {
  CHECKOUT_ID,
  productId,
  publinnSubscriptionState,
  type PublinnSubscriptionState,
} from './publinn-subscription-state.js';

export interface PlanPage {
  checkoutId: string;
  customerId: string;
  plan: PlanForSale;
  expiresAt: Date;
  successUrl: string;
  cancelUrl: string;
}

export interface PublinnStripeEvent {
  livemode: boolean;
  /** Set for events about somebody else's account. Those are never ours. */
  account?: string;
  subscriptionId?: string;
  /** Our `PublinnCheckout` id, when the event carries it. */
  checkoutId?: string;
  customerId?: string;
}

const idOf = (value: string | { id: string } | null | undefined) =>
  typeof value === 'string' ? value : value?.id;

const isMissing = (err: unknown) =>
  err instanceof Stripe.errors.StripeError && err.code === 'resource_missing';

/** What the message is about. Its other contents may be old, so they are not used. */
function subject(
  event: Stripe.Event,
): Pick<PublinnStripeEvent, 'subscriptionId' | 'checkoutId' | 'customerId'> {
  switch (event.type) {
    case 'checkout.session.completed': {
      const { subscription, metadata } = event.data.object;
      return {
        subscriptionId: idOf(subscription),
        checkoutId: metadata?.[CHECKOUT_ID],
      };
    }
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
    case 'customer.subscription.paused':
    case 'customer.subscription.resumed':
    case 'customer.subscription.pending_update_applied':
    case 'customer.subscription.pending_update_expired': {
      const { id, metadata } = event.data.object;
      return { subscriptionId: id, checkoutId: metadata?.[CHECKOUT_ID] };
    }
    case 'invoice.paid':
    case 'invoice.payment_failed':
    case 'invoice.payment_action_required':
    case 'invoice.voided':
      return {
        subscriptionId: idOf(
          event.data.object.parent?.subscription_details?.subscription,
        ),
      };
    case 'subscription_schedule.updated':
    case 'subscription_schedule.released':
    case 'subscription_schedule.canceled': {
      const { subscription, released_subscription } = event.data.object;
      return {
        subscriptionId: idOf(subscription) ?? idOf(released_subscription),
      };
    }
    case 'customer.updated':
      return { customerId: event.data.object.id };
    default:
      return {};
  }
}

const PORTAL = 'publinn_portal';
/** Raise this when the settings below change; the next visit then makes a new one in Stripe. */
const PORTAL_VERSION = '2';

/**
 * Every call to Stripe about what owners pay Publinn, on Publinn's OWN account: no call here
 * names a connected account. Readers paying owners is StripeGateway in src/payments.
 */
@Injectable()
export class PublinnStripe extends StripeConnection {
  constructor(config: ConfigService<Env, true>) {
    super(
      config.get('STRIPE_SECRET_KEY', { infer: true }),
      config.get('STRIPE_PUBLINN_WEBHOOK_SECRET', { infer: true }),
    );
  }

  get available() {
    return this.connected;
  }

  /** The same account gets the same customer, also with two clicks at once. */
  async createCustomer(userId: string, email: string) {
    const customer = await this.call((stripe) =>
      stripe.customers.create(
        { email, metadata: { publinn_user_id: userId } },
        { idempotencyKey: `publinn-customer:${userId}:${email}` },
      ),
    );
    return customer.id;
  }

  /** Stripe's payment page. The same checkout id returns the same page. */
  async openPage(page: PlanPage) {
    const price = await this.priceFor(page.plan);
    const metadata = { [CHECKOUT_ID]: page.checkoutId };
    const session = await this.call((stripe) =>
      stripe.checkout.sessions.create(
        {
          mode: 'subscription',
          customer: page.customerId,
          // As for readers: cards, Apple Pay and Google Pay, which confirm at once.
          allowed_payment_method_types: ['card'],
          wallet_options: { link: { display: 'never' } },
          branding_settings: { display_name: 'Publinn' },
          adaptive_pricing: { enabled: false },
          line_items: [{ price, quantity: 1 }],
          subscription_data: { metadata },
          metadata,
          client_reference_id: page.checkoutId,
          expires_at: Math.floor(page.expiresAt.getTime() / 1000),
          success_url: page.successUrl,
          cancel_url: page.cancelUrl,
        },
        { idempotencyKey: `publinn-plan-checkout:${page.checkoutId}` },
      ),
    );
    return { id: session.id, url: session.url! };
  }

  async readPage(sessionId: string) {
    const { status, url, subscription } = await this.call((stripe) =>
      stripe.checkout.sessions.retrieve(sessionId),
    );
    return { status, url, subscriptionId: idOf(subscription) ?? null };
  }

  /** Nobody can pay on this page any more. Does nothing if it was already paid or expired. */
  async closePage(sessionId: string) {
    await this.call((stripe) =>
      stripe.checkout.sessions.expire(sessionId).catch((err: unknown) => {
        if (!(err instanceof Stripe.errors.StripeInvalidRequestError))
          throw err;
      }),
    );
  }

  /** The subscription as it is now, or null if there is none. */
  async read(id: string): Promise<PublinnSubscriptionState | null> {
    return this.call(async (stripe) => {
      try {
        return publinnSubscriptionState(
          await stripe.subscriptions.retrieve(id, {
            expand: [
              'latest_invoice',
              'customer',
              'schedule.phases.items.price',
            ],
          }),
        );
      } catch (err) {
        if (isMissing(err)) return null;
        throw err;
      }
    });
  }

  /** What Stripe would charge now for this upgrade, after the unused part of the month. */
  async previewUpgrade(
    { id, itemId }: PublinnSubscriptionState,
    plan: PlanForSale,
    prorationDate: number,
  ) {
    const price = await this.priceFor(plan);
    const invoice = await this.call((stripe) =>
      stripe.invoices.createPreview({
        subscription: id,
        subscription_details: {
          items: [{ id: itemId, price }],
          proration_behavior: 'always_invoice',
          proration_date: prorationDate,
        },
      }),
    );
    return invoice.amount_due;
  }

  /**
   * Charges the difference and changes the plan. If the payment doesn't go through, Stripe
   * keeps the old plan and holds the change back ("pending update") until its invoice is
   * paid or voided, for 23 hours at most.
   */
  async upgrade(
    { id, itemId }: PublinnSubscriptionState,
    plan: PlanForSale,
    prorationDate: number,
    key: string,
  ) {
    const price = await this.priceFor(plan);
    await this.call((stripe) =>
      stripe.subscriptions.update(
        id,
        {
          items: [{ id: itemId, price }],
          payment_behavior: 'pending_if_incomplete',
          proration_behavior: 'always_invoice',
          proration_date: prorationDate,
        },
        { idempotencyKey: `publinn-plan-upgrade:${key}` },
      ),
    );
  }

  /** Whether this payment only waits for the owner to confirm it with their bank. */
  async needsConfirmation(invoiceId: string) {
    const { payments } = await this.call((stripe) =>
      stripe.invoices.retrieve(invoiceId, {
        expand: ['payments.data.payment.payment_intent'],
      }),
    );
    return !!payments?.data.some(({ payment: { payment_intent: intent } }) =>
      typeof intent === 'object' ? intent?.status === 'requires_action' : false,
    );
  }

  /** Gives up unpaid invoices, so nobody pays later for a plan they don't have. */
  async voidOpenInvoices(subscriptionId: string) {
    await this.call(async (stripe) => {
      const open = stripe.invoices.list({
        subscription: subscriptionId,
        status: 'open',
      });
      for await (const { id } of open)
        await stripe.invoices.voidInvoice(id).catch(async (err: unknown) => {
          // Stripe's message and the owner's click can both do this at the same moment.
          const { status } = await stripe.invoices.retrieve(id);
          if (status === 'open') throw err;
        });
    });
  }

  /** The other plan starts when the paid month ends. Nothing is charged or paid back now. */
  async changeLater(state: PublinnSubscriptionState, plan: PlanForSale) {
    const price = await this.priceFor(plan);
    if (state.scheduleId) await this.release(state.scheduleId);
    await this.call(async (stripe) => {
      const schedule = await stripe.subscriptionSchedules.create({
        from_subscription: state.id,
      });
      const [now] = schedule.phases;
      const card = state.cardId ? { default_payment_method: state.cardId } : {};
      try {
        await stripe.subscriptionSchedules.update(schedule.id, {
          end_behavior: 'release',
          proration_behavior: 'none',
          phases: [
            {
              items: now.items.map((item) => ({
                price: idOf(item.price)!,
                quantity: item.quantity,
              })),
              start_date: now.start_date,
              end_date: now.end_date,
              ...card,
            },
            {
              items: [{ price, quantity: 1 }],
              duration: { interval: 'month', interval_count: 1 },
              proration_behavior: 'none',
              ...card,
            },
          ],
        });
      } catch (err) {
        await stripe.subscriptionSchedules.release(schedule.id);
        throw err;
      }
    });
  }

  /** Forgets a change planned for later. The subscription goes on as it is. */
  async release(scheduleId: string) {
    await this.call((stripe) =>
      stripe.subscriptionSchedules.release(scheduleId).catch((err: unknown) => {
        // Already released.
        if (!(err instanceof Stripe.errors.StripeInvalidRequestError))
          throw err;
      }),
    );
  }

  async cancelLater(id: string) {
    await this.call((stripe) =>
      stripe.subscriptions.update(id, { cancel_at_period_end: true }),
    );
  }

  async undoCancel(id: string) {
    await this.call(async (stripe) => {
      const { cancel_at_period_end } = await stripe.subscriptions.retrieve(id);
      // A date set by hand in Stripe is undone in another way.
      await stripe.subscriptions.update(
        id,
        cancel_at_period_end
          ? { cancel_at_period_end: false }
          : { cancel_at: '' },
      );
    });
  }

  /** Ends it now, without paying anything back. Does nothing if it has already ended. */
  async end(id: string) {
    await this.call((stripe) =>
      stripe.subscriptions.cancel(id).catch((err: unknown) => {
        if (!isMissing(err)) throw err;
      }),
    );
  }

  async useCard(id: string, cardId: string) {
    await this.call((stripe) =>
      stripe.subscriptions.update(id, { default_payment_method: cardId }),
    );
  }

  /** Stripe's own page for the card, the invoices and what is on them. Plans change only here. */
  async portal(customer: string, returnUrl: string) {
    const session = await this.call(async (stripe) =>
      stripe.billingPortal.sessions.create({
        customer,
        configuration: await portalSettings(stripe),
        return_url: returnUrl,
      }),
    );
    return session.url;
  }

  /** Checks Stripe's signature over the exact bytes received. */
  readEvent(
    body: Buffer | undefined,
    signature: string | undefined,
  ): PublinnStripeEvent {
    const event = this.verify(body, signature);
    const { livemode, account } = event;
    return { livemode, account, ...subject(event) };
  }

  /**
   * The Stripe price for what the plans file says. Made when it is first needed, so nobody
   * has to copy prices to Stripe. A Stripe price never changes: a new price in the file
   * becomes another one, and the old one stays for whoever pays it.
   */
  private async priceFor({ id, name, priceCents, currency }: PlanForSale) {
    const product = productId(id);
    const code = currency.toLowerCase();
    return this.call(async (stripe) => {
      await ensureProduct(stripe, product, name);
      const prices = stripe.prices.list({
        product,
        currency: code,
        type: 'recurring',
        active: true,
        limit: 100,
      });
      for await (const price of prices)
        if (
          price.unit_amount === priceCents &&
          price.recurring?.interval === 'month' &&
          price.recurring.interval_count === 1
        )
          return price.id;
      const created = await stripe.prices.create(
        {
          product,
          currency: code,
          unit_amount: priceCents,
          recurring: { interval: 'month' },
        },
        { idempotencyKey: `publinn-price:${product}:${code}:${priceCents}` },
      );
      return created.id;
    });
  }
}

/** Invoices show the product's name, so it follows the plans file. */
async function ensureProduct(stripe: Stripe, id: string, name: string) {
  try {
    const found = await stripe.products.retrieve(id);
    if (found.name !== name || !found.active)
      await stripe.products.update(id, { name, active: true });
  } catch (err) {
    if (!isMissing(err)) throw err;
    await stripe.products.create({ id, name }).catch((failure: unknown) => {
      // Somebody else's click made it a moment ago.
      const { code } = failure as { code?: string };
      if (code !== 'resource_already_exists') throw failure;
    });
  }
}

/**
 * Without this the portal offers everything the Stripe account has, also payments that take
 * days to confirm. Link has its own switch in Stripe's dashboard; it confirms at once.
 */
async function cardsOnly(stripe: Stripe) {
  const created = await stripe.paymentMethodConfigurations.create(
    { name: 'Publinn plans: cards' },
    { idempotencyKey: `publinn-cards:${PORTAL_VERSION}` },
  );
  const others = Object.entries(created)
    .filter(
      ([name, value]) =>
        name !== 'card' &&
        (value as { available?: boolean } | null)?.available,
    )
    .map(([name]) => [name, { display_preference: { preference: 'off' } }]);
  const { id } = await stripe.paymentMethodConfigurations.update(created.id, {
    ...(Object.fromEntries(
      others,
    ) as Stripe.PaymentMethodConfigurationUpdateParams),
    card: { display_preference: { preference: 'on' } },
  });
  return id;
}

/** Only what can't get around our own rules: no plan changes, no cancelling, no pausing. */
async function portalSettings(stripe: Stripe) {
  const all = stripe.billingPortal.configurations.list({
    active: true,
    limit: 100,
  });
  for await (const { id, metadata } of all)
    if (metadata?.[PORTAL] === PORTAL_VERSION) return id;
  const { id } = await stripe.billingPortal.configurations.create(
    {
      name: 'Publinn plans',
      metadata: { [PORTAL]: PORTAL_VERSION },
      features: {
        payment_method_update: {
          enabled: true,
          payment_method_configuration: await cardsOnly(stripe),
        },
        invoice_history: { enabled: true },
        // For their invoices.
        customer_update: {
          enabled: true,
          allowed_updates: ['name', 'email', 'address', 'tax_id'],
        },
        subscription_update: { enabled: false },
        subscription_cancel: { enabled: false },
        subscription_pause: { enabled: false },
      },
    },
    { idempotencyKey: `publinn-portal:${PORTAL_VERSION}` },
  );
  return id;
}
