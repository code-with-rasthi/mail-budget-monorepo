import { planAction } from "@/sites/plan-action";

/** The reader is back from Stripe's page with another card. */
export const POST = planAction("card/saved");
