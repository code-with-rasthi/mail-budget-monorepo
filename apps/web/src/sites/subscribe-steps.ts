import { DONE_PATH, PLAN_PATH } from "@/lib/reader-checkout";
import { SIGN_IN_PATH } from "@/lib/reader-sign-in";

/** Our own pages on every published website. A writer's page at one of these isn't shown. */
export const STEP_PATHS = { plan: PLAN_PATH, done: DONE_PATH, "sign-in": SIGN_IN_PATH };
export type SubscribeStep = keyof typeof STEP_PATHS;
