import type Stripe from 'stripe';
import type {
  ReaderSubscription,
  ReaderSubscriptionStatus,
  SubscriberTier,
} from '../generated/prisma/client.js';

const STATUSES: Record<Stripe.Subscription.Status, ReaderSubscriptionStatus> = {
  incomplete: 'INCOMPLETE',
  incomplete_expired: 'INCOMPLETE_EXPIRED',
  trialing: 'TRIALING',
  active: 'ACTIVE',
  past_due: 'PAST_DUE',
  unpaid: 'UNPAID',
  paused: 'PAUSED',
  canceled: 'CANCELED',
};

/** Paid while it runs, in its free days, and while Stripe retries a failed payment. */
const PAID_STATUSES: readonly ReaderSubscriptionStatus[] = ['TRIALING', 'ACTIVE', 'PAST_DUE'];
/** Stripe never charges for these again. */
export const ENDED_STATUSES: ReaderSubscriptionStatus[] = ['CANCELED', 'INCOMPLETE_EXPIRED'];

/** The one rule for `Subscriber.tier`, given all of a reader's subscriptions. */
export function tierFor(statuses: ReaderSubscriptionStatus[]): SubscriberTier {
  return statuses.some((status) => PAID_STATUSES.includes(status)) ? 'PAID' : 'FREE';
}

export type SubscriptionState = Pick<
  ReaderSubscription,
  | 'stripeCustomerId' | 'billingPeriod' | 'priceCents' | 'currency' | 'status' | 'trialEndsAt'
  | 'currentPeriodEnd' | 'cancelAtPeriodEnd' | 'cancelsAt' | 'endedAt'
>;

/** The parts of Stripe's subscription that we keep. */
export type SubscriptionFacts = Pick<
  Stripe.Subscription,
  'customer' | 'currency' | 'status' | 'trial_end' | 'cancel_at' | 'cancel_at_period_end' | 'ended_at'
> & {
  items: {
    data: {
      current_period_end: number;
      price: { unit_amount: number | null; recurring: { interval: string } | null };
    }[];
  };
};

const date = (seconds: number | null | undefined) => (seconds ? new Date(seconds * 1000) : null);

export function subscriptionState(subscription: SubscriptionFacts): SubscriptionState {
  // Our checkout sells one plan, so there is one item. Stripe keeps the period on it.
  const item = subscription.items.data[0];
  const { customer, status } = subscription;
  const currentPeriodEnd = date(item?.current_period_end);
  const ended = ENDED_STATUSES.includes(STATUSES[status]);
  // Stripe marks a planned cancellation in one of two ways.
  const planned = subscription.cancel_at_period_end || subscription.cancel_at !== null;
  const cancelAtPeriodEnd = planned && !ended;
  return {
    stripeCustomerId: typeof customer === 'string' ? customer : customer.id,
    billingPeriod: item?.price.recurring?.interval === 'year' ? 'YEARLY' : 'MONTHLY',
    priceCents: item?.price.unit_amount ?? 0,
    currency: subscription.currency.toUpperCase(),
    status: STATUSES[status],
    trialEndsAt: date(subscription.trial_end),
    currentPeriodEnd,
    cancelAtPeriodEnd,
    cancelsAt: cancelAtPeriodEnd ? (date(subscription.cancel_at) ?? currentPeriodEnd) : null,
    endedAt: date(subscription.ended_at),
  };
}
