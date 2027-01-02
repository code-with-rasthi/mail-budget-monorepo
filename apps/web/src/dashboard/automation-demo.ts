import { createEmailDesign, readyEmails, type ReadyEmail } from "./automation-emails.ts";
import { sampleAutomations } from "./automation-demo-seed.ts";
import { emailTemplates, findStarter, startChoices, type StarterKey } from "./automation-starters.ts";
import { blankGraph, emailSteps, hoursBefore, type WorkflowGraph, type WorkflowTrigger } from "./automation-workflow.ts";
import { describeChanges, type Names } from "./automation-words.ts";
import type { NewsletterDesign } from "../content/model.ts";
import type {
  AutomationDetail, AutomationEmail, AutomationList, AutomationOption, AutomationReader, AutomationRow, AutomationVersion,
  DrainMode, EmailSource, OptionKind, SentEmail,
} from "./automations-api";

/** One automation as the browser keeps it. Nothing here is real, and nothing here sends an email. */
export type DemoAutomation = AutomationVersion & {
  id: string;
  name: string;
  state: AutomationRow["state"];
  revision: number;
  offReason: AutomationRow["offReason"];
  drainMode: DrainMode | null;
  drainsUntil: string | null;
  firstActivatedAt: string | null;
  live: AutomationVersion | null;
  /** What was live before the last change, for Undo. */
  previous: AutomationVersion | null;
  readers: AutomationReader[];
  finished: number;
  finishedThisMonth: number;
  sentThisMonth: number;
  sentLastMonth: number;
  openRate: number | null;
  results: Record<string, { got: number; opened: number | null; clicked: number | null }>;
  addedSegments: string[];
  /** Who was taken out cannot be added again. */
  takenOut?: string[];
  deleted?: boolean;
};
/** What the sample label lets you try out. */
export type DemoScenario = "normal" | "connection-lost" | "no-address";
export type DemoState = { scenario: DemoScenario; welcomeEmailOn: boolean; tags: AutomationOption[]; automations: DemoAutomation[] };

const key = (publicationId: string) => "mail-budget:automation-demo:" + publicationId;
export const newsletterOpenRate = 48.6;
const lastMonthOpenRate = 57;

export const segments: AutomationOption[] = [
  { id: "segment-instagram", name: "Joined from Instagram", count: 320 },
  { id: "segment-engaged", name: "Most engaged", count: 148 },
  { id: "segment-book-club", name: "Book club", count: 96 },
];
const forms: AutomationOption[] = [
  { id: "form-city-guide", name: "City guide sign up", count: 212 },
  { id: "form-reading-list", name: "Free reading list", count: 96 },
  { id: "form-contact", name: "Contact us", count: 14 },
];
const plans: AutomationOption[] = [{ id: "plan-monthly", name: "Monthly" }, { id: "plan-yearly", name: "Yearly" }];
const links = ["https://example.com/best-stories", "https://example.com/city-guide", "https://example.com/plans"]
  .map((url) => ({ id: url, name: url.replace("https://", "") }));
const deletedForm = { id: "form-deleted", name: "Free city guide" };

const photo = (name: string) => `/demo-content/articles/${name}.webp`;
export const sentEmails: SentEmail[] = [
  { id: "sent-scenic-route", subject: "The art of the scenic route", sentAt: "2026-12-18T09:00:00Z", openRate: 52, image: photo("quarry-landscape") },
  { id: "sent-thoughtful-spaces", subject: "What thoughtful spaces teach us", sentAt: "2026-12-11T09:00:00Z", openRate: 49, image: photo("gallery-interior") },
  { id: "sent-three-little-things", subject: "Three little things worth finding", sentAt: "2026-12-04T09:00:00Z", openRate: 47, image: photo("glass-tower") },
];

function seed(publicationName: string): DemoState {
  return {
    scenario: "normal",
    welcomeEmailOn: true,
    tags: ["Book club", "VIP", "Welcomed"].map((name, index) => ({ id: "tag-" + (index + 1), name })),
    automations: sampleAutomations((starter) => fromStarter(starter, publicationName)),
  };
}
export function read(publicationId: string): DemoState {
  const saved = localStorage.getItem(key(publicationId));
  return saved ? (JSON.parse(saved) as DemoState) : seed("Your publication");
}
const write = (publicationId: string, state: DemoState) => localStorage.setItem(key(publicationId), JSON.stringify(state));
/** Saves the first samples, which greet readers in the publication's own name. */
export function openSamples(publicationId: string, publicationName: string) {
  if (!localStorage.getItem(key(publicationId))) write(publicationId, seed(publicationName));
}
export const reset = (publicationId: string) => localStorage.removeItem(key(publicationId));
export const setScenario = (publicationId: string, scenario: DemoScenario) => write(publicationId, { ...read(publicationId), scenario });
export const clear = (publicationId: string) => write(publicationId, { ...read(publicationId), automations: [] });

const makeEmail = (stepId: string, email: ReadyEmail, publicationName: string): AutomationEmail =>
  fromDesign(stepId, createEmailDesign(email, publicationName));
function fromDesign(stepId: string, design: NewsletterDesign): AutomationEmail {
  const { subject = "", preheader = "" } = design.email.root.props ?? {};
  return { stepId, emailRevisionId: crypto.randomUUID(), subject, preheader, design };
}
/** Keeps the email's revision on its step, as the API does. */
const withEmail = (version: AutomationVersion, email: AutomationEmail): AutomationVersion => ({
  emails: { ...version.emails, [email.stepId]: email },
  graph: {
    ...version.graph,
    steps: version.graph.steps.map((step) =>
      step.type === "EMAIL" && step.id === email.stepId ? { ...step, emailRevisionId: email.emailRevisionId } : step),
  },
});
function fromStarter(starterKey: StarterKey, publicationName: string): AutomationVersion {
  const starter = findStarter(starterKey)!;
  return Object.entries(starter.emails).reduce<AutomationVersion>(
    (version, [stepId, email]) => withEmail(version, makeEmail(stepId, readyEmails[email], publicationName)),
    { graph: starter.graph, emails: {} },
  );
}

export const find = (state: DemoState, id: string) => {
  const automation = state.automations.find((item) => item.id === id && !item.deleted);
  if (!automation) throw new Error("Automation not found");
  return automation;
};
/** Changes one automation. An edit based on an older revision is refused, as the API does. */
export function change(publicationId: string, id: string, expectedRevision: number | null, edit: (automation: DemoAutomation, state: DemoState) => void) {
  const state = read(publicationId);
  const automation = find(state, id);
  if (expectedRevision !== null && automation.revision !== expectedRevision)
    throw new Error("This automation changed since you opened it. Your changes were not saved.");
  edit(automation, state);
  automation.revision++;
  write(publicationId, state);
  return detail(state, automation);
}

export const activeVersion = (automation: DemoAutomation) => (automation.state === "ON" && automation.live) || automation;
const row = (automation: DemoAutomation): AutomationRow => {
  const { graph } = activeVersion(automation);
  return {
    id: automation.id, name: automation.name, state: automation.state, revision: automation.revision,
    trigger: graph.trigger, emailCount: emailSteps(graph).length,
    hasUnpublishedChanges: !automation.live || describeChanges(automation.live, automation).length > 0,
    offReason: automation.offReason, drainMode: automation.drainMode,
    metrics: {
      inside: automation.readers.length,
      completed: automation.firstActivatedAt ? automation.finished : null,
      openRate: automation.openRate,
    },
    firstActivatedAt: automation.firstActivatedAt,
  };
};
function detail(state: DemoState, automation: DemoAutomation): AutomationDetail {
  const all: Names = Object.fromEntries([...segments, ...forms, ...plans, ...state.tags, deletedForm].map(({ id, name }) => [id, name]));
  return structuredClone({
    ...row(automation), graph: automation.graph, emails: automation.emails, live: automation.live,
    drainsUntil: automation.drainsUntil, names: all,
  });
}

export function list(publicationId: string): AutomationList {
  const automations = read(publicationId).automations.filter((item) => !item.deleted);
  const sum = (field: "sentThisMonth" | "sentLastMonth") => automations.reduce((total, item) => total + item[field], 0);
  const sent = sum("sentThisMonth");
  const measured = automations.filter((item) => item.openRate !== null && item.sentThisMonth);
  const opened = measured.length
    ? measured.reduce((total, item) => total + item.openRate! * item.sentThisMonth, 0) / measured.reduce((total, item) => total + item.sentThisMonth, 0)
    : null;
  return {
    items: automations.map(row),
    summary: {
      sent, sentChange: sent - sum("sentLastMonth"),
      opened: opened && Math.round(opened), openedChange: opened && Math.round(opened) - lastMonthOpenRate, newsletterOpened: newsletterOpenRate,
      insideNow: automations.reduce((total, item) => total + item.readers.length, 0),
    },
  };
}
export const options = (publicationId: string, kind: OptionKind): AutomationOption[] =>
  ({ forms, plans, segments, tracked_links: links, tags: read(publicationId).tags })[kind];
export function createTag(publicationId: string, name: string) {
  const state = read(publicationId);
  const existing = state.tags.find((tag) => tag.name.toLowerCase() === name.toLowerCase());
  if (existing) return existing;
  const tag = { id: "tag-" + crypto.randomUUID(), name };
  write(publicationId, { ...state, tags: [...state.tags, tag] });
  return tag;
}

export const draft = (id: string, name: string, version: AutomationVersion): DemoAutomation => ({
  ...version, id, name, state: "DRAFT", revision: 1, offReason: null, drainMode: null, drainsUntil: null, firstActivatedAt: null,
  live: null, previous: null, readers: [], finished: 0, finishedThisMonth: 0, sentThisMonth: 0, sentLastMonth: 0,
  openRate: null, results: {}, addedSegments: [],
});
function add(publicationId: string, name: string, version: AutomationVersion) {
  const state = read(publicationId);
  const automation = draft("automation-" + crypto.randomUUID(), name, version);
  write(publicationId, { ...state, automations: [automation, ...state.automations] });
  return detail(state, automation);
}
export function create(publicationId: string, publicationName: string, input: { starterKey: StarterKey } | { trigger: WorkflowTrigger }) {
  openSamples(publicationId, publicationName);
  return "starterKey" in input
    ? add(publicationId, findStarter(input.starterKey)!.name, fromStarter(input.starterKey, publicationName))
    : add(publicationId, "My automation", { graph: blankGraph(input.trigger), emails: {} });
}
export function copy(publicationId: string, id: string) {
  const { name, graph, emails } = find(read(publicationId), id);
  return add(publicationId, ("Copy of " + name).slice(0, 120), { graph, emails });
}
export function get(publicationId: string, id: string) {
  const state = read(publicationId);
  return detail(state, find(state, id));
}
export const rename = (publicationId: string, id: string, revision: number, name: string) =>
  change(publicationId, id, revision, (automation) => { automation.name = name; });
export const saveDraft = (publicationId: string, id: string, revision: number, graph: WorkflowGraph) =>
  change(publicationId, id, revision, (automation) => {
    automation.graph = graph;
    const used = new Set(emailSteps(graph).map((step) => step.id));
    automation.emails = Object.fromEntries(Object.entries(automation.emails).filter(([stepId]) => used.has(stepId)));
  });
export const saveEmail = (publicationId: string, id: string, stepId: string, revision: number, edit: { subject: string; preheader: string } | { design: NewsletterDesign }) =>
  change(publicationId, id, revision, (automation) => {
    const { design: before } = automation.emails[stepId];
    const design = "design" in edit
      ? edit.design
      : { ...before, email: { ...before.email, root: { ...before.email.root, props: { ...before.email.root.props, ...edit } } } } as NewsletterDesign;
    Object.assign(automation, withEmail(automation, fromDesign(stepId, design)));
  });
export const copyEmail = (publicationId: string, publicationName: string, id: string, stepId: string, revision: number, source: EmailSource) =>
  change(publicationId, id, revision, (automation) => {
    const sent = sentEmails.find((email) => email.id === source.id);
    const starter = startChoices.find((choice) => choice.type === source.id)?.first.email ?? emailTemplates.find((template) => template.id === source.id)?.email;
    if (!sent && !starter) throw new Error("This email is not here anymore. Pick another one.");
    const email: ReadyEmail = sent
      ? { subject: sent.subject, preheader: "A story worth your time", title: sent.subject, text: "This is a copy of an email you already sent. Change any part of it.", button: "Read the story", image: sent.image ?? undefined }
      : readyEmails[starter!];
    Object.assign(automation, withEmail(automation, makeEmail(stepId, email, publicationName)));
  });
export const restoreVersion = (publicationId: string, id: string, revision: number, version: AutomationVersion) =>
  change(publicationId, id, revision, (automation) => void Object.assign(automation, version));
export function setDeleted(publicationId: string, id: string, deleted: boolean) {
  const state = read(publicationId);
  write(publicationId, { ...state, automations: state.automations.map((item) => (item.id === id ? { ...item, deleted } : item)) });
}

/** The email after the ones a reader got, at the time its waits add up to. */
export function nextEmail(automation: DemoAutomation, received: number): AutomationReader["next"] {
  const { graph } = activeVersion(automation);
  const steps = emailSteps(graph);
  const step = steps[received];
  if (!step) return null;
  const hours = hoursBefore(graph, step.id) - (received ? hoursBefore(graph, steps[received - 1].id) : 0);
  return { stepId: step.id, at: new Date(Date.now() + hours * 3_600_000).toISOString() };
}
