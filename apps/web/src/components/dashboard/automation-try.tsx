"use client";

import { useState } from "react";
import { useAccount } from "@/dashboard/account";
import { sampleNote } from "@/dashboard/automation-source";
import { dayLabel, emailSteps, hoursBefore, plural } from "@/dashboard/automation-workflow";
import { sendTest, type AutomationDetail } from "@/dashboard/automations-api";
import { useDashboard } from "@/dashboard/store";
import { AutomationDialog, AutomationNote, Choices } from "./automation-shared";
import { Icon } from "./icon";
import { errorMessage, SegmentProblem } from "./segment-shared";
import { Button, Field, type ToastMessage } from "./ui";
import css from "./automations.module.css";

const maxAddresses = 5;

export function TryDialog({ automation, close, sent }: { automation: AutomationDetail; close: () => void; sent: (message: ToastMessage) => void }) {
  const { publication } = useDashboard();
  const { me } = useAccount();
  const { graph } = automation;
  const [to, setTo] = useState([me.email]);
  const [adding, setAdding] = useState<string | null>(null);
  const [timing, setTiming] = useState<"NOW" | "REAL_WAITS">("NOW");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const emails = emailSteps(graph);
  const last = emails.reduce((latest, step) => (hoursBefore(graph, step.id) > hoursBefore(graph, latest.id) ? step : latest));
  const waits = hoursBefore(graph, last.id) > 0;
  const lastDay = dayLabel(graph, last.id).toLowerCase();
  const when = lastDay.startsWith("day") ? "on " + lastDay : lastDay;
  const who = to.length > 1 ? `${to.length} addresses` : to[0] === me.email ? "you" : to[0];

  async function send() {
    setBusy(true);
    try {
      const { sentNow, later } = await sendTest(publication.id, automation.id, { to, timing });
      const rest = later === 1 ? "The other one follows" : `The other ${later} follow`;
      sent({
        title: sentNow ? `${plural(sentNow, "email")} sent to ${who}` : `The emails to ${who} are planned`,
        detail: (later ? `${sentNow ? rest : "They go out"} after the real waits, the last one ${when}.` : "Look in your inbox in about a minute.") + sampleNote,
      });
    } catch (problem) {
      setError(errorMessage(problem));
      setBusy(false);
    }
  }
  return (
    <AutomationDialog title="Try it on me" close={close}
      detail={`You get ${emails.length === 1 ? "the email" : `all ${emails.length} emails`}, just like a reader would.`}>
      <div className={css.sendTo}>
        <strong>Send them to</strong>
        {to.map((address) => (
          <span key={address} className={css.address}>
            <span>{address}</span> {address === me.email && <small>You</small>}
            {to.length > 1 && <button type="button" aria-label={"Remove " + address} onClick={() => setTo(to.filter((item) => item !== address))}><Icon name="close" size={13} /></button>}
          </span>
        ))}
        {adding === null ? to.length < maxAddresses && (
          <Button variant="ghost" onClick={() => setAdding("")}><Icon name="plus" size={14} /> Add another email</Button>
        ) : (
          <form onSubmit={(event) => {
            event.preventDefault();
            const address = adding.trim();
            if (!to.includes(address)) setTo([...to, address]);
            setAdding(null);
          }}>
            <Field label="Another email"><input type="email" required autoFocus maxLength={254} value={adding} onChange={(event) => setAdding(event.target.value)} /></Field>
            <Button type="submit">Add</Button>
          </form>
        )}
      </div>
      {waits && (
        <Choices showLabel label="When?" value={timing} onChange={setTiming} options={[
          { value: "NOW", title: "All at once", detail: "Skips the waits. Best for a quick look." },
          { value: "REAL_WAITS", title: "With the real waits", detail: hoursBefore(graph, emails[0].id) ? `The last one ${when}.` : `Email 1 now, the last one ${when}.` },
        ]} />
      )}
      <AutomationNote>Your readers get nothing, and this does not count in your results.</AutomationNote>
      <SegmentProblem error={error} />
      <div className={css.dialogActions}>
        <Button onClick={close}>Cancel</Button>
        <Button variant="primary" disabled={busy} onClick={() => void send()}>{busy ? "Sending…" : `Send ${plural(emails.length, "email")} to ${who === "you" ? "me" : who}`}</Button>
      </div>
    </AutomationDialog>
  );
}
