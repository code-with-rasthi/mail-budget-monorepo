"use client";

import Link from "next/link";
import { useState } from "react";
import { findIssues, issueText } from "@/dashboard/automation-words";
import { findStep, plural, type WorkflowGraph, type WorkflowIssue } from "@/dashboard/automation-workflow";
import { needsNormalTurnOn, turnOnIssues } from "@/dashboard/automation-live";
import { isVersionConflict } from "@/dashboard/automation-requests";
import { activate, getAutomation, preflight, repairForm, saveDraft, type AttentionItem, type AutomationDetail } from "@/dashboard/automations-api";
import { useDashboard } from "@/dashboard/store";
import { AutomationDialog, AutomationNote, Choices, count } from "./automation-shared";
import { useOptions, type ChangeAutomation } from "./automation-state";
import { FormStart, type FormTrigger } from "./automation-step-panels";
import { afterTurningOff } from "./automation-turn-off";
import { Icon } from "./icon";
import { errorMessage, SegmentProblem } from "./segment-shared";
import { Button } from "./ui";
import css from "./automations.module.css";

/** Its form was deleted, and nobody has picked another start since. */
export function lostForm({ offReason, graph, live }: AutomationDetail) {
  const { trigger } = graph;
  const before = live?.graph.trigger;
  return offReason === "form_deleted" && trigger.type === "FORM_SUBMITTED" && before?.type === "FORM_SUBMITTED" && trigger.formId === before.formId;
}

/** What the last try to turn it on found, without what is fixed since. */
export function openIssues(found: { issues: WorkflowIssue[] } & Pick<AutomationDetail, "graph" | "emails"> | null, { graph, emails }: AutomationDetail) {
  if (!found) return [];
  const now = findIssues(graph, emails);
  const known = new Set(now.map(({ code, stepId, path }) => code + (stepId ?? path)));
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  // What the check found counts until the part it is about is changed. The next check looks at it again.
  const elsewhere = found.issues.filter(({ code, stepId, path }) => !known.has(code + (stepId ?? path)) && (
    stepId ? !!findStep(graph, stepId) && same(findStep(graph, stepId), findStep(found.graph, stepId)) && emails[stepId]?.emailRevisionId === found.emails[stepId]?.emailRevisionId
      : path.startsWith("trigger") ? same(graph.trigger, found.graph.trigger)
      : path.startsWith("audience") ? same(graph.audience, found.graph.audience)
      : path !== "steps" || same(graph.steps, found.graph.steps)));
  return [...now, ...elsewhere];
}

export function Problems({ graph, before, issues, open }: { graph: WorkflowGraph; before: string; issues: WorkflowIssue[]; open: (stepId: string) => void }) {
  return (
    <section className={css.banner} data-tone="red" role="alert">
      <Icon name="info" size={17} />
      <div>
        <strong>{issues.length === 1 ? "Fix this " + before : `Fix these ${issues.length} things ${before}`}</strong>
        <ul className={css.problems}>
          {issues.map((issue) => (
            <li key={issue.code + issue.stepId + issue.path}>
              {issueText(graph, issue)}{" "}
              {issue.code === "mailing_address_required" ? <Link href="/dashboard/email">Add your address</Link>
                : (issue.stepId || /^(trigger|audience)/.test(issue.path)) && <button type="button" onClick={() => open(issue.stepId ?? "start")}>Show me</button>}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/** What stops readers, or why it turned itself off. The words come from the API. */
export function Attention({ items, canRepair, pickForm, seeReaders }: {
  items: AttentionItem[];
  canRepair?: boolean;
  /** Opens the form window, or the start when there are other changes too. */
  pickForm: () => void;
  seeReaders?: () => void;
}) {
  const off = items.some(({ kind }) => kind === "OFF");
  return (
    <section className={css.banner} data-tone={off ? "red" : "yellow"}>
      <Icon name="info" size={17} />
      <div>
        <strong>{off ? "We turned this off for you" : "This needs your attention"}</strong>
        <ul className={css.problems}>
          {items.map(({ kind, code, count: readers, summary, action }) => (
            <li key={kind + code}>
              {summary} {kind === "OFF" && !canRepair ? "You have other changes too, so pick the form in the start. Then turn it on." : action}{readers !== null && ` (${plural(readers, "reader")}${kind === "FAILURE" ? " in the last 30 days" : ""})`}
            </li>
          ))}
        </ul>
      </div>
      {off && <Button variant="primary" onClick={pickForm}>{canRepair ? "Repair form" : "Pick the form"}</Button>}
      {seeReaders && items.some(({ kind }) => kind === "HOLD") && <Button onClick={seeReaders}>See readers inside</Button>}
    </section>
  );
}

export function OffBanner({ automation, pickForm }: { automation: AutomationDetail; pickForm: () => void }) {
  if (!lostForm(automation))
    return (
      <section className={css.banner} data-tone="yellow">
        <Icon name="pause" size={17} />
        <p>This is off. {afterTurningOff(automation, automation.metrics.inside ?? 0)}</p>
      </section>
    );
  const { trigger } = automation.graph;
  const form = trigger.type === "FORM_SUBMITTED" && trigger.formId ? automation.names[trigger.formId] : undefined;
  return (
    <section className={css.banner} data-tone="red">
      <Icon name="info" size={17} />
      <div>
        <strong>We turned this off for you</strong>
        <p>It starts with {form ? `the form “${form}”` : "a form"}, but that form was deleted.</p>
      </div>
      <Button variant="primary" onClick={pickForm}>Pick another form</Button>
    </section>
  );
}

export function PickFormDialog({ change, close, done, problems }: {
  change: ChangeAutomation;
  close: () => void;
  done: (automation: AutomationDetail) => void;
  problems: (issues: WorkflowIssue[]) => void;
}) {
  const { publication } = useDashboard();
  const { data: forms, error: loadError, refresh } = useOptions("forms");
  const [picked, setPicked] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const formId = picked || forms?.[0]?.id;

  async function use() {
    if (!formId) return;
    setBusy(true);
    try {
      const saved = await change((current) =>
        saveDraft(publication.id, current, { ...current.graph, trigger: { type: "FORM_SUBMITTED", formId } }), true);
      const { issues, confirmationId } = await preflight(publication.id, saved);
      if (issues.length || !confirmationId) return problems(issues);
      done(await change((current) => activate(publication.id, current, {
        expectedRevision: current.revision, confirmationId, audience: "FUTURE", welcomePolicy: null,
      }), true));
    } catch (problem) {
      setError(errorMessage(problem));
      setBusy(false);
    }
  }
  return (
    <AutomationDialog title="Pick another form" detail="It starts when someone fills in this form." close={close}>
      {!forms && !loadError && <p role="status">Getting your forms…</p>}
      {forms && !forms.length && <p>You have no other form yet. Add one to your website first.</p>}
      {!!forms?.length && formId && (
        <Choices label="Your forms" value={formId} onChange={setPicked} options={forms.map((form) => ({
          value: form.id, title: form.name, detail: form.count === undefined ? undefined : `${count(form.count)} people filled it in this month.`,
        }))} />
      )}
      <SegmentProblem error={error || loadError} retry={loadError ? refresh : undefined} />
      <div className={css.dialogActions}>
        <Button onClick={close}>Cancel</Button>
        <Button variant="primary" disabled={busy || !formId} onClick={() => void use()}>{busy ? "Turning on…" : "Use it and turn on"}</Button>
      </div>
    </AutomationDialog>
  );
}

/** Turns it on again with a form that works. Nothing else may have changed. */
export function RepairFormDialog({ automation, change, close, done, problems, pickInStart }: {
  automation: AutomationDetail;
  change: ChangeAutomation;
  close: () => void;
  done: () => void;
  problems: (issues: WorkflowIssue[]) => void;
  pickInStart: () => void;
}) {
  const { publication } = useDashboard();
  const { trigger: before } = automation.graph;
  const name = before.type === "FORM_SUBMITTED" && before.formId ? automation.names[before.formId] : undefined;
  const [{ formId, emailFieldId, consentFieldId }, setTrigger] = useState<FormTrigger>({ type: "FORM_SUBMITTED", formId: null });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function use() {
    if (!formId || !emailFieldId || !consentFieldId) return;
    setBusy(true);
    setError("");
    try {
      await change((current) => repairForm(publication.id, current, { formId, emailFieldId, consentFieldId }), true);
      done();
    } catch (problem) {
      const issues = turnOnIssues(problem);
      if (issues.length) return problems(issues);
      if (needsNormalTurnOn(problem)) {
        // What is open here is older than what the API has.
        await change((current) => getAutomation(publication.id, current.id), true).catch(() => {});
        return pickInStart();
      }
      // The page behind this window says it, with a button to load the newest version.
      if (isVersionConflict(problem)) return close();
      setError(errorMessage(problem));
      setBusy(false);
    }
  }
  return (
    <AutomationDialog title="Repair form" detail={name ? `It started with the form “${name}”. Pick the form to use from now on.` : "Pick the form to use from now on."} close={close}>
      <FormStart trigger={{ type: "FORM_SUBMITTED", formId, emailFieldId, consentFieldId }} onChange={setTrigger} />
      <AutomationNote tone="yellow">This turns it on again right away, and you cannot undo it. Answers from while it was off do not start anything.</AutomationNote>
      <SegmentProblem error={error} />
      <div className={css.dialogActions}>
        <Button onClick={close}>Cancel</Button>
        <Button variant="primary" disabled={busy || !formId || !emailFieldId || !consentFieldId} onClick={() => void use()}>{busy ? "Turning on…" : "Use it and turn on"}</Button>
      </div>
    </AutomationDialog>
  );
}
