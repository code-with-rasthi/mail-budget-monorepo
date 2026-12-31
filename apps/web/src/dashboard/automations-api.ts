/**
 * Everything the Automations screens ask for. For now each function answers with sample data from
 * the browser. To connect the API, replace the bodies here with calls to the route in each comment
 * (all under /publications/:publicationId/automations) and leave the screens as they are.
 * "No route yet" marks what the API still needs.
 */
import type { NewsletterDesign } from "@/content/model";
import type { Names } from "./automation-words";
import type { StarterKey } from "./automation-starters";
import type { WorkflowGraph, WorkflowTrigger } from "./automation-workflow";
import * as demo from "./automation-demo";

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
  metrics: { inside: number; completed: number | null; openRate: number | null };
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
  summary: { sent: number; sentChange: number; opened: number | null; openedChange: number | null; newsletterOpened: number; insideNow: number };
};
export type OptionKind = "forms" | "plans" | "tags" | "segments" | "tracked_links";
/** `count` is what helps to choose: the readers in a segment, or this month's answers to a form. */
export type AutomationOption = { id: string; name: string; count?: number };
export type SentEmail = { id: string; subject: string; sentAt: string; openRate: number | null; image: string };
export type EmailSource = { type: "SENT_EMAIL"; id: string } | { type: "TEMPLATE"; id: string } | { type: "STARTER"; id: string };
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

/** POST /:id/copy */
export const copyAutomation = async (publicationId: string, id: string) => demo.copy(publicationId, id);
/** No route yet, with a way back for 30 seconds. */
export const deleteAutomation = async (publicationId: string, id: string) => demo.setDeleted(publicationId, id, true);
/** No route yet. */
export const restoreAutomation = async (publicationId: string, id: string) => demo.setDeleted(publicationId, id, false);
