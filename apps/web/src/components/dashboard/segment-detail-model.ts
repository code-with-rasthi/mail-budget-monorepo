import type { Segment } from "@/dashboard/segments-api";

export function updatesPatch(segment: Pick<Segment, "type" | "rules" | "version">) {
  if (segment.type !== "STATIC" || !segment.rules) return null;
  return { type: "DYNAMIC" as const, version: segment.version };
}

export function savedSegmentMessage(
  type: Segment["type"],
  previousType?: Segment["type"],
) {
  if (previousType === "STATIC" && type === "DYNAMIC") return "Automatic updates are on";
  if (previousType) return "Changes saved";
  return type === "STATIC" ? "Fixed list saved" : "Segment saved";
}

export function segmentActivityDate(value: string, now = new Date()) {
  const activity = new Date(value);
  const localDate = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  if (localDate(activity) === localDate(now)) return "Today";
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (localDate(activity) === localDate(yesterday)) return "Yesterday";
  return activity.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export function readerTagHue(tag: string) {
  let hash = 0;
  for (const char of tag.toLowerCase()) hash = (hash * 31 + char.charCodeAt(0)) % 360;
  return hash;
}

/** What a reader action did, which can be fewer readers than the segment has. */
export function bulkActionResult(action: "tag" | "untag" | "unsubscribe" | "delete", count: number, tag = "") {
  const readers = `${count.toLocaleString()} ${count === 1 ? "reader" : "readers"}`;
  if (action === "tag") return count
    ? { message: "Tag added", detail: `“${tag}” was added to ${readers}.` }
    : { message: "Nothing changed", detail: `No readers needed the tag “${tag}”.` };
  if (action === "untag") return count
    ? { message: "Tag removed", detail: `“${tag}” was removed from ${readers}.` }
    : { message: "Nothing changed", detail: "No readers had that tag." };
  const done = action === "delete" ? "deleted" : "unsubscribed";
  return { message: count ? `${readers} ${done}.` : `Nothing changed. No readers were ${done}.` };
}
