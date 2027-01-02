/** The sample's turning on and off, results and readers. Nothing here sends an email. */
import { emailBlocks } from "./automation-emails.ts";
import { activeVersion, change, find, newsletterOpenRate, nextEmail, read, segments, setScenario, type DemoAutomation } from "./automation-demo.ts";
import { createSampleReaders, sampleReaderPool } from "./automation-demo-seed.ts";
import { emailName, emailSteps, hoursBefore, lengthInDays, orderedSteps, type WorkflowGraph, type WorkflowTrigger } from "./automation-workflow.ts";
import { findIssues } from "./automation-words.ts";
import type { ActivateInput, AddPreview, AddReaders, AutomationReader, AutomationResults, DrainMode, Preflight } from "./automations-api";

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const lostConnection = () => new Error("We lost the connection for a moment. Your steps and emails are safe.");
const monthly: Partial<Record<WorkflowTrigger["type"], number>> = {
  SIGNUP: 410, FORM_SUBMITTED: 212, SEGMENT_JOINED: 40, LINK_CLICKED: 120, QUIET: 64, SPECIAL_DATE: 35,
  STARTS_PAYING: 28, STOPS_PAYING: 9, PAYMENT_PROBLEM: 6, FREE_OPEN_THRESHOLD: 75,
};
const lastMonth: typeof monthly = { SIGNUP: 412, FORM_SUBMITTED: 198, STARTS_PAYING: 31 };
/** About how many readers start each month. A segment lets in only some of them. */
export const estimate = ({ trigger, audience }: WorkflowGraph, counts = monthly) =>
  Math.round((counts[trigger.type] ?? 0) * (audience.type === "SEGMENT" ? 0.1 : 1));

export function preflight(publicationId: string, id: string): Preflight {
  const state = read(publicationId);
  const automation = find(state, id);
  const { graph, emails } = automation;
  const issues = findIssues(graph, emails);
  if (state.scenario === "no-address")
    issues.push({ code: "mailing_address_required", stepId: null, path: "", message: "Add your mailing address. The law asks for it in every email." });
  let linkCount = 0;
  for (const { id: stepId } of emailSteps(graph))
    for (const { type, props } of emails[stepId] ? emailBlocks(emails[stepId].design) : []) {
      if (type === "EmailFooter") linkCount++;
      if (type !== "BodyButton") continue;
      if (String(props.href ?? "").trim()) linkCount++;
      else issues.push({ code: "invalid_link", stepId, path: "design", message: `The button in ${emailName(graph, stepId)} has no link yet.` });
    }
  const signup = graph.trigger.type === "SIGNUP";
  return {
    issues, warnings: [], blocked: null, emails: emailSteps(graph).length, links: linkCount, uncheckedLinks: 0,
    affectedReaders: { future: estimate(graph), last30Days: estimate(graph, lastMonth), notWelcomed: null },
    welcomeEmailsWaiting: 0,
    welcomeEmailOn: signup && state.welcomeEmailOn && emailSteps(graph).length > 0,
    otherSignupAutomations: signup
      ? state.automations.filter((item) => item.id !== id && !item.deleted && item.state === "ON" && item.live?.graph.trigger.type === "SIGNUP").map((item) => item.name)
      : [],
    confirmationId: `${id}:${automation.revision}`,
    insideCanGet: null,
  };
}
export function activate(publicationId: string, id: string, input: ActivateInput) {
  const { scenario } = read(publicationId);
  if (scenario === "connection-lost") {
    // The next try works, so both screens can be seen.
    setScenario(publicationId, "normal");
    throw lostConnection();
  }
  const { issues } = preflight(publicationId, id);
  if (issues.length) throw new Error(issues[0].message);
  return change(publicationId, id, input.expectedRevision, (automation, state) => {
    const { graph, emails } = automation;
    Object.assign(automation, {
      state: "ON", live: { graph, emails }, previous: null, offReason: null, drainMode: null, drainsUntil: null,
      firstActivatedAt: automation.firstActivatedAt ?? new Date().toISOString(),
    });
    if (input.welcomePolicy === "REPLACE") state.welcomeEmailOn = false;
    if (input.audience === "INCLUDE_LAST_30_DAYS") start(automation, createSampleReaders(estimate(graph, lastMonth), crypto.randomUUID()));
  });
}
/** Gives the first email to these readers. Who has nothing more to get is finished at once. */
function start(automation: DemoAutomation, added: AutomationReader[]) {
  const steps = emailSteps(activeVersion(automation).graph);
  if (steps.length > 1) automation.readers.unshift(...added.map((reader) => ({ ...reader, received: 1, opened: 0, next: nextEmail(automation, 1) })));
  else {
    automation.finished += added.length;
    automation.finishedThisMonth += added.length;
  }
  if (steps[0]) countSent(automation, steps[0].id, added.length);
}
function countSent(automation: DemoAutomation, stepId: string, count: number) {
  const result = (automation.results[stepId] ??= { got: 0, opened: null, clicked: null });
  result.got += count;
  automation.sentThisMonth += count;
}
/** Only pretends: the sample never sends an email. */
export function sendTest(publicationId: string, id: string, input: { to: string[]; timing: "NOW" | "REAL_WAITS" }) {
  const { graph } = find(read(publicationId), id);
  const total = emailSteps(graph).length;
  const now = emailSteps(graph).filter((step) => hoursBefore(graph, step.id) === 0).length;
  return { sentNow: input.timing === "NOW" ? total : now, later: input.timing === "NOW" ? 0 : total - now };
}
export const publishChanges = (publicationId: string, id: string, revision: number, readers: "EVERYONE" | "NEW_READERS") =>
  change(publicationId, id, revision, (automation) => {
    automation.previous = automation.live;
    automation.live = { graph: automation.graph, emails: automation.emails };
    // Readers inside keep the times they have. Their next email may be a new or removed one.
    if (readers === "EVERYONE") {
      const kept = new Set(orderedSteps(automation.graph).map(({ step }) => step.id));
      automation.readers = automation.readers.map((reader) =>
        reader.next && !kept.has(reader.next.stepId) ? { ...reader, next: nextEmail(automation, reader.received) } : reader).filter((reader) => reader.next);
    }
  });
export const undoPublish = (publicationId: string, id: string) =>
  change(publicationId, id, null, (automation) => {
    if (!automation.previous) return;
    Object.assign(automation, { ...automation.previous, live: automation.previous, previous: null });
  });
export const turnOff = (publicationId: string, id: string, readers: DrainMode) =>
  change(publicationId, id, null, (automation) => {
    const inside = automation.readers.length;
    Object.assign(automation, {
      state: "OFF", drainMode: inside ? readers : null,
      drainsUntil: inside && readers === "FINISH" ? inDays(lengthInDays(activeVersion(automation).graph)) : null,
      ...(readers === "STOP" ? { readers: [] } : {}),
    });
  });
export function results(publicationId: string, id: string): AutomationResults | null {
  const automation = find(read(publicationId), id);
  const { graph, emails } = activeVersion(automation);
  if (!automation.firstActivatedAt || !Object.values(automation.results).some(({ got }) => got)) return null;
  const rows = emailSteps(graph).map(({ id: stepId }) => {
    const { got, opened, clicked } = automation.results[stepId] ?? { got: 0, opened: null, clicked: null };
    return { stepId, name: emailName(graph, stepId), subject: emails[stepId]?.subject ?? "", removed: false, sent: got, got, opened, clicked };
  });
  const measured = rows.filter(({ opened }) => opened !== null);
  return {
    since: automation.firstActivatedAt, finished: automation.finished, finishedThisMonth: automation.finishedThisMonth,
    hasPaths: graph.steps.some(({ type }) => type === "CHECK"), openRate: automation.openRate, newsletterOpenRate, inside: automation.readers.length,
    emails: rows, least: measured.length < 2 ? null : measured.reduce((least, email) => (email.opened! < least.opened! ? email : least)),
  };
}
export const readers = (publicationId: string, id: string) => find(read(publicationId), id).readers;
const matches = (query: string) => ({ name, email }: { name: string; email: string }) => (name + " " + email).toLowerCase().includes(query.trim().toLowerCase());
export function readersPage(publicationId: string, id: string, search: string, pages: number) {
  const found = readers(publicationId, id).filter(matches(search));
  return { items: found.slice(0, pages * 25), more: found.length > pages * 25 };
}
export function sendNextNow(publicationId: string, id: string, readerId: string) {
  let sent = "";
  change(publicationId, id, null, (automation) => {
    const reader = automation.readers.find((item) => item.id === readerId);
    if (!reader?.next) throw new Error("This reader has no next email.");
    sent = emailName(activeVersion(automation).graph, reader.next.stepId);
    countSent(automation, reader.next.stepId, 1);
    reader.received++;
    reader.next = nextEmail(automation, reader.received);
    if (reader.next) return;
    automation.readers = automation.readers.filter((item) => item !== reader);
    automation.finished++;
    automation.finishedThisMonth++;
  });
  return sent;
}
export function takeOutReader(publicationId: string, id: string, readerId: string) {
  change(publicationId, id, null, (automation) => {
    automation.readers = automation.readers.filter((reader) => reader.id !== readerId);
    automation.takenOut = [...(automation.takenOut ?? []), readerId];
  });
  return false;
}

export function searchReaders(_publicationId: string, query: string) {
  return query.trim() ? sampleReaderPool.filter(matches(query)).slice(0, 6) : [];
}
const preview = (count: number, skipped: number): AddPreview =>
  ({ count, skipped: skipped ? [{ reason: "already_enrolled", count: skipped }] : [], warnings: [], selection: null });
export function previewAddReaders(publicationId: string, id: string, choice: AddReaders) {
  const automation = find(read(publicationId), id);
  if ("readerId" in choice) {
    const inside = automation.readers.some((reader) => reader.id === choice.readerId) || !!automation.takenOut?.includes(choice.readerId);
    return preview(inside ? 0 : 1, inside ? 1 : 0);
  }
  const count = segments.find((segment) => segment.id === choice.segmentId)?.count ?? 0;
  // Of a segment, 15 in 100 already got these emails. After adding it, all of them did.
  const skipped = automation.addedSegments.includes(choice.segmentId) ? count : automation.firstActivatedAt ? Math.round(count * 0.15) : 0;
  return preview(count - skipped, skipped);
}
export function addReaders(publicationId: string, id: string, choice: AddReaders) {
  const { count } = previewAddReaders(publicationId, id, choice);
  change(publicationId, id, null, (automation) => {
    if ("segmentId" in choice) {
      automation.addedSegments.push(choice.segmentId);
      start(automation, createSampleReaders(count, crypto.randomUUID()));
    } else start(automation, sampleReaderPool.filter((reader) => reader.id === choice.readerId).slice(0, count));
  });
  return count;
}
