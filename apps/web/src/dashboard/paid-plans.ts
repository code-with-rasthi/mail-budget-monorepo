export const defaultBenefits = [
  "Every paid story, every week",
  "The full archive",
  "One extra letter on Sundays",
];

export const planCurrency = "USD";
export const paidPlanToastDuration = 6000;
export const trialDays = [7, 14] as const;
export const steps = ["Your plan", "Your bank", "Go live"] as const;
export const placements = [
  ["signup", "user", "Right after signing up", "New readers see the plan once, and can skip it."],
  ["website", "globe", "On your website", "Adds a Plans page and an Upgrade button to the menu."],
  ["email", "mail", "In your emails", "A small Upgrade link at the bottom of each email."],
] as const;

export type Step = 0 | 1 | 2;

export function newPlanDraft() {
  return {
    name: "",
    monthly: "",
    yearly: "",
    currency: planCurrency,
    benefits: [...defaultBenefits],
    custom: null as string | null,
    trial: false,
    days: 7 as (typeof trialDays)[number],
    placements: { signup: true, website: true, email: false },
    bank: "unconnected" as "unconnected" | "waiting" | "connected",
    step: 0 as Step,
    phase: "start" as "start" | "setup" | "saved" | "live" | "complete",
  };
}

export type PlanDraft = ReturnType<typeof newPlanDraft>;

export function paidPlanDraftKey(accountId: string, publicationId: string) {
  return "publinn:paid-plans:v1:" + JSON.stringify([accountId, publicationId]);
}

export function readPlanDraft(saved: string | null): PlanDraft {
  if (saved) {
    try {
      const draft = JSON.parse(saved) as PlanDraft | null;
      if (draft && ["start", "setup", "saved", "live", "complete"].includes(draft.phase)
        && steps[draft.step] && Array.isArray(draft.benefits)
        && typeof draft.name === "string" && draft.placements) {
        return {
          ...draft,
          currency: planCurrency,
          days: trialDays.includes(draft.days) ? draft.days : trialDays[0],
        };
      }
    } catch {
      // An invalid draft should not block setup.
    }
  }
  return newPlanDraft();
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
