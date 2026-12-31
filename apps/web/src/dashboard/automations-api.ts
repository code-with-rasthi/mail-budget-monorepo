/**
 * Everything the Automations screens ask for. For now each function answers with sample data from
 * the browser. To connect the API, replace the bodies here with calls to the route in each comment
 * (all under /publications/:publicationId/automations) and leave the screens as they are.
 * "No route yet" marks what the API still needs.
 */
import type { NewsletterDesign } from "@/content/model";
import type { Names } from "./automation-words";
import type { StarterKey } from "./automation-starters";
import type { WorkflowGraph, WorkflowIssue, WorkflowTrigger } from "./automation-workflow";
import * as demo from "./automation-demo";
import * as runs from "./automation-demo-runs";

export type AutomationState = "DRAFT" | "ON" | "OFF";
/** What happens to the readers inside when it is turned off. */
export type DrainMode = "FINISH" | "STOP";
export type AutomationEmail = {
  stepId: string;
  emailRevisionId: string;
  subject: string;
  preheader: string;
  design: NewsletterDesign;
};
export type AutomationVersion = { graph: WorkflowGraph; emails: Record<string, AutomationEmail> };
export type AutomationRow = {
  id: string;
  name: string;
  state: AutomationState;
  revision: number;
  trigger: WorkflowTrigger;
  emailCount: number;
  hasUnpublishedChanges: boolean;
  /** Why Publinn turned it off by itself. */
  offReason: "form_deleted" | null;
  drainMode: DrainMode | null;
  /** Null until there is something to measure. */
  metrics: { inside: number | null; completed: number | null; openRate: number | null };
  firstActivatedAt: string | null;
};
export type AutomationDetail = AutomationRow & AutomationVersion & {
  /** What readers get now. Null until it is turned on. */
  live: AutomationVersion | null;
  /** The last day the readers inside still get an email after it was turned off. */
  drainsUntil: string | null;
  /** Names of the forms, segments, plans and tags it uses, by id. */
  names: Names;
};
export type AutomationList = {
  items: AutomationRow[];
  summary: { sent: number; sentChange: number; opened: number | null; openedChange: number | null; newsletterOpened: number | null; insideNow: number };
};
export type OptionKind = "forms" | "plans" | "tags" | "segments" | "tracked_links";
/** `count` is what helps to choose: the readers in a segment, or this month's answers to a form. */
export type AutomationOption = {
  id: string;
  name: string;
  count?: number;
  /** A form that is not live, or that is part of signing up. */
  unusable?: boolean;
  /** Of a form: which field has the email address, and which checkbox means yes. */
  emailFields?: { id: string; label: string }[];
  checkboxFields?: { id: string; label: string }[];
};
export type SentEmail = { id: string; subject: string; sentAt: string; openRate: number | null; image: string | null };
export type EmailTemplate = { id: string; name: string; description: string; image: string | null };
/** A paid post is sent as the whole post and as its opening, so a copy needs a choice. */
export type EmailVariant = "FULL" | "OPENING";
export type EmailSource = { type: "SENT_EMAIL"; id: string; variant?: EmailVariant } | { type: "TEMPLATE"; id: string } | { type: "STARTER"; id: string };
export type Preflight = {
  issues: WorkflowIssue[];
  emails: number;
  links: number;
  affectedReaders: { future: number; last30Days: number };
  welcomeEmailOn: boolean;
  /** Names of other automations that start for the same new readers. */
  otherSignupAutomations: string[];
  confirmationId: string;
};
export type ActivateInput = {
  expectedRevision: number;
  confirmationId: string;
  audience: "FUTURE" | "INCLUDE_LAST_30_DAYS";
  welcomePolicy: "REPLACE" | "BOTH" | null;
};
export type AutomationResults = {
  since: string;
  finished: number;
  finishedThisMonth: number;
  openRate: number | null;
  newsletterOpenRate: number;
  inside: number;
  emails: { stepId: string; got: number; opened: number | null; clicked: number | null }[];
};
export type AutomationReader = {
  id: string;
  name: string;
  email: string;
  signedUpAt: string;
  /** How many of the emails they got and opened. */
  received: number;
  opened: number;
  next: { stepId: string; at: string } | null;
};
export type ReaderChoice = Pick<AutomationReader, "id" | "name" | "email">;
export type AddReaders = { segmentId: string } | { readerId: string };

/** GET / */
export const listAutomations = async (publicationId: string): Promise<AutomationList> => demo.list(publicationId);
/** GET /options?kind= */
export const listOptions = async (publicationId: string, kind: OptionKind): Promise<AutomationOption[]> => demo.options(publicationId, kind);
/** GET /options?kind=sent_emails */
export const listSentEmails = async (): Promise<SentEmail[]> => demo.sentEmails;
/** No route yet: a check needs a tag that exists. */
export const createTag = async (publicationId: string, name: string): Promise<AutomationOption> => demo.createTag(publicationId, name);

/** POST / with { name, starterKey }, then PUT /:id/draft for a different start. */
export const createAutomation = async (publicationId: string, publicationName: string, input: { starterKey: StarterKey } | { trigger: WorkflowTrigger }) =>
  demo.create(publicationId, publicationName, input);
/** GET /:id */
export const getAutomation = async (publicationId: string, id: string): Promise<AutomationDetail> => demo.get(publicationId, id);
/** PATCH /:id */
export const renameAutomation = async (publicationId: string, id: string, expectedRevision: number, name: string) =>
  demo.rename(publicationId, id, expectedRevision, name);
/** PUT /:id/draft */
export const saveDraft = async (publicationId: string, id: string, expectedRevision: number, graph: WorkflowGraph) =>
  demo.saveDraft(publicationId, id, expectedRevision, graph);
/** PUT /:id/emails/:stepId, with the words or with the design. */
export const saveEmail = async (publicationId: string, id: string, stepId: string, expectedRevision: number, change: { subject: string; preheader: string } | { design: NewsletterDesign }) =>
  demo.saveEmail(publicationId, id, stepId, expectedRevision, change);
/** POST /:id/emails/:stepId/copy */
export const copyEmail = async (publicationId: string, publicationName: string, id: string, stepId: string, expectedRevision: number, source: EmailSource) =>
  demo.copyEmail(publicationId, publicationName, id, stepId, expectedRevision, source);
/** PUT /:id/draft with an earlier graph. Its emails come back by their revision ids. */
export const restoreVersion = async (publicationId: string, id: string, expectedRevision: number, version: AutomationVersion) =>
  demo.restoreVersion(publicationId, id, expectedRevision, version);

/** POST /:id/preflight */
export const preflight = async (publicationId: string, id: string): Promise<Preflight> => runs.preflight(publicationId, id);
/** POST /:id/activate */
export const activate = async (publicationId: string, id: string, input: ActivateInput) => runs.activate(publicationId, id, input);
/** No route yet: sends the emails to the team's own addresses. */
export const sendTest = async (publicationId: string, id: string, input: { to: string[]; timing: "NOW" | "REAL_WAITS" }) =>
  runs.sendTest(publicationId, id, input);
/** No route yet. The API plans POST /:id/preflight with the intent PUBLISH_CHANGES. */
export const publishChanges = async (publicationId: string, id: string, expectedRevision: number, readers: "EVERYONE" | "NEW_READERS") =>
  runs.publishChanges(publicationId, id, expectedRevision, readers);
/** No route yet. */
export const undoPublish = async (publicationId: string, id: string) => runs.undoPublish(publicationId, id);
/** No route yet. */
export const turnOff = async (publicationId: string, id: string, readers: DrainMode) => runs.turnOff(publicationId, id, readers);

/** POST /:id/copy */
export const copyAutomation = async (publicationId: string, id: string) => demo.copy(publicationId, id);
/** No route yet, with a way back for 30 seconds. */
export const deleteAutomation = async (publicationId: string, id: string) => demo.setDeleted(publicationId, id, true);
/** No route yet. */
export const restoreAutomation = async (publicationId: string, id: string) => demo.setDeleted(publicationId, id, false);

/** No route yet. */
export const getResults = async (publicationId: string, id: string): Promise<AutomationResults | null> => runs.results(publicationId, id);
/** No route yet. */
export const listReaders = async (publicationId: string, id: string): Promise<AutomationReader[]> => runs.readers(publicationId, id);
/** No route yet. Sends the next email now. Null when it was the last one. */
export const sendNextNow = async (publicationId: string, id: string, readerId: string) => runs.sendNextNow(publicationId, id, readerId);
/** No route yet. */
export const takeOutReader = async (publicationId: string, id: string, readerId: string) => runs.takeOutReader(publicationId, id, readerId);
/** GET /subscribers?q= */
export const searchReaders = async (publicationId: string, query: string): Promise<ReaderChoice[]> => runs.searchReaders(publicationId, query);
/** No route yet. How many would start, and how many already got these emails. */
export const previewAddReaders = async (publicationId: string, id: string, choice: AddReaders) => runs.previewAddReaders(publicationId, id, choice);
/** No route yet. */
export const addReaders = async (publicationId: string, id: string, choice: AddReaders) => runs.addReaders(publicationId, id, choice);
