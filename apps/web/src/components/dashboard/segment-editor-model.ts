import type { Segment } from "@/dashboard/segments-api";
import { readySegments, suggestedSegments } from "./segment-presets.ts";
import { describeSegmentRules } from "./segment-rule-language.ts";

const presetDescriptions = new Set([...readySegments, ...suggestedSegments].map(({ description }) => description));

export function segmentDescription({ description, rules }: Pick<Segment, "description" | "rules">) {
  if (!rules || (description && !presetDescriptions.has(description))) return description;
  return describeSegmentRules(rules) ?? description;
}

export const normalizeSegmentName = (name: string) => name.trim().toLowerCase();

export function nameAlreadyUsed(
  name: string,
  segments: ReadonlyArray<Pick<Segment, "id" | "name">>,
  editingId?: string,
) {
  const normalized = normalizeSegmentName(name);
  return segments.some((segment) => segment.id !== editingId && normalizeSegmentName(segment.name) === normalized);
}

export function isSegmentNameConflict(error: unknown) {
  return error instanceof Error && (
    ("code" in error && error.code === "segment_name_taken") ||
    error.message === "A segment with that name already exists."
  );
}
