import { money, type PlanForSale } from "../lib/reader-checkout.ts";
import { articlePaywall, type ArticlePaywall, type PaywallVariant } from "../puck/website/article-paywall.ts";

/** Words about price, free trials or renewing. Only the real plan may say those. */
const CLAIM =
  /[$€£¥₹]|\b(?:usd|eur|gbp|dollars?|euros?|cents?|free|trials?|discount|refund|cancel)\b|\d\s*%|\b\d+[\s-]*(?:days?|weeks?|months?|years?)\b|\b(?:a|per|each|every)\s+(?:day|week|month|year)\b|\/\s*(?:mo|month|yr|year)\b/i;

const sentences = (text: string) => text.match(/[^.!?\n]+(?:[.!?]+(?=\s|$)|[.!?]+|\n|$)\s*/g) ?? [];
const withoutClaims = (text: string) => sentences(text).filter((part) => !CLAIM.test(part)).join("").trim();

/** What the plans on sale really cost. */
export function priceNote(plans: PlanForSale[]) {
  if (!plans.length) return "";
  if (plans.length > 1) return `Plans start at ${money(Math.min(...plans.map((plan) => plan.monthlyCents)))} a month.`;
  const [{ monthlyCents, trialDays }] = plans;
  const price = `${money(monthlyCents)} a month.`;
  return trialDays ? `${trialDays} days free, then ${price}` : price;
}

/**
 * The owner's paywall as readers see it. The paid one keeps the owner's words, except what
 * they say about price: that comes from the plans on sale. `plans` is null when they
 * couldn't be read, and then no price is shown.
 */
export function livePaywall(
  saved: Parameters<typeof articlePaywall>[0],
  variant: PaywallVariant,
  plans: PlanForSale[] | null,
): ArticlePaywall {
  const settings = articlePaywall(saved);
  if (variant === "signIn") return settings;
  const standard = articlePaywall().paid;
  const { paid } = settings;
  const named = plans?.length === 1 ? `Keep reading with ${plans[0].name}` : "Keep reading";
  return {
    ...settings,
    paid: {
      ...paid,
      // "Plus" is only our example of a plan's name.
      heading: paid.heading === standard.heading || CLAIM.test(paid.heading) ? named : paid.heading,
      description: plans?.length === 0
        ? "This story is for paid subscribers. There is no paid plan to choose right now."
        : withoutClaims(paid.description),
      action: CLAIM.test(paid.action) || !paid.action.trim() ? standard.action : paid.action,
      note: priceNote(plans ?? []),
    },
  };
}
