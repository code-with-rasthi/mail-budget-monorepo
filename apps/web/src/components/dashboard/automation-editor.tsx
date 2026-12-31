"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { openSamples } from "@/dashboard/automation-demo";
import { automationsConnected } from "@/dashboard/automation-source";
import {
  emailName, emailSteps, findStep, insertStep, newStep, removeStep, updateStep,
  type InsertPoint, type WorkflowGraph, type WorkflowIssue, type WorkflowStep,
} from "@/dashboard/automation-workflow";
import {
  activate, copyEmail, getAutomation, renameAutomation, restoreVersion, saveDraft, saveEmail, type AutomationDetail, type EmailSource,
} from "@/dashboard/automations-api";
import { useDashboard } from "@/dashboard/store";
import { automationEmailHref } from "@/lib/editor-routes";
import { AutomationCanvas, type StepType } from "./automation-canvas";
import { EmailPanel, FirstStepHint, SidePanel } from "./automation-email-panel";
import { EmailPicker } from "./automation-email-picker";
import { Readers } from "./automation-readers";
import { Results } from "./automation-results";
import { SaveChangesDialog } from "./automation-save-changes";
import { AutomationDialog, automationPath, automationsPath, useToast, type AutomationView } from "./automation-shared";
import { lostForm, OffBanner, openIssues, PickFormDialog, Problems } from "./automation-problems";
import { useAutomationEdits, type ChangeAutomation } from "./automation-state";
import { CheckPanel, StartPanel, TagPanel, WaitPanel } from "./automation-step-panels";
import { TryDialog } from "./automation-try";
import { afterTurningOff, TurnOffDialog } from "./automation-turn-off";
import { IsOnDialog, TurnOnFlow } from "./automation-turn-on";
import { Icon } from "./icon";
import { errorMessage, SegmentProblem, useLoad } from "./segment-shared";
import { Badge, Button, Empty, Field, Panel, Tabs } from "./ui";
import css from "./automations.module.css";
import s from "./dashboard.module.css";

export function AutomationScreen({ id, view, step }: { id: string; view: AutomationView; step?: string }) {
  const { publication } = useDashboard();
  const load = useCallback(() => {
    if (!automationsConnected) openSamples(publication.id, publication.name);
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

const tabs: { label: string; value: AutomationView }[] = [
  { label: "Results", value: "results" }, { label: "Steps", value: "steps" }, { label: "Readers inside", value: "readers" },
];

function AutomationEditor({ initial, view: asked, step }: { initial: AutomationDetail; view: AutomationView; step?: string }) {
  const { publication } = useDashboard();
  const { automation, change, saving, error } = useAutomationEdits(initial);
  const { show, toast } = useToast();
  const [dialog, setDialog] = useState<"rename" | "try" | "turn on" | "turn off" | "form" | "is on" | "save" | null>(null);
  const close = () => setDialog(null);
  /** What the last try to turn it on found, and the step to open for it. */
  const [found, setFound] = useState<Parameters<typeof openIssues>[0]>(null);
  const [opening, setOpening] = useState({ step, opened: false, times: 0 });
  const open = (stepId: string | undefined, opened: boolean) => setOpening(({ times }) => ({ step: stepId, opened, times: times + 1 }));
  const issues = openIssues(found, automation);
  function showProblems(next: WorkflowIssue[]) {
    setFound({ issues: next, emails: automation.emails });
    close();
    const first = next.find((issue) => issue.stepId) ?? next.find((issue) => /^(trigger|audience)/.test(issue.path));
    if (first) open(first.stepId ?? "start", false);
    if (view !== "steps") go("steps");
  }
  const { state: power, graph } = automation;
  const router = useRouter();
  // Results and the readers inside are not connected yet.
  const ran = !!automation.firstActivatedAt && !automationsConnected;
  const view = ran ? asked : "steps";
  const go = (next: AutomationView) => router.push(automationPath(automation.id, next));
  const unpublished = power === "ON" && automation.hasUnpublishedChanges;
  const [badge, state] = states[automation.state];

  return (
    <div className={css.page}>
      <header className={css.editorHeader}>
        <Link className={css.back} href={automationsPath} aria-label="Back to your automations"><Icon name="arrow" size={18} /></Link>
        <h2>{automation.name}</h2>
        <Button variant="ghost" aria-label="Rename" onClick={() => setDialog("rename")}><Icon name="edit" size={15} /></Button>
        <Badge status={badge}>{state}</Badge>
        <span className={css.saved} role="status">{error ? "Not saved" : saving ? "Saving…" : unpublished ? "Readers do not get your change yet" : <><Icon name="check" size={14} /> Saved</>}</span>
        {!automationsConnected && <span className={css.sampleTag}>Sample data</span>}
        <div className={css.headerActions}>
          {automationsConnected && <span className={css.quiet}>Testing and turning on are not ready yet</span>}
          {!automationsConnected && view === "steps" && emailSteps(graph).length > 0 && <Button onClick={() => setDialog("try")}>Try it on me</Button>}
          {unpublished && !automationsConnected && <Button variant="primary" onClick={() => setDialog("save")}>Save changes</Button>}
          {power === "ON" ? (!unpublished || view !== "steps") && <Button disabled={automationsConnected} onClick={() => setDialog("turn off")}>Turn off</Button>
            : <Button variant="primary" disabled={!graph.first || automationsConnected} onClick={() => setDialog(lostForm(automation) ? "form" : "turn on")}>Turn on</Button>}
        </div>
      </header>
      <SegmentProblem error={error} />
      {power === "OFF" && <OffBanner automation={automation} pickForm={() => setDialog("form")} />}
      {ran && <Tabs label="Parts of this automation" items={tabs} value={view} onChange={(next) => go(next as AutomationView)} />}
      {view === "steps" && (power !== "ON" || unpublished) && issues.length > 0 && <Problems graph={graph} on={power === "ON"} issues={issues} open={(stepId) => open(stepId, true)} />}
      {view === "results" && <Results automation={automation} changeEmail={(stepId) => { open(stepId, true); go("steps"); }} />}
      {view === "readers" && (
        <Readers automation={automation} show={show} refresh={() => change((current) => getAutomation(publication.id, current.id))} />
      )}
      {view === "steps" && <StepsEditor key={opening.times} automation={automation} change={change} issues={issues} show={show} firstStep={opening.step} opened={opening.opened} />}
      {dialog === "try" && <TryDialog automation={automation} close={close} sent={(message) => { close(); show(message); }} />}
      {dialog === "turn on" && (
        <TurnOnFlow close={close} problems={showProblems} done={() => setFound(null)}
          // After the changes that are still being saved.
          load={() => change(async (current) => current, true)}
          activate={(input) => change((current) => activate(publication.id, current.id, input), true)} />
      )}
      {dialog === "save" && (
        <SaveChangesDialog automation={automation} change={change} close={close} show={show} problems={showProblems}
          // The fields start again, from the older words.
          undone={() => open(opening.step, false)} />
      )}
      {dialog === "form" && (
        <PickFormDialog change={change} close={close} problems={showProblems} done={() => { setFound(null); setDialog("is on"); }} />
      )}
      {dialog === "is on" && <IsOnDialog automation={automation} close={close} />}
      {dialog === "turn off" && (
        <TurnOffDialog id={automation.id} close={close} done={(next) => {
          void change(async () => next);
          close();
          show({ title: next.name + " is off", detail: afterTurningOff(next, automation.metrics.inside ?? 0) });
        }} />
      )}
      {dialog === "rename" && (
        <RenameDialog name={automation.name} close={close} save={async (name) => {
          await change((current) => renameAutomation(publication.id, current, name), true);
          close();
        }} />
      )}
      {toast}
    </div>
  );
}

type Picking = { at: InsertPoint } | { stepId: string };

function StepsEditor({ automation, change, issues, show, firstStep, opened = false }: {
  automation: AutomationDetail;
  change: ChangeAutomation;
  issues: WorkflowIssue[];
  show: ReturnType<typeof useToast>["show"];
  /** The step to open with: the one whose email was changed, or that has a problem. */
  firstStep?: string;
  opened?: boolean;
}) {
  const { publication } = useDashboard();
  const router = useRouter();
  const { graph, emails } = automation;
  // `opened` is false for the step shown first, so that on a phone its panel does not cover the steps.
  const [selection, setSelection] = useState<{ id: string | null; opened: boolean }>({
    id: firstStep === "start" ? firstStep : findStep(graph, firstStep)?.id ?? emailSteps(graph)[0]?.id ?? null, opened,
  });
  const [picking, setPicking] = useState<Picking | null>(null);
  const step = findStep(graph, selection.id);
  const select = (id: string | null) => setSelection({ id, opened: id !== null });
  const close = () => select(null);

  const run = (task: Promise<unknown>) => void task.catch((problem) => show({ title: "That was not saved", detail: errorMessage(problem), tone: "error" }));
  const saveGraph = (edit: (graph: WorkflowGraph) => WorkflowGraph) =>
    change((current) => saveDraft(publication.id, current, edit(current.graph)));
  const saveStep = (changed: WorkflowStep) => run(saveGraph((current) => updateStep(current, changed)));
  const copyInto = (stepId: string, source: EmailSource) =>
    change((current) => copyEmail(publication.id, publication.name, current, stepId, source));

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
      action: { label: "Undo", onClick: () => run(change((current) => restoreVersion(publication.id, current, before)).then(() => select(stepId))) },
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
              save={(words) => run(change((current) => saveEmail(publication.id, current, step.id, words)))}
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
