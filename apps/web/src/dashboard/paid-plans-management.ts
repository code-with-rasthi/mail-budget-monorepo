import { money, planPrice, type PaidPlan, type PlanDraft } from "./paid-plans.ts";

export type ManagedPlan = Pick<PaidPlan, "id" | "status"> & { draft: PlanDraft };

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
    return from === to ? [] : [{ period, from, to }];
  });
}

export function priceChangeNotice(previous: PlanDraft, next: PlanDraft) {
  const [first, second] = planPriceChanges(previous, next);
  if (!first) return { title: "Prices saved" };
  return {
    title: `The ${first.period} price is now ${money(first.to)}`,
    detail: second && `The ${second.period} price is now ${money(second.to)}.`,
  };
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
