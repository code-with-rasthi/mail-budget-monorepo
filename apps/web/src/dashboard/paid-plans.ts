export const defaultBenefits = [
  "Every paid story, every week",
  "The full archive",
  "One extra letter on Sundays",
];

export const planCurrency = "USD";
export const paidPlanToastDuration = 6000;
export const trialDays = [7, 14] as const;
export const steps = ["Your plan", "Your bank", "Last look"] as const;

export type Step = 0 | 1 | 2;

/** A plan as the API stores it. Prices are whole cents; a draft may not have any yet. */
export interface PaidPlan {
  id: string;
  name: string;
  monthlyCents: number | null;
  yearlyCents: number | null;
  currency: string;
  benefits: string[];
  trialDays: number;
  status: "DRAFT" | "LIVE";
}
export type PlanInput = Omit<PaidPlan, "id" | "status">;

export type StripeStatus = "NOT_CONNECTED" | "NEEDS_INFORMATION" | "IN_REVIEW" | "READY";
export interface Payments {
  available: boolean;
  status: StripeStatus;
  /** Stripe has a question for the owner, even if payments already work. */
  informationDue: boolean;
  country: string | null;
  countries: string[];
}

export const stripeLabels: Record<StripeStatus, string> = {
  NOT_CONNECTED: "Not connected",
  NEEDS_INFORMATION: "Stripe needs more information",
  IN_REVIEW: "Stripe is checking your details",
  READY: "Ready to take payments",
};

/** What the form holds while someone types. */
export function newPlanDraft() {
  return {
    name: "",
    monthly: "",
    yearly: "",
    currency: planCurrency as string,
    benefits: [...defaultBenefits],
    custom: null as string | null,
    trial: false,
    days: 7 as (typeof trialDays)[number],
  };
}

export type PlanDraft = ReturnType<typeof newPlanDraft>;

export function draftFromPlan(plan: PaidPlan): PlanDraft {
  const price = (cents: number | null) => (cents === null ? "" : String(cents / 100));
  // An untouched yearly price keeps following the monthly one.
  const automatic = plan.monthlyCents !== null && plan.yearlyCents === plan.monthlyCents * 12;
  return {
    name: plan.name,
    monthly: price(plan.monthlyCents),
    yearly: automatic ? "" : price(plan.yearlyCents),
    currency: plan.currency,
    benefits: plan.benefits,
    custom: null,
    trial: plan.trialDays > 0,
    days: trialDays.find((days) => days === plan.trialDays) ?? trialDays[0],
  };
}

export function planFromDraft(draft: PlanDraft): PlanInput {
  const cents = (period: "monthly" | "yearly") => Math.round(planPrice(draft, period) * 100) || null;
  return {
    name: draft.name.trim(),
    monthlyCents: cents("monthly"),
    yearlyCents: cents("yearly"),
    currency: draft.currency,
    benefits: draft.benefits,
    trialDays: draft.trial ? draft.days : 0,
  };
}

export function amount(value: string) {
  return /^\d*(?:[.,]\d{0,2})?$/.test(value)
    ? Number(value.replace(",", ".")) || 0
    : 0;
}

export function planPriceChange(period: "monthly" | "yearly", value: string): Partial<Pick<PlanDraft, "monthly" | "yearly">> {
  return period === "monthly" ? { monthly: value, yearly: "" } : { yearly: value };
}

export function planPrice({ monthly, yearly }: PlanDraft, period: "monthly" | "yearly") {
  if (period === "monthly") return amount(monthly);
  if (yearly !== "") return amount(yearly);
  return Math.round(amount(monthly) * 100) * 12 / 100;
}

export function money(value: number, fixed = false) {
  return new Intl.NumberFormat("en-US", {
    style: "currency", currency: planCurrency, minimumFractionDigits: fixed || value % 1 ? 2 : 0,
  }).format(value);
}

export function estimateEarnings(readers: number, perHundred: number, price: number) {
  const payingReaders = Math.round(readers * perHundred / 100);
  return { payingReaders, monthlyEarnings: payingReaders * price };
}

export function planErrors({ name, monthly, yearly }: PlanDraft) {
  const minimumPrice = `The lowest price is ${money(1)}.`;
  return {
    name: name.trim() ? undefined : "Enter a plan name.",
    monthly: amount(monthly) >= 1 ? undefined : minimumPrice,
    yearly: yearly === "" || amount(yearly) >= 1 ? undefined : minimumPrice,
  };
}
