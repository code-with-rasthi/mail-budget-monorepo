"use client";

import Link from "next/link";
import { useState } from "react";
import { emailSteps, hoursBefore, plural, type WorkflowGraph, type WorkflowIssue } from "@/dashboard/automation-workflow";
import { issueText, journeySentence, triggerDoes, triggerText } from "@/dashboard/automation-words";
import { preflight, type ActivateInput, type AutomationDetail, type Preflight } from "@/dashboard/automations-api";
import { useDashboard } from "@/dashboard/store";
import { AutomationDialog, AutomationIcon, AutomationNote, automationPath, automationsPath, Choices, count } from "./automation-shared";
import { Icon } from "./icon";
import { errorMessage, SegmentProblem, useLoad } from "./segment-shared";
import { Button } from "./ui";
import css from "./automations.module.css";
import s from "./dashboard.module.css";

type Audience = ActivateInput["audience"];
type WelcomePolicy = NonNullable<ActivateInput["welcomePolicy"]>;

const startsToday = (graph: WorkflowGraph) => {
  const first = emailSteps(graph)[0];
  return first && !hoursBefore(graph, first.id) ? "get Email 1 today" : "start today";
};

/** From "Ready to turn on?" to "It is on", with what can go wrong on the way. */
export function TurnOnFlow({ load, activate, problems, close, done }: {
  load: () => Promise<AutomationDetail>;
  activate: (input: ActivateInput) => Promise<AutomationDetail>;
  /** Shows what has to be fixed on the steps. Without it, this dialog lists it. */
  problems?: (issues: WorkflowIssue[]) => void;
  close: () => void;
  /** Called as soon as it is on. The dialog stays open to say so. */
  done?: () => void;
}) {
  const { publication } = useDashboard();
  const [check] = useState(() => async () => {
    const automation = await load();
    const result = await preflight(publication.id, automation.id);
    if (result.issues.length) problems?.(result.issues);
    return { automation, result };
  });
  const { data, error: loadError, refresh } = useLoad(check);
  const [audience, setAudience] = useState<Audience>("FUTURE");
  const [welcome, setWelcome] = useState<WelcomePolicy>("REPLACE");
  const [askWelcome, setAskWelcome] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  const [on, setOn] = useState<AutomationDetail | null>(null);

  if (!data)
    return (
      <AutomationDialog title="Ready to turn on?" close={close}>
        {loadError ? <SegmentProblem error={loadError} retry={refresh} /> : <p role="status">Checking your emails and links…</p>}
      </AutomationDialog>
    );
  const { automation, result } = data;
  const recent = result.affectedReaders.last30Days;
  if (on) return <IsOnDialog automation={on} recent={audience === "FUTURE" ? 0 : recent} close={close} />;
  if (result.issues.length)
    return (
      <AutomationDialog title="Not ready yet" detail="Fix this first, then turn it on." close={close}>
        <ul className={css.problems}>{result.issues.map((issue) => <li key={issue.code + issue.stepId + issue.path}>{issueText(automation.graph, issue)}</li>)}</ul>
        <div className={css.dialogActions}>
          <Button onClick={close}>Close</Button>
          <Link className={`${s.button} ${s.primary} ${css.linkButton}`} href={automationPath(automation.id)}>Open the steps</Link>
        </div>
      </AutomationDialog>
    );

  async function turnOn() {
    setBusy(true);
    try {
      setOn(await activate({
        expectedRevision: automation.revision, confirmationId: result.confirmationId, audience,
        welcomePolicy: result.welcomeEmailOn ? welcome : null,
      }));
      done?.();
    } catch (problem) {
      setFailed(errorMessage(problem));
    }
    setBusy(false);
  }
  if (failed)
    return (
      <AutomationDialog title="It did not turn on" detail={failed} close={close}>
        <div className={css.dialogActions}>
          <Button onClick={close}>Close</Button>
          <Button variant="primary" disabled={busy} onClick={() => void turnOn()}>{busy ? "Trying again…" : "Try again"}</Button>
        </div>
      </AutomationDialog>
    );
  const button = <Button variant="primary" disabled={busy} onClick={() => (result.welcomeEmailOn && !askWelcome ? setAskWelcome(true) : void turnOn())}>{busy ? "Turning on…" : "Turn on"}</Button>;
  if (askWelcome)
    return (
      <AutomationDialog title="New readers would get two welcomes" detail="Your older welcome email is still on." close={close}>
        <Choices label="Which welcome should they get?" value={welcome} onChange={setWelcome} options={[
          { value: "REPLACE", title: "Send only this new one", detail: "We turn the older email off. You can bring it back." },
          { value: "BOTH", title: "Send both", detail: "New readers get two emails right away." },
        ]} />
        <div className={css.dialogActions}><Button onClick={() => setAskWelcome(false)}>Back</Button>{button}</div>
      </AutomationDialog>
    );
  return (
    <AutomationDialog title="Ready to turn on?" detail={journeySentence(automation.graph, automation.names)} close={close}>
      <Checked result={result} />
      {result.otherSignupAutomations.length > 0 && (
        <AutomationNote>“{result.otherSignupAutomations.join("” and “")}” also starts when someone signs up. New readers get both.</AutomationNote>
      )}
      <Choices showLabel label="Who should get it?" value={audience} onChange={setAudience} options={[
        { value: "FUTURE", title: "Only new readers, from now on", detail: `About ${count(result.affectedReaders.future)} people each month.` },
        ...(recent > 0 ? [{
          value: "INCLUDE_LAST_30_DAYS" as const, title: "Also people from the last 30 days",
          detail: `${plural(recent, "reader")}. They ${startsToday(automation.graph)}.`,
        }] : []),
      ]} />
      <div className={css.dialogActions}><Button onClick={close}>Keep editing</Button>{button}</div>
    </AutomationDialog>
  );
}

function Checked({ result }: { result: Preflight }) {
  if (!result.emails) return null;
  return (
    <ul className={css.checked}>
      <li>
        <Icon name="check" size={16} />
        <span><strong>{result.emails === 1 ? "1 email is ready" : result.emails + " emails are ready"}</strong><small>{result.emails === 1 ? "It has" : "Each one has"} a subject and preview text.</small></span>
      </li>
      {result.links > 0 && (
        <li>
          <Icon name="check" size={16} />
          <span><strong>{result.links === 1 ? "The link works" : `All ${result.links} links work`}</strong><small>Checked just now.</small></span>
        </li>
      )}
    </ul>
  );
}

export function IsOnDialog({ automation, recent = 0, close }: { automation: AutomationDetail; recent?: number; close: () => void }) {
  const { graph, names, name, id } = automation;
  const first = emailSteps(graph)[0];
  const next = !first ? "starts this automation" : hoursBefore(graph, first.id) ? "gets Email 1 after the first wait" : "gets Email 1 right away";
  const who = triggerText(graph.trigger, names).startsWith("a free reader") ? "free reader" : "person";
  return (
    <AutomationDialog title={name + " is on"} close={close}>
      <div className={css.isOn}>
        <AutomationIcon name="check" tone="green" size={24} />
        {recent > 0 && <p><strong>{count(recent)} readers from the last 30 days {startsToday(graph)}.</strong></p>}
        <p>The next {who} who {triggerDoes(graph.trigger, names)} {next}. You do not have to do anything.</p>
      </div>
      <div className={css.dialogActions}>
        <Link className={`${s.button} ${s.secondary}`} href={automationsPath} onClick={close}>Back to my list</Link>
        <Link className={`${s.button} ${s.primary} ${css.linkButton}`} href={automationPath(id, "results")} onClick={close}>See results</Link>
      </div>
    </AutomationDialog>
  );
}
