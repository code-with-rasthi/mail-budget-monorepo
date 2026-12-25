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
};

export const getPublinnPlan = (publicationId: string) =>
  api<PublinnPlan>("/publications/" + encodeURIComponent(publicationId) + "/publinn-plan");
