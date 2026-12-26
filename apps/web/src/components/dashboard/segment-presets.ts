import type { Condition, SegmentRules } from "@/dashboard/segments-api";

type PresetRules = SegmentRules & { match: "all" };

const all = (...conditions: Condition[]): PresetRules => ({
  match: "all",
  conditions,
  groups: [],
});

export const readySegments = [
  {
    id: "most-engaged",
    requiresActivity: true,
    icon: "star",
    name: "Most engaged",
    description: "Opened 4 of your last 5 emails",
    rules: all({ field: "opensLastFive", operator: "gte", value: 4 }),
  },
  {
    id: "slipping-away",
    requiresActivity: true,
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
    requiresActivity: true,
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
    icon: "cursorClick",
    name: "Frequent clickers",
    description: "Clicked a link at least 3 times in the last 30 days",
    rules: all({ field: "clicks", operator: "gte", value: 3, windowDays: 30 }),
  },
  {
    ...readySegments[2],
    icon: "userPlus",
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
    icon: "mailWarning",
    name: "Emails that bounced",
    description: "Had an email bounce in the last 30 days",
    detail: "Your email could not reach them in the last 30 days.",
    rules: all({ field: "bounces", operator: "gte", value: 1, windowDays: 30 }),
  },
];

export type SegmentPreset = {
  id: string;
  name: string;
  description: string;
  rules: PresetRules;
  icon?: string;
  requiresActivity?: boolean;
};

export function presetReaderRules(rules: PresetRules, query: string): PresetRules {
  const value = query.trim();
  if (!value) return rules;
  return {
    ...rules,
    groups: [
      ...rules.groups,
      {
        match: "any",
        conditions: [
          { field: "name", operator: "contains", value },
          { field: "email", operator: "contains", value },
        ],
      },
    ],
  };
}

export function presetCopyInput(preset: SegmentPreset, name = "Copy of " + preset.name) {
  return { name, description: preset.description, type: "DYNAMIC" as const, rules: preset.rules };
}
