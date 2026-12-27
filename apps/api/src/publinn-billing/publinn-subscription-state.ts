import type Stripe from 'stripe';
import type {
  PublinnSubscription,
  PublinnSubscriptionStatus,
} from '../generated/prisma/client.js';
import { ENDED } from '../publinn-plans/account-billing.js';

/** Our Stripe products have the plan's id in their own id, so Stripe itself says which plan it is. */
const PRODUCT = 'publinn_plan_';
export const productId = (planId: string) => PRODUCT + planId;
const planOfProduct = (product: string | { id: string } | null | undefined) => {
  const id = typeof product === 'string' ? product : product?.id;
  return id?.startsWith(PRODUCT) ? id.slice(PRODUCT.length) : null;
};

/** The part that we save. */
export type SubscriptionCopy = Pick<
  PublinnSubscription,
  | 'stripeCustomerId'
  | 'priceCents'
  | 'currency'
  | 'status'
  | 'currentPeriodEnd'
  | 'cancelsAt'
  | 'nextPlanId'
  | 'nextPriceCents'
  | 'nextPlanAt'
  | 'pendingPlanId'
  | 'retryAt'
  | 'endedAt'
>;

/** A subscription on Publinn's own Stripe account, as Stripe says it is now. */
export interface PublinnSubscriptionState {
  id: string;
  /** Our `PublinnCheckout` id. Other subscriptions in the account have none. */
  checkoutId?: string;
  /** Null when somebody changed the product by hand in Stripe. */
  planId: string | null;
  copy: SubscriptionCopy;
  itemId: string;
  scheduleId: string | null;
  /** The newest invoice, while it is not paid. */
  openInvoice: { id: string; url: string | null; createdAt: Date } | null;
  /** The card this subscription uses. */
  cardId: string | null;
  /** A card the owner chose since, which this subscription doesn't use yet. */
  newCardId: string | null;
}

export const CHECKOUT_ID = 'publinn_plan_checkout_id';

/** The parts of Stripe's answer that we use, so tests can write one down. */
export type SubscriptionFacts = Pick<
  Stripe.Subscription,
  | 'id'
  | 'metadata'
  | 'currency'
  | 'status'
  | 'cancel_at'
  | 'cancel_at_period_end'
  | 'ended_at'
> & {
  customer: unknown;
  schedule: unknown;
  latest_invoice: unknown;
  default_payment_method: unknown;
  pending_update: {
    subscription_items: { price: { product: unknown } }[] | null;
  } | null;
  items: {
    data: {
      id: string;
      current_period_end: number;
      price: { unit_amount: number | null; product: unknown };
    }[];
  };
};

const date = (seconds: number | null | undefined) =>
  seconds ? new Date(seconds * 1000) : null;
const idOf = (value: unknown) =>
  typeof value === 'string'
    ? value
    : ((value as { id?: string } | null)?.id ?? null);
/** An expanded part. Null when Stripe left it out or sent only its id. */
const whole = <T>(value: unknown) =>
  value && typeof value === 'object' ? (value as T) : null;

export function publinnSubscriptionState(
  found: SubscriptionFacts,
): PublinnSubscriptionState {
  // We sell one plan at a time, so there is one item. Stripe keeps the period on it.
  const [item] = found.items.data;
  const status = found.status.toUpperCase() as PublinnSubscriptionStatus;
  const ended = ENDED.includes(status);
  const periodEnd = date(item.current_period_end);
  const invoice = whole<Stripe.Invoice>(found.latest_invoice);
  const open = invoice?.status === 'open' ? invoice : null;
  const next = ended ? null : laterPhase(found.schedule);
  const pending = found.pending_update?.subscription_items?.[0];
  const customer = whole<Stripe.Customer>(found.customer);
  const chosenCard = idOf(customer?.invoice_settings?.default_payment_method);
  const card = idOf(found.default_payment_method);
  return {
    id: found.id,
    checkoutId: found.metadata[CHECKOUT_ID],
    planId: planOfProduct(item.price.product as string),
    itemId: item.id,
    scheduleId: ended ? null : idOf(found.schedule),
    openInvoice: open && {
      id: open.id,
      url: open.hosted_invoice_url ?? null,
      createdAt: date(open.created)!,
    },
    cardId: card,
    newCardId: card && chosenCard && card !== chosenCard ? chosenCard : null,
    copy: {
      stripeCustomerId: idOf(found.customer)!,
      priceCents: item.price.unit_amount ?? 0,
      currency: found.currency.toUpperCase(),
      status,
      currentPeriodEnd: periodEnd,
      cancelsAt: ended
        ? null
        : (date(found.cancel_at) ??
          (found.cancel_at_period_end ? periodEnd : null)),
      nextPlanId: next && planOfProduct(next.price.product as string),
      nextPriceCents: next && (next.price.unit_amount ?? 0),
      nextPlanAt: next && date(next.startsAt),
      pendingPlanId:
        pending && !ended
          ? planOfProduct(pending.price.product as string)
          : null,
      retryAt: status === 'PAST_DUE' ? date(open?.next_payment_attempt) : null,
      endedAt: date(found.ended_at),
    },
  };
}

/** The plan that starts after the current month, if one was chosen. */
function laterPhase(value: unknown) {
  const schedule = whole<Stripe.SubscriptionSchedule>(value);
  const now = schedule?.current_phase;
  if (!now || schedule.status !== 'active') return null;
  const phase = schedule.phases.find((p) => p.start_date >= now.end_date);
  const price = whole<Stripe.Price>(phase?.items[0]?.price);
  return phase && price ? { price, startsAt: phase.start_date } : null;
}

/** After this, a failed payment that Stripe no longer retries is over. */
const GIVE_UP_MS = 14 * 24 * 60 * 60_000;

/**
 * Whether Stripe has stopped trying to get a failed payment. What Stripe does then is a
 * setting in its dashboard (cancel, unpaid, or nothing); we end the subscription in each case.
 */
export function stripeGaveUp(
  { copy: { status, retryAt }, openInvoice }: PublinnSubscriptionState,
  now: Date,
) {
  if (status === 'UNPAID') return true;
  return (
    status === 'PAST_DUE' &&
    !retryAt &&
    !!openInvoice &&
    now.getTime() - openInvoice.createdAt.getTime() > GIVE_UP_MS
  );
}
