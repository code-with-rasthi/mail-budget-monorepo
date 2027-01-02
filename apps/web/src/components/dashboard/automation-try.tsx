"use client";

import { useState } from "react";
import { useAccount } from "@/dashboard/account";
import { keepLastTest, lastTest } from "@/dashboard/automation-last-test";
import { testIssues } from "@/dashboard/automation-live";
import { automationsConnected, sampleNote } from "@/dashboard/automation-source";
import { dayLabel, emailSteps, hoursBefore, plural, type WorkflowIssue } from "@/dashboard/automation-workflow";
import { sendSampleTest, startTest, type AutomationDetail, type TestInput } from "@/dashboard/automations-api";
import { useDashboard } from "@/dashboard/store";
import { AutomationDialog, AutomationNote, Choices } from "./automation-shared";
import type { ChangeAutomation } from "./automation-state";
import { TestProgress } from "./automation-test-progress";
import { Icon } from "./icon";
import { errorMessage, SegmentProblem } from "./segment-shared";
import { Button, Field, type ToastMessage } from "./ui";
import css from "./automations.module.css";

const maxAddresses = 5;

type TryProps = {
  automation: AutomationDetail;
  change: ChangeAutomation;
  /** The last change was refused, so a test would leave it out. */
  notSaved: boolean;
  problems: (issues: WorkflowIssue[]) => void;
  openStep: (stepId: string) => void;
  close: () => void;
  sent: (message: ToastMessage) => void;
};

/** The form for a test, or how the last one is going. */
export function TryDialog(props: TryProps) {
  const { me } = useAccount();
  const { automation, close, openStep } = props;
  const [testId, setTestId] = useState(() => (automationsConnected ? lastTest(me.id, automation.id) : null));
  const keep = (next: string | null) => { keepLastTest(me.id, automation.id, next); setTestId(next); };
  return testId ? <TestProgress key={testId} automation={automation} testId={testId} again={(gone) => (gone ? keep(null) : setTestId(null))} close={close} openStep={openStep} />
    : <TryForm {...props} started={keep} />;
}

function TryForm({ automation, change, notSaved, problems, close, sent, started }: TryProps & { started: (testId: string) => void }) {
  const { publication } = useDashboard();
  const { me } = useAccount();
  const { graph } = automation;
  const [to, setTo] = useState([me.email]);
  const [adding, setAdding] = useState<string | null>(null);
  const [timing, setTiming] = useState<TestInput["timing"]>("NOW");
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
    setError("");
    try {
      if (automationsConnected) {
        let testId = "";
        // After the changes that are still being saved.
        await change(async (current) => { testId = await startTest(publication.id, current, { to, timing }); return current; }, true);
        return started(testId);
      }
      const { sentNow, later } = await sendSampleTest(publication.id, automation.id, { to, timing });
      const rest = later === 1 ? "The other one follows" : `The other ${later} follow`;
      sent({
        title: sentNow ? `${plural(sentNow, "email")} sent to ${who}` : `The emails to ${who} are planned`,
        detail: (later ? `${sentNow ? rest : "They go out"} after the real waits, the last one ${when}.` : "Look in your inbox in about a minute.") + sampleNote,
      });
    } catch (problem) {
      const issues = testIssues(problem);
      if (issues.length) return problems(issues);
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
            const address = adding.trim().toLowerCase();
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
      {automationsConnected && (!me.emailVerified || to.some((address) => address !== me.email)) && (
        <AutomationNote>Other people can get 30 test emails an hour from you together, and 20 a day each.{!me.emailVerified && " Your own address is not confirmed yet, so it counts too."}</AutomationNote>
      )}
      {notSaved && <AutomationNote tone="yellow">Your last change is not saved, so a test would not have it. Save it first.</AutomationNote>}
      <SegmentProblem error={error} />
      <div className={css.dialogActions}>
        <Button onClick={close}>Cancel</Button>
        <Button variant="primary" disabled={busy || notSaved || !to.length} onClick={() => void send()}>{busy ? "Sending…" : `Send ${plural(emails.length, "email")} to ${who === "you" ? "me" : who}`}</Button>
      </div>
    </AutomationDialog>
  );
}
