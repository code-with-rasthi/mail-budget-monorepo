import { money, planFromDraft, planPrice, type PaidPlan, type PlanDraft, type PlanInput } from "./paid-plans.ts";

export type ManagedPlan = Pick<PaidPlan, "id" | "status"> & { draft: PlanDraft };
export type PlanPricePatch = Partial<Pick<PlanInput, "monthlyCents" | "yearlyCents">>;

export type ManagementTab = "overview" | "plans";

export const exampleUpgradeLink = "https://publication.example/plus";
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
