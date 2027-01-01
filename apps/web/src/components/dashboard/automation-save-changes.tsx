"use client";

import { useState } from "react";
import { describeChanges, joinWords } from "@/dashboard/automation-words";
import type { WorkflowIssue } from "@/dashboard/automation-workflow";
import { preflight, publishSample, undoSamplePublish, type AutomationDetail } from "@/dashboard/automations-api";
import { useDashboard } from "@/dashboard/store";
import { AutomationDialog, Choices, count } from "./automation-shared";
import type { ChangeAutomation } from "./automation-state";
import { errorMessage, SegmentProblem } from "./segment-shared";
import { Button, type ToastMessage } from "./ui";
import css from "./automations.module.css";

/** The samples only. PublishDialog is for the API. */
export function SaveChangesDialog({ automation, change, problems, close, show, undone }: {
  automation: AutomationDetail;
  change: ChangeAutomation;
  problems: (issues: WorkflowIssue[]) => void;
  close: () => void;
  show: (message: ToastMessage) => void;
  undone: () => void;
}) {
  const { publication } = useDashboard();
  const { live } = automation;
  const inside = automation.metrics.inside ?? 0;
  const [readers, setReaders] = useState<"EVERYONE" | "NEW_READERS">("EVERYONE");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const them = inside === 1 ? "The reader inside" : `The ${count(inside)} readers inside`;
  const older = `${them} ${inside === 1 ? "gets" : "get"} the older one.`;

  async function save() {
    setBusy(true);
    try {
      const { issues } = await preflight(publication.id, automation);
      if (issues.length) return problems(issues);
      await change((current) => publishSample(publication.id, current.id, current.revision, readers), true);
      close();
      show({
        title: "Change saved",
        detail: !inside ? "All new readers get it." : readers === "EVERYONE" ? "New readers and everyone still inside get it." : "Only new readers get it. " + older,
        action: {
          label: "Undo",
          onClick: () => void change((current) => undoSamplePublish(publication.id, current.id)).then(
            () => {
              undone();
              show({ title: "Your change is undone", detail: "Readers get the older version again." });
            },
            (problem) => show({ title: "That did not work", detail: errorMessage(problem), tone: "error" }),
          ),
        },
      });
    } catch (problem) {
      setError(errorMessage(problem));
      setBusy(false);
    }
  }
  return (
    <AutomationDialog title="Save your change?" detail={live && `You changed ${joinWords(describeChanges(live, automation))}.`} close={close}>
      {inside > 0 ? (
        <Choices label="Who gets the change?" value={readers} onChange={setReaders} options={[
          { value: "EVERYONE", title: "For everyone who has not got it yet", detail: `${them}, and all new readers.` },
          { value: "NEW_READERS", title: "Only for new readers", detail: older },
        ]} />
      ) : <p>All new readers get it. Nobody is inside right now.</p>}
      <SegmentProblem error={error} />
      <div className={css.dialogActions}>
        <Button onClick={close}>Keep editing</Button>
        <Button variant="primary" disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Save change"}</Button>
      </div>
    </AutomationDialog>
  );
}
