import { money } from "../lib/money.ts";
import type { BillingPeriod } from "../lib/reader-checkout";

/** The plan a reader pays for, at the price they pay. Dates are when it renews or ends. */
export type ReaderPlan = {
  id: string;
  name: string;
  priceCents: number;
  currency: string;
  billingPeriod: BillingPeriod;
  status: "ACTIVE" | "TRIALING" | "PAST_DUE" | "UNPAID" | "PAUSED";
  paymentFailed: boolean;
  renewsAt: string | null;
  cancelsAt: string | null;
  /** False when the owner has disconnected Stripe. */
  canManage: boolean;
};

/** What a signed-in reader sees about themselves. */
export type ReaderAccount = {
  name: string | null;
  email: string;
  tier: "FREE" | "PAID";
  subscribed: boolean;
  /** Null for a free reader, and for a paid one who was given access by the owner. */
  plan: ReaderPlan | null;
};

const day = (iso: string) =>
  new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(iso));

const priceOf = ({ priceCents, currency, billingPeriod }: ReaderPlan) =>
  `${money(priceCents, currency)} per ${billingPeriod === "YEARLY" ? "year" : "month"}`;

function statusOf({ status, paymentFailed, renewsAt, cancelsAt }: ReaderPlan) {
  const now = paymentFailed ? "Payment failed" : status === "TRIALING" ? "Free trial" : status === "PAUSED" ? "Paused" : "Active";
  if (cancelsAt) return `${now}, ends on ${day(cancelsAt)}`;
  if (renewsAt && status === "TRIALING") return `${now}, first payment on ${day(renewsAt)}`;
  return renewsAt && status === "ACTIVE" ? `${now}, renews on ${day(renewsAt)}` : now;
}

/** The words on the account page. */
export function accountDetails({ tier, plan }: Pick<ReaderAccount, "tier" | "plan">) {
  if (!plan) return { plan: tier === "PAID" ? "Paid" : "Free", status: "Active" };
  return { plan: `${plan.name}: ${priceOf(plan)}`, status: statusOf(plan) };
}

/** What cancelling means for this reader, before they confirm it. */
export function cancelTerms(plan: ReaderPlan) {
  const until = plan.renewsAt ? day(plan.renewsAt) : null;
  if (plan.status === "UNPAID" || plan.status === "PAUSED")
    return "Your plan won’t renew. You stay on the free plan.";
  const end = until ?? (plan.status === "TRIALING" ? "the end of your free trial" : "the end of the period you paid for");
  return `You can read paid posts until ${end}. Then you move to the free plan.` +
    (plan.paymentFailed ? " We may still try to collect the payment that failed." : " You won’t be charged again.");
}
