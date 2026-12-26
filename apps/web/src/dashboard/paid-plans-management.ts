import type { PlanForSale } from "../lib/reader-checkout";
import { money, planFromDraft, planPrice, type PaidPlan, type Payments, type PlanDraft, type PlanInput } from "./paid-plans.ts";

export type ManagedPlan = Pick<PaidPlan, "id" | "status"> & { draft: PlanDraft };
export type PlanPricePatch = Partial<Pick<PlanInput, "monthlyCents" | "yearlyCents">>;

export type ReaderPreviewState =
  | { status: "ready"; reason: null; plans: PlanForSale[] }
  | { status: "empty"; reason: "no-live-plans"; plans: []; title: string; description: string }
  | { status: "unavailable"; reason: "stripe-unavailable" | "stripe-not-ready"; plans: []; title: string; description: string };

export type PlanOffer = {
  id: string;
  planId: string;
  name: string;
  kind: "discount" | "free-days";
  percent: number;
  months: number;
  days: number;
  ends: string;
  audience: "link" | "retention";
  ended: boolean;
};

export type ManagementTab = "overview" | "plans" | "offers";

export const exampleUpgradeLink = "https://publication.example/plus";
export const offerDiscounts = [10, 20, 30, 40, 50];
export const offerMonths = [1, 3, 6, 12];
export const offerFreeDays = [7, 14, 30];

export function planPriceChanges(previous: PlanDraft, next: PlanDraft) {
  return (["monthly", "yearly"] as const).flatMap((period) => {
    const from = planPrice(previous, period);
    const to = planPrice(next, period);
    return Math.round(from * 100) === Math.round(to * 100) ? [] : [{ period, from, to }];
  });
}

function changedPrices(before: PlanInput, after: PlanInput): PlanPricePatch {
  const patch: PlanPricePatch = {};
  if (before.monthlyCents !== after.monthlyCents) patch.monthlyCents = after.monthlyCents;
  if (before.yearlyCents !== after.yearlyCents) patch.yearlyCents = after.yearlyCents;
  return patch;
}

export function planPricePatch(previous: PlanDraft, next: PlanDraft): PlanPricePatch | null {
  const patch = changedPrices(planFromDraft(previous), planFromDraft(next));
  return Object.keys(patch).length ? patch : null;
}

/** Compare with the saved record so an unfinished draft can acquire its calculated annual price. */
export function planEditPatch(before: PaidPlan, next: PlanDraft): Partial<PlanInput> | null {
  const after = planFromDraft(next);
  const patch: Partial<PlanInput> = changedPrices(before, after);
  if (before.name !== after.name) patch.name = after.name;
  if (before.trialDays !== after.trialDays) patch.trialDays = after.trialDays;
  if (before.benefits.length !== after.benefits.length || before.benefits.some((item, i) => item !== after.benefits[i])) {
    patch.benefits = after.benefits;
  }
  return Object.keys(patch).length ? patch : null;
}

/** Explicit preview of price changes before saving, calling out automatic yearly recalculation. */
export function planPriceChangeSummary(previous: PlanDraft, next: PlanDraft): string | null {
  const changes = planPriceChanges(previous, next);
  if (!changes.length) return null;
  return changes.map(({ period, from, to }) =>
    `${period === "monthly" ? "Monthly" : "Yearly"} price changes from ${money(from)} to ${money(to)}.${period === "yearly" && next.yearly === "" ? " The yearly price is calculated from the monthly price × 12." : ""}`
  ).join(" ");
}

export function priceChangeNotice(previous: PlanDraft, next: PlanDraft) {
  const [first, second] = planPriceChanges(previous, next);
  if (!first) return { title: "Prices saved" };
  return {
    title: `The ${first.period} price is now ${money(first.to)}`,
    detail: second && `The ${second.period} price is now ${money(second.to)}.`,
  };
}

export const isCheckoutAvailable = (payments: Pick<Payments, "available" | "status">) =>
  payments.available && payments.status === "READY";

export const shouldShowPaidPlansManagement = (planCount: number, hasPaymentHistory: boolean) =>
  planCount > 0 || hasPaymentHistory;

/** Only show live plans with complete prices while checkout is available. */
export function plansForReaderSale(
  plans: readonly PaidPlan[],
  payments: Pick<Payments, "available" | "status">,
): PlanForSale[] {
  if (!isCheckoutAvailable(payments)) return [];
  return plans.flatMap((plan) =>
    plan.status === "LIVE"
    && plan.name.trim()
    && plan.monthlyCents !== null && plan.monthlyCents >= 100
    && plan.yearlyCents !== null && plan.yearlyCents >= 100
      ? [{
          id: plan.id,
          name: plan.name.trim(),
          monthlyCents: plan.monthlyCents,
          yearlyCents: plan.yearlyCents,
          benefits: plan.benefits,
          trialDays: plan.trialDays,
        }]
      : [],
  );
}

/** What the reader plan screen shows right after a sign-up, or why nothing is for sale. */
export function readerPreviewState(
  plans: readonly PaidPlan[],
  payments: Pick<Payments, "available" | "status">,
  isOwner: boolean,
): ReaderPreviewState {
  if (!payments.available) {
    return {
      status: "unavailable",
      reason: "stripe-unavailable",
      plans: [],
      title: "Reader checkout isn’t available",
      description: "Stripe isn’t configured right now. Readers won’t see paid plans after signing up until Stripe is available.",
    };
  }
  if (payments.status !== "READY") {
    if (payments.status === "IN_REVIEW") {
      return {
        status: "unavailable",
        reason: "stripe-not-ready",
        plans: [],
        title: "Stripe is checking your details",
        description: "Readers won’t see paid plans after signing up until Stripe is ready to take payments.",
      };
    }
    return {
      status: "unavailable",
      reason: "stripe-not-ready",
      plans: [],
      title: isOwner ? "Finish setting up Stripe" : "Stripe isn’t ready yet",
      description: isOwner
        ? "Readers won’t see paid plans after signing up until your Stripe account is ready to take payments."
        : "The Owner needs to finish setting up Stripe before readers can see paid plans after signing up.",
    };
  }
  const forSale = plansForReaderSale(plans, payments);
  if (!forSale.length) {
    return {
      status: "empty",
      reason: "no-live-plans",
      plans: [],
      title: "No paid plans are live",
      description: "Readers finish signing up as free readers until you turn on a paid plan.",
    };
  }
  return { status: "ready", reason: null, plans: forSale };
}

function isOfferEndDate(value: unknown): value is string {
  if (value === "") return true;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function isPlanOffer(value: unknown): value is PlanOffer {
  if (typeof value !== "object" || value === null) return false;
  const offer = value as Record<string, unknown>;
  return typeof offer.id === "string" && /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(offer.id)
    && typeof offer.planId === "string" && offer.planId.trim().length > 0
    && typeof offer.name === "string" && offer.name.trim().length > 0 && offer.name.length <= 80
    && (offer.kind === "discount" || offer.kind === "free-days")
    && typeof offer.percent === "number" && offerDiscounts.includes(offer.percent)
    && typeof offer.months === "number" && offerMonths.includes(offer.months)
    && typeof offer.days === "number" && offerFreeDays.includes(offer.days)
    && isOfferEndDate(offer.ends)
    && (offer.audience === "link" || offer.audience === "retention")
    && typeof offer.ended === "boolean";
}

export function readPlanOffers(saved: string | null): PlanOffer[] {
  if (saved) {
    try {
      const state: unknown = JSON.parse(saved);
      if (state && typeof state === "object" && "offers" in state && Array.isArray(state.offers)) {
        return state.offers.filter(isPlanOffer);
      }
    } catch {
      // A malformed preview should not block the saved plans.
    }
  }
  return [];
}

export function offerDescription(offer: PlanOffer) {
  if (offer.kind === "free-days") return `${offer.days} free days`;
  return `${offer.percent}% off for ${offer.months} ${offer.months === 1 ? "month" : "months"}`;
}

export function offerLink(offer: PlanOffer) {
  return `${exampleUpgradeLink}/offers/${encodeURIComponent(offer.id)}`;
}

export function offerEnded(offer: PlanOffer, today = new Date().toLocaleDateString("sv-SE")) {
  return offer.ended || (!!offer.ends && offer.ends < today);
}

export function offerStatus(offer: PlanOffer, livePlanIds: ReadonlySet<string>, today?: string) {
  if (offerEnded(offer, today)) return "ended";
  return livePlanIds.has(offer.planId) ? "preview" : "unavailable";
}

export function offerEndLabel(ends: string) {
  return ends ? new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" })
    .format(new Date(`${ends}T00:00:00Z`)) : "No end";
}
