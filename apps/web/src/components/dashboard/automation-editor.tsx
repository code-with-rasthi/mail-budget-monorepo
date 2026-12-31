"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { openSamples } from "@/dashboard/automation-demo";
import {
  emailName, emailSteps, findStep, insertStep, newStep, removeStep, updateStep,
  type InsertPoint, type WorkflowGraph, type WorkflowIssue, type WorkflowStep,
} from "@/dashboard/automation-workflow";
import {
  copyEmail, getAutomation, renameAutomation, restoreVersion, saveDraft, saveEmail, type AutomationDetail, type EmailSource,
} from "@/dashboard/automations-api";
import { useDashboard } from "@/dashboard/store";
import { automationEmailHref } from "@/lib/editor-routes";
import { AutomationCanvas, type StepType } from "./automation-canvas";
import { EmailPanel, FirstStepHint, SidePanel } from "./automation-email-panel";
import { EmailPicker } from "./automation-email-picker";
import { AutomationDialog, automationsPath, useToast, type AutomationView } from "./automation-shared";
import { useAutomationEdits } from "./automation-state";
import { CheckPanel, StartPanel, TagPanel, WaitPanel } from "./automation-step-panels";
import { Icon } from "./icon";
import { errorMessage, SegmentProblem, useLoad } from "./segment-shared";
import { Badge, Button, Empty, Field, Panel } from "./ui";
import css from "./automations.module.css";
import s from "./dashboard.module.css";

export function AutomationScreen({ id, view, step }: { id: string; view: AutomationView; step?: string }) {
  const { publication } = useDashboard();
  const load = useCallback(() => {
    openSamples(publication.id, publication.name);
    return getAutomation(publication.id, id);
  }, [publication.id, publication.name, id]);
  const { data, error, refresh } = useLoad(load);
  if (error === "Automation not found")
    return (
      <Panel>
        <Empty title="Automation not found" description="It may have been deleted, or the link may be wrong.">
          <Link className={`${s.button} ${s.secondary}`} href={automationsPath}>Back to Automations</Link>
        </Empty>
      </Panel>
    );
  if (error) return <Panel className={css.padded}><SegmentProblem error={error} retry={refresh} /></Panel>;
  if (!data) return <Panel className={css.padded}><p role="status">Opening your automation…</p></Panel>;
  // Next keeps this page after leaving it. A newer version, from the list or the email builder, starts it again.
  return <AutomationEditor key={id + ":" + data.revision} initial={data} view={view} step={step} />;
}

const states = { DRAFT: ["Draft", "Not on yet"], ON: ["Active", "On"], OFF: ["Draft", "Off"] } as const;

function AutomationEditor({ initial, step }: { initial: AutomationDetail; view: AutomationView; step?: string }) {
  const { publication } = useDashboard();
  const { automation, change, saving, error } = useAutomationEdits(initial);
  const { show, toast } = useToast();
  const [renaming, setRenaming] = useState(false);
  const [badge, state] = states[automation.state];

  return (
    <div className={css.page}>
      <header className={css.editorHeader}>
        <Link className={css.back} href={automationsPath} aria-label="Back to your automations"><Icon name="arrow" size={18} /></Link>
        <h2>{automation.name}</h2>
        <Button variant="ghost" aria-label="Rename" onClick={() => setRenaming(true)}><Icon name="edit" size={15} /></Button>
        <Badge status={badge}>{state}</Badge>
        <span className={css.saved} role="status">{error ? "Not saved" : saving ? "Saving…" : <><Icon name="check" size={14} /> Saved</>}</span>
      </header>
      <SegmentProblem error={error} />
      <StepsEditor automation={automation} change={change} issues={[]} show={show} firstStep={step} />
      {renaming && (
        <RenameDialog name={automation.name} close={() => setRenaming(false)} save={async (name) => {
          await change((current) => renameAutomation(publication.id, current.id, current.revision, name));
          setRenaming(false);
        }} />
      )}
      {toast}
    </div>
  );
}

type Picking = { at: InsertPoint } | { stepId: string };

export function StepsEditor({ automation, change, issues, show, firstStep }: {
  automation: AutomationDetail;
  change: ReturnType<typeof useAutomationEdits>["change"];
  issues: WorkflowIssue[];
  show: ReturnType<typeof useToast>["show"];
  /** The step to open with, after changing its email. */
  firstStep?: string;
}) {
  const { publication } = useDashboard();
  const router = useRouter();
  const { graph, emails } = automation;
  // `opened` is false for the step shown first, so that on a phone its panel does not cover the steps.
  const [selection, setSelection] = useState<{ id: string | null; opened: boolean }>({ id: findStep(graph, firstStep)?.id ?? emailSteps(graph)[0]?.id ?? null, opened: false });
  const [picking, setPicking] = useState<Picking | null>(null);
  const step = findStep(graph, selection.id);
  const select = (id: string | null) => setSelection({ id, opened: id !== null });
  const close = () => select(null);

  const run = (task: Promise<unknown>) => void task.catch((problem) => show({ title: "That was not saved", detail: errorMessage(problem), tone: "error" }));
  const saveGraph = (edit: (graph: WorkflowGraph) => WorkflowGraph) =>
    change((current) => saveDraft(publication.id, current.id, current.revision, edit(current.graph)));
  const saveStep = (changed: WorkflowStep) => run(saveGraph((current) => updateStep(current, changed)));
  const copyInto = (stepId: string, source: EmailSource) =>
    change((current) => copyEmail(publication.id, publication.name, current.id, stepId, current.revision, source));

  function add(type: StepType, at: InsertPoint) {
    if (type === "EMAIL") return setPicking({ at });
    const added = newStep(graph, type, at);
    run(saveGraph((current) => insertStep(current, at, added)));
    select(added.id);
  }
  function addEmail(at: InsertPoint, source: EmailSource) {
    const added = newStep(graph, "EMAIL", at);
    run(saveGraph((current) => insertStep(current, at, added)).then(() => copyInto(added.id, source)).then(() => select(added.id)));
  }
  function pickEmail(source: EmailSource) {
    if (!picking) return;
    if ("at" in picking) addEmail(picking.at, source);
    else run(copyInto(picking.stepId, source).then(() => select(picking.stepId)));
    setPicking(null);
  }
  function remove(stepId: string) {
    const removed = findStep(graph, stepId);
    const before = { graph, emails };
    const name = removed?.type === "EMAIL" ? emailName(graph, stepId) : removed?.type === "WAIT" ? "The wait" : removed?.type === "CHECK" ? "The check" : "The tag";
    const after = removeStep(graph, stepId);
    const also = graph.steps.length - after.steps.length - 1;
    close();
    run(saveGraph(() => after).then(() => show({
      title: name + " is removed", detail: also > 0 ? "The steps on its two paths are removed too." : undefined,
      action: { label: "Undo", onClick: () => run(change((current) => restoreVersion(publication.id, current.id, current.revision, before)).then(() => select(stepId))) },
    })));
  }
  const editEmail = (stepId: string) => router.push(automationEmailHref(publication.id, automation.id, stepId));

  const email = step?.type === "EMAIL" ? emails[step.id] : undefined;
  const panel = { close, remove: () => step && remove(step.id) };
  return (
    <div className={css.editor}>
      <AutomationCanvas automation={automation} selected={selection.id} issues={issues} select={select} add={add}
        editEmail={editEmail} replaceEmail={(stepId) => setPicking({ stepId })} remove={remove} />
      <div className={css.sideSlot} data-opened={selection.opened}>
        {selection.id === "start" ? <StartPanel automation={automation} close={close} save={(next) => run(saveGraph(() => next))} />
          // A replaced email is a new one, so its fields start again.
          : step?.type === "EMAIL" && email ? (
            <EmailPanel key={step.id + email.design.name} automation={automation} email={email} issues={issues.filter((issue) => issue.stepId === step.id)} {...panel}
              save={(words) => run(change((current) => saveEmail(publication.id, current.id, step.id, current.revision, words)))}
              edit={() => editEmail(step.id)} replace={() => setPicking({ stepId: step.id })} />
          )
          : step?.type === "WAIT" ? <WaitPanel key={step.id} graph={graph} step={step} save={saveStep} {...panel} />
          : step?.type === "CHECK" ? <CheckPanel key={step.id} automation={automation} step={step} save={saveStep} {...panel} />
          : step?.type === "ADD_TAG" ? <TagPanel key={step.id} step={step} save={saveStep} {...panel} />
          : !graph.first ? <FirstStepHint automation={automation} use={() => addEmail({ after: null, path: "next" }, { type: "STARTER", id: graph.trigger.type })} />
          : <SidePanel title="Change a step" detail="Press a step to change it, or press + to add one."><span /></SidePanel>}
      </div>
      {picking && <EmailPicker adding={"at" in picking} close={() => setPicking(null)} pick={pickEmail} />}
    </div>
  );
}

function RenameDialog({ name, close, save }: { name: string; close: () => void; save: (name: string) => Promise<void> }) {
  const [value, setValue] = useState(name);
  const [error, setError] = useState("");
  return (
    <AutomationDialog title="Rename" detail="Only you see this name." close={close}>
      <form onSubmit={(event) => {
        event.preventDefault();
        if (value.trim()) save(value.trim()).catch((problem) => setError(errorMessage(problem)));
      }}>
        <Field label="Name"><input autoFocus maxLength={120} value={value} onChange={(event) => setValue(event.target.value)} /></Field>
        <SegmentProblem error={error} />
        <div className={css.dialogActions}>
          <Button onClick={close}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={!value.trim()}>Save name</Button>
        </div>
      </form>
    </AutomationDialog>
  );
}
