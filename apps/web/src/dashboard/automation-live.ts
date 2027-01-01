/** The automation API, in the shapes the screens use. automations-api.ts picks this or the sample data. */
import { api, ApiError } from "../lib/api.ts";
import type { NewsletterDesign } from "../content/model.ts";
import { createEmailDesign, readyEmails } from "./automation-emails.ts";
import { listSubscribers } from "./subscribers-api.ts";
import {
  toAddPreview, toApiGraph, toDetail, toEmail, toList, toOperation, toOption, toPreflight, toReader, toResults, toSentEmail, toTest, toUnavailable, undoWords, usedOptions, whyPaused, withNewestEmails, withSavedEmail,
  type ApiAddPreview, type ApiAutomation, type ApiAutomationList, type ApiAutomationRow, type ApiCatalog, type ApiCopiedEmail, type ApiEmail,
  type ApiOperation, type ApiOptions, type ApiPreflight, type ApiReader, type ApiResults, type ApiSentEmail, type ApiTest, type ApiUndo, type Page,
} from "./automation-mapping.ts";
import { command } from "./automation-requests.ts";
import { findStarter, startChoices, type StarterKey } from "./automation-starters.ts";
import { blankGraph, emailSteps, type EmailWords, type WorkflowGraph, type WorkflowIssue, type WorkflowTrigger } from "./automation-workflow.ts";
import type { Names } from "./automation-words.ts";
import type {
  ActivateInput, AddPreview, AddReaders, AutomationDetail, AutomationEmail, AutomationOption, AutomationReader, AutomationRow, AutomationVersion, DrainMode, EmailSource, FormChoice, OptionKind, PublishInput, TestInput, UndoToken,
} from "./automations-api";

const base = (publicationId: string) => `/publications/${encodeURIComponent(publicationId)}/automations`;
const one = (publicationId: string, id: string) => `${base(publicationId)}/${encodeURIComponent(id)}`;
const emailPath = (publicationId: string, id: string, stepId: string) => `${one(publicationId, id)}/emails/${encodeURIComponent(stepId)}`;

/** Every page of a list, up to `most` pages. */
async function pages<T, P extends Page<T>>(path: string, most = 20): Promise<{ first: P; items: T[]; more: boolean }> {
  const load = (cursor?: string) => api<P>(path + (path.includes("?") ? "&" : "?") + "limit=100" + (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""));
  const first = await load();
  const items = [...first.items];
  let cursor = first.nextCursor;
  for (let page = 1; cursor && page < most; page++) {
    const next = await load(cursor);
    items.push(...next.items);
    cursor = next.nextCursor;
  }
  return { first, items, more: !!cursor };
}

export async function list(publicationId: string) {
  const { first, items } = await pages<ApiAutomationRow, ApiAutomationList>(base(publicationId));
  return toList(items, first.summary);
}
export const options = async <K extends OptionKind>(publicationId: string, kind: K): Promise<AutomationOption[]> =>
  (await pages<ApiOptions[K], Page<ApiOptions[K]>>(`${base(publicationId)}/options?kind=${kind}`)).items.map(toOption[kind]);
/** The newest hundred. */
export const sentEmails = async (publicationId: string) =>
  (await pages<ApiSentEmail, Page<ApiSentEmail>>(base(publicationId) + "/options?kind=sent_emails", 1)).items.map(toSentEmail);
export const catalog = (publicationId: string) => api<ApiCatalog>(base(publicationId) + "/catalog");
export const unavailable = async (publicationId: string) => toUnavailable(await catalog(publicationId));

type Known = { emails?: Record<string, AutomationEmail>; names?: Names };
/** After a change is saved, an email that cannot be loaded must not make it look unsaved. The next answer asks for it again. */
const later = () => null;
/** Adds the designs and names to an answer, and only asks for the ones that are not known yet. */
async function complete(publicationId: string, answer: ApiAutomation, known?: Known): Promise<AutomationDetail> {
  const emails = await Promise.all(emailSteps(answer.graph).map(async ({ id, emailRevisionId }) => {
    const saved = known?.emails?.[id];
    if (!emailRevisionId || saved?.emailRevisionId === emailRevisionId) return emailRevisionId ? saved! : null;
    const loading = api<ApiEmail>(emailPath(publicationId, answer.id, id)).then(toEmail);
    return known ? loading.catch(later) : loading;
  }));
  const names: Names = { ...known?.names };
  const { lastForm } = answer;
  if (lastForm?.name) names[lastForm.id] = lastForm.name;
  const missing = new Set(usedOptions(answer.graph).filter(({ id }) => !names[id]).map(({ kind }) => kind));
  // A member may not see the plans. Then the steps say "a paid plan", without its name.
  await Promise.all([...missing].map((kind) => options(publicationId, kind).then(
    (items) => { for (const { id, name } of items) names[id] = name; },
    () => {},
  )));
  return toDetail(answer, Object.fromEntries(emails.flatMap((email) => (email ? [[email.stepId, email]] : []))), names);
}

export const get = async (publicationId: string, id: string) => complete(publicationId, await api<ApiAutomation>(one(publicationId, id)));

export async function create(publicationId: string, input: { starterKey: StarterKey } | { trigger: WorkflowTrigger }): Promise<{ id: string }> {
  if ("starterKey" in input)
    return command<ApiAutomation>(base(publicationId), { name: findStarter(input.starterKey)!.name, starterKey: input.starterKey });
  const made = await command<ApiAutomation>(base(publicationId), { name: "My automation" });
  if (input.trigger.type !== "SIGNUP")
    await putDraft(publicationId, made, blankGraph(input.trigger)).catch(() => {
      throw new Error("“My automation” was made, but not what starts it. Open it in your list and choose its start there.");
    });
  return made;
}
export const copy = (publicationId: string, { id, revision }: Pick<AutomationRow, "id" | "revision">) =>
  command<{ id: string }>(one(publicationId, id) + "/copy", { expectedRevision: revision });
export const rename = async (publicationId: string, automation: AutomationDetail, name: string) =>
  complete(publicationId, await api<ApiAutomation>(one(publicationId, automation.id), { method: "PATCH", body: { expectedRevision: automation.revision, name } }), automation);

const putDraft = (publicationId: string, { id, revision }: { id: string; revision: number }, graph: WorkflowGraph) =>
  api<ApiAutomation>(one(publicationId, id) + "/draft", { method: "PUT", body: { expectedRevision: revision, graph: toApiGraph(graph) } });
export const saveDraft = async (publicationId: string, automation: AutomationDetail, graph: WorkflowGraph, emails = automation.emails) =>
  complete(publicationId, await putDraft(publicationId, automation, graph), { emails, names: automation.names });
export const restoreVersion = (publicationId: string, automation: AutomationDetail, { graph, emails }: AutomationVersion) =>
  saveDraft(publicationId, automation, withNewestEmails(graph, automation), { ...emails, ...automation.emails });

export async function saveEmail(publicationId: string, automation: AutomationDetail, stepId: string, change: EmailWords | { design: NewsletterDesign }) {
  const saved = await api<ApiEmail>(emailPath(publicationId, automation.id, stepId), {
    method: "PUT", body: { expectedRevision: automation.revision, ...change },
  });
  return withSavedEmail(automation, toEmail(saved)!, saved.revision);
}
export async function copyEmail(
  publicationId: string, publicationName: string, automation: AutomationDetail, stepId: string, source: EmailSource, notify?: (message: string) => void,
) {
  const start = source.type === "STARTER" && startChoices.find((choice) => choice.type === source.id);
  if (start) {
    // The API has no ready-made email for each start. This one has no photo, and its button still
    // needs a link: the API asks for that before it can be turned on.
    const design = createEmailDesign({ ...readyEmails[start.first.email], image: undefined }, publicationName, "");
    return saveEmail(publicationId, automation, stepId, { design });
  }
  const saved = await command<ApiCopiedEmail>(emailPath(publicationId, automation.id, stepId) + "/copy", { expectedRevision: automation.revision, source });
  for (const { message } of saved.notices) notify?.(message);
  return withSavedEmail(automation, toEmail(saved)!, saved.revision);
}

type Saved = Pick<AutomationDetail, "id" | "revision">;
export async function preflight(publicationId: string, { id, revision }: Saved, intent: "ACTIVATE" | "PUBLISH_CHANGES" = "ACTIVATE") {
  const [check, all] = await Promise.all([
    api<ApiPreflight>(one(publicationId, id) + "/preflight", { method: "POST", body: { expectedRevision: revision, intent } }),
    catalog(publicationId),
  ]);
  return toPreflight(check, whyPaused(all));
}
async function notPaused(publicationId: string) {
  const paused = whyPaused(await catalog(publicationId));
  if (paused) throw new Error(paused);
}
export async function activate(publicationId: string, automation: AutomationDetail, { expectedRevision, confirmationId, audience, welcomePolicy }: ActivateInput) {
  // Asked again, because the check can be minutes old.
  await notPaused(publicationId);
  const answer = await command<ApiAutomation & { batchId: string | null }>(one(publicationId, automation.id) + "/activate", {
    expectedRevision, confirmationId, audience, ...(welcomePolicy && { welcomePolicy }),
  });
  return { ...(await complete(publicationId, answer, automation)), adding: answer.batchId ?? undefined };
}
/** Turns it on again with another form. */
export async function repairForm(publicationId: string, automation: AutomationDetail, { formId, emailFieldId, consentFieldId }: FormChoice) {
  await notPaused(publicationId);
  return complete(publicationId, await command<ApiAutomation>(one(publicationId, automation.id) + "/repair-form", {
    expectedRevision: automation.revision, formId, emailFieldId, consentFieldId,
  }), automation);
}
/** There are other changes too, or its form is fine again. Then the form is picked in the start, and it is turned on as usual. */
export const needsNormalTurnOn = (problem: unknown) =>
  problem instanceof ApiError && ["unpublished_changes", "form_repair_not_available"].includes(problem.code);
/** What has to be fixed before it can be on. */
export const turnOnIssues = (problem: unknown) =>
  problem instanceof ApiError && problem.code === "automation_not_ready" && Array.isArray(problem.details.issues) ? problem.details.issues as WorkflowIssue[] : [];
/** Gives readers what was changed while it was on. */
export async function publishChanges(publicationId: string, automation: AutomationDetail, { expectedRevision, confirmationId, readers, welcomePolicy }: PublishInput) {
  const answer = await command<ApiAutomation & { undo: { token: string } }>(one(publicationId, automation.id) + "/changes", {
    expectedRevision, confirmationId, scope: readers === "EVERYONE" ? "UNSENT_AND_NEW" : "NEW_ONLY", ...(welcomePolicy && { welcomePolicy }),
  });
  return { ...(await complete(publicationId, answer, automation)), undo: { token: answer.undo.token, revision: answer.revision } };
}
/** Something changed after the check, so it has to be done again. */
export const needsNewCheck = (problem: unknown) =>
  problem instanceof ApiError && ["preflight_stale", "confirmation_not_found", "version_conflict", "automation_not_ready", "scope_not_allowed"].includes(problem.code);
export const operation = async (publicationId: string, id: string, operationId: string) =>
  toOperation(await api<ApiOperation>(`${one(publicationId, id)}/operations/${encodeURIComponent(operationId)}`));

/** Tests what is saved now. Every email goes out once, also the ones behind a check. */
export const startTest = async (publicationId: string, { id, revision }: Saved, { to, timing }: TestInput) =>
  (await command<{ testRunId: string }>(one(publicationId, id) + "/tests", { expectedRevision: revision, to, timing })).testRunId;
export const test = async (publicationId: string, id: string, testId: string) =>
  toTest(await api<ApiTest>(`${one(publicationId, id)}/tests/${encodeURIComponent(testId)}`));
/** What has to be fixed in the emails before they can be tested. */
export const testIssues = (problem: unknown) =>
  problem instanceof ApiError && problem.code === "email_not_ready" && Array.isArray(problem.details.issues) ? problem.details.issues as WorkflowIssue[] : [];

export async function turnOff(publicationId: string, automation: AutomationDetail, mode: DrainMode) {
  const answer = await command<ApiAutomation & { insideCount: number; estimatedLastDueAt?: string | null; undo: { token: string } }>(
    one(publicationId, automation.id) + "/turn-off", { expectedRevision: automation.revision, mode });
  const off = await complete(publicationId, answer, automation);
  return { ...off, drainsUntil: answer.estimatedLastDueAt ?? null, wasInside: answer.insideCount, undo: { token: answer.undo.token, revision: answer.revision } };
}
/** Afterwards GET answers 404, so the undo is the only way back. */
export async function remove(publicationId: string, { id, revision }: Saved): Promise<UndoToken> {
  const answer = await command<{ revision: number; undo: { token: string } }>(one(publicationId, id), undefined, undefined,
    { method: "DELETE", headers: { "If-Match": `"${revision}"` } });
  return { token: answer.undo.token, revision: answer.revision };
}
const sendUndo = (publicationId: string, id: string, { token, revision }: UndoToken) =>
  command<ApiUndo>(one(publicationId, id) + "/undo", { expectedRevision: revision, token });
/** Answers with what came back and what did not. */
export const undo = async (publicationId: string, id: string, token: UndoToken) => undoWords(await sendUndo(publicationId, id, token));
/** The same for the automation that is open. */
export async function undoOpen(publicationId: string, automation: AutomationDetail, token: UndoToken, told: (words: string) => void) {
  const answer = await sendUndo(publicationId, automation.id, token);
  told(undoWords(answer));
  return complete(publicationId, answer, automation);
}

export const results = async (publicationId: string, id: string) => toResults(await api<ApiResults>(one(publicationId, id) + "/results"));

const readersPath = (publicationId: string, id: string) => one(publicationId, id) + "/readers";
/** Always from the first page, because readers move on and leave between two looks at the list. */
export async function readers(publicationId: string, id: string, search: string, most: number) {
  const { items, more } = await pages<ApiReader, Page<ApiReader>>(readersPath(publicationId, id) + (search && "?search=" + encodeURIComponent(search)), most);
  return { items: items.map(toReader), more };
}
export async function sendNext(publicationId: string, id: string, { id: readerId, revision, next }: AutomationReader) {
  await command(`${readersPath(publicationId, id)}/${encodeURIComponent(readerId)}/send-next`, { expectedEnrollmentRevision: revision, expectedStepId: next?.stepId });
  return next?.subject ? `“${next.subject}”` : "The next email";
}
export const takeOut = async (publicationId: string, id: string, { id: readerId, revision }: AutomationReader) =>
  (await command<{ emailBeingSent: boolean }>(`${readersPath(publicationId, id)}/${encodeURIComponent(readerId)}`, undefined, undefined,
    { method: "DELETE", headers: { "If-Match": `"${revision}"` } })).emailBeingSent;
export const searchReaders = async (publicationId: string, query: string) =>
  query ? (await listSubscribers(publicationId, { limit: 20, offset: 0, query })).items.map(({ id, name, email }) => ({ id, name: name || email, email })) : [];
export const previewAdd = async (publicationId: string, id: string, choice: AddReaders) =>
  toAddPreview(await api<ApiAddPreview>(readersPath(publicationId, id) + "/preview", {
    method: "POST", body: "readerId" in choice ? { subscriberId: choice.readerId } : { segmentId: choice.segmentId },
  }));
export const addReaders = async (publicationId: string, id: string, selection: NonNullable<AddPreview["selection"]>) =>
  (await command<{ operationId: string }>(readersPath(publicationId, id), { expectedRevision: selection.revision, selectionId: selection.id })).operationId;
/** The chosen readers, or the automation, changed after the numbers were shown. */
export const needsNewPreview = (problem: unknown) =>
  problem instanceof ApiError && ["preflight_stale", "selection_not_found", "version_conflict"].includes(problem.code);
