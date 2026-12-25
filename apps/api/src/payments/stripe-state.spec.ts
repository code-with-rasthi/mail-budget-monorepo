import { stripeState, type StripeAccountFacts } from './stripe-state.js';

type Entry = ['user' | 'stripe', 'past_due' | 'currently_due' | 'eventually_due'];

const account = (cards: string | null, entries: Entry[] = [], closed = false) =>
  ({
    closed,
    configuration: {
      merchant: {
        capabilities: { card_payments: cards ? { status: cards } : null },
      },
    },
    requirements: {
      entries: entries.map(([awaiting_action_from, status]) => ({
        awaiting_action_from,
        minimum_deadline: { status },
      })),
    },
  }) as unknown as StripeAccountFacts;

describe('stripeState', () => {
  it.each([
    ['a new account', account('restricted', [['user', 'past_due']]), 'NEEDS_INFORMATION', true],
    ['nothing requested yet', account(null), 'NEEDS_INFORMATION', true],
    ['refused by Stripe', account('rejected'), 'NEEDS_INFORMATION', true],
    ['everything sent', account('pending'), 'IN_REVIEW', false],
    ['Stripe is checking a document', account('restricted', [['stripe', 'currently_due']]), 'IN_REVIEW', false],
    ['still a question while checking', account('pending', [['user', 'currently_due']]), 'NEEDS_INFORMATION', true],
    ['ready', account('active'), 'READY', false],
    ['ready, with a question for later', account('active', [['user', 'eventually_due']]), 'READY', false],
    ['ready, with a question now', account('active', [['user', 'currently_due']]), 'READY', true],
    ['closed', account('active', [], true), 'CLOSED', false],
  ] as const)('%s', (_name, facts, status, informationDue) => {
    expect(stripeState(facts)).toEqual({ status, informationDue });
  });

  it('is not ready when Stripe leaves the details out', () => {
    expect(stripeState({}).status).toBe('NEEDS_INFORMATION');
  });
});
