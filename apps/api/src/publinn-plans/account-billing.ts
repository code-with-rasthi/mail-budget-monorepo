import type {
  PublinnSubscription,
  PublinnSubscriptionStatus,
} from '../generated/prisma/client.js';
import { money, type PlanCatalog } from './plan-catalog.js';

/** These give the paid plan. PAST_DUE: a payment failed and Stripe is still trying. */
export const GIVES_PLAN: PublinnSubscriptionStatus[] = [
  'TRIALING',
  'ACTIVE',
  'PAST_DUE',
];
/** Stripe never charges for these again. */
export const ENDED: PublinnSubscriptionStatus[] = [
  'CANCELED',
  'INCOMPLETE_EXPIRED',
];

export interface Account {
  /** Plans are on and Stripe is set up for them. */
  ready: boolean;
  /** A plan from the lead. It counts instead of anything paid. */
  given: { planId: string } | null;
  subscription: PublinnSubscription | null;
}

export type PlanAction = 'buy' | 'upgrade' | 'downgrade' | 'cancel';

/**
 * What the owner may do with this plan now, or null. The one rule for both the buttons on
 * the screen and what the server accepts.
 */
export function planAction(
  catalog: PlanCatalog,
  { ready, given, subscription }: Account,
  planId: string,
): PlanAction | null {
  if (!ready) return null;
  // Whoever pays can always stop, also when they were given a plan since.
  if (subscription && catalog.isStart(planId))
    return subscription.cancelsAt ? null : 'cancel';
  const plan = catalog.forSale(planId);
  if (!plan || given) return null;
  if (!subscription) return 'buy';
  if (
    planId === subscription.planId ||
    subscription.status !== 'ACTIVE' ||
    // First undo what is planned, so there is never more than one plan for later.
    subscription.cancelsAt ||
    subscription.nextPlanId ||
    // Stripe can't change the currency of a running subscription.
    plan.currency !== subscription.currency
  )
    return null;
  return catalog.isLarger(planId, subscription.planId)
    ? 'upgrade'
    : 'downgrade';
}

/** What the owner sees about paying Publinn. */
export function accountBilling(
  catalog: PlanCatalog,
  { ready, given, subscription: s }: Account,
) {
  return {
    ready,
    given: !!given,
    /** Where a cancelled plan ends. */
    startPlan: catalog.startPlan(),
    subscription: s && {
      planName: catalog.nameOf(s.planId),
      /** What they really pay; the price in the file may be another one by now. */
      price: money(s.priceCents, s.currency),
      paymentFailed: s.status === 'PAST_DUE',
      retryAt: s.retryAt,
      renewsAt: s.currentPeriodEnd,
      cancelsAt: s.cancelsAt,
      next:
        s.nextPlanId && s.nextPriceCents !== null && !s.cancelsAt
          ? {
              planName: catalog.nameOf(s.nextPlanId),
              price: money(s.nextPriceCents, s.currency),
              at: s.nextPlanAt,
            }
          : null,
      /** An upgrade that waits for its payment. */
      pendingPlanName: s.pendingPlanId && catalog.nameOf(s.pendingPlanId),
    },
  };
}
