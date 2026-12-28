/** What a signed-in reader sees about themselves. */
export type ReaderAccount = {
  name: string | null;
  email: string;
  tier: "FREE" | "PAID";
  subscribed: boolean;
  plan: { name: string; paymentFailed: boolean; cancelsAt: string | null } | null;
};

/** The words on the account page. A paid reader without a plan was given access by the owner. */
export function accountDetails({ tier, plan }: Pick<ReaderAccount, "tier" | "plan">) {
  const day = (iso: string) =>
    new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(iso));
  return {
    plan: tier === "PAID" ? plan?.name ?? "Paid" : "Free",
    status: tier === "PAID" && plan?.paymentFailed
      ? "Payment failed"
      : tier === "PAID" && plan?.cancelsAt ? `Ends on ${day(plan.cancelsAt)}` : "Active",
  };
}
