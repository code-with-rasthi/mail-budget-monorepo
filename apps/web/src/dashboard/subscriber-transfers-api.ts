import { api } from "@/lib/api";
import { useSegmentsApi } from "./segment-source";
import { inspectDemoCsv, previewDemoImport, commitDemoImport, exportDemoSegment } from "./segment-demo-transfers";
import type { PublicationSubscriber } from "./subscribers-api";

export type TransferFormat = "generic" | "beehiiv";
export type TransferMode = "audience" | "suppression";
export type TransferField = "email" | "name" | "status" | "tier" | "subscribedAt" | "source" | "suppression";
export type TransferMapping = Partial<Record<TransferField, number>>;
export type TransferIssue = {
  row: number;
  code: "invalid" | "duplicate" | "conflict" | "excluded" | "review" | "existing" | "blocked" | "changed" | "limit";
  /** Why a row is blocked, when the reader opted out themselves. */
  reason?: "unsubscribed";
};
export type TransferPreview = { id: string; expiresAt: string; total: number; ready: number; issues: TransferIssue[]; planLimit?: string };
/** `planLimit`: the owner's subscriber limit, when some rows have the code "limit". */
export type TransferResult = { applied: number; skipped: number; issues: TransferIssue[]; planLimit?: string };
export type ExportCursor = { after: string; asOf: string };
export type TransferInput = { csv: string; format: TransferFormat; mode: TransferMode; segmentId?: string; mapping: TransferMapping };
export type TransferExport = {
  segmentId?: string;
  segmentColumns?: Array<"identity" | "subscription" | "activity">;
  format: TransferFormat;
  audience: "eligible" | "records";
  tier?: PublicationSubscriber["tier"];
  q?: string;
  ids?: string[];
  cursor?: ExportCursor;
};
export type TransferReceipt = {
  id: string;
  format: TransferFormat;
  operation: TransferMode | "export" | "export_records";
  completedAt: string;
  result: { applied?: number; skipped?: number; count?: number; omitted?: number };
};

const transferPath = (publicationId: string) =>
  "/publications/" + encodeURIComponent(publicationId) + "/subscriber-transfers";

export async function inspectSubscriberCsv(publicationId: string, input: Pick<TransferInput, "csv" | "format">, segmentId?: string) {
  if (segmentId && !useSegmentsApi) return inspectDemoCsv(input.csv);
  return api<{ columns: string[]; suggested: TransferMapping; total: number; sample: string[][] }>(
    transferPath(publicationId) + "/inspect", { method: "POST", body: input },
  );
}

export async function previewSubscriberTransfer(publicationId: string, input: TransferInput) {
  if (input.segmentId && !useSegmentsApi) return previewDemoImport(publicationId, input);
  return api<TransferPreview>(transferPath(publicationId) + "/preview", { method: "POST", body: input });
}

export async function commitSubscriberTransfer(publicationId: string, id: string, input: TransferInput) {
  if (input.segmentId && !useSegmentsApi) return commitDemoImport(publicationId, id, input);
  return api<TransferResult>(transferPath(publicationId) + "/" + encodeURIComponent(id) + "/commit", {
    method: "POST", body: { ...input, confirmed: true },
  });
}

export async function exportSubscriberTransfer(publicationId: string, input: TransferExport) {
  if (input.segmentId && !useSegmentsApi) return exportDemoSegment(publicationId, input);
  return api<{ csv: string; count: number; omitted: number; next: ExportCursor | null }>(transferPath(publicationId) + "/export", {
    method: "POST", body: input,
  });
}

export function listSubscriberTransfers(publicationId: string) {
  return api<TransferReceipt[]>(transferPath(publicationId) + "/history");
}
