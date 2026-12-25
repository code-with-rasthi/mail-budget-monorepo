import { money, planPrice, type PlanDraft } from "./paid-plans.ts";

export type ManagedPlan = {
  id: string;
  draft: PlanDraft;
  status: "active" | "paused" | "ended";
};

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

export type ManagementState = { plans: ManagedPlan[]; offers: PlanOffer[] };
export type ManagementTab = "overview" | "plans" | "offers";

export const exampleUpgradeLink = "https://publication.example/plus";

export function priceChangeNotice(previous: PlanDraft, next: PlanDraft, everyone: boolean) {
  const yearlyOnly = planPrice(previous, "monthly") === planPrice(next, "monthly")
    && planPrice(previous, "yearly") !== planPrice(next, "yearly");
  const period = yearlyOnly ? "yearly" : "monthly";
  const oldPrice = money(planPrice(previous, period));
  return {
    title: `The ${yearlyOnly ? "yearly " : ""}price is now ${money(planPrice(next, period))}`,
    detail: everyone ? "In this preview, the change applies to all paid readers."
      : `In this preview, current readers still pay ${oldPrice} ${yearlyOnly ? "a year" : "a month"}.`,
  };
}

export function readManagement(saved: string | null, plan: PlanDraft): ManagementState {
  if (saved) {
    try {
      const state = JSON.parse(saved) as ManagementState | null;
      if (state && Array.isArray(state.plans) && state.plans.length && Array.isArray(state.offers)) return state;
    } catch {
      // Fall back to the plan completed during setup.
    }
  }
  return { plans: [{ id: "first", draft: plan, status: "active" }], offers: [] };
}

export function offerDescription(offer: PlanOffer) {
  if (offer.kind === "free-days") return `${offer.days} free days`;
  return `${offer.percent}% off for ${offer.months} ${offer.months === 1 ? "month" : "months"}`;
}

export function offerLink(offer: PlanOffer) {
  const slug = offer.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `${exampleUpgradeLink}/${slug || "offer"}-${offer.id.slice(0, 6)}`;
}

export function offerEnded(offer: PlanOffer, today = new Date().toLocaleDateString("sv-SE")) {
  return offer.ended || (!!offer.ends && offer.ends < today);
}

export function offerEndLabel(ends: string) {
  return ends ? new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" })
    .format(new Date(`${ends}T00:00:00Z`)) : "No end";
}
