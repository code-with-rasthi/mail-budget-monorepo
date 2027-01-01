/**
 * Everything the Automations screens ask for. With NEXT_PUBLIC_AUTOMATIONS=api the answers come from
 * the API (automation-live.ts), with "demo" from sample data in the browser. The comments name the
 * routes, all under /publications/:publicationId/automations. What is only for the samples fails in
 * the connected mode, and the screens do not show it there.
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
  offReason: "form_deleted" | "form_changed" | null;
  drainMode: DrainMode | null;
  /** Null until there is something to measure. */
  metrics: { inside: number | null; completed: number | null; openRate: number | null };
  firstActivatedAt: string | null;
  needsAttention?: boolean;
};
export type AutomationDetail = AutomationRow & AutomationVersion & {
  /** What readers get now. Null until it is turned on. */
  live: AutomationVersion | null;
  /** The last day the readers inside still get an email after it was turned off. */
  drainsUntil: string | null;
  /** Names of the forms, segments, plans and tags it uses, by id. */
  names: Names;
  /** How many readers were inside when it was turned off, only on that answer. */
  wasInside?: number;
  /** Right after turning it off or publishing a change: the only way to undo that, for 30 seconds. */
  undo?: UndoToken;
  /** Right after turning it on: earlier readers are still being added. */
  adding?: string;
  /** What stops readers, or why it turned itself off. */
  attention?: AttentionItem[];
  /** Only the form has to be chosen again. Not when there are other changes too. */
  canRepairForm?: boolean;
};
export type AttentionItem = {
  /** FAILURE is about readers who stopped in the last 30 days. */
  kind: "OFF" | "HOLD" | "FAILURE";
  code: string;
  count: number | null;
  summary: string;
  action: string;
};
export type UndoToken = { token: string; revision: number };
/** How far adding readers is. */
export type Operation = { done: boolean; failed: boolean; processed: number; total: number; /** Who really came in. */ added: number };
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
  warnings: WorkflowIssue[];
  /** Why nothing can be turned on now, whatever is in the automation. */
  blocked: string | null;
  emails: number;
  /** Links that were opened and work, and links that nobody opened. */
  links: number;
  uncheckedLinks: number;
  /** `future` is a month. Null when it is not known. `notWelcomed` leaves out who got the older welcome email. */
  affectedReaders: { future: number | null; last30Days: number | null; notWelcomed: number | null };
  welcomeEmailOn: boolean;
  /** Older welcome emails that are still waiting to go out. */
  welcomeEmailsWaiting: number;
  /** Names of other automations that start for the same new readers. */
  otherSignupAutomations: string[];
  /** Null as long as something has to be fixed. */
  confirmationId: string | null;
  /** Of a change: how many readers inside can still get it. Null when it is only for new readers. */
  insideCanGet: number | null;
};
export type ActivateInput = {
  expectedRevision: number;
  confirmationId: string;
  audience: "FUTURE" | "INCLUDE_LAST_30_DAYS";
  welcomePolicy: "REPLACE" | "BOTH" | null;
};
/** The form, its email field and its checkbox. */
export type FormChoice = { formId: string; emailFieldId: string; consentFieldId: string };
export type PublishInput = Pick<ActivateInput, "expectedRevision" | "confirmationId" | "welcomePolicy"> & { readers: "EVERYONE" | "NEW_READERS" };
export type TestInput = { to: string[]; timing: "NOW" | "REAL_WAITS" };
export type TestMessage = {
  stepId: string;
  subject: string;
  to: string;
  at: string;
  /** With UNKNOWN nobody can tell whether it arrived, so it is not sent again. */
  state: "WAITING" | "SENT" | "UNKNOWN" | "NOT_SENT";
  /** It waits for its time. */
  later: boolean;
  reason: string | null;
  /** Something in the email itself is wrong. */
  canFix: boolean;
};
export type TestRun = { finished: boolean; startedAt: string; sent: number; messages: TestMessage[] };
export type AutomationResults = {
  since: string;
  finished: number;
  finishedThisMonth: number;
  /** With a check, a reader can finish without every email. */
  hasPaths: boolean;
  openRate: number | null;
  newsletterOpenRate: number | null;
  inside: number;
  emails: EmailResult[];
  /** The email that is opened the least, when there is something to compare it with. */
  least: EmailResult | null;
};
export type EmailResult = {
  stepId: string;
  /** "Email 2" */
  name: string;
  subject: string;
  /** It is not in the steps any more. */
  removed: boolean;
  sent: number;
  got: number;
  opened: number | null;
  clicked: number | null;
  /** Why there is no number. */
  whyNotOpened?: string;
  whyNotClicked?: string;
};
export type AutomationReader = {
  id: string;
  name: string;
  email: string;
  signedUpAt: string;
  /** How many of the emails they got and opened. */
  received: number;
  opened: number;
  /** `at` is null when it goes out now. The subject is the one this reader gets. */
  next: { stepId: string; at: string | null; subject?: string } | null;
  /** Goes up by itself when they move on. The samples have none of the ones below. */
  revision?: number;
  timeZone?: string;
  /** What they wait for, when it is not just the time of the next email. */
  waiting?: string;
  hold?: { summary: string; action: string };
  canSendNext?: boolean;
};
export type ReaderList = { items: AutomationReader[]; more: boolean };
export type ReaderChoice = Pick<AutomationReader, "id" | "name" | "email">;
export type AddReaders = { segmentId: string } | { readerId: string };
export type AddPreview = {
  count: number;
  skipped: { reason: string; count: number }[];
  warnings: WorkflowIssue[];
  /** What to add them with. Null when nobody can start, and in the samples. */
  selection: { id: string; revision: number } | null;
};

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

/** POST /:id/preflight, and GET /catalog for the switches of the server. */
export const preflight = async (publicationId: string, automation: Pick<AutomationDetail, "id" | "revision">): Promise<Preflight> =>
  automationsConnected ? live.preflight(publicationId, automation) : runs.preflight(publicationId, automation.id);
/** POST /:id/activate */
export const activate = async (publicationId: string, automation: AutomationDetail, input: ActivateInput): Promise<AutomationDetail> =>
  automationsConnected ? live.activate(publicationId, automation, input) : runs.activate(publicationId, automation.id, input);
/** GET /:id/operations/:operationId */
export const getOperation = async (publicationId: string, id: string, operationId: string): Promise<Operation> =>
  automationsConnected ? live.operation(publicationId, id, operationId) : { done: true, failed: false, processed: 0, total: 0, added: 0 };
/** POST /:id/tests. Real emails go out. Answers with the id to follow it with. */
export const startTest = async (publicationId: string, automation: AutomationDetail, input: TestInput): Promise<string> => {
  if (!automationsConnected) throw notReady();
  return live.startTest(publicationId, automation, input);
};
/** GET /:id/tests/:testRunId, only for the person who started it. */
export const getTest = async (publicationId: string, id: string, testId: string): Promise<TestRun> => {
  if (!automationsConnected) throw notReady();
  return live.test(publicationId, id, testId);
};
/** The samples only count what would go out. */
export const sendSampleTest = (publicationId: string, id: string, input: TestInput) =>
  sample(() => runs.sendTest(publicationId, id, input));
/** POST /:id/preflight with the intent PUBLISH_CHANGES. */
export const checkChanges = async (publicationId: string, automation: AutomationDetail): Promise<Preflight> => {
  if (!automationsConnected) throw notReady();
  return live.preflight(publicationId, automation, "PUBLISH_CHANGES");
};
/** POST /:id/changes. The answer has the token to undo it. */
export const publishChanges = async (publicationId: string, automation: AutomationDetail, input: PublishInput): Promise<AutomationDetail> => {
  if (!automationsConnected) throw notReady();
  return live.publishChanges(publicationId, automation, input);
};
/** The samples publish without a check. */
export const publishSample = (publicationId: string, id: string, expectedRevision: number, readers: "EVERYONE" | "NEW_READERS") =>
  sample(() => runs.publishChanges(publicationId, id, expectedRevision, readers));
export const undoSamplePublish = (publicationId: string, id: string) => sample(() => runs.undoPublish(publicationId, id));
/** POST /:id/repair-form. It is on again with the answer, and nothing can undo it. */
export const repairForm = async (publicationId: string, automation: AutomationDetail, form: FormChoice): Promise<AutomationDetail> => {
  if (!automationsConnected) throw notReady();
  return live.repairForm(publicationId, automation, form);
};
/** POST /:id/turn-off */
export const turnOff = async (publicationId: string, automation: AutomationDetail, readers: DrainMode): Promise<AutomationDetail> =>
  automationsConnected ? live.turnOff(publicationId, automation, readers) : runs.turnOff(publicationId, automation.id, readers);
/** DELETE /:id. The answer is the only way back. The samples come back with restoreSample. */
export const deleteAutomation = async (publicationId: string, row: Pick<AutomationRow, "id" | "revision">): Promise<UndoToken | null> => {
  if (automationsConnected) return live.remove(publicationId, row);
  demo.setDeleted(publicationId, row.id, true);
  return null;
};
export const restoreSample = (publicationId: string, id: string) => sample(() => demo.setDeleted(publicationId, id, false));
/** POST /:id/undo, for 30 seconds after turning off, deleting or publishing. Answers with what came back and what did not. */
export const undoChange = async (publicationId: string, id: string, token: UndoToken): Promise<string> => {
  if (!automationsConnected) throw notReady();
  return live.undo(publicationId, id, token);
};
/** The same for the automation that is open. `told` gets the words. */
export const undoOpenChange = async (publicationId: string, automation: AutomationDetail, token: UndoToken, told: (words: string) => void): Promise<AutomationDetail> => {
  if (!automationsConnected) throw notReady();
  return live.undoOpen(publicationId, automation, token, told);
};

/** GET /:id/results. Null until the first reader came in. */
export const getResults = async (publicationId: string, id: string): Promise<AutomationResults | null> =>
  automationsConnected ? live.results(publicationId, id) : runs.results(publicationId, id);
/** GET /:id/readers?search=&cursor=, a hundred for each page that is asked for. */
export const listReaders = async (publicationId: string, id: string, search: string, pages: number): Promise<ReaderList> =>
  automationsConnected ? live.readers(publicationId, id, search, pages) : runs.readersPage(publicationId, id, search, pages);
/** POST /:id/readers/:enrollmentId/send-next. Answers with the name of the email. */
export const sendNextNow = async (publicationId: string, id: string, reader: AutomationReader): Promise<string> =>
  automationsConnected ? live.sendNext(publicationId, id, reader) : runs.sendNextNow(publicationId, id, reader.id);
/** DELETE /:id/readers/:enrollmentId. True when one more email was already on its way. */
export const takeOutReader = async (publicationId: string, id: string, reader: AutomationReader): Promise<boolean> =>
  automationsConnected ? live.takeOut(publicationId, id, reader) : runs.takeOutReader(publicationId, id, reader.id);
/** GET /publications/:publicationId/subscribers?q= */
export const searchReaders = async (publicationId: string, query: string): Promise<ReaderChoice[]> =>
  automationsConnected ? live.searchReaders(publicationId, query) : runs.searchReaders(publicationId, query);
/** POST /:id/readers/preview. Who would start, and who is skipped and why. */
export const previewAddReaders = async (publicationId: string, id: string, choice: AddReaders): Promise<AddPreview> =>
  automationsConnected ? live.previewAdd(publicationId, id, choice) : runs.previewAddReaders(publicationId, id, choice);
/** POST /:id/readers. They come in one after another: getOperation follows it. */
export const addReaders = async (publicationId: string, id: string, selection: NonNullable<AddPreview["selection"]>): Promise<string> => {
  if (!automationsConnected) throw notReady();
  return live.addReaders(publicationId, id, selection);
};
/** In the samples they are in at once. */
export const addSampleReaders = (publicationId: string, id: string, choice: AddReaders) => sample(() => runs.addReaders(publicationId, id, choice));
