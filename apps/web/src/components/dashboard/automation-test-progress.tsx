"use client";

import { useEffect, useState } from "react";
import { isGone } from "@/dashboard/automation-requests";
import { emailName, findStep, plural, type WorkflowGraph } from "@/dashboard/automation-workflow";
import { getTest, type AutomationDetail, type TestMessage, type TestRun } from "@/dashboard/automations-api";
import { useDashboard } from "@/dashboard/store";
import { AutomationDialog, AutomationNote } from "./automation-shared";
import { Icon } from "./icon";
import { errorMessage, SegmentProblem } from "./segment-shared";
import { Button } from "./ui";
import css from "./automations.module.css";

const time = (value: string) => new Date(value).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const statusText = ({ state, later, at, reason }: TestMessage) =>
  state === "SENT" ? "Sent" : state === "WAITING" ? (later ? `Goes out ${time(at)}` : "On its way") : reason ?? (state === "UNKNOWN" ? "It may have arrived" : "Not sent");

function title({ finished, sent, messages }: TestRun) {
  if (!finished) return "Your test is running";
  if (sent === messages.length) return sent === 1 ? "Your test email is sent" : `All ${sent} test emails are sent`;
  return sent ? `${sent} of ${messages.length} test emails are sent` : "Your test was not sent";
}

/** Asks again while an email is on its way, and stops when the next one is for later. */
function useTest(automationId: string, testId: string) {
  const { publication } = useDashboard();
  const [run, setRun] = useState<TestRun | null>(null);
  const [problem, setProblem] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    let timer: number | undefined;
    const ask = () => getTest(publication.id, automationId, testId).then(
      (next) => {
        if (!active) return;
        setRun(next);
        setProblem(null);
        if (next.messages.some(({ state, later }) => state === "WAITING" && !later)) timer = window.setTimeout(ask, 2500);
      },
      (error: unknown) => { if (active) setProblem(error); },
    );
    void ask();
    return () => { active = false; window.clearTimeout(timer); };
  }, [publication.id, automationId, testId, attempt]);
  return { run, problem, retry: () => setAttempt((value) => value + 1) };
}

export function TestProgress({ automation: { id, graph }, testId, again, close, openStep }: {
  automation: AutomationDetail;
  testId: string;
  /** Back to the form. Until a new test starts, this one is kept, unless it is gone. */
  again: (gone: boolean) => void;
  close: () => void;
  openStep: (stepId: string) => void;
}) {
  const { run, problem, retry } = useTest(id, testId);
  const gone = isGone(problem);
  const steps = [...new Set(run?.messages.map(({ stepId }) => stepId))];
  const later = run?.messages.filter((message) => message.later).length ?? 0;
  return (
    <AutomationDialog title={run ? title(run) : "Your last test"} close={close}
      detail={run && (later ? `${plural(later, "email")} still ${later === 1 ? "waits" : "wait"}. You can close this and look again later.` : `Started ${time(run.startedAt)}.`)}>
      {!run && !problem && <p role="status">Looking at your test…</p>}
      {gone ? <p>This test is no longer kept. Send a new one.</p>
        : !!problem && <SegmentProblem error={errorMessage(problem)} retry={retry} />}
      {run && !gone && (
        <ul className={css.checked} aria-live="polite">
          {steps.map((stepId) => (
            <TestedEmail key={stepId} graph={graph} messages={run.messages.filter((message) => message.stepId === stepId)} open={() => openStep(stepId)} />
          ))}
        </ul>
      )}
      {!!run?.sent && <AutomationNote>Look in your inbox, and in spam too. The subject starts with “[Test]”.</AutomationNote>}
      <div className={css.dialogActions}>
        <Button onClick={() => again(gone)}>Send a new test</Button>
        <Button variant="primary" onClick={close}>Close</Button>
      </div>
    </AutomationDialog>
  );
}

function TestedEmail({ graph, messages, open }: { graph: WorkflowGraph; messages: TestMessage[]; open: () => void }) {
  const [{ stepId, subject }] = messages;
  const failed = messages.some(({ state }) => state === "NOT_SENT" || state === "UNKNOWN");
  const here = !!findStep(graph, stepId);
  return (
    <li data-problem={failed}>
      <Icon name={failed ? "info" : messages.every(({ state }) => state === "SENT") ? "check" : "clock"} size={16} />
      <span>
        <strong>{here ? emailName(graph, stepId) + ": " : ""}{subject || "No subject"}</strong>
        {messages.map((message) => <small key={message.to}>{message.to}: {statusText(message)}</small>)}
        {messages.some(({ canFix }) => canFix) && here && <button type="button" onClick={open}>Show me this email</button>}
      </span>
    </li>
  );
}
