import { api } from "@/lib/api";

/**
 * Publinn's own plan: what the publication's owner pays Publinn. Not the Paid Plans
 * readers buy. Names, prices, limits and texts all come from the API.
 */
export type PublinnPlan = {
  plan: { id: string; name: string };
  isOwner: boolean;
  /** Why the plan refuses something. What it allows is left out. */
  refused: Partial<Record<"ownWebsiteDomain" | "ownSendingDomain" | "paidPlansForReaders" | "designByOurTeam", string>>;
  subscribers: {
    state: "ok" | "near" | "reached" | "over";
    /** Null without a limit. */
    limit: number | null;
    message: string | null;
    /** Only for the owner: together over all their publications. */
    used?: number;
    publications?: number;
  };
  /** What the signed-in person pays Publinn. For owners, and for others who still pay. */
  billing?: PublinnBilling;
  /** From here on only for the owner. */
  everyPlan?: string[];
  plans?: PublinnPlanCard[];
  contactEmail?: string | null;
};

export type PublinnPlanCard = {
  id: string;
  name: string;
  description: string;
  price: string;
  /** False: the price isn't a number, people ask for it. */
  monthly: boolean;
  subscribers: string;
  features: { text: string; included: boolean }[];
  /** What the owner can do with this plan now. The API decides. */
  action?: "buy" | "upgrade" | "downgrade" | "cancel" | null;
};

export type PublinnBilling = {
  /** False: nobody can pay yet, or plans are switched off. */
  ready: boolean;
  /** Publinn gave this account a plan, so it needn't pay. */
  given: boolean;
  startPlan: { id: string; name: string };
  subscription: {
    planName: string;
    /** What they really pay. The plan's price for new buyers may be another one. */
    price: string;
    paymentFailed: boolean;
    retryAt: string | null;
    renewsAt: string | null;
    cancelsAt: string | null;
    next: { planName: string; price: string; at: string | null } | null;
    pendingPlanName: string | null;
  } | null;
};

/** What a change means, before it is confirmed. */
export type PlanChange = {
  action: "upgrade" | "downgrade" | "cancel";
  planName: string;
  payNow: string | null;
  price: string | null;
  /** Null: at once. */
  startsAt: string | null;
  renewsAt: string | null;
  notes: string[];
  quote: string;
};

export const getPublinnPlan = (publicationId: string) =>
  api<PublinnPlan>("/publications/" + encodeURIComponent(publicationId) + "/publinn-plan");

const billing = "/account/publinn-billing";
const post = <T>(path: string, body?: object) => api<T>(billing + path, { method: "POST", body });
export const checkoutPublinnPlan = (planId: string) => post<{ url: string }>("/checkout", { planId });
export const refreshPublinnBilling = () => post<{ paid: boolean }>("/refresh");
export const previewPublinnPlan = (planId: string) =>
  api<PlanChange>(billing + "/change?planId=" + encodeURIComponent(planId));
export const changePublinnPlan = (planId: string, quote: string) =>
  post<{ payUrl: string | null }>("/change", { planId, quote });
export const keepPublinnPlan = () => post<void>("/keep");
export const payPublinnInvoice = () => post<{ url: string }>("/pay");
export const publinnPortal = () => post<{ url: string }>("/portal");
