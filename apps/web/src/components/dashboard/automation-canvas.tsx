"use client";

import { useId, useRef, type ReactNode } from "react";
import { triggerIcon } from "@/dashboard/automation-starters";
import {
  dayLabel, emailName, findStep, MAX_STEPS, waitLength,
  type InsertPoint, type NewStep, type WorkflowIssue, type WorkflowStep,
} from "@/dashboard/automation-workflow";
import { checkPaths, checkQuestion, sentenceCase, triggerText } from "@/dashboard/automation-words";
import type { AutomationDetail } from "@/dashboard/automations-api";
import { EmailPicture } from "./automation-email-panel";
import { AutomationIcon } from "./automation-shared";
import { Icon } from "./icon";
import { ActionPopover } from "./segment-actions";
import { positionSegmentPopover } from "./segment-shared";
import { Button } from "./ui";
import css from "./automations.module.css";
import table from "./segments.module.css";

export type StepType = NewStep["type"];
export type CanvasActions = {
  select: (id: string) => void;
  add: (type: StepType, at: InsertPoint) => void;
  editEmail: (stepId: string) => void;
  replaceEmail: (stepId: string) => void;
  remove: (stepId: string) => void;
};
type CanvasProps = CanvasActions & { automation: AutomationDetail; selected: string | null; issues: WorkflowIssue[] };

const stepChoices: { type: StepType; icon: string; tone: "orange" | "grey" | "blue" | "green"; label: string; detail: string }[] = [
  { type: "EMAIL", icon: "mail", tone: "orange", label: "Send an email", detail: "A new one, or one you already have" },
  { type: "WAIT", icon: "clock", tone: "grey", label: "Wait", detail: "Hours, days or weeks" },
  { type: "CHECK", icon: "branch", tone: "blue", label: "Check something", detail: "Do one thing if yes, another if no" },
  { type: "ADD_TAG", icon: "tag", tone: "green", label: "Add a tag", detail: "Mark the reader for later" },
];

/** The steps from top to bottom. A check splits them into two paths, which each go on by themselves. */
export function AutomationCanvas(props: CanvasProps) {
  const { graph, names } = props.automation;
  const startIssue = props.issues.find((issue) => issue.stepId === null && /^(trigger|audience)/.test(issue.path));
  return (
    <div className={css.canvas}>
      <button type="button" className={css.step} aria-pressed={props.selected === "start"} data-problem={!!startIssue} onClick={() => props.select("start")}>
        <AutomationIcon name={triggerIcon(graph.trigger.type)} tone="green" />
        <span>
          <small>Starts when</small>
          <strong>{sentenceCase(triggerText(graph.trigger, names))}</strong>
          {startIssue && <em>{startIssue.message}</em>}
        </span>
      </button>
      {graph.first ? <Path {...props} id={graph.first} from={{ after: null, path: "next" }} done={<Done />} /> : <FirstStep add={props.add} />}
    </div>
  );
}

function FirstStep({ add }: Pick<CanvasActions, "add">) {
  const at: InsertPoint = { after: null, path: "next" };
  return (
    <>
      <span className={css.line} />
      <div className={css.firstStep}>
        <strong>What should happen first?</strong>
        <div>
          <Button variant="primary" onClick={() => add("EMAIL", at)}><Icon name="mail" size={15} /> Send an email</Button>
          <Button onClick={() => add("WAIT", at)}><Icon name="clock" size={15} /> Wait a while</Button>
        </div>
      </div>
      <span className={css.line} />
      <Done />
    </>
  );
}
const Done = () => <p className={css.done}><Icon name="check" size={15} /> Done. They keep getting your normal newsletters.</p>;

function Path({ id, from, done, ...props }: CanvasProps & { id: string | null; from: InsertPoint; done: ReactNode }) {
  const { graph } = props.automation;
  const step = findStep(graph, id);
  const full = graph.steps.length >= MAX_STEPS;
  if (!step || step.type === "END")
    return (
      <>
        <AddStep at={from} add={props.add} full={full} last />
        {step?.stopsEmails ? (
          <div className={css.step} data-still>
            <AutomationIcon name="pause" tone="red" />
            <span><small>Then</small><strong>Stop emailing them</strong></span>
          </div>
        ) : done}
      </>
    );
  return (
    <>
      <AddStep at={from} add={props.add} full={full} />
      <StepCard {...props} step={step} />
      {step.type === "CHECK" ? <Branches {...props} step={step} />
        : <Path {...props} id={step.next} from={{ after: step.id, path: "next" }} done={done} />}
    </>
  );
}

function Branches({ step, ...props }: CanvasProps & { step: Extract<WorkflowStep, { type: "CHECK" }> }) {
  const words = checkPaths(props.automation.graph, step.rule);
  return (
    <div className={css.branches}>
      {(["yes", "no"] as const).map((path) => (
        <div key={path} role="group" aria-label={words[path]}>
          <span className={css.branchLabel} data-path={path}>{words[path]}</span>
          <Path {...props} id={step[path]} from={{ after: step.id, path }} done={(
            <div className={css.step} data-still>
              <AutomationIcon name="check" tone={path === "yes" ? "green" : "grey"} />
              <span><strong>{!step[path] && path === "yes" ? words.done : "Done"}</strong><small>Nothing more to send</small></span>
            </div>
          )} />
        </div>
      ))}
    </div>
  );
}

function StepCard({ step, automation, selected, issues, ...actions }: CanvasProps & { step: WorkflowStep }) {
  const { graph, emails, names } = automation;
  const pressed = selected === step.id;
  const select = () => actions.select(step.id);
  const problem = issues.find((issue) => issue.stepId === step.id);
  if (step.type === "WAIT")
    return (
      <button type="button" className={css.wait} aria-pressed={pressed} onClick={select}>
        <Icon name="clock" size={15} /> Wait {waitLength(step)} <Icon name="down" size={13} />
      </button>
    );
  if (step.type === "EMAIL") {
    const email = emails[step.id];
    const name = emailName(graph, step.id);
    const missing = !!email && !email.subject.trim();
    return (
      <div className={css.stepRow}>
        <span className={css.day}>{dayLabel(graph, step.id)}</span>
        <div className={css.step} data-pressed={pressed} data-problem={missing || !!problem}>
          <button type="button" className={css.stepButton} aria-pressed={pressed} onClick={select}>
            <AutomationIcon name="mail" tone={missing ? "red" : "orange"} />
            <span>
              <small>{name}</small>
              <strong>{email ? email.subject.trim() || "No subject yet" : step.emailRevisionId ? "Getting your email…" : "No email picked yet"}</strong>
              {problem && !missing && <em>{problem.message}</em>}
            </span>
            {email && !missing && <span className={css.thumb}><EmailPicture email={email} /></span>}
          </button>
          {missing ? <Button variant="danger" onClick={select}>Add subject</Button> : (
            <ActionPopover label={"More for " + name} triggerContent={<Icon name="more" size={16} />}>
              <button type="button" disabled={!email} onClick={() => actions.editEmail(step.id)}><Icon name="edit" size={16} /> Change the email</button>
              <button type="button" onClick={() => actions.replaceEmail(step.id)}><Icon name="copy" size={16} /> Use another</button>
              <hr />
              <button type="button" className={table.deleteMenuItem} onClick={() => actions.remove(step.id)}><Icon name="trash" size={16} /> Remove</button>
            </ActionPopover>
          )}
        </div>
      </div>
    );
  }
  const check = step.type === "CHECK";
  const title = step.type === "CHECK" ? checkQuestion(graph, step.rule, names)
    : step.type === "ADD_TAG" && step.tagId ? names[step.tagId] ?? "A deleted tag" : "Pick a tag";
  return (
    <button type="button" className={css.step} aria-pressed={pressed} data-problem={!!problem} onClick={select}>
      <AutomationIcon name={check ? "branch" : "tag"} tone={check ? "blue" : "green"} />
      <span><small>{check ? "Check" : "Add a tag"}</small><strong>{title}</strong>{problem && <em>{problem.message}</em>}</span>
    </button>
  );
}

function AddStep({ at, add, full, last = false }: { at: InsertPoint; add: CanvasActions["add"]; full: boolean; last?: boolean }) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <div className={css.addLine} data-last={last}>
      <button ref={trigger} type="button" className={css.addButton} popoverTarget={id} disabled={full}
        aria-label="Add a step" title={full ? `An automation can have up to ${MAX_STEPS} steps` : "Add a step"}>
        <Icon name="plus" size={15} />
      </button>
      <div id={id} popover="auto" className={css.addMenu} aria-label="Add a step"
        onToggle={(event) => positionSegmentPopover(event.currentTarget, trigger.current, "start")}>
        {stepChoices.map((choice) => (
          <button key={choice.type} type="button" onClick={(event) => {
            event.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover();
            add(choice.type, at);
          }}>
            <AutomationIcon name={choice.icon} tone={choice.tone} />
            <span><strong>{choice.label}</strong><small>{choice.detail}</small></span>
          </button>
        ))}
      </div>
    </div>
  );
}
