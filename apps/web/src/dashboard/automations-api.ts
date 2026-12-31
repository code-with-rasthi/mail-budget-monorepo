/**
 * Everything the Automations screens ask for. With NEXT_PUBLIC_AUTOMATIONS=api the answers come from
 * the API (automation-live.ts), with "demo" from sample data in the browser. The comments name the
 * routes, all under /publications/:publicationId/automations. What says "Not connected yet" never
 * answers with sample data in the connected mode, and the screens switch it off there.
 */
import type { NewsletterDesign } from "@/content/model";
import type { Names } from "./automation-words";
import { emailTemplates, type StarterKey } from "./automation-starters";
import { readyEmails } from "./automation-emails";
import { automationsConnected } from "./automation-source";
import type { EmailWords, TriggerType, WorkflowGraph, WorkflowIssue, WorkflowTrigger } from "./automation-workflow";
import * as demo from "./automation-demo";
import * as runs from "./automation-demo-runs";
import * as live from "./automation-live";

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

const notReady = () => new Error("This is not ready yet.");
/** Sample data only. In the connected mode it fails, so that nothing seems to work when it did not. */
async function sample<T>(answer: () => T): Promise<T> {
  if (automationsConnected) throw notReady();
  return answer();
}

/** GET / */
export const listAutomations = async (publicationId: string): Promise<AutomationList> =>
  automationsConnected ? live.list(publicationId) : demo.list(publicationId);
/** GET /options?kind= */
export const listOptions = async (publicationId: string, kind: OptionKind): Promise<AutomationOption[]> =>
  automationsConnected ? live.options(publicationId, kind) : demo.options(publicationId, kind);
/** GET /options?kind=sent_emails */
export const listSentEmails = async (publicationId: string): Promise<SentEmail[]> =>
  automationsConnected ? live.sentEmails(publicationId) : demo.sentEmails;
/** GET /catalog: Publinn's own emails. */
export const listEmailTemplates = async (publicationId: string): Promise<EmailTemplate[]> =>
  automationsConnected
    ? (await live.catalog(publicationId)).emailStarters.map(({ key, name, description }) => ({ id: key, name, description, image: null }))
    : emailTemplates.map(({ id, name, description, email }) => ({ id, name, description, image: readyEmails[email].image ?? null }));
/** GET /catalog: why a goal or a start cannot be picked now. */
export const listUnavailable = async (publicationId: string): Promise<{ goals: Partial<Record<StarterKey, string>>; triggers: Partial<Record<TriggerType, string>> }> =>
  automationsConnected ? live.unavailable(publicationId) : { goals: {}, triggers: {} };
/** The API has no route for this. */
export const createTag = (publicationId: string, name: string): Promise<AutomationOption> => sample(() => demo.createTag(publicationId, name));

/** POST / with { name, starterKey }, then PUT /:id/draft for a different start. */
export const createAutomation = async (publicationId: string, publicationName: string, input: { starterKey: StarterKey } | { trigger: WorkflowTrigger }): Promise<{ id: string }> =>
  automationsConnected ? live.create(publicationId, input) : demo.create(publicationId, publicationName, input);
/** GET /:id, and GET /:id/emails/:stepId for each email. */
export const getAutomation = async (publicationId: string, id: string): Promise<AutomationDetail> =>
  automationsConnected ? live.get(publicationId, id) : demo.get(publicationId, id);
/** PATCH /:id */
export const renameAutomation = async (publicationId: string, automation: AutomationDetail, name: string) =>
  automationsConnected ? live.rename(publicationId, automation, name) : demo.rename(publicationId, automation.id, automation.revision, name);
/** PUT /:id/draft */
export const saveDraft = async (publicationId: string, automation: AutomationDetail, graph: WorkflowGraph) =>
  automationsConnected ? live.saveDraft(publicationId, automation, graph) : demo.saveDraft(publicationId, automation.id, automation.revision, graph);
/** PUT /:id/emails/:stepId, with the words or with the design. */
export const saveEmail = async (publicationId: string, automation: AutomationDetail, stepId: string, change: EmailWords | { design: NewsletterDesign }) =>
  automationsConnected ? live.saveEmail(publicationId, automation, stepId, change)
    : demo.saveEmail(publicationId, automation.id, stepId, automation.revision, change);
/** POST /:id/emails/:stepId/copy. `notify` gets what differs from the original. */
export const copyEmail = async (publicationId: string, publicationName: string, automation: AutomationDetail, stepId: string, source: EmailSource, notify?: (message: string) => void) =>
  automationsConnected ? live.copyEmail(publicationId, publicationName, automation, stepId, source, notify)
    : demo.copyEmail(publicationId, publicationName, automation.id, stepId, automation.revision, source);
/** PUT /:id/draft with an earlier graph. Its emails come back by their revision ids. */
export const restoreVersion = async (publicationId: string, automation: AutomationDetail, version: AutomationVersion) =>
  automationsConnected ? live.restoreVersion(publicationId, automation, version)
    : demo.restoreVersion(publicationId, automation.id, automation.revision, version);
/** POST /:id/copy */
export const copyAutomation = async (publicationId: string, row: Pick<AutomationRow, "id" | "revision">): Promise<{ id: string }> =>
  automationsConnected ? live.copy(publicationId, row) : demo.copy(publicationId, row.id);

/** Not connected yet: POST /:id/preflight */
export const preflight = (publicationId: string, id: string): Promise<Preflight> => sample(() => runs.preflight(publicationId, id));
/** Not connected yet: POST /:id/activate */
export const activate = (publicationId: string, id: string, input: ActivateInput) => sample(() => runs.activate(publicationId, id, input));
/** Not connected yet: POST /:id/tests */
export const sendTest = (publicationId: string, id: string, input: { to: string[]; timing: "NOW" | "REAL_WAITS" }) =>
  sample(() => runs.sendTest(publicationId, id, input));
/** Not connected yet: POST /:id/preflight with the intent PUBLISH_CHANGES, then POST /:id/changes */
export const publishChanges = (publicationId: string, id: string, expectedRevision: number, readers: "EVERYONE" | "NEW_READERS") =>
  sample(() => runs.publishChanges(publicationId, id, expectedRevision, readers));
/** Not connected yet: POST /:id/undo */
export const undoPublish = (publicationId: string, id: string) => sample(() => runs.undoPublish(publicationId, id));
/** Not connected yet: POST /:id/turn-off */
export const turnOff = (publicationId: string, id: string, readers: DrainMode) => sample(() => runs.turnOff(publicationId, id, readers));
/** Not connected yet: DELETE /:id, with a way back for 30 seconds. */
export const deleteAutomation = (publicationId: string, id: string) => sample(() => demo.setDeleted(publicationId, id, true));
/** Not connected yet: POST /:id/undo */
export const restoreAutomation = (publicationId: string, id: string) => sample(() => demo.setDeleted(publicationId, id, false));

/** Not connected yet: GET /:id/results */
export const getResults = (publicationId: string, id: string): Promise<AutomationResults | null> => sample(() => runs.results(publicationId, id));
/** Not connected yet: GET /:id/readers */
export const listReaders = (publicationId: string, id: string): Promise<AutomationReader[]> => sample(() => runs.readers(publicationId, id));
/** Not connected yet: POST /:id/readers/:enrollmentId/send-next. Null when it was the last one. */
export const sendNextNow = (publicationId: string, id: string, readerId: string) => sample(() => runs.sendNextNow(publicationId, id, readerId));
/** Not connected yet: DELETE /:id/readers/:enrollmentId */
export const takeOutReader = (publicationId: string, id: string, readerId: string) => sample(() => runs.takeOutReader(publicationId, id, readerId));
/** Not connected yet: GET /subscribers?q= */
export const searchReaders = (publicationId: string, query: string): Promise<ReaderChoice[]> => sample(() => runs.searchReaders(publicationId, query));
/** Not connected yet: POST /:id/readers/preview. How many would start, and how many already got these emails. */
export const previewAddReaders = (publicationId: string, id: string, choice: AddReaders) => sample(() => runs.previewAddReaders(publicationId, id, choice));
/** Not connected yet: POST /:id/readers */
export const addReaders = (publicationId: string, id: string, choice: AddReaders) => sample(() => runs.addReaders(publicationId, id, choice));
