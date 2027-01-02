import {
  delayBefore, emailName, emailSteps, findStep, hoursBefore, MAX_NESTED_CHECKS, orderedSteps, plural, stepsBefore, waitLength,
  type CheckRule, type EmailWords, type WorkflowGraph, type WorkflowIssue, type WorkflowStep, type WorkflowTrigger,
} from "./automation-workflow.ts";

/** Why someone is not added by hand, after "3 readers: ". */
const skipReasons: Record<string, string> = {
  already_enrolled: "already inside, or inside before",
  subscriber_not_active: "not subscribed",
  do_not_send: "on your do-not-send list",
  not_in_segment: "not in the segment this automation is for",
};
export const skipReason = (reason: string) => skipReasons[reason] ?? "cannot be added now";

/** Names of forms, segments, plans and tags by id. */
export type Names = Record<string, string>;

const named = (names: Names, id: string | null | undefined) => (id && names[id] ? `“${names[id]}”` : "");

/** What a reader does to start it, after "someone": "signs up". */
export function triggerDoes(trigger: WorkflowTrigger, names: Names = {}) {
  switch (trigger.type) {
    case "SIGNUP": return "signs up";
    case "FORM_SUBMITTED": return "fills in " + (named(names, trigger.formId) || "a form");
    case "SEGMENT_JOINED": return "joins " + (named(names, trigger.segmentId) || "a segment");
    case "LINK_CLICKED": return trigger.url ? "clicks a link to " + trigger.url.replace(/^https?:\/\//, "") : "clicks a link";
    case "QUIET": return `opens nothing for ${plural(trigger.days, "day")}`;
    case "SPECIAL_DATE": return "has been with you for a year";
    case "STARTS_PAYING": return "starts paying" + (named(names, trigger.planId) && " for " + named(names, trigger.planId));
    case "STOPS_PAYING": return "stops paying" + (named(names, trigger.planId) && " for " + named(names, trigger.planId));
    case "PAYMENT_PROBLEM": return "has a payment problem";
    case "FREE_OPEN_THRESHOLD": return `opens ${plural(trigger.count, "email")}`;
  }
}
const triggerWho = (trigger: WorkflowTrigger) => (trigger.type === "FREE_OPEN_THRESHOLD" ? "a free reader" : "someone");

/** "someone signs up" */
export const triggerText = (trigger: WorkflowTrigger, names?: Names) =>
  triggerWho(trigger) + " " + triggerDoes(trigger, names);

export const sentenceCase = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** "3 emails in 5 days", or "1 email, right away". */
export function journeyLength(graph: WorkflowGraph) {
  const emails = emailSteps(graph);
  // The email that comes last in time, which need not be the last in the list when there are paths.
  const longest = emails
    .map((step) => ({ hours: hoursBefore(graph, step.id), delay: delayBefore(graph, step.id) }))
    .reduce((latest, email) => (email.hours > latest.hours ? email : latest), { hours: 0, delay: "" }).delay;
  const count = plural(emails.length, "email");
  if (!emails.length) return "no emails yet";
  if (longest) return `${count} in ${longest}`;
  return count + (graph.trigger.type === "SPECIAL_DATE" ? ", on the day" : ", right away");
}

export const journeySentence = (graph: WorkflowGraph, names?: Names) =>
  `When ${triggerText(graph.trigger, names)}, they get ${journeyLength(graph)}.`;

/** "Goes out 5 days after someone signs up." */
export function emailTiming(graph: WorkflowGraph, stepId: string, names?: Names) {
  const delay = delayBefore(graph, stepId);
  return `Goes out ${delay ? delay + " after" : "right after"} ${triggerText(graph.trigger, names)}.`;
}

const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const clock = (minutes: number) => Math.floor(minutes / 60) + ":" + String(minutes % 60).padStart(2, "0");
/** Starts that happen on a day a person can picture. The others read oddly with "on Monday". */
const datedStarts: WorkflowTrigger["type"][] = [
  "SIGNUP", "FORM_SUBMITTED", "SEGMENT_JOINED", "LINK_CLICKED", "STARTS_PAYING", "STOPS_PAYING",
];

/** An example that counts every wait up to this one, for a reader who starts on Monday at 10:00. */
export function waitExample(graph: WorkflowGraph, waitId: string) {
  const waits = [...stepsBefore(graph, waitId), findStep(graph, waitId)].filter((step) => step?.type === "WAIT");
  let day = 0;
  let minutes = 600;
  for (const wait of waits) {
    if (wait.unit === "HOUR") {
      minutes += wait.amount * 60;
      day += Math.floor(minutes / 1440);
      minutes %= 1440;
    } else {
      day += wait.amount * (wait.unit === "WEEK" ? 7 : 1);
      if (wait.localTime) minutes = Number(wait.localTime.slice(0, 2)) * 60 + Number(wait.localTime.slice(3));
    }
    if (wait.skipWeekends && day % 7 > 4) day += 7 - (day % 7);
  }
  const later = day < 7 ? "" : day % 7 ? `, ${plural(day, "day")} later,` : `, ${plural(day / 7, "week")} later,`;
  const byHour = waits.some((wait) => wait.unit === "HOUR" || !wait.localTime);
  const start = "Monday" + (byHour ? " at 10:00" : "");
  const who = datedStarts.includes(graph.trigger.type)
    ? `Someone who ${triggerDoes(graph.trigger)} on ${start} gets`
    : `If this starts on ${start}, they get`;
  return `${who} this on ${weekdays[day % 7]}${later} at ${clock(minutes)}.`;
}

/** "Did they open Email 1?" */
export function checkQuestion(graph: WorkflowGraph, rule: CheckRule, names: Names = {}) {
  switch (rule.type) {
    case "OPENED": return `Did they open ${emailName(graph, rule.emailStepId)}?`;
    case "CLICKED": return `Did they click ${rule.linkUrl ? "one link" : "a link"} in ${emailName(graph, rule.emailStepId)}?`;
    case "PAID": return `Are they on ${named(names, rule.planId) || "a paid plan"}?`;
    case "IN_SEGMENT": return `Are they in ${named(names, rule.segmentId) || "a segment"}?`;
  }
}

/** What each path of a check is called, and what an empty one says. */
export function checkPaths(graph: WorkflowGraph, rule: CheckRule) {
  switch (rule.type) {
    case "OPENED":
      return graph.trigger.type === "QUIET"
        ? { yes: "Yes, they opened it", no: "No, still quiet", done: "They are back" }
        : { yes: "Yes, they opened it", no: "No, they did not", done: "They opened it" };
    case "CLICKED": return { yes: "Yes, they clicked", no: "No, they did not", done: "They clicked" };
    case "PAID": return { yes: "Yes, they pay", no: "No, they read for free", done: "They already pay" };
    case "IN_SEGMENT": return { yes: "Yes, they are in it", no: "No, they are not", done: "They are in it" };
  }
}

const issue = (code: string, stepId: string | null, path: string, message: string): WorkflowIssue =>
  ({ code, stepId, path, message });

/** What has to be fixed before an automation can be turned on. */
export function findIssues(graph: WorkflowGraph, emails: Record<string, EmailWords | undefined>): WorkflowIssue[] {
  const issues: WorkflowIssue[] = [];
  const { trigger, audience } = graph;
  if (trigger.type === "FORM_SUBMITTED" && !trigger.formId)
    issues.push(issue("form_required", null, "trigger.formId", "Pick the form that starts this."));
  if (trigger.type === "SEGMENT_JOINED" && !trigger.segmentId)
    issues.push(issue("segment_required", null, "trigger.segmentId", "Pick the segment that starts this."));
  if (audience.type === "SEGMENT" && !audience.segmentId)
    issues.push(issue("segment_required", null, "audience.segmentId", "Pick the segment that gets this."));

  const steps = orderedSteps(graph);
  if (!steps.some(({ step }) => step.type === "EMAIL" || step.type === "ADD_TAG"))
    issues.push(issue("no_action_steps", null, "steps", "Add an email or a tag first."));
  for (const { step, before } of steps) {
    if (step.type === "EMAIL") {
      if (!emails[step.id]?.subject.trim())
        issues.push(issue("subject_required", step.id, "subject", "Write a subject."));
      if (!emails[step.id]?.preheader.trim())
        issues.push(issue("preheader_required", step.id, "preheader", "Write a preview text."));
    }
    if (step.type === "ADD_TAG" && !step.tagId) issues.push(issue("tag_required", step.id, "tagId", "Pick a tag."));
    if (step.type !== "CHECK") continue;
    const { rule } = step;
    if (before.filter(({ type }) => type === "CHECK").length >= MAX_NESTED_CHECKS)
      issues.push(issue("too_many_nested_checks", step.id, "", `One path can have up to ${MAX_NESTED_CHECKS} checks.`));
    if (rule.type === "IN_SEGMENT" && !rule.segmentId)
      issues.push(issue("segment_required", step.id, "rule.segmentId", "Pick a segment to check."));
    if ("emailStepId" in rule && !before.some(({ id }) => id === rule.emailStepId))
      issues.push(issue("check_email_required", step.id, "rule.emailStepId", "Pick an email that comes before this check."));
  }
  return issues;
}

/** The problem with its email's name, for a place where the email is not in sight. */
export const issueText = (graph: WorkflowGraph, { stepId, message }: WorkflowIssue) =>
  stepId && findStep(graph, stepId)?.type === "EMAIL" && !message.includes(emailName(graph, stepId)) ? `${emailName(graph, stepId)}: ${message}` : message;

type Version = { graph: WorkflowGraph; emails: Record<string, (EmailWords & { emailRevisionId?: string | null }) | undefined> };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const withoutRevision = (step: WorkflowStep) => (step.type === "EMAIL" ? { ...step, emailRevisionId: null } : step);

/** What differs between the version readers get and the one being edited, in words. */
export function describeChanges(live: Version, draft: Version): string[] {
  const changes: string[] = [];
  const { graph } = draft;
  if (!same([live.graph.trigger, live.graph.audience, live.graph.reEntry], [graph.trigger, graph.audience, graph.reEntry]))
    changes.push("when it starts");
  for (const { id } of emailSteps(graph)) {
    const before = live.emails[id];
    const now = draft.emails[id];
    if (!before || !now || !findStep(live.graph, id)) continue;
    const name = emailName(graph, id);
    const words = [before.subject !== now.subject && "subject", before.preheader !== now.preheader && "preview text"].filter(Boolean);
    if (words.length) changes.push(`the ${words.join(" and ")} of ${name}`);
    else if (before.emailRevisionId !== now.emailRevisionId) changes.push(name);
  }
  const ids = (value: WorkflowGraph) => orderedSteps(value).map(({ step }) => step.id);
  if (!same(ids(live.graph), ids(graph))) changes.push("the steps");
  else
    for (const { step } of orderedSteps(graph)) {
      const before = findStep(live.graph, step.id)!;
      if (same(withoutRevision(before), withoutRevision(step))) continue;
      changes.push(step.type === "WAIT" ? `a wait, now ${waitLength(step)}` : step.type === "CHECK" ? "a check" : "a tag");
    }
  return changes;
}

export const joinWords = (words: string[]) =>
  words.length < 2 ? (words[0] ?? "") : words.slice(0, -1).join(", ") + " and " + words.at(-1);
