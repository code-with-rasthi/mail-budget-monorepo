"use client";

import { useState } from "react";
import { needsNewCheck } from "@/dashboard/automation-live";
import { keepUndo } from "@/dashboard/automation-undo";
import { plural, type WorkflowIssue } from "@/dashboard/automation-workflow";
import { issueText } from "@/dashboard/automation-words";
import { checkChanges, getAutomation, publishChanges, type AutomationDetail, type Preflight, type PublishInput } from "@/dashboard/automations-api";
import { useDashboard } from "@/dashboard/store";
import { AutomationDialog, AutomationNote, Choices } from "./automation-shared";
import type { ChangeAutomation } from "./automation-state";
import { errorMessage, SegmentProblem, useLoad } from "./segment-shared";
import { Button } from "./ui";
import css from "./automations.module.css";

type Props = {
  change: ChangeAutomation;
  problems: (issues: WorkflowIssue[]) => void;
  close: () => void;
  /** Takes away an older message, so that the undo is seen. */
  published: () => void;
};

/** Gives readers what was changed while it was on. The API does not say what differs, so this does not either. */
export function PublishDialog({ change, problems, close, published }: Props) {
  const { publication } = useDashboard();
  const [check] = useState(() => async () => {
    // After the changes that are still being saved.
    const automation = await change((current) => getAutomation(publication.id, current.id), true);
    const result = await checkChanges(publication.id, automation);
    if (result.issues.length) problems(result.issues);
    return { automation, result };
  });
  const { data, error: loadError, pending, refresh } = useLoad(check);
  const [readers, setReaders] = useState<PublishInput["readers"]>("EVERYONE");
  const [welcome, setWelcome] = useState<"REPLACE" | "BOTH">("REPLACE");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [checkedAgain, setCheckedAgain] = useState(false);

  if (!data || pending)
    return (
      <AutomationDialog title="Save your change?" close={close}>
        {loadError && !pending ? <SegmentProblem error={loadError} retry={refresh} /> : <p role="status">Checking your emails and links…</p>}
      </AutomationDialog>
    );
  const { automation, result } = data;
  if (result.blocked)
    return (
      <AutomationDialog title="Your change has to wait" detail="Automations are paused at Publinn right now. Your change stays saved here, and readers do not get it yet." close={close}>
        <div className={css.dialogActions}><Button variant="primary" onClick={close}>Close</Button></div>
      </AutomationDialog>
    );
  const waiting = result.insideCanGet ?? 0;
  const chosen = waiting ? readers : "NEW_READERS";

  async function save() {
    if (!result.confirmationId) return;
    setBusy(true);
    setError("");
    try {
      const { id, name, undo } = await change((current) => publishChanges(publication.id, current, {
        expectedRevision: automation.revision, confirmationId: result.confirmationId!, readers: chosen,
        welcomePolicy: result.welcomeEmailOn ? welcome : null,
      }), true);
      published();
      if (undo) keepUndo({
        ...undo, publicationId: publication.id, id, name, kind: "published", title: "Change saved",
        stays: result.welcomeEmailOn && welcome === "REPLACE" ? "Your older welcome email stays off. You can turn it on in your email settings." : undefined,
        detail: chosen === "EVERYONE" ? `New readers get it, and ${plural(waiting, "reader")} inside too.` : "Only new readers get it.",
      });
      close();
    } catch (problem) {
      if (needsNewCheck(problem)) {
        setCheckedAgain(true);
        refresh();
      } else setError(errorMessage(problem));
      setBusy(false);
    }
  }
  return (
    <AutomationDialog title="Save your change?" detail="New readers then get the steps and emails as you see them here." close={close}>
      {checkedAgain && <AutomationNote tone="yellow">Something changed since the last check, so we checked again. Look at it before you save.</AutomationNote>}
      {result.warnings.map((warning) => <AutomationNote key={warning.code + warning.stepId} tone="yellow">{issueText(automation.graph, warning)}</AutomationNote>)}
      <Inside automation={automation} result={result} readers={readers} setReaders={setReaders} />
      {result.welcomeEmailOn && (
        <Choices showLabel label="Your older welcome email is still on. Which welcome should new readers get?" value={welcome} onChange={setWelcome} options={[
          { value: "REPLACE", title: "Send only this new one", detail: "We turn the older email off. You can bring it back." },
          { value: "BOTH", title: "Send both", detail: "New readers get two emails right away." },
        ]} />
      )}
      <SegmentProblem error={error} />
      <div className={css.dialogActions}>
        <Button onClick={close}>Keep editing</Button>
        <Button variant="primary" disabled={busy || !result.confirmationId} onClick={() => void save()}>{busy ? "Saving…" : "Save change"}</Button>
      </div>
    </AutomationDialog>
  );
}

/** Readers inside can only get new words of emails. After other changes they stay on the older steps. */
function Inside({ automation, result: { insideCanGet }, readers, setReaders }: {
  automation: AutomationDetail;
  result: Preflight;
  readers: PublishInput["readers"];
  setReaders: (readers: PublishInput["readers"]) => void;
}) {
  const inside = automation.metrics.inside ?? 0;
  if (!inside) return <p>Nobody is inside right now.</p>;
  const them = inside === 1 ? "The reader inside keeps" : `The ${plural(inside, "reader")} inside keep`;
  if (insideCanGet === null) return <AutomationNote>{them} the older version, because you changed more than the text of emails.</AutomationNote>;
  if (!insideCanGet) return <AutomationNote>{them} the older version. They already had the emails you changed.</AutomationNote>;
  return (
    <Choices showLabel label="Who gets the change?" value={readers} onChange={setReaders} options={[
      { value: "EVERYONE", title: `Also ${plural(insideCanGet, "reader")} inside`, detail: "For the emails they have not had yet. New readers get it too." },
      { value: "NEW_READERS", title: "Only new readers", detail: `${them} the older version.` },
    ]} />
  );
}
