import type Stripe from 'stripe';
import type { StripeAccountStatus } from '../generated/prisma/client.js';

export interface StripeState {
  status: StripeAccountStatus;
  /** Stripe wants something from the owner. Can be true while READY. */
  informationDue: boolean;
}

/** The parts of Stripe's account object that decide its state. */
export type StripeAccountFacts = Pick<
  Stripe.V2.Core.Account,
  'closed' | 'configuration' | 'requirements'
>;

/** Ready means Stripe itself says the account may take card payments. */
export function stripeState(account: StripeAccountFacts): StripeState {
  if (account.closed) return { status: 'CLOSED', informationDue: false };
  const cards =
    account.configuration?.merchant?.capabilities?.card_payments?.status;
  const entries = account.requirements?.entries ?? [];
  const informationDue = entries.some(
    (entry) =>
      entry.awaiting_action_from === 'user' &&
      entry.minimum_deadline.status !== 'eventually_due',
  );
  if (cards === 'active') return { status: 'READY', informationDue };
  const inReview =
    !informationDue &&
    (cards === 'pending' ||
      entries.some((entry) => entry.awaiting_action_from === 'stripe'));
  return inReview
    ? { status: 'IN_REVIEW', informationDue: false }
    : { status: 'NEEDS_INFORMATION', informationDue: true };
}
