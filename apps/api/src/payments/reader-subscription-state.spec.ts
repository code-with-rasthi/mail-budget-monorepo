import {
  subscriptionState,
  tierFor,
  type SubscriptionFacts,
} from './reader-subscription-state.js';

const END = 1_800_000_000;
const facts = (changes: Partial<SubscriptionFacts> = {}, interval = 'month'): SubscriptionFacts => ({
  customer: 'cus_1',
  currency: 'usd',
  status: 'active',
  trial_end: null,
  cancel_at: null,
  cancel_at_period_end: false,
  ended_at: null,
  items: { data: [{ current_period_end: END, price: { unit_amount: 800, recurring: { interval } } }] },
  ...changes,
});

describe('tierFor', () => {
  it.each([
    ['TRIALING', 'PAID'],
    ['ACTIVE', 'PAID'],
    ['PAST_DUE', 'PAID'],
    ['UNPAID', 'FREE'],
    ['PAUSED', 'FREE'],
    ['CANCELED', 'FREE'],
    ['INCOMPLETE', 'FREE'],
    ['INCOMPLETE_EXPIRED', 'FREE'],
  ] as const)('%s is %s', (status, tier) => expect(tierFor([status])).toBe(tier));

  it('is free without a subscription, and paid while any one of them counts', () => {
    expect(tierFor([])).toBe('FREE');
    expect(tierFor(['CANCELED', 'ACTIVE'])).toBe('PAID');
  });
});

describe('subscriptionState', () => {
  it('reads a monthly subscription', () => {
    expect(subscriptionState(facts())).toEqual({
      stripeCustomerId: 'cus_1', billingPeriod: 'MONTHLY', priceCents: 800, currency: 'USD',
      status: 'ACTIVE', trialEndsAt: null, currentPeriodEnd: new Date(END * 1000),
      cancelAtPeriodEnd: false, cancelsAt: null, endedAt: null,
    });
  });

  it('reads a yearly trial', () => {
    expect(subscriptionState(facts({ status: 'trialing', trial_end: END }, 'year'))).toMatchObject({
      billingPeriod: 'YEARLY', status: 'TRIALING', trialEndsAt: new Date(END * 1000),
    });
  });

  it('sees a planned cancellation either way Stripe marks it', () => {
    const planned = { cancelAtPeriodEnd: true, cancelsAt: new Date(END * 1000) };
    expect(subscriptionState(facts({ cancel_at_period_end: true }))).toMatchObject(planned);
    expect(subscriptionState(facts({ cancel_at: END }))).toMatchObject(planned);
    expect(
      subscriptionState(facts({ cancel_at_period_end: true, status: 'canceled', ended_at: END })),
    ).toMatchObject({ cancelAtPeriodEnd: false, cancelsAt: null, endedAt: new Date(END * 1000) });
  });
});
