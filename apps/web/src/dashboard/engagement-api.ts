import { api } from "@/lib/api";
import type { PublicationSubscriber } from "./subscribers-api";

export const metricLabels = {
  sends: "Unique sends",
  delivered: "Delivered",
  opens: "Unique opens",
  openRate: "Open rate (%)",
  clicks: "Unique clicks",
  verifiedClicks: "Verified unique clicks",
  ctor: "Click-to-open rate (%)",
  verifiedCtor: "Verified click-to-open rate (%)",
  bounces: "Bounced",
  deferrals: "Ever deferred",
  currentlyDeferred: "Currently deferred",
};
export const operatorLabels = {
  eq: "is exactly", gte: "is at least", lte: "is at most", gt: "is greater than", lt: "is less than",
};
export type Source = "SIMULATED" | "LIVE";
export type Metric = keyof typeof metricLabels;
export type Operator = keyof typeof operatorLabels;
export type Definition = { days: 7 | 30 | 90; match: "all" | "any"; rules: { metric: Metric; operator: Operator; value: number }[] };
export type SegmentDraft = { name: string; source: Source; definition: Definition };
export type Segment = SegmentDraft & { id: string; version: number; updatedAt: string };
export type Member = Pick<PublicationSubscriber, "id" | "name" | "email" | "status" | "tier"> &
  Record<Metric, number | null>;
export type Preview = { matched: number; eligible: number; exportable: number; items: Member[]; pageSize: number; asOf: string; version?: number };

const root = (publicationId: string) => "/publications/" + encodeURIComponent(publicationId) + "/engagement-segments";
const path = (publicationId: string, id: string, action: string) =>
  root(publicationId) + "/" + encodeURIComponent(id) + "/" + action;

export const listSegments = (publicationId: string) =>
  api<{ items: Segment[]; canSimulate: boolean; hasTestActivity: boolean }>(root(publicationId));
export const seedEngagement = (publicationId: string) =>
  api<{ subscribers: number; deliveries: number; events: number }>(root(publicationId) + "/simulate", { method: "POST" });
export const previewSegment = (publicationId: string, { source, definition }: SegmentDraft) =>
  api<Preview>(root(publicationId) + "/preview", { method: "POST", body: { source, definition } });
export const segmentMembers = (publicationId: string, id: string, page: number) =>
  api<Preview>(path(publicationId, id, "members") + "?page=" + page);
export const createSegment = (publicationId: string, draft: SegmentDraft) =>
  api<Segment>(root(publicationId), { method: "POST", body: draft });
export const editSegment = (publicationId: string, id: string, draft: SegmentDraft, version: number) =>
  api<Segment>(path(publicationId, id, "edit"), { method: "POST", body: { ...draft, version } });
export const archiveSegment = (publicationId: string, id: string, version: number) =>
  api<void>(path(publicationId, id, "archive"), { method: "POST", body: { version } });
export const exportSegment = (publicationId: string, id: string, version: number) =>
  api<{ csv: string; count: number; omitted: number }>(path(publicationId, id, "export"), { method: "POST", body: { version } });
