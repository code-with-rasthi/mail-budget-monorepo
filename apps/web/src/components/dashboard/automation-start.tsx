"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useCallback, useEffect, useState } from "react";
import { starters, startChoices, startGroups, triggerIcon, type Starter, type StarterKey } from "@/dashboard/automation-starters";
import { orderedSteps, waitLength, type TriggerType } from "@/dashboard/automation-workflow";
import { journeyLength, triggerText } from "@/dashboard/automation-words";
import { createAutomation, listUnavailable } from "@/dashboard/automations-api";
import { useDashboard } from "@/dashboard/store";
import { AutomationIcon, automationPath, automationsPath, newAutomationPath } from "./automation-shared";
import { Icon } from "./icon";
import { errorMessage, SegmentProblem, useLoad } from "./segment-shared";
import { Button } from "./ui";
import css from "./automations.module.css";
import s from "./dashboard.module.css";

/** Makes the automation and opens its steps. */
function useCreate() {
  const { publication } = useDashboard();
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  // Next keeps this page while the steps are open, so make it ready for the next time.
  useEffect(() => () => setBusy(""), []);
  async function create(key: string, input: Parameters<typeof createAutomation>[2]) {
    setBusy(key);
    setError("");
    try {
      const { id } = await createAutomation(publication.id, publication.name, input);
      router.push(automationPath(id));
    } catch (problem) {
      setError(errorMessage(problem));
      setBusy("");
    }
  }
  return { busy, error, create };
}

/** Why some goals and starts cannot be picked now. The API knows again when one is made. */
function useUnavailable() {
  const { publication } = useDashboard();
  return useLoad(useCallback(() => listUnavailable(publication.id), [publication.id])).data;
}

export function NewAutomationScreen({ scratch }: { scratch: boolean }) {
  return <div className={css.page}>{scratch ? <PickStart /> : <PickGoal />}</div>;
}

function PickGoal() {
  return (
    <>
      <header className={css.startHeader}>
        <div>
          <h2>What do you want to do?</h2>
          <p>Everything is written for you. Change any part of it on the next page.</p>
        </div>
        <Link className={`${s.button} ${s.secondary}`} href={automationsPath}>Cancel</Link>
      </header>
      <Goals />
    </>
  );
}

/** The six ready-made goals and the way to start without one. */
export function Goals() {
  const { busy, error, create } = useCreate();
  const unavailable = useUnavailable()?.goals;
  return (
    <>
      <SegmentProblem error={error} />
      <div className={css.goals}>
        {starters.map((starter) => (
          <GoalCard key={starter.key} starter={starter} busy={busy === starter.key} disabled={!!busy} unavailable={unavailable?.[starter.key]}
            pick={(starterKey) => void create(starterKey, { starterKey })} />
        ))}
      </div>
      <div className={css.scratch}>
        <AutomationIcon name="plus" tone="grey" />
        <span><strong>Start from scratch</strong><small>Choose what starts it, then add your own steps.</small></span>
        <Link className={`${s.button} ${s.secondary}`} href={newAutomationPath + "?from=scratch"}>Start</Link>
      </div>
    </>
  );
}

function GoalCard({ starter, busy, disabled, unavailable, pick }: { starter: Starter; busy: boolean; disabled: boolean; unavailable?: string; pick: (key: StarterKey) => void }) {
  const first = starter.key === "welcome-new-readers";
  return (
    <button type="button" className={css.goal} data-first={first} disabled={disabled || !!unavailable} onClick={() => pick(starter.key)}>
      <span className={css.goalTop}>
        <AutomationIcon name={starter.icon} />
        {first && <span className={css.goalBadge}>Good first pick</span>}
      </span>
      <strong>{starter.name}</strong>
      <span className={css.quiet}>{starter.when}</span>
      <StepChain starter={starter} />
      <span className={css.goalLength} role={busy ? "status" : undefined}>{busy ? "Getting your steps ready…" : unavailable ?? journeyLength(starter.graph)}</span>
    </button>
  );
}

/** The emails and waits of a goal, in small. Checks are left out: the line has one path. */
function StepChain({ starter: { graph } }: { starter: Starter }) {
  return (
    <span className={css.chain} aria-hidden="true">
      <i data-tone="green"><Icon name={triggerIcon(graph.trigger.type)} size={13} /></i>
      {orderedSteps(graph).map(({ step }) => (
        <Fragment key={step.id}>
          {step.type === "EMAIL" && <i><Icon name="mail" size={13} /></i>}
          {step.type === "WAIT" && <b>{waitLength(step)}</b>}
        </Fragment>
      ))}
    </span>
  );
}

function PickStart() {
  const { busy, error, create } = useCreate();
  const unavailable = useUnavailable()?.triggers;
  const [type, setType] = useState<TriggerType>("SIGNUP");
  const picked = startChoices.find((choice) => choice.type === type)!;
  return (
    <>
      <header className={css.startHeader}>
        <div>
          <h2>When should it start?</h2>
          <p>It starts for each reader, at the moment they do this.</p>
        </div>
      </header>
      <div className={css.startGroups}>
        {startGroups.map((group) => (
          <fieldset key={group.title}>
            <legend>{group.title}</legend>
            {group.choices.map((choice) => (
              <label key={choice.type} className={css.startChoice}>
                <input className={css.hidden} type="radio" name="start" checked={type === choice.type} disabled={!!unavailable?.[choice.type]} onChange={() => setType(choice.type)} />
                <AutomationIcon name={choice.icon} tone={type === choice.type ? "orange" : "grey"} />
                <span><strong>{choice.label}</strong><small>{unavailable?.[choice.type] ?? choice.detail}</small></span>
              </label>
            ))}
          </fieldset>
        ))}
      </div>
      <SegmentProblem error={error} />
      <footer className={css.startBar}>
        <p aria-live="polite"><Icon name="bolt" size={17} /> When {triggerText(picked.trigger)}, start this automation.</p>
        <Link className={`${s.button} ${s.secondary}`} href={newAutomationPath}>Back</Link>
        <Button variant="primary" disabled={!!busy} onClick={() => void create("scratch", { trigger: picked.trigger })}>{busy ? "Opening…" : "Next"}</Button>
      </footer>
    </>
  );
}
