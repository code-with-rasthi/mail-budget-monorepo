import { randomUUID } from 'node:crypto';
import type { Prisma } from '../generated/prisma/client.js';
import {
  isFailedCardInvoice,
  isPaymentProblemUnresolved,
  paymentProblemSignalEvent,
  paymentTierTransitions,
  samePaymentStates,
  sameSubscriptionState,
  withSameMillisecondRetry,
  type StoredPaymentSnapshot,
} from './payment-problem.js';
import type { PaymentState } from './reader-payment-state.js';
import type { SubscriptionState } from './reader-subscription-state.js';

const PLAN_A = '01900000-0000-7000-8000-00000000000a';
const PLAN_B = '01900000-0000-7000-8000-00000000000b';

describe('paymentTierTransitions', () => {
  it('starts paying on first trialing or active subscription for both any-plan and selected plan', () => {
    expect(paymentTierTransitions([], [{ planId: PLAN_A, status: 'TRIALING' }])).toEqual([
      { triggerType: 'STARTS_PAYING', planId: null },
      { triggerType: 'STARTS_PAYING', planId: PLAN_A },
    ]);
    expect(
      paymentTierTransitions(
        [{ planId: PLAN_A, status: 'INCOMPLETE' }],
        [{ planId: PLAN_A, status: 'ACTIVE' }],
      ),
    ).toEqual([
      { triggerType: 'STARTS_PAYING', planId: null },
      { triggerType: 'STARTS_PAYING', planId: PLAN_A },
    ]);
  });

  it('does not fire on trial-to-active, active-to-past-due, incomplete-to-expired, or scheduled cancellation', () => {
    expect(
      paymentTierTransitions(
        [{ planId: PLAN_A, status: 'TRIALING' }],
        [{ planId: PLAN_A, status: 'ACTIVE' }],
      ),
    ).toEqual([]);
    expect(
      paymentTierTransitions(
        [{ planId: PLAN_A, status: 'ACTIVE' }],
        [{ planId: PLAN_A, status: 'PAST_DUE' }],
      ),
    ).toEqual([]);
    expect(
      paymentTierTransitions(
        [{ planId: PLAN_A, status: 'ACTIVE' }],
        [{ planId: PLAN_A, status: 'ACTIVE' }],
      ),
    ).toEqual([]);
    expect(
      paymentTierTransitions(
        [{ planId: PLAN_A, status: 'INCOMPLETE' }],
        [{ planId: PLAN_A, status: 'INCOMPLETE_EXPIRED' }],
      ),
    ).toEqual([]);
  });

  it('stops paying when the last paid subscription becomes canceled, unpaid or paused', () => {
    for (const ended of ['CANCELED', 'UNPAID', 'PAUSED'] as const) {
      expect(
        paymentTierTransitions(
          [{ planId: PLAN_A, status: 'PAST_DUE' }],
          [{ planId: PLAN_A, status: ended }],
        ),
      ).toEqual([
        { triggerType: 'STOPS_PAYING', planId: null },
        { triggerType: 'STOPS_PAYING', planId: PLAN_A },
      ]);
    }
  });

  it('handles overlapping subscriptions on the same or different plans', () => {
    // Two subscriptions on Plan A: ending one leaves both any-plan and Plan A paid.
    expect(
      paymentTierTransitions(
        [
          { planId: PLAN_A, status: 'ACTIVE' },
          { planId: PLAN_A, status: 'ACTIVE' },
        ],
        [
          { planId: PLAN_A, status: 'CANCELED' },
          { planId: PLAN_A, status: 'ACTIVE' },
        ],
      ),
    ).toEqual([]);

    // Plan A + Plan B overlapping: canceling Plan A stops Plan A only, not any-plan.
    expect(
      paymentTierTransitions(
        [
          { planId: PLAN_A, status: 'ACTIVE' },
          { planId: PLAN_B, status: 'ACTIVE' },
        ],
        [
          { planId: PLAN_A, status: 'CANCELED' },
          { planId: PLAN_B, status: 'ACTIVE' },
        ],
      ),
    ).toEqual([{ triggerType: 'STOPS_PAYING', planId: PLAN_A }]);
  });

  it('handles upgrades between plans without firing any-plan triggers', () => {
    // Step 1: starts Plan B while Plan A is still active.
    expect(
      paymentTierTransitions(
        [{ planId: PLAN_A, status: 'ACTIVE' }],
        [
          { planId: PLAN_A, status: 'ACTIVE' },
          { planId: PLAN_B, status: 'ACTIVE' },
        ],
      ),
    ).toEqual([{ triggerType: 'STARTS_PAYING', planId: PLAN_B }]);

    // Direct in-place switch from Plan A to Plan B.
    expect(
      paymentTierTransitions(
        [{ planId: PLAN_A, status: 'ACTIVE' }],
        [{ planId: PLAN_B, status: 'ACTIVE' }],
      ),
    ).toEqual([
      { triggerType: 'STOPS_PAYING', planId: PLAN_A },
      { triggerType: 'STARTS_PAYING', planId: PLAN_B },
    ]);
  });

  it('still emits any-plan transitions when planId is null (deleted plan)', () => {
    expect(paymentTierTransitions([], [{ planId: null, status: 'ACTIVE' }])).toEqual([
      { triggerType: 'STARTS_PAYING', planId: null },
    ]);
    expect(
      paymentTierTransitions(
        [{ planId: null, status: 'ACTIVE' }],
        [{ planId: null, status: 'CANCELED' }],
      ),
    ).toEqual([{ triggerType: 'STOPS_PAYING', planId: null }]);
  });

  it('uses only the accepted non-null planId for selected-plan signals when provided', () => {
    // Plan deleted between snapshot and update on INCOMPLETE -> ACTIVE: any-plan fires, selected-plan does not.
    expect(
      paymentTierTransitions(
        [{ planId: PLAN_A, status: 'INCOMPLETE' }],
        [{ planId: null, status: 'ACTIVE' }],
        null,
      ),
    ).toEqual([{ triggerType: 'STARTS_PAYING', planId: null }]);

    // Plan deleted between snapshot and update on ACTIVE -> ACTIVE: neither any-plan nor selected-plan fires.
    expect(
      paymentTierTransitions(
        [{ planId: PLAN_A, status: 'ACTIVE' }],
        [{ planId: null, status: 'ACTIVE' }],
        null,
      ),
    ).toEqual([]);

    // Accepted non-null planId still emits both any-plan and selected-plan transitions.
    expect(
      paymentTierTransitions(
        [{ planId: PLAN_A, status: 'ACTIVE' }],
        [{ planId: PLAN_A, status: 'CANCELED' }],
        PLAN_A,
      ),
    ).toEqual([
      { triggerType: 'STOPS_PAYING', planId: null },
      { triggerType: 'STOPS_PAYING', planId: PLAN_A },
    ]);
  });
});

describe('payment problem helpers', () => {
  it('matches only OPEN invoices with attemptCount > 0', () => {
    expect(isFailedCardInvoice({ status: 'OPEN', attemptCount: 0 })).toBe(false);
    expect(isFailedCardInvoice({ status: 'OPEN', attemptCount: 1 })).toBe(true);
    expect(isFailedCardInvoice({ status: 'OPEN', attemptCount: 3 })).toBe(true);
    expect(isFailedCardInvoice({ status: 'PAID', attemptCount: 1 })).toBe(false);
    expect(isFailedCardInvoice({ status: 'VOID', attemptCount: 1 })).toBe(false);
    expect(isFailedCardInvoice({ status: 'UNCOLLECTIBLE', attemptCount: 2 })).toBe(false);
  });

  it('builds a payment-problem signal without amounts, currency or Stripe IDs', () => {
    const paymentId = randomUUID();
    const subscriberId = randomUUID();
    const occurredAt = new Date('2026-06-01T12:00:00Z');
    const event = paymentProblemSignalEvent(
      paymentId,
      { id: subscriberId, automationConsentEpoch: 2 },
      occurredAt,
    );
    expect(event).toEqual({
      eventKey: `payment_problem:${paymentId}`,
      subscriberId,
      consentEpoch: 2,
      occurredAt,
      context: { paymentId },
    });
  });

  it('returns false without querying when given malformed UUIDs', async () => {
    const findFirst = vi.fn();
    const db = { readerPayment: { findFirst } } as unknown as Pick<
      Prisma.TransactionClient,
      'readerPayment'
    >;
    expect(
      await isPaymentProblemUnresolved(db, {
        publicationId: randomUUID(),
        subscriberId: randomUUID(),
        paymentId: 'not-a-uuid',
      }),
    ).toBe(false);
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('compares all stored SubscriptionState fields for same-millisecond tie detection', () => {
    const base: SubscriptionState = {
      stripeCustomerId: 'cus_1',
      billingPeriod: 'MONTHLY',
      priceCents: 1200,
      currency: 'USD',
      status: 'ACTIVE',
      trialEndsAt: null,
      currentPeriodEnd: new Date('2026-07-01T00:00:00Z'),
      cancelAtPeriodEnd: false,
      cancelsAt: null,
      endedAt: null,
    };
    expect(sameSubscriptionState(base, { ...base, currentPeriodEnd: new Date('2026-07-01T00:00:00Z') })).toBe(true);
    expect(sameSubscriptionState(base, { ...base, status: 'CANCELED' })).toBe(false);
    expect(sameSubscriptionState(base, { ...base, cancelAtPeriodEnd: true })).toBe(false);
    expect(sameSubscriptionState(base, { ...base, endedAt: new Date('2026-06-15T00:00:00Z') })).toBe(false);
  });

  it('compares stored and incoming invoice snapshots for same-millisecond tie detection', () => {
    const baseStored: StoredPaymentSnapshot = {
      stripeInvoiceId: 'in_1',
      status: 'OPEN',
      amountCents: 1200,
      refundedCents: 0,
      currency: 'USD',
      periodStart: new Date('2026-06-01T00:00:00Z'),
      periodEnd: new Date('2026-07-01T00:00:00Z'),
      attemptCount: 1,
      nextAttemptAt: new Date('2026-06-03T00:00:00Z'),
      invoicedAt: new Date('2026-06-01T00:00:00Z'),
      paidAt: null,
    };
    const baseIncoming: PaymentState = { ...baseStored, billingPeriod: 'MONTHLY' };

    expect(samePaymentStates([baseStored], [baseIncoming])).toBe(true);
    expect(samePaymentStates([baseStored], [{ ...baseIncoming, attemptCount: 2 }])).toBe(false);
    expect(samePaymentStates([baseStored], [{ ...baseIncoming, status: 'PAID' }])).toBe(false);
    expect(samePaymentStates([baseStored], [])).toBe(false);
    expect(samePaymentStates([], [baseIncoming])).toBe(false);
    // $0 or never-seen VOID invoices are never inserted, so they do not differ from empty state.
    expect(samePaymentStates([], [{ ...baseIncoming, amountCents: 0 }])).toBe(true);
    expect(samePaymentStates([], [{ ...baseIncoming, status: 'VOID' }])).toBe(true);
  });

  it('retries same-millisecond ties up to 3 times and throws a retryable 503 when retries run out', async () => {
    let calls = 0;
    await withSameMillisecondRetry(async () => {
      calls += 1;
      return calls < 4 ? 'retry' : 'done';
    });
    expect(calls).toBe(4);

    let failCalls = 0;
    await expect(
      withSameMillisecondRetry(async () => {
        failCalls += 1;
        return 'retry';
      }),
    ).rejects.toMatchObject({
      status: 503,
      response: { code: 'stripe_sync_conflict' },
    });
    expect(failCalls).toBe(4);
  });
});
