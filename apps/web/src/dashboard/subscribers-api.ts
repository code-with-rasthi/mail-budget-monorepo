import { api } from "../lib/api.ts";

export type SubscriberPeriod = "30d" | "90d" | "12m";
export type SignupBucket = { start: string; end: string; count: number };
export type SubscriberSummary = {
  active: number;
  total: number;
  growth: Record<SubscriberPeriod, SignupBucket[]>;
};

export function getSubscriberSummary(publicationId: string) {
  return api<SubscriberSummary>(
    "/publications/" + encodeURIComponent(publicationId) + "/subscribers/summary",
  );
}

export interface PublicationSubscriber {
  id: string;
  name: string | null;
  email: string;
  status: "ACTIVE" | "UNSUBSCRIBED" | "BOUNCED" | "COMPLAINED" | "SUPPRESSED";
  tier: "FREE" | "PAID";
  source: "WEBSITE" | "IMPORT" | "MANUAL" | "API" | "REFERRAL";
  subscribedAt: string;
}

export function getSubscriberInterests(publicationId: string, subscriberId: string) {
  return api<{ interests: string[] }>(
    `/publications/${encodeURIComponent(publicationId)}/subscribers/${encodeURIComponent(subscriberId)}/interests`,
  );
}

export function getUnsubscribeLink(publicationId: string, subscriberId: string) {
  return api<{ url: string }>(
    `/publications/${encodeURIComponent(publicationId)}/subscribers/${encodeURIComponent(subscriberId)}/unsubscribe-link`,
    { method: "POST" },
  );
}

export function listSubscribers(
  publicationId: string,
  { limit, offset, tier, query }: {
    limit: number;
    offset: number;
    tier?: PublicationSubscriber["tier"];
    query?: string;
  },
) {
  const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  if (tier) params.set("tier", tier);
  if (query) params.set("q", query);
  return api<{ items: PublicationSubscriber[]; total: number }>(
    "/publications/" + encodeURIComponent(publicationId) + "/subscribers?" + params,
  );
}
