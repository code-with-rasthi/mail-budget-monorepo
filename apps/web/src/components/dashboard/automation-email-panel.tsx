"use client";

import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { emailPeek } from "@/dashboard/automation-emails";
import { startChoices } from "@/dashboard/automation-starters";
import { emailName, type EmailWords, type WorkflowIssue } from "@/dashboard/automation-workflow";
import { emailTiming } from "@/dashboard/automation-words";
import type { AutomationDetail, AutomationEmail } from "@/dashboard/automations-api";
import { Icon } from "./icon";
import { AutomationNote } from "./automation-shared";
import { Button, Field } from "./ui";
import css from "./automations.module.css";

export function SidePanel({ title, detail, close, children }: { title: string; detail?: string; close?: () => void; children: ReactNode }) {
  return (
    <section className={css.side} aria-label={title}>
      <header>
        <div><h2>{title}</h2>{detail && <p className={css.quiet}>{detail}</p>}</div>
        {close && <Button variant="ghost" aria-label={"Close " + title} onClick={close}><Icon name="close" size={17} /></Button>}
      </header>
      {children}
    </section>
  );
}

/** A small picture of an email, made from its own photo and words. */
export function EmailPicture({ email }: { email: AutomationEmail }) {
  const peek = emailPeek(email.design);
  return (
    <div className={css.picture} aria-hidden="true">
      {/* eslint-disable-next-line @next/next/no-img-element -- The photo in the email can be on any host. */}
      {peek.image && <img src={peek.image} alt="" />}
      <div>
        {peek.title && <strong>{peek.title}</strong>}
        {peek.text && <p>{peek.text}</p>}
        {peek.button && <span>{peek.button}</span>}
      </div>
    </div>
  );
}

const savePause = 400;

export function EmailPanel({ automation, email, unsaved: notSaved, issues, close, save, edit, replace, remove }: {
  automation: AutomationDetail;
  email: AutomationEmail;
  /** Words that could not be saved. They stay here until they are. */
  unsaved?: EmailWords;
  issues: WorkflowIssue[];
  close: () => void;
  save: (words: EmailWords) => void;
  edit: () => void;
  replace: () => void;
  remove: () => void;
}) {
  const { graph, names } = automation;
  const [words, setWords] = useState<EmailWords>(notSaved ?? { subject: email.subject, preheader: email.preheader });
  const waiting = useRef<number>(undefined);
  const unsaved = useRef<EmailWords>(undefined);
  const flush = useEffectEvent(() => saveNow());
  // Closing the panel or picking another step keeps the last words typed.
  useEffect(() => () => flush(), []);

  function saveNow() {
    window.clearTimeout(waiting.current);
    if (unsaved.current) save(unsaved.current);
    unsaved.current = undefined;
  }
  function type(patch: Partial<EmailWords>) {
    const next = { ...words, ...patch };
    setWords(next);
    unsaved.current = next;
    window.clearTimeout(waiting.current);
    waiting.current = window.setTimeout(saveNow, savePause);
  }
  const problem = (code: string, empty: boolean) => (empty ? issues.find((issue) => issue.code === code)?.message : undefined);
  const subjectProblem = words.subject.trim() ? undefined : `Write a subject before you ${automation.state === "ON" ? "save your change" : "turn this on"}.`;

  return (
    <SidePanel title={emailName(graph, email.stepId)} detail={emailTiming(graph, email.stepId, names)} close={close}>
      <EmailPicture email={email} />
      {notSaved && (
        <>
          <AutomationNote tone="red">Your text is not saved yet. It is still here.</AutomationNote>
          <Button onClick={() => save(words)}>Save my text</Button>
        </>
      )}
      <Field label="Subject" error={subjectProblem}>
        <input id="automation-subject" value={words.subject} maxLength={200} aria-invalid={!!subjectProblem}
          onChange={(event) => type({ subject: event.target.value })} onBlur={saveNow} />
      </Field>
      <Field label="Preview text" hint="Shown after the subject in the inbox." error={problem("preheader_required", !words.preheader.trim())}>
        <input value={words.preheader} maxLength={300} onChange={(event) => type({ preheader: event.target.value })} onBlur={saveNow} />
      </Field>
      <div className={css.sideActions}>
        <Button variant="primary" onClick={edit}>Change the email</Button>
        <Button onClick={replace}>Use another</Button>
      </div>
      <RemoveStep label="Remove this email" remove={remove} />
    </SidePanel>
  );
}

/** An email step without an email, for example because its copy did not work. */
export function NoEmailPanel({ close, pick, remove }: { close: () => void; pick: () => void; remove: () => void }) {
  return (
    <SidePanel title="No email picked yet" detail="Pick the email that goes out here." close={close}>
      <Button variant="primary" onClick={pick}>Pick an email</Button>
      <RemoveStep label="Remove this email" remove={remove} />
    </SidePanel>
  );
}

export function RemoveStep({ label, remove }: { label: string; remove: () => void }) {
  return <Button variant="ghost" className={css.remove} onClick={remove}><Icon name="trash" size={15} /> {label}</Button>;
}

/** Beside an automation without steps: what a good first email is for this start. */
export function FirstStepHint({ automation, use }: { automation: AutomationDetail; use: () => void }) {
  const first = startChoices.find((choice) => choice.type === automation.graph.trigger.type)?.first;
  if (!first) return null;
  return (
    <SidePanel title="Need a hand?" detail="Most people start with one short email.">
      <div className={css.tips}>
        <strong>A good first automation</strong>
        <ul>{first.tips.map((tip) => <li key={tip}><Icon name="check" size={15} /> {tip}</li>)}</ul>
      </div>
      <Button onClick={use}>Use the ready-made one</Button>
    </SidePanel>
  );
}
