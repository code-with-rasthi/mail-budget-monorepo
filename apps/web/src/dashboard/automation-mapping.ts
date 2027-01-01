/** What the automation API answers, and how that becomes what the screens show. */
import type { NewsletterDesign } from "../content/model.ts";
import type { StarterKey } from "./automation-starters.ts";
import { emailSteps, plural, type EmailWords, type TriggerType, type WorkflowGraph, type WorkflowIssue, type WorkflowTrigger } from "./automation-workflow.ts";
import type { Names } from "./automation-words.ts";
import type {
  AddPreview, AttentionItem, AutomationDetail, AutomationEmail, AutomationList, AutomationOption, AutomationReader, AutomationResults, AutomationRow, AutomationState, DrainMode, Operation, OptionKind, Preflight,
  SentEmail, TestRun,
} from "./automations-api";

export type Page<T> = { items: T[]; nextCursor: string | null };
type ApiBase = {
  id: string;
  name: string;
  state: AutomationState;
  revision: number;
  hasUnpublishedChanges: boolean;
  offReason: string | null;
  lastForm: { id: string; name: string | null } | null;
  drainMode: DrainMode | null;
  firstActivatedAt: string | null;
};
export type ApiAutomationRow = ApiBase & {
  trigger: WorkflowTrigger;
  emailCount: number;
  metrics: { inside: number | null; completed: number | null; openRate: number | null; needsAttention: boolean | null };
};
export type ApiAutomationList = Page<ApiAutomationRow> & {
  summary: {
    metrics: {
      sent: number; sentDelta: number; opened: number | null; openedDeltaPp: number | null;
      newsletterOpened: number | null; insideNow: number;
    };
  };
};
export type ApiAutomation = ApiBase & {
  graph: WorkflowGraph;
  /** Without their designs. */
  emails: (EmailWords & { stepId: string; emailRevisionId: string })[];
  metrics: { inside: number | null; completed: number | null };
  attention: { items: AttentionItem[] } | null;
  allowedCommands: string[];
  liveVersion: { trigger: WorkflowTrigger } | null;
};
/** `revision` is the automation's. The design is null for a step without content. */
export type ApiEmail = EmailWords & { stepId: string; revision: number } &
  ({ emailRevisionId: string; design: NewsletterDesign } | { emailRevisionId: null; design: null });
export type ApiCopiedEmail = Extract<ApiEmail, { emailRevisionId: string }> & { notices: { code: string; message: string }[] };
type Availability = { available: boolean; unavailableReason: string | null };
export type ApiCatalog = {
  goals: (Availability & { key: StarterKey })[];
  triggers: (Availability & { type: TriggerType })[];
  emailStarters: { key: string; name: string; description: string }[];
  capabilities: { admissionEnabled: boolean; dispatchEnabled: boolean };
};
export type ApiSentEmail = { id: string; subject: string; sentAt: string };
type FormField = { id: string; label: string };
type ApiNamed = { id: string; name: string };
export type ApiOptions = {
  forms: ApiNamed & { isLive: boolean; subscriberOnboarding: boolean; monthSubmissions: number; emailFields: FormField[]; checkboxFields: FormField[] };
  segments: ApiNamed & { memberCount: number };
  plans: ApiNamed;
  tags: ApiNamed;
  tracked_links: { url: string };
};

/** The API's reasons for turning one off by itself. Others are shown as a plain "off". */
const offReasons: Record<string, AutomationRow["offReason"]> = {
  form_removed: "form_deleted", form_page_deleted: "form_deleted",
  form_fields_changed: "form_changed", form_onboarding_not_allowed: "form_changed", form_unavailable: "form_changed",
};
const base = ({ id, name, state, revision, hasUnpublishedChanges, offReason, drainMode, firstActivatedAt }: ApiBase) => ({
  id, name, state, revision, hasUnpublishedChanges, drainMode, firstActivatedAt,
  offReason: offReasons[offReason ?? ""] ?? null,
});

export const toRow = (row: ApiAutomationRow): AutomationRow => ({
  ...base(row), trigger: row.trigger, emailCount: row.emailCount,
  metrics: { inside: row.metrics.inside, completed: row.metrics.completed, openRate: row.metrics.openRate },
  needsAttention: !!row.metrics.needsAttention,
});

export const toList = (rows: ApiAutomationRow[], { metrics }: ApiAutomationList["summary"]): AutomationList => ({
  items: rows.map(toRow),
  summary: {
    sent: metrics.sent, sentChange: metrics.sentDelta, opened: metrics.opened, openedChange: metrics.openedDeltaPp,
    newsletterOpened: metrics.newsletterOpened, insideNow: metrics.insideNow,
  },
});

export const toEmail = ({ stepId, emailRevisionId, subject, preheader, design }: ApiEmail): AutomationEmail | null =>
  emailRevisionId === null ? null : { stepId, emailRevisionId, subject, preheader, design };

export const toDetail = (answer: ApiAutomation, emails: Record<string, AutomationEmail>, names: Names): AutomationDetail => ({
  // What readers start with now, which is not always what is being changed.
  ...base(answer), trigger: (answer.state === "ON" && answer.liveVersion?.trigger) || answer.graph.trigger, graph: answer.graph, emails, names,
  emailCount: emailSteps(answer.graph).length,
  // An automation by itself has no open rate. That is in its results.
  metrics: { inside: answer.metrics.inside, completed: answer.metrics.completed, openRate: null },
  // The API tells that there is a live version, but not its steps or emails.
  live: null, drainsUntil: null, attention: answer.attention?.items, canRepairForm: answer.allowedCommands.includes("REPAIR_FORM"),
});

/** The step points to the email that was just saved. The older one would come back with the next save of the steps. */
export function withSavedEmail(automation: AutomationDetail, saved: AutomationEmail, revision: number): AutomationDetail {
  return {
    ...automation, revision, hasUnpublishedChanges: true, canRepairForm: false,
    emails: { ...automation.emails, [saved.stepId]: saved },
    graph: {
      ...automation.graph,
      steps: automation.graph.steps.map((step) =>
        step.type === "EMAIL" && step.id === saved.stepId ? { ...step, emailRevisionId: saved.emailRevisionId } : step),
    },
  };
}

/** The API refuses fields it does not know, and it has no time zones of readers. */
export const toApiGraph = (graph: WorkflowGraph): WorkflowGraph => ({
  ...graph,
  steps: graph.steps.map((step) => {
    if (step.type === "END") return { id: step.id, type: step.type };
    if (step.type !== "WAIT") return step;
    const wait = { ...step };
    delete wait.useReaderTimezone;
    return wait;
  }),
});

/** An earlier version of the steps, with the newest words of the emails that are still there. */
export const withNewestEmails = (earlier: WorkflowGraph, { graph }: Pick<AutomationDetail, "graph">): WorkflowGraph => {
  const newest = new Map(emailSteps(graph).map((step) => [step.id, step.emailRevisionId]));
  return {
    ...earlier,
    steps: earlier.steps.map((step) => (step.type === "EMAIL" ? { ...step, emailRevisionId: newest.get(step.id) ?? step.emailRevisionId } : step)),
  };
};

/** The forms, segments, plans and tags that the steps use. */
export function usedOptions({ trigger, audience, steps }: WorkflowGraph) {
  const used: { kind: Exclude<OptionKind, "tracked_links">; id: string }[] = [];
  const add = (kind: (typeof used)[number]["kind"], id: string | null | undefined) => { if (id) used.push({ kind, id }); };
  if (trigger.type === "FORM_SUBMITTED") add("forms", trigger.formId);
  if (trigger.type === "SEGMENT_JOINED") add("segments", trigger.segmentId);
  if (trigger.type === "STARTS_PAYING" || trigger.type === "STOPS_PAYING") add("plans", trigger.planId);
  if (audience.type === "SEGMENT") add("segments", audience.segmentId);
  for (const step of steps) {
    if (step.type === "ADD_TAG") add("tags", step.tagId);
    if (step.type !== "CHECK") continue;
    if (step.rule.type === "PAID") add("plans", step.rule.planId);
    if (step.rule.type === "IN_SEGMENT") add("segments", step.rule.segmentId);
  }
  return used;
}

export const toOption: { [K in OptionKind]: (item: ApiOptions[K]) => AutomationOption } = {
  forms: ({ id, name, isLive, subscriberOnboarding, monthSubmissions, emailFields, checkboxFields }) =>
    ({ id, name, count: monthSubmissions, unusable: !isLive || subscriberOnboarding, emailFields, checkboxFields }),
  segments: ({ id, name, memberCount }) => ({ id, name, count: memberCount }),
  plans: ({ id, name }) => ({ id, name }),
  tags: ({ id, name }) => ({ id, name }),
  tracked_links: ({ url }) => ({ id: url, name: url.replace(/^https?:\/\//, "") }),
};
export const toSentEmail = ({ id, subject, sentAt }: ApiSentEmail): SentEmail => ({ id, subject, sentAt, openRate: null, image: null });

const reasons: Record<string, string> = {
  form_identity_unavailable: "Not ready yet",
  trigger_not_yet_available: "Not ready yet",
  tracking_unavailable: "Needs open and click tracking, which is off",
};
const unavailable = <T extends Availability>(items: T[], key: (item: T) => string) =>
  Object.fromEntries(items.filter((item) => !item.available).map((item) => [key(item), reasons[item.unavailableReason ?? ""] ?? "Not ready yet"]));
/** Why a goal or a start cannot be picked now. */
export const toUnavailable = ({ goals, triggers }: Pick<ApiCatalog, "goals" | "triggers">) => ({
  goals: unavailable(goals, (goal) => goal.key) as Partial<Record<StarterKey, string>>,
  triggers: unavailable(triggers, (trigger) => trigger.type) as Partial<Record<TriggerType, string>>,
});

export type ApiPreflight = {
  revision: number;
  ready: boolean;
  issues: WorkflowIssue[];
  warnings: WorkflowIssue[];
  emailCount: number;
  linkChecks: { url: string | null; syntax: string; internal: string | null; reachability: "unverified" | null }[];
  affectedReaders: { last30Days: number | null; last30DaysNotWelcomed: number | null };
  estimatedMonthly: number | null;
  /** Only with the intent PUBLISH_CHANGES. */
  changeScopes?: { UNSENT_AND_NEW: { available: boolean; reason: string | null; impactedCount: number } };
  conflicts: { welcomeEmail: { queuedToCancel: number } | null; otherSignupAutomations: { id: string; name: string }[] };
  confirmationId: string | null;
};
/** Without these switches readers do not come in, or get no email. Then replacing the older welcome email would leave new readers with nothing. */
export const whyPaused = ({ capabilities }: Pick<ApiCatalog, "capabilities">) =>
  capabilities.admissionEnabled && capabilities.dispatchEnabled ? null
    : "Automations are paused at Publinn right now. Readers would not get these emails, so you cannot turn this on yet.";
export const toPreflight = (check: ApiPreflight, blocked: string | null): Preflight => ({
  issues: check.issues, warnings: check.warnings, blocked, emails: check.emailCount,
  // The API does not open links, so none of them is known to work.
  links: 0, uncheckedLinks: check.linkChecks.filter(({ reachability }) => reachability === "unverified").length,
  affectedReaders: {
    future: check.estimatedMonthly, last30Days: check.affectedReaders.last30Days, notWelcomed: check.affectedReaders.last30DaysNotWelcomed,
  },
  welcomeEmailOn: !!check.conflicts.welcomeEmail, welcomeEmailsWaiting: check.conflicts.welcomeEmail?.queuedToCancel ?? 0,
  otherSignupAutomations: check.conflicts.otherSignupAutomations.map(({ name }) => name),
  confirmationId: check.ready ? check.confirmationId : null,
  insideCanGet: check.changeScopes?.UNSENT_AND_NEW.available ? check.changeScopes.UNSENT_AND_NEW.impactedCount : null,
});

export type ApiTest = {
  finished: boolean;
  startedAt: string;
  sent: number;
  messages: {
    stepId: string; subject: string; to: string; dueAt: string;
    state: "QUEUED" | "SENDING" | "ACCEPTED" | "FAILED" | "UNKNOWN" | "CANCELED";
    failure: { code: string; message: string } | null;
  }[];
};
const testStates = { QUEUED: "WAITING", SENDING: "WAITING", ACCEPTED: "SENT", UNKNOWN: "UNKNOWN", FAILED: "NOT_SENT", CANCELED: "NOT_SENT" } as const;
export const toTest = ({ finished, startedAt, sent, messages }: ApiTest, now = Date.now()): TestRun => ({
  finished, startedAt, sent,
  messages: messages.map(({ stepId, subject, to, dueAt, state, failure }) => ({
    stepId, subject, to, at: dueAt, state: testStates[state],
    // The API looks for emails to send every two seconds.
    later: state === "QUEUED" && new Date(dueAt).getTime() > now + 5000,
    reason: failure?.message ?? null, canFix: failure?.code === "cannot_render",
  })),
});

export type ApiUndo = ApiAutomation & {
  undoneOperation: "TURN_OFF_FINISH" | "TURN_OFF_STOP" | "DELETE" | "PUBLISH_CHANGES";
  restored: { state: AutomationState; admissionReopened: boolean; activeRunsResumed: number };
  notRestored: { consentChangedRuns: number; endedDuringWindowRuns: number };
};
/** What came back and what did not. The API's own sentence is for developers. */
export function undoWords({ undoneOperation, restored, notRestored }: Pick<ApiUndo, "undoneOperation" | "restored" | "notRestored">) {
  if (undoneOperation === "PUBLISH_CHANGES") return "Readers get the version from before your change. Your steps and emails are back to it too.";
  const { state, admissionReopened, activeRunsResumed: back } = restored;
  const { consentChangedRuns: left, endedDuringWindowRuns: ended } = notRestored;
  return [
    admissionReopened ? "New readers get these emails again." : undoneOperation === "DELETE" ? (state === "DRAFT" ? "It is in your list again." : "It is in your list again, and still off.") : "It stays off for new readers.",
    back > 0 && `${plural(back, "reader")} inside ${back === 1 ? "goes" : "go"} on where they were.`,
    left > 0 && `${plural(left, "reader")} ${left === 1 ? "does" : "do"} not go on, because they unsubscribed or cannot get email now.`,
    ended > 0 && `${plural(ended, "reader")} ${ended === 1 ? "was" : "were"} already done.`,
    admissionReopened && "Who came in the meantime is not added.",
  ].filter(Boolean).join(" ");
}

export type ApiOperation = { status: string; processed: number; total: number; enrolled: number };
export const toOperation = ({ status, processed, total, enrolled }: ApiOperation): Operation =>
  ({ done: ["COMPLETED", "CANCELED", "FAILED"].includes(status), failed: status === "FAILED" || status === "CANCELED", processed, total, added: enrolled });

type ApiRate = "no_deliveries" | "tracking_off" | "tracking_interrupted" | "tracking_unknown";
type ApiEmailResult = {
  stepId: string;
  ordinal: number | null;
  removed: boolean;
  subject: string;
  accepted: number;
  delivered: number;
  openRate: number | null;
  openRateUnavailableReason: ApiRate | null;
  clickRate: number | null;
  clickRateUnavailableReason: ApiRate | null;
};
export type ApiResults = {
  firstActivatedAt: string | null;
  activityState: "draft" | "empty" | "has_activity";
  hasConditionalPaths: boolean;
  summary: { insideNow: number; completed: number; completedThisMonth: number; openRate: number | null; newsletterBenchmark: { openRate: number | null } };
  weakestStep: { stepId: string } | null;
  emails: ApiEmailResult[];
};
function whyNoRate(reason: ApiRate | null, signal: "Open" | "Click", accepted: number) {
  if (!reason) return undefined;
  if (reason === "no_deliveries") return accepted ? "No inbox has confirmed it yet" : "Nobody got it yet";
  if (reason === "tracking_off") return signal + " tracking was off";
  return reason === "tracking_interrupted" ? `Some ${signal.toLowerCase()}s were missed` : "Not measured";
}
export function toResults({ firstActivatedAt, activityState, hasConditionalPaths, summary, weakestStep, emails }: ApiResults): AutomationResults | null {
  if (activityState !== "has_activity" || !firstActivatedAt) return null;
  const rows = emails.map(({ stepId, ordinal, removed, subject, accepted, delivered, ...email }) => ({
    stepId, subject, removed, name: removed ? "Removed email" : ordinal ? "Email " + ordinal : "Email",
    sent: accepted, got: delivered, opened: email.openRate, clicked: email.clickRate,
    whyNotOpened: whyNoRate(email.openRateUnavailableReason, "Open", accepted),
    whyNotClicked: whyNoRate(email.clickRateUnavailableReason, "Click", accepted),
  }));
  return {
    since: firstActivatedAt, finished: summary.completed, finishedThisMonth: summary.completedThisMonth, hasPaths: hasConditionalPaths,
    openRate: summary.openRate, newsletterOpenRate: summary.newsletterBenchmark.openRate, inside: summary.insideNow,
    emails: rows, least: rows.find(({ stepId }) => stepId === weakestStep?.stepId) ?? null,
  };
}

export type ApiReader = {
  enrollmentId: string;
  revision: number;
  subscriber: { id: string; name: string | null; email: string; subscribedAt: string };
  nextEmail: { stepId: string; subject: string; dueAt: string } | null;
  timeZone: string;
  opened: number;
  delivered: number;
  status: "WAITING" | "DUE" | "SENDING" | "HELD";
  waitingReason: string | null;
  waitingMessage: string | null;
  hold: { summary: string; action: string } | null;
  allowedActions: ("SEND_NEXT" | "TAKE_OUT")[];
};
export const toReader = ({ enrollmentId, revision, subscriber, nextEmail, timeZone, status, hold, ...reader }: ApiReader): AutomationReader => ({
  id: enrollmentId, revision, name: subscriber.name || subscriber.email, email: subscriber.email, signedUpAt: subscriber.subscribedAt,
  received: reader.delivered, opened: reader.opened, timeZone,
  next: nextEmail && { stepId: nextEmail.stepId, subject: nextEmail.subject, at: status === "WAITING" ? nextEmail.dueAt : null },
  waiting: (reader.waitingReason !== "waiting_for_email" && reader.waitingMessage) || undefined,
  hold: hold ? { summary: hold.summary, action: hold.action } : undefined,
  canSendNext: reader.allowedActions.includes("SEND_NEXT"),
});

export type ApiAddPreview = { revision: number; entering: number; skippedByReason: Record<string, number>; selectionId: string | null; warnings?: WorkflowIssue[] };
export const toAddPreview = ({ revision, entering, skippedByReason, selectionId, warnings = [] }: ApiAddPreview): AddPreview => ({
  count: entering, skipped: Object.entries(skippedByReason).map(([reason, count]) => ({ reason, count })), warnings,
  selection: selectionId ? { id: selectionId, revision } : null,
});
