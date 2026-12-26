import type { TransferIssue } from "./subscriber-transfers-api";

const issueLabels: Record<TransferIssue["code"], string> = {
  invalid: "Invalid data",
  duplicate: "Duplicate row",
  conflict: "Conflicting rows for the same address",
  excluded: "Excluded by source status or tier",
  review: "Unknown status, tier, suppression value, or date",
  existing: "Already subscribed",
  blocked: "Already blocked in this publication",
  changed: "Subscriber record changed after preview",
  limit: "No room left in the Publinn plan",
};

export function transferIssueLabel({ code, reason }: TransferIssue, toSegment: boolean) {
  if (reason === "unsubscribed") return "Unsubscribed from this publication";
  if (code === "existing" && toSegment) return "Already in this segment";
  return issueLabels[code];
}
