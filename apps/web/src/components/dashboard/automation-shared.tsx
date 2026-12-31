"use client";

import { useId, useState, type ReactNode } from "react";
import { clear, read, reset, setScenario, type DemoScenario } from "@/dashboard/automation-demo";
import { Icon } from "./icon";
import { Button, Modal, Toast, type ToastMessage } from "./ui";
import css from "./automations.module.css";

export const automationsPath = "/dashboard/automations";
export const newAutomationPath = automationsPath + "/new";
export type AutomationView = "steps" | "results" | "readers";
export const automationPath = (id: string, view: AutomationView = "steps") =>
  `${automationsPath}/${encodeURIComponent(id)}?view=${view}`;

export const rate = (value: number | null) => (value === null ? "–" : value.toLocaleString("en-US") + "%");
export const count = (value: number | null) => (value === null ? "–" : value.toLocaleString("en-US"));
export const readersInside = (value: number) => (value === 1 ? "1 reader is" : count(value) + " readers are");
export const shortDate = (value: string) => new Date(value).toLocaleDateString("en-US", { month: "short", day: "numeric" });

export function AutomationIcon({ name, tone = "orange", size = 18 }: {
  name: string;
  tone?: "orange" | "green" | "blue" | "red" | "grey";
  size?: number;
}) {
  return <span className={css.icon} data-tone={tone}><Icon name={name} size={size} /></span>;
}

export function AutomationNote({ children, tone, icon = "info" }: { children: ReactNode; tone?: "orange" | "yellow" | "red"; icon?: string }) {
  return <p className={css.note} data-tone={tone}><Icon name={icon} size={16} /><span>{children}</span></p>;
}

export function AutomationDialog({ title, detail, wide, close, children }: {
  title: string;
  detail?: ReactNode;
  wide?: boolean;
  close: () => void;
  children: ReactNode;
}) {
  return (
    <Modal title={title} subtitle={detail && <p className={css.dialogDetail}>{detail}</p>} wide={wide} className={css.dialog} onClose={close}>
      <div className={css.dialogContent}>{children}</div>
    </Modal>
  );
}

export type Choice<T extends string> = { value: T; title: string; detail?: string };
/** Radio buttons as cards: a title with a line of explanation. */
export function Choices<T extends string>({ label, showLabel = false, options, value, onChange }: {
  label: string;
  showLabel?: boolean;
  options: Choice<T>[];
  value: T;
  onChange: (value: T) => void;
}) {
  const name = useId();
  return (
    <fieldset className={css.choices}>
      <legend className={showLabel ? undefined : css.hidden}>{label}</legend>
      {options.map((option) => (
        <label key={option.value} className={css.choice}>
          <input type="radio" name={name} checked={value === option.value} onChange={() => onChange(option.value)} />
          <span><strong>{option.title}</strong>{option.detail && <small>{option.detail}</small>}</span>
        </label>
      ))}
    </fieldset>
  );
}

/** One toast at a time. It sits at the bottom, so it never covers the buttons at the top of a page. */
export function useToast() {
  const [message, setMessage] = useState<ToastMessage | null>(null);
  return {
    show: setMessage,
    toast: message && (
      <Toast message={message} placement="bottom-center" dismissAfterMs={message.action ? 30_000 : 8_000}
        onDismiss={(dismissed) => setMessage((current) => (current === dismissed ? null : current))} />
    ),
  };
}

/** Says that nothing is real, and lets you see the states that are hard to reach. Goes away with the sample data. */
export function SampleBar({ publicationId, changed }: { publicationId: string; changed: () => void }) {
  const [scenario, pick] = useState<DemoScenario>(() => read(publicationId).scenario);
  const act = (run: () => void) => { run(); pick(read(publicationId).scenario); changed(); };
  return (
    <div className={css.sampleBar}>
      <span><Icon name="eye" size={15} /> <strong>Sample data.</strong> Nothing here is real, and no email is sent.</span>
      <label>
        Try{" "}
        <select value={scenario} onChange={(event) => act(() => setScenario(publicationId, event.target.value as DemoScenario))}>
          <option value="normal">Everything works</option>
          <option value="connection-lost">Turning on fails once</option>
          <option value="no-address">No mailing address</option>
        </select>
      </label>
      <Button variant="ghost" onClick={() => act(() => clear(publicationId))}>Empty the list</Button>
      <Button variant="ghost" onClick={() => act(() => reset(publicationId))}>Start again</Button>
    </div>
  );
}
