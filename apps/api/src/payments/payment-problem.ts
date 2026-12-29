import type { AutomationSignalEvent } from '../automations/automation-signals.js';
import type {
  Prisma,
  ReaderPaymentStatus,
  ReaderSubscriptionStatus,
} from '../generated/prisma/client.js';
import { tierFor } from './reader-subscription-state.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
 * and each affected selected plan (`planId` entitlement via `tierFor`).
 */
export function paymentTierTransitions(
  before: readonly SubscriptionEntitlement[],
  after: readonly SubscriptionEntitlement[],
): PaymentTierTransition[] {
  const out: PaymentTierTransition[] = [];
  const beforeTier = tierFor(before.map(({ status }) => status));
  const afterTier = tierFor(after.map(({ status }) => status));
  if (beforeTier === 'FREE' && afterTier === 'PAID')
    out.push({ triggerType: 'STARTS_PAYING', planId: null });
  else if (beforeTier === 'PAID' && afterTier === 'FREE')
    out.push({ triggerType: 'STOPS_PAYING', planId: null });

  const planIds = [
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
 * Builds a minimal PAYMENT_PROBLEM signal event keyed by the internal invoice UUID.
 * Never includes payment amounts, currency, card info, Stripe IDs or account details.
 */
export function paymentProblemSignalEvent(
  paymentId: string,
  subscriber: { id: string; automationConsentEpoch: number },
  occurredAt: Date,
): AutomationSignalEvent {
  return {
    eventKey: `payment_problem:${paymentId}`,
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
