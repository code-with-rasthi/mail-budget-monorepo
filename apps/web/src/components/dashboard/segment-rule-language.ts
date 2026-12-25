import type { Condition, SegmentRules } from "@/dashboard/segments-api";

export const matchLabels = { all: "Match all rules", any: "Match any rule", none: "Match no rules" };
const labels: Record<string, string> = {
  status: "Subscription status",
  tier: "Plan",
  source: "Signup source",
  acquisition: "Acquisition channel",
  email: "Email address",
  name: "Name",
  subscribedAt: "Joined",
  country: "Country",
  region: "Region",
  city: "City",
  tag: "Tag",
  customField: "Custom field",
  openRate: "Open rate",
  clickRate: "Click rate",
  clickToOpenRate: "Click-to-open rate",
  opens: "Emails opened",
  clicks: "Links clicked",
  delivered: "Emails delivered",
  bounces: "Bounces",
  complaints: "Complaints",
  opensLastFive: "Opened among last 5 emails",
  lastOpened: "Last opened",
  postOpened: "Opened a post",
  postClicked: "Clicked a post",
};
export const operatorLabels: Record<string, string> = {
  is: "is",
  isNot: "is not",
  oneOf: "is one of",
  contains: "contains",
  doesNotContain: "does not contain",
  has: "includes",
  lacks: "excludes",
  present: "is known",
  missing: "is missing",
};
export const enumValues: Record<string, string[]> = {
  status: ["ACTIVE", "UNSUBSCRIBED", "BOUNCED", "COMPLAINED", "SUPPRESSED"],
  tier: ["FREE", "PAID"],
  source: ["WEBSITE", "IMPORT", "MANUAL", "API", "REFERRAL"],
};
export const numberOps = ["gt", "gte", "eq", "lt", "lte"];
export const rateFields = ["openRate", "clickRate", "clickToOpenRate"];
export const countFields = ["opens", "clicks", "delivered", "bounces", "complaints", "opensLastFive"];
export const textFields = ["email", "name", "acquisition", "country", "region", "city"];
export const postFields = ["postOpened", "postClicked"];

export function operators(field: string) {
  if (rateFields.includes(field)) return [...numberOps, "present", "missing"];
  if (countFields.includes(field)) return numberOps;
  if (field === "subscribedAt") return ["withinDays", "on", "before", "after"];
  if (field === "lastOpened") return ["outsideDays", "withinDays"];
  if (field === "country") return ["oneOf", "is", "isNot", "present", "missing"];
  if (textFields.includes(field))
    return ["is", "isNot", "contains", "doesNotContain", "present", "missing"];
  if (field === "tag" || field === "customField") return ["has", "lacks", "present", "missing"];
  return ["is", "isNot"];
}

export const isWindowed = (rule: Condition) =>
  numberOps.includes(rule.operator) && [...rateFields, ...countFields].includes(rule.field) && rule.field !== "opensLastFive";
export const numeric = (rule: Condition) =>
  numberOps.includes(rule.operator) ||
  rule.operator === "withinDays" ||
  rule.operator === "outsideDays";
export function initialValue(field: string, operator: string) {
  if (operator === "oneOf") return [];
  if (enumValues[field]) return enumValues[field][0];
  if (!numeric({ field, operator })) return "";
  if (field === "opensLastFive") return 4;
  return countFields.includes(field) ? 1 : 30;
}
export const absent = (operator: string) => operator === "present" || operator === "missing";

export function conditionFor(field: string): Condition {
  if (field === "notOpened" || field === "notClicked")
    return { field: field === "notOpened" ? "opens" : "clicks", operator: "eq", value: 0, windowDays: 30 };
  if (field === "clicks" || field === "opens" || field === "bounces" || field === "delivered")
    return { field, operator: "gte", value: field === "clicks" ? 3 : 1, windowDays: 30 };
  if (field === "openRate") return { field, operator: "gte", value: 30, windowDays: 30 };
  const operator = operators(field)[0];
  return { field, operator, value: initialValue(field, operator) };
}

export const countryLabels: Record<string, string> = {
  US: "United States",
  CA: "Canada",
  AU: "Australia",
  IN: "India",
  GB: "United Kingdom",
};

export const ruleChoices = [
  {
    title: "What they did",
    choices: [
      { field: "opens", label: "Opened an email", icon: "mailOpen" },
      { field: "clicks", label: "Clicked a link", icon: "cursorClick" },
      { field: "openRate", label: "Have an open rate", icon: "openRate" },
      { field: "notOpened", label: "Did not open an email", icon: "mail" },
      { field: "notClicked", label: "Did not click a link", icon: "eyeOff" },
      { field: "bounces", label: "Had an email bounce", icon: "mailWarning" },
      { field: "delivered", label: "Got an email", icon: "mail" },
    ],
  },
  {
    title: "About them",
    choices: [
      { field: "tier", label: "Are on a plan", icon: "publication" },
      { field: "country", label: "Live in a country", icon: "globe" },
      { field: "tag", label: "Have a tag", icon: "tag" },
      { field: "subscribedAt", label: "Joined on a date", icon: "clock" },
      { field: "source", label: "Joined from a place", icon: "users" },
    ],
  },
];

export const advancedRuleChoices = [
  { field: "status", label: "Have a subscription status" },
  { field: "acquisition", label: "Came from a channel" },
  { field: "email", label: "Have an email address" },
  { field: "name", label: "Have a name" },
  { field: "region", label: "Live in a region" },
  { field: "city", label: "Live in a city" },
  { field: "customField", label: "Have a custom field" },
  { field: "clickRate", label: "Have a click rate" },
  { field: "clickToOpenRate", label: "Have a click-to-open rate" },
  { field: "complaints", label: "Marked an email as spam" },
  { field: "opensLastFive", label: "Opened your last 5 emails" },
  { field: "lastOpened", label: "Last opened an email" },
  { field: "postOpened", label: "Opened a post" },
  { field: "postClicked", label: "Clicked a post" },
].map((choice) => ({ ...choice, icon: "settings" }));

/** The rule, as it reads after “Readers who”. Some comparisons need their own wording to stay grammatical. */
export function rulePhrase({ field, operator }: Condition) {
  if (field === "tag" && (operator === "lacks" || operator === "missing")) return "have";
  if (postFields.includes(field) && operator === "isNot") return "did";
  if (field === "subscribedAt") return "joined";
  if (field === "opensLastFive") return "opened";
  const label = [...ruleChoices.flatMap(({ choices }) => choices), ...advancedRuleChoices]
    .find((choice) => choice.field === field)?.label;
  return label ? label[0].toLowerCase() + label.slice(1) : "choose what they did";
}

/** The comparison, as it reads straight after `rulePhrase`. */
export function comparisonPhrase(field: string, operator: string) {
  if (field === "tag")
    return { has: "called", lacks: "no tag called", present: "of any kind", missing: "no tags at all" }[operator] ?? operator;
  if (field === "customField")
    return { has: "that includes", lacks: "that does not include", present: "that is filled in", missing: "that is not filled in" }[operator] ?? operator;
  if (field === "postOpened") return operator === "is" ? "called" : "not open the post called";
  if (field === "postClicked") return operator === "is" ? "called" : "not click the post called";
  if (field === "lastOpened") return operator === "outsideDays" ? "at least" : "in the last";
  if (field === "subscribedAt") return operator === "withinDays" ? "in the last" : operator;
  if (numberOps.includes(operator)) return (rateFields.includes(field) ? "of " : "") + comparisonText[operator];
  if (operator === "present") return "we know";
  if (operator === "missing") return "we don’t know";
  return "that " + operatorLabels[operator];
}

/** The words after the value, before any time period. */
export function valueSuffix({ field, operator, value }: Condition) {
  if (absent(operator)) return "";
  if (rateFields.includes(field)) return "%";
  if (field === "opensLastFive") return "of your last 5 emails";
  const unit = operator.endsWith("Days") ? "day" : countFields.includes(field) ? "time" : "";
  if (!unit) return "";
  return unit + (value === 1 ? "" : "s") + (operator === "outsideDays" ? " ago" : "");
}

export function ruleChoiceField({ field, operator, value }: Condition) {
  if (operator === "eq" && value === 0) {
    if (field === "opens") return "notOpened";
    if (field === "clicks") return "notClicked";
  }
  return field;
}

export function countryLabel(value: string) {
  if (!/^[a-z]{2}$/i.test(value)) return value;
  const key = value.toUpperCase();
  return countryLabels[key] ?? new Intl.DisplayNames(["en"], { type: "region" }).of(key) ?? value;
}

export function isActivityRule({ field }: Condition) {
  return [...rateFields, ...countFields, ...postFields, "lastOpened"].includes(field);
}

const textValue = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0 && value.trim().length <= 1000 && !value.includes("\0");
/** The numbers a rule accepts. The field's own limits and the messages come from here too. */
export function valueLimits(rule: Condition) {
  if (!numeric(rule)) return undefined;
  if (rateFields.includes(rule.field)) return { min: 0, max: 100, whole: false };
  if (rule.operator.endsWith("Days")) return { min: 1, max: 3650, whole: true };
  return { min: 0, max: rule.field === "opensLastFive" ? 5 : 2147483647, whole: true };
}

const empty = (value: Condition["value"]) =>
  value === undefined || (Array.isArray(value) ? !value.length : typeof value === "string" && !value.trim());

/** Why a rule that has been filled in can't be used. A rule still missing something has no problem yet. */
export function ruleProblem(rule: Condition) {
  if (!rule.field || absent(rule.operator) || empty(rule.value) || validRule(rule)) return undefined;
  const limits = valueLimits(rule);
  if (limits) {
    const value = rule.value;
    const inRange = typeof value === "number" && value >= limits.min && value <= limits.max;
    if (inRange && (!limits.whole || Number.isInteger(value))) return undefined;
    return `Enter a ${limits.whole ? "whole " : ""}number from ${limits.min.toLocaleString("en")} to ${limits.max.toLocaleString("en")}.`;
  }
  if (rule.field === "customField" && !rule.reference) return undefined;
  if (rule.field === "subscribedAt") return "Enter a valid date.";
  if (Array.isArray(rule.value)) return "Choose up to 20 countries.";
  return "Use 1,000 characters or fewer.";
}

export function rulesState(rules: SegmentRules): "none" | "incomplete" | "invalid" | "ready" {
  if (rulesAreComplete(rules)) return "ready";
  const conditions = [...rules.conditions, ...rules.groups.flatMap((group) => group.conditions)];
  if (conditions.some(ruleProblem)) return "invalid";
  return conditions.some(({ field }) => field) ? "incomplete" : "none";
}

function validRule(rule: Condition) {
  const { field, operator, value, reference, windowDays } = rule;
  if (!Object.hasOwn(labels, field) || !operators(field).includes(operator)) return false;
  if (field === "customField" && !textValue(reference)) return false;
  if (windowDays !== undefined && (!isWindowed(rule) || !Number.isInteger(windowDays) || windowDays < 1 || windowDays > 3650))
    return false;
  if (absent(operator)) return value === undefined;
  if (operator === "oneOf") return Array.isArray(value) && value.length > 0 && value.length <= 20 && value.every(textValue);
  if (numeric(rule)) {
    const limits = valueLimits(rule)!;
    return typeof value === "number" && value >= limits.min && value <= limits.max
      && (!limits.whole || Number.isInteger(value));
  }
  if (!textValue(value)) return false;
  if (enumValues[field]) return enumValues[field].includes(value);
  if (field === "subscribedAt") {
    if (!/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(value + "T00:00:00Z");
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }
  return true;
}

export function rulesAreComplete(rules: SegmentRules) {
  const conditions = [...rules.conditions, ...rules.groups.flatMap((group) => group.conditions)];
  return conditions.length > 0 && conditions.length <= 20 && rules.groups.length <= 10
    && rules.groups.every((group) => group.conditions.length > 0)
    && conditions.every(validRule);
}

const comparisonText: Record<string, string> = {
  eq: "exactly", gt: "more than", gte: "at least", lt: "less than", lte: "at most",
};
const actions: Record<string, string> = {
  opens: "opened an email",
  clicks: "clicked a link",
  delivered: "received an email",
  bounces: "had an email bounce",
  complaints: "marked an email as spam",
};
const andList = new Intl.ListFormat("en", { type: "conjunction" });
const orList = new Intl.ListFormat("en", { type: "disjunction" });
const labelValue = (value: string) => value === "API" ? value : value[0].toUpperCase() + value.slice(1).toLowerCase();

function countryInSentence(value: string) {
  const name = countryLabel(value);
  return ["United States", "United Kingdom"].includes(name) ? "the " + name : name;
}

const withArticle = (label: string) => (/^[aeiou]/i.test(label) ? "an " : "a ") + label;

function describeRule(rule: Condition) {
  const { field, operator, value, windowDays, reference } = rule;
  const window = windowDays ? ` in the last ${windowDays} ${windowDays === 1 ? "day" : "days"}` : "";
  const comparison = comparisonText[operator];
  if (typeof value === "number") {
    if (rateFields.includes(field)) {
      return `have ${withArticle(labels[field].toLowerCase())} of ${comparison} ${value}%${window}`;
    }
    if (field === "subscribedAt") return `joined in the last ${value} ${value === 1 ? "day" : "days"}`;
    if (field === "lastOpened") {
      const days = `${value} ${value === 1 ? "day" : "days"}`;
      return operator === "withinDays"
        ? `last opened an email in the last ${days}`
        : `last opened an email at least ${days} ago`;
    }
    if (field === "opensLastFive") return `opened ${comparison} ${value} of the last 5 emails`;
    const choice = ruleChoiceField(rule);
    if (choice === "notClicked") return "received email but did not click a link" + window;
    if (choice === "notOpened") return "received email but did not open any" + window;
    return `${actions[field]} ${comparison} ${value} ${value === 1 ? "time" : "times"}${window}`;
  }
  if (field === "country" && Array.isArray(value)) return "are in " + orList.format(value.map(countryInSentence));
  if (field === "country" && typeof value === "string") return `are ${operator === "isNot" ? "outside" : "in"} ${countryInSentence(value)}`;
  if (field === "subscribedAt") return `joined ${operator} ${value}`;
  if (field === "tag" && typeof value === "string") return `are ${operator === "lacks" ? "without" : "tagged"} “${value}”`;
  if (field === "tier" && typeof value === "string") return `are ${operator === "isNot" ? "not " : ""}on the ${value.toLowerCase()} plan`;
  if (field === "source" && typeof value === "string") return `signed up ${operator === "isNot" ? "via a source other than " : "via "}${labelValue(value)}`;
  if (field === "status" && typeof value === "string") return `are ${operator === "isNot" ? "not " : ""}${value.toLowerCase()}`;
  if (postFields.includes(field)) return `${operator === "isNot" ? "did not " : ""}${field === "postOpened" ? operator === "isNot" ? "open" : "opened" : operator === "isNot" ? "click" : "clicked"} the selected post`;
  const label = field === "customField" && reference ? "custom field" : labels[field].toLowerCase();
  if (absent(operator)) return `have ${withArticle(label)} that ${operatorLabels[operator]}`;
  return `have ${withArticle(label)} that ${operatorLabels[operator]} “${value}”`;
}

export function describeSegmentRules(rules: SegmentRules) {
  if (!rulesAreComplete(rules)) return null;
  const parts = [
    ...rules.conditions.map(describeRule),
    ...rules.groups.map((group) => {
      const connected = (group.match === "any" ? orList : andList).format(group.conditions.map(describeRule));
      return group.conditions.length > 1 ? `(${connected})` : connected;
    }),
  ];
  if (rules.match === "none") return `Readers who match none of these rules: ${orList.format(parts)}.`;
  return `Readers who ${(rules.match === "any" ? orList : andList).format(parts)}.`;
}

export function smallerNumber(rules: SegmentRules, baseline: SegmentRules) {
  const [rule] = rules.conditions;
  if (rules.match === "none" || rules.groups.length || rules.conditions.length !== 1
      || !rule || ![...countFields, ...rateFields].includes(rule.field)
      || typeof rule.value !== "number" || (rule.operator !== "gte" && rule.operator !== "gt"))
    return undefined;
  const start = baseline.conditions.length === 1 && !baseline.groups.length ? baseline.conditions[0] : undefined;
  const original = start?.field === rule.field && start.operator === rule.operator && typeof start.value === "number"
    ? start.value : conditionFor(rule.field).value;
  if (typeof original !== "number" || original >= rule.value) return undefined;
  return { value: original, rules: { ...rules, conditions: [{ ...rule, value: original }] } };
}
