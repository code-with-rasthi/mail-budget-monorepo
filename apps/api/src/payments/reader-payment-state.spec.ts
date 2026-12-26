import {
  paymentStates,
  type ChargeFacts,
  type InvoiceFacts,
  type InvoiceLineFacts,
} from './reader-payment-state.js';
import {
  ENDED_SYNC_DAYS,
  nextCheckAtFor,
  SYNC_INTERVAL_MS,
  SYNC_RETRY_MS,
} from './reader-payments-sync.service.js';

const DAY = 86_400;
const T0 = 1_700_000_000;
const T1 = 1_702_592_000;
const T2 = 1_705_270_400; // T1 + 31 days

const subLine = (
  start = T1,
  end = T2,
  extra: Partial<InvoiceLineFacts> = {},
): InvoiceLineFacts => ({
  period: { start, end },
  parent: { type: 'subscription_item_details', subscription_item_details: { proration: false } },
  ...extra,
});

const invoice = (changes: Partial<InvoiceFacts> = {}): InvoiceFacts => ({
  id: 'in_1',
  status: 'paid',
  amount_paid: 800,
  amount_due: 800,
  currency: 'usd',
  attempt_count: 1,
  next_payment_attempt: null,
  created: T1,
  status_transitions: { paid_at: T1 + 60 },
  lines: { data: [subLine()] },
  payments: { data: [{ payment: { type: 'payment_intent', payment_intent: 'pi_1' } }] },
  ...changes,
});

const charge = (changes: Partial<ChargeFacts> = {}): ChargeFacts => ({
  id: 'ch_1',
  amount_refunded: 0,
  payment_intent: 'pi_1',
  ...changes,
});

describe('paymentStates', () => {
  it('maps a paid invoice using its subscription line period and upper-cased currency', () => {
    expect(paymentStates([invoice()])).toEqual([
      {
        stripeInvoiceId: 'in_1',
        status: 'PAID',
        amountCents: 800,
        refundedCents: 0,
        currency: 'USD',
        billingPeriod: 'MONTHLY',
        periodStart: new Date(T1 * 1000),
        periodEnd: new Date(T2 * 1000),
        attemptCount: 1,
        nextAttemptAt: null,
        invoicedAt: new Date(T1 * 1000),
        paidAt: new Date((T1 + 60) * 1000),
      },
    ]);
  });

  it('derives billingPeriod from the chosen non-proration subscription line (>32 days = YEARLY)', () => {
    const mapped = paymentStates([
      invoice({ id: 'in_32d', lines: { data: [subLine(T1, T1 + 32 * DAY)] } }),
      invoice({ id: 'in_33d', lines: { data: [subLine(T1, T1 + 33 * DAY)] } }),
      invoice({ id: 'in_year', lines: { data: [subLine(T1, T1 + 365 * DAY)] } }),
      invoice({
        id: 'in_proration',
        lines: {
          data: [
            subLine(T1, T1 + 365 * DAY, {
              parent: { type: 'subscription_item_details', subscription_item_details: { proration: true } },
            }),
          ],
        },
      }),
      invoice({
        id: 'in_no_sub_line',
        lines: { data: [{ period: { start: T1, end: T1 + 365 * DAY }, parent: { type: 'invoice_item_details' } }] },
      }),
    ]);

    expect(mapped.map(({ stripeInvoiceId, billingPeriod }) => [stripeInvoiceId, billingPeriod])).toEqual([
      ['in_32d', 'MONTHLY'],
      ['in_33d', 'YEARLY'],
      ['in_year', 'YEARLY'],
      ['in_proration', null],
      ['in_no_sub_line', null],
    ]);
  });

  it('uses amount_due for open, uncollectible and void invoices, and keeps retry timing', () => {
    const mapped = paymentStates([
      invoice({
        id: 'in_open',
        status: 'open',
        amount_paid: 0,
        amount_due: 800,
        attempt_count: 2,
        next_payment_attempt: T1 + DAY,
        status_transitions: { paid_at: null },
      }),
      invoice({
        id: 'in_uncollectible',
        status: 'uncollectible',
        amount_paid: 0,
        amount_due: 800,
        status_transitions: { paid_at: null },
      }),
      invoice({
        id: 'in_void',
        status: 'void',
        amount_paid: 0,
        amount_due: 0,
        status_transitions: { paid_at: null },
      }),
    ]);

    expect(mapped).toMatchObject([
      {
        stripeInvoiceId: 'in_open',
        status: 'OPEN',
        amountCents: 800,
        attemptCount: 2,
        nextAttemptAt: new Date((T1 + DAY) * 1000),
        paidAt: null,
      },
      {
        stripeInvoiceId: 'in_uncollectible',
        status: 'UNCOLLECTIBLE',
        amountCents: 800,
        nextAttemptAt: null,
        paidAt: null,
      },
      {
        stripeInvoiceId: 'in_void',
        status: 'VOID',
        amountCents: 0,
        nextAttemptAt: null,
        paidAt: null,
      },
    ]);
  });

  it('skips drafts and keeps finalized $0 invoices so saved rows can update', () => {
    const mapped = paymentStates([
      invoice({ id: 'in_draft', status: 'draft' }),
      invoice({ id: 'in_credited', status: 'paid', amount_paid: 0, amount_due: 0 }),
      invoice({ id: 'in_zero_open', status: 'open', amount_paid: 0, amount_due: 0 }),
    ]);
    expect(mapped.map(({ stripeInvoiceId, status, amountCents }) => [stripeInvoiceId, status, amountCents])).toEqual([
      ['in_credited', 'PAID', 0],
      ['in_zero_open', 'OPEN', 0],
    ]);
  });

  it('picks the subscription line that ends last and ignores non-subscription lines', () => {
    const [mapped] = paymentStates([
      invoice({
        lines: {
          data: [
            // Non-subscription item ending even later must be ignored.
            { period: { start: T0, end: T2 + 9999 }, parent: { type: 'invoice_item_details' } },
            subLine(T0, T1, {
              parent: { type: 'subscription_item_details', subscription_item_details: { proration: true } },
            }),
            subLine(T1, T2, {
              parent: { type: 'subscription_item_details', subscription_item_details: { proration: true } },
            }),
            subLine(T1 + 100, T2, {
              parent: { type: 'subscription_item_details', subscription_item_details: { proration: false } },
            }),
          ],
        },
      }),
    ]);
    expect(mapped.periodStart).toEqual(new Date((T1 + 100) * 1000));
    expect(mapped.periodEnd).toEqual(new Date(T2 * 1000));
  });

  it('sums refunded amounts across matching payment intents and ignores unrelated charges', () => {
    const [first, second] = paymentStates(
      [
        invoice({
          id: 'in_1',
          payments: {
            data: [
              { payment: { type: 'payment_intent', payment_intent: 'pi_1' } },
              // Duplicate entry for the same payment intent must not double-count.
              { payment: { type: 'payment_intent', payment_intent: { id: 'pi_1' } } },
              { payment: { type: 'charge', charge: 'ch_direct' } },
            ],
          },
        }),
        invoice({
          id: 'in_2',
          payments: { data: [{ payment: { type: 'payment_intent', payment_intent: 'pi_2' } }] },
        }),
      ],
      [
        charge({ id: 'ch_1a', payment_intent: 'pi_1', amount_refunded: 200 }),
        charge({ id: 'ch_1b', payment_intent: { id: 'pi_1' }, amount_refunded: 150 }),
        charge({ id: 'ch_direct', payment_intent: null, amount_refunded: 50 }),
        charge({ id: 'ch_other', payment_intent: 'pi_other', amount_refunded: 999 }),
      ],
    );
    expect(first.refundedCents).toBe(400);
    expect(second.refundedCents).toBe(0);
  });
});

describe('nextCheckAtFor', () => {
  const now = new Date('2026-06-01T12:00:00Z');

  it('schedules active and recently ended subscriptions using the given interval', () => {
    expect(nextCheckAtFor({ status: 'ACTIVE', endedAt: null }, now)).toEqual(
      new Date(now.getTime() + SYNC_INTERVAL_MS),
    );
    expect(nextCheckAtFor({ status: 'ACTIVE', endedAt: null }, now, SYNC_RETRY_MS)).toEqual(
      new Date(now.getTime() + SYNC_RETRY_MS),
    );
    const endedRecently = new Date(now.getTime() - (ENDED_SYNC_DAYS - 1) * SYNC_INTERVAL_MS);
    expect(nextCheckAtFor({ status: 'CANCELED', endedAt: endedRecently }, now)).toEqual(
      new Date(now.getTime() + SYNC_INTERVAL_MS),
    );
  });

  it('stops checking subscriptions ended 30 or more days ago, including on retries', () => {
    const endedLongAgo = new Date(now.getTime() - ENDED_SYNC_DAYS * SYNC_INTERVAL_MS);
    expect(nextCheckAtFor({ status: 'CANCELED', endedAt: endedLongAgo }, now)).toBeNull();
    expect(nextCheckAtFor({ status: 'CANCELED', endedAt: endedLongAgo }, now, SYNC_RETRY_MS)).toBeNull();
    expect(nextCheckAtFor({ status: 'INCOMPLETE_EXPIRED', endedAt: null }, now)).toBeNull();
  });
});
