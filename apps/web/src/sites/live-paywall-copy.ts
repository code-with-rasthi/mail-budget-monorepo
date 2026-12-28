import { money, type PlanForSale } from "../lib/reader-checkout.ts";
import { articlePaywall, isPaidSample, type ArticlePaywall, type PaywallVariant } from "../puck/website/article-paywall.ts";

/** What the plans on sale really cost. */
export function priceNote(plans: PlanForSale[]) {
  if (!plans.length) return "";
  if (plans.length > 1) return `Plans start at ${money(Math.min(...plans.map((plan) => plan.monthlyCents)))} a month.`;
  const [{ monthlyCents, trialDays }] = plans;
  const price = `${money(monthlyCents)} a month.`;
  return trialDays ? `${trialDays} days free, then ${price}` : price;
}

/**
 * The owner's paywall as readers see it. What the owner wrote stays as they wrote it. Only our
 * untouched sample text is replaced, with what is true for the plans on sale. `plans` is null
 * when they couldn't be read, and then no price is shown.
 */
export function livePaywall(
  saved: Parameters<typeof articlePaywall>[0],
  variant: PaywallVariant,
  plans: PlanForSale[] | null,
): ArticlePaywall {
  const settings = articlePaywall(saved);
  if (variant === "signIn") return settings;
  const { paid } = settings;
  const real = {
    heading: plans?.length === 1 ? `Keep reading with ${plans[0].name}` : "Keep reading",
    description: plans?.length === 0
      ? "This story is for paid subscribers."
      : "Get the rest of this story, plus every paid story we send.",
    note: priceNote(plans ?? []),
  };
  const text = (field: keyof typeof real) => isPaidSample(field, paid[field]) ? real[field] : paid[field];
  return {
    ...settings,
    paid: {
      ...paid,
      heading: text("heading"),
      description: text("description"),
      note: text("note"),
      // A button needs a name.
      action: paid.action.trim() ? paid.action : articlePaywall().paid.action,
    },
  };
}
