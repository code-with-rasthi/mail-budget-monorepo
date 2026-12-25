import type Stripe from 'stripe';
import type { BillingPeriod, ReaderPayment, ReaderPaymentStatus } from '../generated/prisma/client.js';

const STATUSES: Partial<Record<string, ReaderPaymentStatus>> = {
  open: 'OPEN',
  paid: 'PAID',
  uncollectible: 'UNCOLLECTIBLE',
  void: 'VOID',
};
const YEARLY_MIN_SECONDS = 32 * 86_400;

export type PaymentState = Pick<
  ReaderPayment,
  | 'stripeInvoiceId' | 'status' | 'amountCents' | 'refundedCents' | 'currency'
  | 'periodStart' | 'periodEnd' | 'attemptCount' | 'nextAttemptAt' | 'invoicedAt' | 'paidAt'
> & {
  /** Derived from the chosen non-proration subscription line (>32 days = YEARLY); otherwise null. */
  billingPeriod: BillingPeriod | null;
};

export type InvoiceLineFacts = {
  period: { start: number; end: number };
  parent?: { type: string; subscription_item_details?: { proration?: boolean } | null } | null;
};

export type InvoicePaymentFacts = {
  payment: {
    type: string;
    payment_intent?: string | { id: string } | null;
    charge?: string | { id: string } | null;
  };
};

/** The parts of a Stripe invoice that we keep. */
export type InvoiceFacts = Pick<
  Stripe.Invoice,
  | 'id' | 'status' | 'amount_paid' | 'amount_due' | 'currency'
  | 'attempt_count' | 'next_payment_attempt' | 'created'
> & {
  status_transitions: Pick<Stripe.Invoice.StatusTransitions, 'paid_at'>;
  lines: { data: InvoiceLineFacts[] };
  payments?: { data: InvoicePaymentFacts[] };
};

/** The parts of a Stripe charge needed to count refunds. */
export type ChargeFacts = Pick<Stripe.Charge, 'id' | 'amount_refunded'> & {
  payment_intent: string | { id: string } | null;
};

const date = (seconds: number | null | undefined) => (seconds ? new Date(seconds * 1000) : null);
const idOf = (value: string | { id: string } | null | undefined) =>
  typeof value === 'string' ? value : value?.id;
const isProration = (line: InvoiceLineFacts | undefined) =>
  line?.parent?.subscription_item_details?.proration ?? false;

/** The subscription line that ends last: invoice.period_start/end is the previous period. */
function subscriptionLine(lines: InvoiceLineFacts[]) {
  let chosen: InvoiceLineFacts | undefined;
  for (const line of lines) {
    if (line.parent?.type !== 'subscription_item_details') continue;
    if (
      !chosen ||
      line.period.end > chosen.period.end ||
      (line.period.end === chosen.period.end && !isProration(line) && isProration(chosen))
    ) {
      chosen = line;
    }
  }
  return chosen;
}

/** Maps a subscription's Stripe invoices and customer charges into rows we save. */
export function paymentStates(invoices: InvoiceFacts[], charges: ChargeFacts[] = []): PaymentState[] {
  const refundedByIntent = new Map<string, number>();
  const refundedByCharge = new Map<string, number>();
  for (const charge of charges) {
    if (charge.amount_refunded <= 0) continue;
    refundedByCharge.set(charge.id, charge.amount_refunded);
    const intent = idOf(charge.payment_intent);
    if (intent) refundedByIntent.set(intent, (refundedByIntent.get(intent) ?? 0) + charge.amount_refunded);
  }

  const results: PaymentState[] = [];
  for (const invoice of invoices) {
    const status = invoice.status ? STATUSES[invoice.status] : undefined;
    if (!status) continue;
    const amountCents = status === 'PAID' ? invoice.amount_paid : invoice.amount_due;

    let refundedCents = 0;
    const seenIntents = new Set<string>();
    const seenCharges = new Set<string>();
    for (const { payment } of invoice.payments?.data ?? []) {
      const intent = idOf(payment.payment_intent);
      const charge = intent ? undefined : idOf(payment.charge);
      if (intent && !seenIntents.has(intent)) {
        seenIntents.add(intent);
        refundedCents += refundedByIntent.get(intent) ?? 0;
      } else if (charge && !seenCharges.has(charge)) {
        seenCharges.add(charge);
        refundedCents += refundedByCharge.get(charge) ?? 0;
      }
    }

    const line = subscriptionLine(invoice.lines.data);
    const billingPeriod: BillingPeriod | null =
      line && !isProration(line)
        ? line.period.end - line.period.start > YEARLY_MIN_SECONDS ? 'YEARLY' : 'MONTHLY'
        : null;
    results.push({
      stripeInvoiceId: invoice.id, status, amountCents, refundedCents,
      currency: invoice.currency.toUpperCase(), billingPeriod,
      periodStart: date(line?.period.start), periodEnd: date(line?.period.end),
      attemptCount: invoice.attempt_count, nextAttemptAt: date(invoice.next_payment_attempt),
      invoicedAt: new Date(invoice.created * 1000), paidAt: date(invoice.status_transitions.paid_at),
    });
  }
  return results;
}
