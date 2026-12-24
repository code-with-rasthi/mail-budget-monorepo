import type { Condition, SegmentRules } from "@/dashboard/segments-api";

const all = (...conditions: Condition[]): SegmentRules => ({
  match: "all",
  conditions,
  groups: [],
});

export const readySegments = [
  {
    id: "most-engaged",
    icon: "star",
    name: "Most engaged",
    description: "Opened 4 of your last 5 emails",
    rules: all({ field: "opensLastFive", operator: "gte", value: 4 }),
  },
  {
    id: "slipping-away",
    icon: "trendingDown",
    name: "Slipping away",
    description: "Opened before, but not in 30 days",
    rules: all(
      { field: "opens", operator: "gt", value: 0 },
      { field: "lastOpened", operator: "outsideDays", value: 30 },
    ),
  },
  {
    id: "new-readers",
    icon: "users",
    name: "New readers",
    description: "Joined in the last 30 days",
    rules: all({ field: "subscribedAt", operator: "withinDays", value: 30 }),
  },
  {
    id: "never-opened",
    icon: "moon",
    name: "Never opened",
    description: "Got your emails but opened none",
    rules: all({ field: "opens", operator: "eq", value: 0 }),
  },
];

export const suggestedSegments = [
  {
    ...readySegments[0],
    icon: "star",
    detail: "Opened 4 of your last 5 emails. Great for early news and offers.",
  },
  {
    id: "frequent-clickers",
    icon: "external",
    name: "Frequent clickers",
    description: "Clicked a link at least 3 times in the last 30 days",
    rules: all({ field: "clicks", operator: "gte", value: 3, windowDays: 30 }),
  },
  {
    ...readySegments[2],
    icon: "users",
    detail: "Joined in the last 30 days. Say hello and share your best posts.",
  },
  {
    ...readySegments[1],
    icon: "clock",
    detail: "Opened before, but not in the last 30 days. Win them back.",
  },
  {
    id: "paid-readers",
    icon: "publication",
    name: "Paid readers",
    description: "Everyone on a paid plan right now",
    rules: all({ field: "tier", operator: "is", value: "PAID" }),
  },
  {
    id: "emails-that-bounced",
    icon: "mail",
    name: "Emails that bounced",
    description: "Had an email bounce in the last 30 days",
    detail: "Your email could not reach them in the last 30 days.",
    rules: all({ field: "bounces", operator: "gte", value: 1, windowDays: 30 }),
  },
];

export type SegmentPreset = { id: string; name: string; description: string; rules: SegmentRules; icon?: string };
