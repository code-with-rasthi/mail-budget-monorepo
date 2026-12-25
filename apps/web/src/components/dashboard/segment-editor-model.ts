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

export const segmentNameLimit = 120;

/** The next free “Name 2”, “Name 3”, … for a name that is taken. */
export function freeSegmentName(name: string, taken: readonly string[]) {
  const used = new Set([name, ...taken].map(normalizeSegmentName));
  // “Clickers 2” continues to 3 only as a copy of “Clickers”, so “Class of 2026” keeps its year.
  const numbered = /^(.+) (\d{1,6})$/.exec(name.trim());
  const copy = numbered && used.has(normalizeSegmentName(numbered[1])) ? numbered : null;
  const base = copy ? copy[1] : name.trim();
  for (let next = copy ? Number(copy[2]) + 1 : 2; ; next++) {
    const ending = " " + next;
    const free = base.slice(0, segmentNameLimit - ending.length).trimEnd() + ending;
    if (!used.has(normalizeSegmentName(free))) return free;
  }
}

export const nameTakenMessage = (name: string, taken: readonly string[] = []) =>
  `You already have a segment with this name. Try “${freeSegmentName(name, taken)}”.`;

export function isSegmentNameConflict(error: unknown) {
  return error instanceof Error && (
    ("code" in error && error.code === "segment_name_taken") ||
    error.message === "A segment with that name already exists."
  );
}
