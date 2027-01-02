/**
 * What an automation is made of, and the rules for changing it. The names and shapes are the
 * API's (WorkflowGraph and its steps), so a graph from here can be saved there as it is.
 */

export type WaitUnit = "HOUR" | "DAY" | "WEEK";
export type WorkflowTrigger =
  | { type: "SIGNUP" }
  | { type: "FORM_SUBMITTED"; formId: string | null; emailFieldId?: string | null; consentFieldId?: string | null }
  | { type: "SEGMENT_JOINED"; segmentId: string | null }
  | { type: "LINK_CLICKED"; url: string | null; sendId?: string | null; postId?: string | null }
  | { type: "QUIET"; days: number }
  | { type: "SPECIAL_DATE"; occasion: "SIGNUP_ANNIVERSARY" }
  | { type: "STARTS_PAYING"; planId: string | null }
  | { type: "STOPS_PAYING"; planId: string | null }
  | { type: "PAYMENT_PROBLEM" }
  | { type: "FREE_OPEN_THRESHOLD"; count: number };
export type TriggerType = WorkflowTrigger["type"];

export type CheckRule =
  | { type: "OPENED"; emailStepId: string | null; waitStepId?: string | null }
  | { type: "CLICKED"; emailStepId: string | null; linkUrl?: string | null; waitStepId?: string | null }
  | { type: "PAID"; planId?: string | null }
  | { type: "IN_SEGMENT"; segmentId: string | null };

export type EmailStep = { id: string; type: "EMAIL"; emailRevisionId: string | null; next: string | null };
export type WaitStep = {
  id: string;
  type: "WAIT";
  amount: number;
  unit: WaitUnit;
  /** 24-hour HH:MM. Without it the reader gets the next step at the time of day they started. */
  localTime?: string | null;
  useReaderTimezone?: boolean;
  skipWeekends?: boolean;
  next: string | null;
};
export type CheckStep = { id: string; type: "CHECK"; rule: CheckRule; yes: string | null; no: string | null };
export type TagStep = { id: string; type: "ADD_TAG"; tagId: string | null; next: string | null };
/** `stopsEmails` is only in the sample "Win back quiet readers". The API has no such step yet. */
export type EndStep = { id: string; type: "END"; stopsEmails?: true };
export type WorkflowStep = EmailStep | WaitStep | CheckStep | TagStep | EndStep;
export type NewStep = EmailStep | WaitStep | CheckStep | TagStep;

export type WorkflowGraph = {
  schemaVersion: 1;
  trigger: WorkflowTrigger;
  audience: { type: "EVERYONE" } | { type: "SEGMENT"; segmentId: string | null };
  reEntry: "ONCE" | "EVERY_TIME";
  first: string | null;
  steps: WorkflowStep[];
};
export type WorkflowIssue = { code: string; stepId: string | null; path: string; message: string };
export type EmailWords = { subject: string; preheader: string };

/** Where a new step goes: behind a step, on one of its paths, or first of all. */
export type InsertPoint = { after: string | null; path: "next" | "yes" | "no" };

export const MAX_STEPS = 100;
export const MAX_NESTED_CHECKS = 10;
export const WAIT_LIMITS: Record<WaitUnit, number> = { HOUR: 8760, DAY: 365, WEEK: 52 };

export const blankGraph = (trigger: WorkflowTrigger): WorkflowGraph => ({
  schemaVersion: 1, trigger, audience: { type: "EVERYONE" }, reEntry: "ONCE", first: null, steps: [],
});

export const findStep = (graph: WorkflowGraph, id: string | null | undefined) =>
  graph.steps.find((step) => step.id === id);

const nextOf = (step: WorkflowStep | undefined): (string | null)[] =>
  !step || step.type === "END" ? [] : step.type === "CHECK" ? [step.yes, step.no] : [step.next];

/** Every step a reader can reach, in reading order: the Yes path of a check comes before its No path. */
export function orderedSteps(graph: WorkflowGraph) {
  const found: { step: WorkflowStep; before: WorkflowStep[] }[] = [];
  const seen = new Set<string>();
  const visit = (id: string | null, before: WorkflowStep[]) => {
    const step = findStep(graph, id);
    if (!step || seen.has(step.id)) return;
    seen.add(step.id);
    found.push({ step, before });
    for (const next of nextOf(step)) visit(next, [...before, step]);
  };
  visit(graph.first, []);
  return found;
}

export const stepsBefore = (graph: WorkflowGraph, id: string) =>
  orderedSteps(graph).find(({ step }) => step.id === id)?.before ?? [];

export const emailSteps = (graph: WorkflowGraph) =>
  orderedSteps(graph).flatMap(({ step }) => (step.type === "EMAIL" ? [step] : []));

/** "Email 2" for the second email of the automation. */
export function emailName(graph: WorkflowGraph, stepId: string | null) {
  const index = emailSteps(graph).findIndex((step) => step.id === stepId);
  return index < 0 ? "an email" : "Email " + (index + 1);
}

function freeId(graph: WorkflowGraph, prefix: string) {
  let number = 1;
  while (findStep(graph, prefix + "_" + number)) number++;
  return prefix + "_" + number;
}

/** An id that no step had before, also not one that was removed. Results are kept by these ids. */
export const uniqueId = (type: NewStep["type"]) => type.toLowerCase() + "_" + crypto.randomUUID().replaceAll("-", "");

export function newStep(graph: WorkflowGraph, type: NewStep["type"], at: InsertPoint): NewStep {
  if (type === "EMAIL") return { id: freeId(graph, "email"), type, emailRevisionId: null, next: null };
  if (type === "ADD_TAG") return { id: freeId(graph, "tag"), type, tagId: null, next: null };
  if (type === "WAIT")
    return { id: freeId(graph, "wait"), type, amount: 2, unit: "DAY", localTime: "09:00", useReaderTimezone: true, next: null };
  const before = at.after ? [...stepsBefore(graph, at.after), findStep(graph, at.after)!] : [];
  const email = before.findLast((step) => step.type === "EMAIL");
  return {
    id: freeId(graph, "check"), type, yes: null, no: null,
    // Without an earlier email there is nothing to open, so ask about the plan instead.
    rule: email ? { type: "OPENED", emailStepId: email.id } : { type: "PAID", planId: null },
  };
}

const pointTo = (graph: WorkflowGraph, at: InsertPoint, target: string | null): WorkflowGraph =>
  at.after === null
    ? { ...graph, first: target }
    : {
        ...graph,
        steps: graph.steps.map((step) => (step.id === at.after ? ({ ...step, [at.path]: target } as WorkflowStep) : step)),
      };

const targetOf = (graph: WorkflowGraph, at: InsertPoint) => {
  if (at.after === null) return graph.first;
  const step = findStep(graph, at.after);
  return (step && at.path in step ? (step as Record<string, unknown>)[at.path] : null) as string | null;
};

/** Puts a step in, and keeps what came after it. Behind a new check, that goes on its Yes path. */
export function insertStep(graph: WorkflowGraph, at: InsertPoint, step: NewStep): WorkflowGraph {
  const following = targetOf(graph, at);
  const linked = step.type === "CHECK" ? { ...step, yes: following } : { ...step, next: following };
  const moved = pointTo(graph, at, step.id);
  return { ...moved, steps: [...moved.steps, linked] };
}

const reachable = (graph: WorkflowGraph): WorkflowGraph => {
  const kept = new Set(orderedSteps(graph).map(({ step }) => step.id));
  return {
    ...graph,
    steps: graph.steps.filter((step) => kept.has(step.id)).map((step) => {
      if (step.type !== "CHECK" || !("emailStepId" in step.rule)) return step;
      const { emailStepId, waitStepId } = step.rule;
      return {
        ...step,
        rule: {
          ...step.rule,
          emailStepId: emailStepId && kept.has(emailStepId) ? emailStepId : null,
          ...(waitStepId && !kept.has(waitStepId) ? { waitStepId: null } : {}),
        },
      };
    }),
  };
};

/**
 * Takes a step out and joins what is around it. A check with steps on one path keeps those;
 * with steps on both, there is no single way on, so both go too.
 */
export function removeStep(graph: WorkflowGraph, id: string): WorkflowGraph {
  const step = findStep(graph, id);
  if (!step || step.type === "END") return graph;
  const paths = nextOf(step).filter((next) => next && findStep(graph, next)?.type !== "END");
  const following = step.type === "CHECK" ? (paths.length === 1 ? paths[0] : null) : step.next;
  const parent = graph.steps.find((item) => nextOf(item).includes(id));
  const at: InsertPoint = !parent
    ? { after: null, path: "next" }
    : { after: parent.id, path: parent.type === "CHECK" ? (parent.yes === id ? "yes" : "no") : "next" };
  return reachable(pointTo(graph, at, following));
}

export const updateStep = (graph: WorkflowGraph, changed: WorkflowStep): WorkflowGraph => ({
  ...graph,
  steps: graph.steps.map((step) => (step.id === changed.id ? changed : step)),
});

export const plural = (count: number, word: string) =>
  count.toLocaleString("en-US") + " " + word + (count === 1 ? "" : "s");

const unitHours: Record<WaitUnit, number> = { HOUR: 1, DAY: 24, WEEK: 168 };
const waitHours = (steps: WorkflowStep[]) =>
  steps.reduce((sum, step) => sum + (step.type === "WAIT" ? step.amount * unitHours[step.unit] : 0), 0);

export const waitLength = (step: Pick<WaitStep, "amount" | "unit">) => plural(step.amount, step.unit.toLowerCase());

export const hoursBefore = (graph: WorkflowGraph, stepId: string) => waitHours(stepsBefore(graph, stepId));

/** How long after the start a step comes, such as "5 days". Empty when it comes at once. */
export function delayBefore(graph: WorkflowGraph, stepId: string) {
  const hours = hoursBefore(graph, stepId);
  return hours === 0 ? "" : hours < 24 ? plural(hours, "hour") : plural(Math.floor(hours / 24), "day");
}

/** The label beside a step: "Right away", "After 3 hours" or "Day 5". */
export function dayLabel(graph: WorkflowGraph, stepId: string) {
  const hours = hoursBefore(graph, stepId);
  return hours === 0 ? "Right away" : hours < 24 ? "After " + plural(hours, "hour") : "Day " + Math.floor(hours / 24);
}

/** Days until the last step, for "until Dec 29". */
export const lengthInDays = (graph: WorkflowGraph) =>
  Math.ceil(Math.max(0, ...orderedSteps(graph).map(({ before }) => waitHours(before))) / 24);
