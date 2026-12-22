import { api } from "@/lib/api";
import type { PublicationSubscriber } from "./subscribers-api";

export type TransferFormat = "generic" | "beehiiv";
export type TransferMode = "audience" | "suppression";
export type TransferField = "email" | "name" | "status" | "tier" | "subscribedAt" | "source" | "suppression";
export type TransferMapping = Partial<Record<TransferField, number>>;
export type TransferIssue = { row: number; code: "invalid" | "duplicate" | "conflict" | "excluded" | "review" | "existing" | "blocked" | "changed" };
export type TransferPreview = { id: string; expiresAt: string; total: number; ready: number; issues: TransferIssue[] };
export type TransferResult = { applied: number; skipped: number; issues: TransferIssue[] };
export type ExportCursor = { after: string; asOf: string };
export type TransferInput = { csv: string; format: TransferFormat; mode: TransferMode; mapping: TransferMapping };
export type TransferExport = {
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

export function inspectSubscriberCsv(publicationId: string, input: Pick<TransferInput, "csv" | "format">) {
  return api<{ columns: string[]; suggested: TransferMapping; total: number; sample: string[][] }>(
    transferPath(publicationId) + "/inspect", { method: "POST", body: input },
  );
}

export function previewSubscriberTransfer(publicationId: string, input: TransferInput) {
  return api<TransferPreview>(transferPath(publicationId) + "/preview", { method: "POST", body: input });
}

export function commitSubscriberTransfer(publicationId: string, id: string, input: TransferInput) {
  return api<TransferResult>(transferPath(publicationId) + "/" + encodeURIComponent(id) + "/commit", {
    method: "POST", body: { ...input, confirmed: true },
  });
}

export function exportSubscriberTransfer(publicationId: string, input: TransferExport) {
  return api<{ csv: string; count: number; omitted: number; next: ExportCursor | null }>(transferPath(publicationId) + "/export", {
    method: "POST", body: input,
  });
}

export function listSubscriberTransfers(publicationId: string) {
  return api<TransferReceipt[]>(transferPath(publicationId) + "/history");
}
