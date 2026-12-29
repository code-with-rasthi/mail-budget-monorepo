import type { AutomationSignalEvent } from '../automations/automation-signals.js';
import { apiError } from '../common/errors.js';
import type {
  Prisma,
  ReaderPayment,
  ReaderPaymentStatus,
  ReaderSubscriptionStatus,
} from '../generated/prisma/client.js';
import type { PaymentState } from './reader-payment-state.js';
import { tierFor, type SubscriptionState } from './reader-subscription-state.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_TIE_RETRIES = 3;

const sameTime = (a: Date | null, b: Date | null) =>
  (a?.getTime() ?? null) === (b?.getTime() ?? null);

/**
 * Retries a Stripe sync up to `MAX_TIE_RETRIES` times when a concurrent sync wrote at the
 * exact same millisecond with differing state. Throws a retryable 503 if retries run out so
 * Stripe webhooks or daily reconciliation retry.
 */
export async function withSameMillisecondRetry(
  attempt: () => Promise<'done' | 'retry'>,
): Promise<void> {
  for (let i = 0; i <= MAX_TIE_RETRIES; i += 1) {
    if ((await attempt()) !== 'retry') return;
    if (i < MAX_TIE_RETRIES) {
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
  }
  throw apiError(
    503,
    'stripe_sync_conflict',
    'Subscription data is updating concurrently. Retry shortly.',
  );
}

/** True when two synced Stripe subscription snapshots have identical stored state. */
export function sameSubscriptionState(
  a: SubscriptionState,
  b: SubscriptionState,
): boolean {
  return (
    a.stripeCustomerId === b.stripeCustomerId &&
    a.billingPeriod === b.billingPeriod &&
    a.priceCents === b.priceCents &&
    a.currency === b.currency &&
    a.status === b.status &&
    a.cancelAtPeriodEnd === b.cancelAtPeriodEnd &&
    sameTime(a.trialEndsAt, b.trialEndsAt) &&
    sameTime(a.currentPeriodEnd, b.currentPeriodEnd) &&
    sameTime(a.cancelsAt, b.cancelsAt) &&
    sameTime(a.endedAt, b.endedAt)
  );
}

export type StoredPaymentSnapshot = Pick<
  ReaderPayment,
  | 'stripeInvoiceId'
  | 'status'
  | 'amountCents'
  | 'refundedCents'
  | 'currency'
  | 'periodStart'
  | 'periodEnd'
  | 'attemptCount'
  | 'nextAttemptAt'
  | 'invoicedAt'
  | 'paidAt'
>;

/** True when applying `incoming` would leave all saved invoices for this subscription unchanged. */
export function samePaymentStates(
  stored: readonly StoredPaymentSnapshot[],
  incoming: readonly PaymentState[],
): boolean {
  const byStripeId = new Map(stored.map((row) => [row.stripeInvoiceId, row]));
  const matched = new Set<string>();
  for (const next of incoming) {
    const prev = byStripeId.get(next.stripeInvoiceId);
    if (!prev) {
      if (next.amountCents > 0 && next.status !== 'VOID') return false;
      continue;
    }
    if (
      prev.status !== next.status ||
      prev.amountCents !== next.amountCents ||
      prev.refundedCents !== next.refundedCents ||
      prev.currency !== next.currency ||
      prev.attemptCount !== next.attemptCount ||
      !sameTime(prev.periodStart, next.periodStart) ||
      !sameTime(prev.periodEnd, next.periodEnd) ||
      !sameTime(prev.nextAttemptAt, next.nextAttemptAt) ||
      !sameTime(prev.invoicedAt, next.invoicedAt) ||
      !sameTime(prev.paidAt, next.paidAt)
    ) {
      return false;
    }
    matched.add(next.stripeInvoiceId);
  }
  return matched.size === byStripeId.size;
}

export type SubscriptionEntitlement = {
  planId: string | null;
  status: ReaderSubscriptionStatus;
};

export type PaymentTierTransition = {
  triggerType: 'STARTS_PAYING' | 'STOPS_PAYING';
  /** null for any-plan tier change; plan UUID for a selected plan's entitlement change. */
  planId: string | null;
};

/**
 * Compares before/after subscription snapshots to emit STARTS_PAYING / STOPS_PAYING
 * transitions for both any-plan (`planId: null`, using `tierFor` across all subscriptions)
 * and selected plans. When `acceptedPlanId` is provided (from the accepted subscription row),
 * selected-plan signals are evaluated only for that non-null plan ID so a plan deleted
 * between snapshot and update cannot trigger either STARTS_PAYING or STOPS_PAYING.
 */
export function paymentTierTransitions(
  before: readonly SubscriptionEntitlement[],
  after: readonly SubscriptionEntitlement[],
  acceptedPlanId?: string | null,
): PaymentTierTransition[] {
  const out: PaymentTierTransition[] = [];
  const beforeTier = tierFor(before.map(({ status }) => status));
  const afterTier = tierFor(after.map(({ status }) => status));
  if (beforeTier === 'FREE' && afterTier === 'PAID')
    out.push({ triggerType: 'STARTS_PAYING', planId: null });
  else if (beforeTier === 'PAID' && afterTier === 'FREE')
    out.push({ triggerType: 'STOPS_PAYING', planId: null });

  const planIds =
    acceptedPlanId !== undefined
      ? acceptedPlanId
        ? [acceptedPlanId]
        : []
      : [
          ...new Set([
            ...before.flatMap(({ planId }) => (planId ? [planId] : [])),
            ...after.flatMap(({ planId }) => (planId ? [planId] : [])),
          ]),
        ].toSorted();

  for (const planId of planIds) {
    const beforePlan = tierFor(
      before.filter((s) => s.planId === planId).map(({ status }) => status),
    );
    const afterPlan = tierFor(
      after.filter((s) => s.planId === planId).map(({ status }) => status),
    );
    if (beforePlan === 'FREE' && afterPlan === 'PAID')
      out.push({ triggerType: 'STARTS_PAYING', planId });
    else if (beforePlan === 'PAID' && afterPlan === 'FREE')
      out.push({ triggerType: 'STOPS_PAYING', planId });
  }
  return out;
}

/** Matches the failed-card invoice condition in `payments/payment-reports.ts`. */
export function isFailedCardInvoice(invoice: {
  status: ReaderPaymentStatus;
  attemptCount: number;
}): boolean {
  return invoice.status === 'OPEN' && invoice.attemptCount > 0;
}

/**
 * Stamps `paymentProblemAt` on every OPEN attempted invoice of a PAST_DUE subscription
 * that has not previously qualified, returning only the IDs newly marked in this transaction.
 * Called on both invoice and subscription sync paths even when no automation is open or
 * the subscriber is inactive, so later retries, activations or PAST_DUE cycles never fire
 * for an already-qualified invoice.
 */
export async function markNewPaymentProblems(
  tx: Pick<Prisma.TransactionClient, 'readerPayment'>,
  input: { publicationId: string; subscriptionId: string; markedAt: Date },
): Promise<string[]> {
  const marked = await tx.readerPayment.updateManyAndReturn({
    where: {
      publicationId: input.publicationId,
      subscriptionId: input.subscriptionId,
      status: 'OPEN',
      attemptCount: { gt: 0 },
      paymentProblemAt: null,
    },
    data: { paymentProblemAt: input.markedAt },
    select: { id: true },
  });
  return marked.map(({ id }) => id);
}

const EVENT_KEY = 'payment_problem:';

/** The invoice a run started with, or null when something else started it. */
export const paymentProblemOf = (eventKey: string) =>
  eventKey.startsWith(EVENT_KEY) ? eventKey.slice(EVENT_KEY.length) : null;

/**
 * Builds a minimal PAYMENT_PROBLEM signal event keyed by the internal invoice UUID.
 * Never includes payment amounts, currency, card info, Stripe IDs or account details.
 */
export function paymentProblemSignalEvent(
  paymentId: string,
  subscriber: { id: string; automationConsentEpoch: number },
  occurredAt: Date,
): AutomationSignalEvent {
  return {
    eventKey: `${EVENT_KEY}${paymentId}`,
    subscriberId: subscriber.id,
    consentEpoch: subscriber.automationConsentEpoch,
    occurredAt,
    context: { paymentId },
  };
}

/**
 * True while the failed-card invoice is still unresolved under the exact criteria of
 * `payments/payment-reports.ts`: same publication and subscriber, subscription PAST_DUE,
 * and invoice OPEN with attemptCount > 0. Used at admission and before sending reminders.
 */
export async function isPaymentProblemUnresolved(
  db: Pick<Prisma.TransactionClient, 'readerPayment'>,
  input: { publicationId: string; subscriberId: string; paymentId: string },
): Promise<boolean> {
  if (
    !UUID_RE.test(input.publicationId) ||
    !UUID_RE.test(input.subscriberId) ||
    !UUID_RE.test(input.paymentId)
  ) {
    return false;
  }
  const payment = await db.readerPayment.findFirst({
    where: {
      id: input.paymentId,
      publicationId: input.publicationId,
      status: 'OPEN',
      attemptCount: { gt: 0 },
      subscription: {
        publicationId: input.publicationId,
        subscriberId: input.subscriberId,
        status: 'PAST_DUE',
      },
    },
    select: { id: true },
  });
  return payment !== null;
}
