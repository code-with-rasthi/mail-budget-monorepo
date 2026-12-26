import { api } from "@/lib/api";
import { getSubscriberSummary, type PublicationSubscriber } from "./subscribers-api";
import { useSegmentsApi } from "./segment-source";
import {
  demoList,
  demoOverview,
  demoOptions,
  demoMemberPage,
  demoPreview,
  demoSave,
  demoSegmentAction,
  demoDelete,
  demoBulk,
  demoReaders,
} from "./segment-demo";

export type SegmentType = "DYNAMIC" | "STATIC" | "MANUAL";
export type Condition = {
  field: string;
  operator: string;
  value?: string | number | string[];
  reference?: string;
  windowDays?: number;
};
export type Group = { match: "all" | "any"; conditions: Condition[] };
export type SegmentRules = {
  match: "all" | "any" | "none";
  conditions: Condition[];
  groups: Group[];
};
export type Segment = {
  id: string;
  name: string;
  description: string;
  type: SegmentType;
  rules: SegmentRules | null;
  version: number;
  calculatedAt: string | null;
  recalculateAfter: string | null;
  _count: { members: number };
  openRate?: number | null;
  monthlyChange?: number | null;
  lastEmailedAt?: string | null;
};
export type SegmentOverview = {
  segment: Segment;
  active: number;
  unsubscribed: number;
  openRate: number | null;
  clickRate: number | null;
  clickToOpenRate: number | null;
  allReaders?: { openRate?: number | null; clickRate?: number | null } | null;
};
export type SegmentMember = PublicationSubscriber & {
  avatarUrl?: string | null;
  tags: string[];
  clicks: number | null;
  opens: number | null;
  openSample: number;
  lastActive: string | null;
};
export type SegmentOptions = {
  tags: string[];
  countries: { country: string; count: number }[];
  fields: {
    id: string;
    label: string;
    options: { id: string; label: string; archived?: boolean }[];
  }[];
  posts: { id: string; title: string }[];
};
export type SegmentPreview = {
  matches: number;
  total: number;
  measured: number;
  sample: Pick<SegmentMember, "id" | "name" | "email" | "clicks">[];
  next: string | null;
};
/** A preview with the reader columns, and on request the rates, of a saved segment. */
export type SegmentReaderPreview = Omit<SegmentPreview, "sample"> &
  Partial<Pick<SegmentOverview, "openRate" | "clickRate" | "allReaders">> & { sample: SegmentMember[] };
export type SegmentInput = {
  name: string;
  description: string;
  type?: SegmentType;
  rules?: SegmentRules;
};

export type SegmentPatch = Partial<SegmentInput> & { version: number };

const segments = (publicationId: string) => "/publications/" + publicationId + "/segments";

export async function getSegmentReaderCount(publicationId: string) {
  return useSegmentsApi
    ? (await getSubscriberSummary(publicationId)).total
    : demoReaders(publicationId).length;
}

export async function listSegments(publicationId: string) {
  if (!useSegmentsApi) return demoList(publicationId);
  return api<Segment[]>(segments(publicationId));
}
export async function getSegment(publicationId: string, id: string): Promise<SegmentOverview> {
  if (!useSegmentsApi) return demoOverview(publicationId, id);
  return api<SegmentOverview>(segments(publicationId) + "/" + id);
}
export async function getSegmentOptions(publicationId: string): Promise<SegmentOptions> {
  if (!useSegmentsApi) return demoOptions(publicationId);
  return api<SegmentOptions>(segments(publicationId) + "/options");
}
export async function getSegmentMembers(
  publicationId: string,
  id: string,
  q: string,
  after?: string,
) {
  if (!useSegmentsApi) return demoMemberPage(publicationId, id, q, after);
  const params = new URLSearchParams({ q });
  if (after) params.set("after", after);
  return api<{ items: SegmentMember[]; next: string | null }>(
    segments(publicationId) + "/" + id + "/members?" + params,
  );
}
type PreviewPage = { after?: string; limit: number };
export async function previewSegment(
  publicationId: string,
  rules: SegmentRules,
  page?: PreviewPage,
): Promise<SegmentPreview> {
  if (!useSegmentsApi) return demoPreview(publicationId, rules, page);
  return api<SegmentPreview>(previewUrl(publicationId, page), { method: "POST", body: rules });
}
/** The matches as a saved segment shows them. `full` also measures their rates, so ask for it once. */
export async function previewSegmentReaders(
  publicationId: string,
  rules: SegmentRules,
  page: PreviewPage & { detail: "readers" | "full" },
): Promise<SegmentReaderPreview> {
  if (!useSegmentsApi) return demoPreview(publicationId, rules, page);
  return api<SegmentReaderPreview>(previewUrl(publicationId, page), { method: "POST", body: rules });
}
function previewUrl(publicationId: string, page?: PreviewPage & { detail?: string }) {
  const query = new URLSearchParams();
  if (page) query.set("limit", String(page.limit));
  if (page?.after) query.set("after", page.after);
  if (page?.detail) query.set("detail", page.detail);
  return segments(publicationId) + "/preview" + (page ? "?" + query : "");
}
export function saveSegment(publicationId: string, body: SegmentInput): Promise<Segment>;
export function saveSegment(publicationId: string, body: SegmentPatch, id: string): Promise<Segment>;
export async function saveSegment(publicationId: string, body: SegmentInput | SegmentPatch, id?: string) {
  if (!useSegmentsApi) return demoSave(publicationId, body, id);
  return api<Segment>(segments(publicationId) + (id ? "/" + id : ""), {
    method: id ? "PATCH" : "POST",
    body,
  });
}
export async function runSegmentAction(
  publicationId: string,
  id: string,
  action: "recalculate" | "duplicate",
) {
  if (!useSegmentsApi) return demoSegmentAction(publicationId, id, action);
  return api<Segment>(segments(publicationId) + "/" + id + "/" + action, { method: "POST" });
}
export async function deleteSegment(publicationId: string, id: string) {
  if (!useSegmentsApi) return demoDelete(publicationId, id);
  return api<void>(segments(publicationId) + "/" + id, { method: "DELETE" });
}
export async function changeSegmentMembers(
  publicationId: string,
  id: string,
  action: string,
  tag?: string,
) {
  if (!useSegmentsApi) return demoBulk(publicationId, id, action, tag);
  return api<{ count: number }>(segments(publicationId) + "/" + id + "/bulk", {
    method: "POST",
    body: tag ? { action, tag } : { action, confirmed: true },
  });
}
