"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useRef, useState } from "react";
import { openSamples } from "@/dashboard/automation-demo";
import { automationsConnected } from "@/dashboard/automation-source";
import {
  emailName, emailSteps, findStep, insertStep, newStep, removeStep, uniqueId, updateStep,
  type EmailWords, type InsertPoint, type NewStep, type WorkflowGraph, type WorkflowIssue, type WorkflowStep,
} from "@/dashboard/automation-workflow";
import {
  activate, copyEmail, undoChange, undoOpenChange, getAutomation, renameAutomation, restoreVersion, saveDraft, saveEmail, type AutomationDetail, type EmailSource,
  type EmailVariant,
} from "@/dashboard/automations-api";
import { canUndo, keepUndo, type PendingUndo } from "@/dashboard/automation-undo";
import { useDashboard } from "@/dashboard/store";
import { ApiError } from "@/lib/api";
import { automationEmailHref } from "@/lib/editor-routes";
import { AutomationCanvas, type StepType } from "./automation-canvas";
import { EmailPanel, FirstStepHint, NoEmailPanel, SidePanel } from "./automation-email-panel";
import { EmailPicker, VariantDialog } from "./automation-email-picker";
import { PublishDialog } from "./automation-publish";
import { Readers } from "./automation-readers";
import { Results } from "./automation-results";
import { SaveChangesDialog } from "./automation-save-changes";
import { AutomationDialog, automationPath, automationsPath, useToast, type AutomationView } from "./automation-shared";
import { Attention, lostForm, OffBanner, openIssues, PickFormDialog, Problems, RepairFormDialog } from "./automation-problems";
import { useAutomationEdits, type ChangeAutomation } from "./automation-state";
import { CheckPanel, StartPanel, TagPanel, WaitPanel } from "./automation-step-panels";
import { TryDialog } from "./automation-try";
import { afterTurningOff, TurnOffDialog } from "./automation-turn-off";
import { IsOnDialog, TurnOnFlow } from "./automation-turn-on";
import { UndoBar, undoneMessage } from "./automation-undo";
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
  const { show, toast } = useToast();
  if (error === "Automation not found")
    return (
      <Panel>
        {/* It may be the one that was just deleted. */}
        {toast || <UndoBar valid={() => true} undo={(pending) => void undoChange(publication.id, pending.id, pending).then(
          (words) => { show(undoneMessage(pending, words)); refresh(); },
          (problem) => show({ title: "That was not undone", detail: errorMessage(problem), tone: "error" }),
        )} />}
        <Empty title="Automation not found" description="It may have been deleted, or the link may be wrong.">
          <Link className={`${s.button} ${s.secondary}`} href={automationsPath}>Back to Automations</Link>
        </Empty>
      </Panel>
    );
  if (error) return <Panel className={css.padded}><SegmentProblem error={error} retry={refresh} /></Panel>;
  if (!data) return <Panel className={css.padded}><p role="status">Opening your automation…</p></Panel>;
  // Next keeps this page after leaving it. A newer version, from the list or the email builder, starts it again.
  return <><AutomationEditor key={id + ":" + data.revision} initial={data} view={view} step={step} />{toast}</>;
}

const states = { DRAFT: ["Draft", "Not on yet"], ON: ["Active", "On"], OFF: ["Draft", "Off"] } as const;

const tabs: { label: string; value: AutomationView }[] = [
  { label: "Results", value: "results" }, { label: "Steps", value: "steps" }, { label: "Readers inside", value: "readers" },
];

function AutomationEditor({ initial, view: asked, step }: { initial: AutomationDetail; view: AutomationView; step?: string }) {
  const { publication } = useDashboard();
  const { automation, change, settled, saving, error, conflict } = useAutomationEdits(initial);
  const { show, toast } = useToast();
  const [dialog, setDialog] = useState<"rename" | "try" | "turn on" | "turn off" | "form" | "is on" | "save" | null>(null);
  const close = () => setDialog(null);
  /** What the last try to turn it on found, and the step to open for it. */
  const [found, setFound] = useState<(NonNullable<Parameters<typeof openIssues>[0]> & { testing: boolean }) | null>(null);
  const [opening, setOpening] = useState({ step, opened: false, times: 0 });
  const open = (stepId: string | undefined, opened: boolean) => setOpening(({ times }) => ({ step: stepId, opened, times: times + 1 }));
  const issues = openIssues(found, automation);
  function showProblems(next: WorkflowIssue[], testing = false) {
    setFound({ issues: next, graph: automation.graph, emails: automation.emails, testing });
    close();
    const first = next.find((issue) => issue.stepId) ?? next.find((issue) => /^(trigger|audience)/.test(issue.path));
    if (first) open(first.stepId ?? "start", false);
    if (view !== "steps") go("steps");
  }
  const { state: power, graph } = automation;
  const router = useRouter();
  const ran = !!automation.firstActivatedAt;
  const view = ran ? asked : "steps";
  const go = (next: AutomationView) => router.push(automationPath(automation.id, next));
  const unpublished = power === "ON" && automation.hasUnpublishedChanges;
  const [badge, state] = states[automation.state];
  function pickInStart() {
    close();
    open("start", true);
    if (view !== "steps") go("steps");
  }
  /** Of this automation, or of another one that was just turned off or deleted. */
  function undoLast(pending: PendingUndo) {
    const told = (words: string) => {
      show(undoneMessage(pending, words));
      // The fields start again, from the older words.
      if (pending.kind === "published") open(opening.step, false);
    };
    const task = pending.id !== automation.id ? undoChange(publication.id, pending.id, pending).then(told)
      : change((current) => undoOpenChange(publication.id, current, pending, told), true);
    task.catch((problem) => show({ title: "That was not undone", detail: errorMessage(problem), tone: "error" }));
  }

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
          {view === "steps" && emailSteps(graph).length > 0 && <Button onClick={() => setDialog("try")}>Try it on me</Button>}
          {unpublished && <Button variant="primary" onClick={() => setDialog("save")}>Save changes</Button>}
          {power === "ON" ? (!unpublished || view !== "steps" || automationsConnected) && <Button onClick={() => setDialog("turn off")}>Turn off</Button>
            : <Button variant="primary" disabled={!graph.first} onClick={() => setDialog(lostForm(automation) || automation.canRepairForm ? "form" : "turn on")}>Turn on</Button>}
        </div>
      </header>
      {conflict ? (
        <section className={css.banner} data-tone="red" role="alert">
          <Icon name="info" size={17} />
          <div>
            <strong>Someone else changed this automation</strong>
            <p>Your last change is not saved. Get the newest version, then make your change again. Text you typed in an email stays here.</p>
          </div>
          <Button variant="primary" onClick={() => void change((current) => getAutomation(publication.id, current.id)).catch(() => {})}>Get the newest version</Button>
        </section>
      ) : <SegmentProblem error={error} />}
      {power === "OFF" && <OffBanner automation={automation} pickForm={() => setDialog("form")} />}
      {!!automation.attention?.length && <Attention items={automation.attention} canRepair={automation.canRepairForm} pickForm={automation.canRepairForm ? () => setDialog("form") : pickInStart} seeReaders={view === "readers" ? undefined : () => go("readers")} />}
      {ran && <Tabs label="Parts of this automation" items={tabs} value={view} onChange={(next) => go(next as AutomationView)} />}
      {view === "steps" && (power !== "ON" || unpublished || found?.testing) && issues.length > 0 && <Problems graph={graph} before={found?.testing ? "before you test it" : power === "ON" ? "before you save your change" : "before you turn it on"} issues={issues} open={(stepId) => open(stepId, true)} />}
      {view === "results" && <Results automation={automation} changeEmail={(stepId) => { open(stepId, true); go("steps"); }} />}
      {view === "readers" && (
        <Readers automation={automation} show={show} refresh={() => change((current) => getAutomation(publication.id, current.id))} />
      )}
      {view === "steps" && <StepsEditor key={opening.times} automation={automation} change={change} settled={settled} issues={issues} show={show} firstStep={opening.step} opened={opening.opened} />}
      {dialog === "try" && (
        <TryDialog automation={automation} change={change} notSaved={!!error || conflict} close={close} sent={(message) => { close(); show(message); }}
          problems={(next) => showProblems(next, true)} openStep={(stepId) => { close(); open(stepId, true); }} />
      )}
      {dialog === "turn on" && (
        <TurnOnFlow close={close} problems={showProblems} done={() => setFound(null)}
          // After the changes that are still being saved.
          load={() => change(async (current) => (automationsConnected ? getAutomation(publication.id, current.id) : current), true)}
          activate={(input) => change((current) => activate(publication.id, current, input), true)} />
      )}
      {dialog === "save" && automationsConnected && (
        <PublishDialog change={change} problems={showProblems} close={close} published={() => { setFound(null); show(null); }} />
      )}
      {dialog === "save" && !automationsConnected && (
        <SaveChangesDialog automation={automation} change={change} close={close} show={show} problems={showProblems}
          // The fields start again, from the older words.
          undone={() => open(opening.step, false)} />
      )}
      {dialog === "form" && automationsConnected && (
        <RepairFormDialog automation={automation} change={change} close={close} problems={showProblems} done={() => { setFound(null); setDialog("is on"); }}
          pickInStart={() => { pickInStart(); show({ title: "Pick the form here", detail: "Something else changed too. Pick the form in the start, then turn it on." }); }} />
      )}
      {dialog === "form" && !automationsConnected && (
        <PickFormDialog change={change} close={close} problems={showProblems} done={() => { setFound(null); setDialog("is on"); }} />
      )}
      {dialog === "is on" && <IsOnDialog automation={automation} close={close} />}
      {dialog === "turn off" && (
        <TurnOffDialog id={automation.id} close={close} done={(next) => {
          void change(async () => next);
          close();
          const { id, name, undo } = next;
          const message = { title: name + " is off", detail: afterTurningOff(next, next.wasInside ?? automation.metrics.inside ?? 0) };
          show(undo ? null : message);
          if (undo) keepUndo({ ...undo, ...message, publicationId: publication.id, id, name, kind: "off" });
        }} />
      )}
      {dialog === "rename" && (
        <RenameDialog name={automation.name} close={close} save={async (name) => {
          await change((current) => renameAutomation(publication.id, current, name), true);
          close();
        }} />
      )}
      {toast || <UndoBar valid={(pending) => !saving && canUndo(pending, automation)} undo={undoLast} />}
    </div>
  );
}

type Picking = { at: InsertPoint } | { stepId: string };

function StepsEditor({ automation, change, settled, issues, show, firstStep, opened = false }: {
  automation: AutomationDetail;
  change: ChangeAutomation;
  settled: () => Promise<unknown>;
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
  const [askingVersion, setAskingVersion] = useState<{ stepId: string; source: EmailSource } | null>(null);
  /** Counts replaced emails: a replaced email is a new one, so its fields start again. */
  const [replaced, setReplaced] = useState(0);
  /** Words that could not be saved, by step. The ref is for what happens after waiting. */
  const [unsaved, setUnsaved] = useState<Record<string, EmailWords>>({});
  const unsavedNow = useRef(unsaved);
  const keepWords = (stepId: string, words: EmailWords | null) => {
    const next = { ...unsavedNow.current };
    if (words) next[stepId] = words;
    else delete next[stepId];
    unsavedNow.current = next;
    setUnsaved(next);
  };
  const step = findStep(graph, selection.id);
  const select = (id: string | null) => setSelection({ id, opened: id !== null });
  const close = () => select(null);

  const run = (task: Promise<unknown>) => void task.catch((problem) => show({ title: "That was not saved", detail: errorMessage(problem), tone: "error" }));
  const saveGraph = (edit: (graph: WorkflowGraph) => WorkflowGraph) =>
    change((current) => saveDraft(publication.id, current, edit(current.graph)));
  const saveStep = (changed: WorkflowStep) => run(saveGraph((current) => updateStep(current, changed)));
  const copyInto = (stepId: string, source: EmailSource) =>
    change((current) => copyEmail(publication.id, publication.name, current, stepId, source,
      (message) => show({ title: "Check your copy", detail: message })), true).then(
      () => { keepWords(stepId, null); setReplaced((times) => times + 1); },
      (problem) => {
        if (!(problem instanceof ApiError && problem.code === "variant_required")) throw problem;
        setAskingVersion({ stepId, source });
      },
    );
  const saveWords = (stepId: string, words: EmailWords) =>
    run(change((current) => saveEmail(publication.id, current, stepId, words)).then(
      () => keepWords(stepId, null),
      (problem) => { keepWords(stepId, words); throw problem; },
    ));
  // The API keeps results by the ids of steps, so a new step never gets the id of a removed one.
  const makeStep = (type: StepType, at: InsertPoint): NewStep => {
    const made = newStep(graph, type, at);
    return automationsConnected ? { ...made, id: uniqueId(type) } : made;
  };

  function add(type: StepType, at: InsertPoint) {
    if (type === "EMAIL") return setPicking({ at });
    const added = makeStep(type, at);
    run(saveGraph((current) => insertStep(current, at, added)));
    select(added.id);
  }
  function addEmail(at: InsertPoint, source: EmailSource) {
    const added = makeStep("EMAIL", at);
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
    // Taken when it is removed, so changes that were still being saved are in it.
    let before = { graph, emails };
    const name = removed?.type === "EMAIL" ? emailName(graph, stepId) : removed?.type === "WAIT" ? "The wait" : removed?.type === "CHECK" ? "The check" : "The tag";
    const after = removeStep(graph, stepId);
    const also = graph.steps.length - after.steps.length - 1;
    close();
    run(change((current) => {
      before = current;
      return saveDraft(publication.id, current, removeStep(current.graph, stepId));
    }).then(() => show({
      title: name + " is removed", detail: also > 0 ? "The steps on its two paths are removed too." : undefined,
      action: { label: "Undo", onClick: () => run(change((current) => restoreVersion(publication.id, current, { graph: before.graph, emails: before.emails })).then(() => select(stepId))) },
    })));
  }
  /** The email builder loads what is saved, so what was just typed goes first. */
  const editEmail = (stepId: string) => void settled().then(() => {
    if (unsavedNow.current[stepId]) return show({ title: "Your text is not saved yet", detail: "Save it first, then change the email.", tone: "error" });
    router.push(automationEmailHref(publication.id, automation.id, stepId));
  });
  function pickVersion(variant: EmailVariant) {
    if (askingVersion?.source.type !== "SENT_EMAIL") return;
    const { stepId, source } = askingVersion;
    setAskingVersion(null);
    run(copyInto(stepId, { ...source, variant }).then(() => select(stepId)));
  }

  const email = step?.type === "EMAIL" ? emails[step.id] : undefined;
  const panel = { close, remove: () => step && remove(step.id) };
  return (
    <div className={css.editor}>
      <AutomationCanvas automation={automation} selected={selection.id} issues={issues} select={select} add={add}
        editEmail={editEmail} replaceEmail={(stepId) => setPicking({ stepId })} remove={remove} />
      <div className={css.sideSlot} data-opened={selection.opened}>
        {selection.id === "start" ? <StartPanel automation={automation} close={close} save={({ trigger, audience, reEntry }) => run(saveGraph((current) => ({ ...current, trigger, audience, reEntry })))} />
          : step?.type === "EMAIL" && email ? (
            <EmailPanel key={step.id + replaced} automation={automation} email={email} unsaved={unsaved[step.id]} issues={issues.filter((issue) => issue.stepId === step.id)} {...panel}
              save={(words) => saveWords(step.id, words)}
              edit={() => editEmail(step.id)} replace={() => setPicking({ stepId: step.id })} />
          )
          : step?.type === "EMAIL" && !step.emailRevisionId ? <NoEmailPanel {...panel} pick={() => setPicking({ stepId: step.id })} />
          : step?.type === "WAIT" ? <WaitPanel key={step.id} graph={graph} step={step} save={saveStep} {...panel} />
          : step?.type === "CHECK" ? <CheckPanel key={step.id} automation={automation} step={step} save={saveStep} {...panel} />
          : step?.type === "ADD_TAG" ? <TagPanel key={step.id} step={step} save={saveStep} {...panel} />
          : !graph.first ? <FirstStepHint automation={automation} use={() => addEmail({ after: null, path: "next" }, { type: "STARTER", id: graph.trigger.type })} />
          : <SidePanel title="Change a step" detail="Press a step to change it, or press + to add one."><span /></SidePanel>}
      </div>
      {askingVersion && <VariantDialog close={() => setAskingVersion(null)} pick={pickVersion} />}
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
