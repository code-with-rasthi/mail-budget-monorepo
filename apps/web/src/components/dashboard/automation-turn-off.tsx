"use client";

import { useCallback, useState } from "react";
import { automationsConnected } from "@/dashboard/automation-source";
import { lengthInDays } from "@/dashboard/automation-workflow";
import { getAutomation, turnOff, type AutomationDetail, type DrainMode } from "@/dashboard/automations-api";
import { useDashboard } from "@/dashboard/store";
import { AutomationDialog, AutomationNote, Choices, count, shortDate } from "./automation-shared";
import { errorMessage, SegmentProblem, useLoad } from "./segment-shared";
import { Button } from "./ui";
import css from "./automations.module.css";

/** What happens now to the readers who were inside when it was turned off. */
export function afterTurningOff({ drainMode, drainsUntil }: AutomationDetail, inside: number) {
  if (!inside) return drainMode === "STOP" ? "The readers who were inside get nothing more from it." : "New readers do not get these emails.";
  const who = inside === 1 ? "The reader inside" : `The ${count(inside)} readers inside`;
  if (drainMode === "FINISH" && drainsUntil) return `${who} ${inside === 1 ? "gets" : "get"} their last emails by ${shortDate(drainsUntil)}.`;
  if (drainMode === "FINISH") return `${who} still ${inside === 1 ? "gets" : "get"} their last emails.`;
  if (drainMode === "STOP") return `${who} ${inside === 1 ? "gets" : "get"} nothing more from this one.`;
  return "New readers do not get these emails.";
}

const lastDay = ({ live, graph }: AutomationDetail) => {
  const date = new Date();
  date.setDate(date.getDate() + lengthInDays((live ?? { graph }).graph));
  return shortDate(date.toISOString());
};

export function TurnOffDialog({ id, close, done }: { id: string; close: () => void; done: (automation: AutomationDetail) => void }) {
  const { publication } = useDashboard();
  const load = useCallback(() => getAutomation(publication.id, id), [publication.id, id]);
  const { data, error: loadError, refresh } = useLoad(load);
  const [readers, setReaders] = useState<DrainMode>("FINISH");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inside = data?.metrics.inside ?? 0;

  async function confirm() {
    if (!data) return;
    setBusy(true);
    try {
      done(await turnOff(publication.id, data, readers));
    } catch (problem) {
      setError(errorMessage(problem));
      setBusy(false);
      // Someone else may have changed it, so the next try starts from what is saved now.
      if (automationsConnected) refresh();
    }
  }
  return (
    <AutomationDialog title={data ? `Turn off ${data.name}?` : "Turn it off?"} detail="New readers will not get these emails anymore." close={close}>
      {!data && !loadError && <p role="status">Loading…</p>}
      {inside > 0 && data && (
        <Choices showLabel label={inside === 1 ? "What about the reader inside?" : `What about the ${count(inside)} readers inside?`}
          value={readers} onChange={setReaders} options={[
            { value: "FINISH", title: "Let them finish", detail: `They still get their last emails${automationsConnected ? "" : `, until ${lastDay(data)}`}.` },
            { value: "STOP", title: "Stop for them too", detail: "They get nothing more from this one." },
          ]} />
      )}
      {automationsConnected && data?.trigger.type === "SIGNUP" && (
        <AutomationNote tone="yellow">Your older welcome email does not turn on by itself. Check it in your email settings, or new readers may get no welcome.</AutomationNote>
      )}
      <SegmentProblem error={error || loadError} retry={loadError ? refresh : undefined} />
      <div className={css.dialogActions}>
        <Button onClick={close}>Keep it on</Button>
        <Button variant="primary" disabled={busy || !data} onClick={() => void confirm()}>{busy ? "Turning off…" : "Turn off"}</Button>
      </div>
    </AutomationDialog>
  );
}
