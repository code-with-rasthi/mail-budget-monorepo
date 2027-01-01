"use client";

import { useCallback, useState, type ReactNode } from "react";
import { emailBlocks } from "@/dashboard/automation-emails";
import { automationsConnected } from "@/dashboard/automation-source";
import { startChoices } from "@/dashboard/automation-starters";
import {
  emailName, stepsBefore, WAIT_LIMITS, waitLength, type CheckRule, type CheckStep, type TagStep, type WaitStep, type WaitUnit,
  type WorkflowGraph, type WorkflowTrigger,
} from "@/dashboard/automation-workflow";
import { waitExample } from "@/dashboard/automation-words";
import { createTag, preflight, type AutomationDetail, type AutomationOption, type OptionKind } from "@/dashboard/automations-api";
import { ApiError } from "@/lib/api";
import { useDashboard } from "@/dashboard/store";
import { RemoveStep, SidePanel } from "./automation-email-panel";
import { AutomationNote, Choices, count } from "./automation-shared";
import { useOptions, useUnavailable } from "./automation-state";
import { errorMessage, SegmentProblem, useLoad } from "./segment-shared";
import { SettingsToggle } from "./settings-toggle";
import { Button, Field } from "./ui";
import css from "./automations.module.css";

/** A list of forms, segments, plans, tags or links to choose from. */
function OptionField({ kind, label, value, any, onChange, error, more }: {
  kind: OptionKind;
  label: string;
  value: string | null | undefined;
  /** What an empty choice means, when that is allowed. */
  any?: string;
  onChange: (id: string | null, option?: AutomationOption) => void;
  error?: string;
  /** What else to ask about the chosen one. */
  more?: (option: AutomationOption) => ReactNode;
}) {
  const { data, error: loadError, reason, refresh } = useOptions(kind);
  // A Member may not see the paid plans.
  const closed = reason instanceof ApiError && reason.status === 403;
  const chosen = data?.find((option) => option.id === value);
  const lost = !!value && !!data && !chosen;
  return (
    <>
      <Field label={label} error={lost ? "This one was deleted. Pick another." : chosen?.unusable ? "This form cannot be used. Pick another." : error}>
        <select value={lost ? "" : value ?? ""} disabled={!data} onChange={(event) => onChange(event.target.value || null, data?.find((option) => option.id === event.target.value))}>
          <option value="" disabled={!any}>{closed ? (value ? "One you cannot see" : any ?? "None") : !data ? "Loading…" : any ?? "Choose one"}</option>
          {data?.map((option) => (
            <option key={option.id} value={option.id} disabled={option.unusable}>{option.name}{option.unusable && ", cannot be used"}{option.count !== undefined && kind === "segments" ? `, ${count(option.count)}` : ""}</option>
          ))}
        </select>
      </Field>
      {closed ? <p className={css.quiet}>Only an Owner or Admin can choose here.</p> : <SegmentProblem error={loadError} retry={refresh} />}
      {chosen && more?.(chosen)}
    </>
  );
}

export type FormTrigger = Extract<WorkflowTrigger, { type: "FORM_SUBMITTED" }>;
/** Which field has the email address, and which checkbox says yes to these emails. */
function FormFields({ form, trigger, onChange }: { form: AutomationOption; trigger: FormTrigger; onChange: (trigger: FormTrigger) => void }) {
  const field = (key: "emailFieldId" | "consentFieldId", label: string, none: string, items: AutomationOption["emailFields"]) => items && (
    <Field label={label} error={items.length ? undefined : none}>
      <select value={items.some(({ id }) => id === trigger[key]) ? trigger[key]! : ""} disabled={!items.length} onChange={(event) => onChange({ ...trigger, [key]: event.target.value })}>
        <option value="" disabled>Choose one</option>
        {items.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
      </select>
    </Field>
  );
  return (
    <>
      {field("emailFieldId", "Where is their email address?", "This form does not ask for an email address.", form.emailFields)}
      {field("consentFieldId", "Which box says yes to these emails?", "This form needs a box to tick for these emails.", form.checkboxFields)}
    </>
  );
}
/** Without a choice to make, the only email field is the right one. The box is always the person's choice. */
const pickedForm = (formId: string | null, form?: AutomationOption): FormTrigger =>
  ({ type: "FORM_SUBMITTED", formId, ...(form?.emailFields && { emailFieldId: form.emailFields.length === 1 ? form.emailFields[0].id : null, consentFieldId: null }) });

/** Which form starts it, with its email field and its box. */
export const FormStart = ({ trigger, onChange }: { trigger: FormTrigger; onChange: (trigger: FormTrigger) => void }) => (
  <OptionField kind="forms" label="Which form?" value={trigger.formId}
    onChange={(formId, form) => onChange(pickedForm(formId, form))} more={(form) => <FormFields form={form} trigger={trigger} onChange={onChange} />} />
);

const presets: { amount: number; unit: WaitUnit }[] = [
  { amount: 1, unit: "DAY" }, { amount: 2, unit: "DAY" }, { amount: 3, unit: "DAY" }, { amount: 1, unit: "WEEK" }, { amount: 2, unit: "WEEK" },
];
const timeLabel = (hour: number) =>
  hour === 12 ? "12:00 at noon" : `${hour % 12 || 12}:00 in the ${hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening"}`;
const times = Array.from({ length: 17 }, (_, index) => index + 6).map((hour) => ({ value: String(hour).padStart(2, "0") + ":00", label: timeLabel(hour) }));

export function WaitPanel({ graph, step, close, save, remove }: {
  graph: WorkflowGraph; step: WaitStep; close: () => void; save: (step: WaitStep) => void; remove: () => void;
}) {
  const isPreset = presets.some(({ amount, unit }) => amount === step.amount && unit === step.unit);
  const [own, setOwn] = useState(!isPreset);
  const [typed, setTyped] = useState(String(step.amount));
  const limit = WAIT_LIMITS[step.unit];
  const amount = Number(typed);
  const wrong = own && (!Number.isInteger(amount) || amount < 1 || amount > limit);

  function setLength(length: { amount: number; unit: WaitUnit }) {
    // A wait of hours ends at its own time, so a fixed time of day would make it longer.
    save({ ...step, ...length, localTime: length.unit === "HOUR" ? null : step.localTime ?? "09:00" });
  }
  function typeAmount(value: string) {
    setTyped(value);
    const next = Number(value);
    if (Number.isInteger(next) && next >= 1 && next <= limit) setLength({ amount: next, unit: step.unit });
  }
  return (
    <SidePanel title="Wait" detail="How long before the next email?" close={close}>
      <div className={css.chips} role="group" aria-label="How long">
        {presets.map((preset) => (
          <button key={waitLength(preset)} type="button" aria-pressed={!own && preset.amount === step.amount && preset.unit === step.unit}
            onClick={() => { setOwn(false); setTyped(String(preset.amount)); setLength(preset); }}>
            {waitLength(preset)}
          </button>
        ))}
        <button type="button" aria-pressed={own} onClick={() => setOwn(true)}>My own</button>
      </div>
      {own && (
        <div className={css.ownWait}>
          <Field label="How many" error={wrong ? `From 1 to ${count(limit)}` : undefined}>
            <input type="number" min={1} max={limit} value={typed} aria-invalid={wrong} onChange={(event) => typeAmount(event.target.value)} />
          </Field>
          <Field label="Hours, days or weeks">
            <select value={step.unit} onChange={(event) => {
              const unit = event.target.value as WaitUnit;
              const next = Math.min(Math.max(1, Math.trunc(amount) || 1), WAIT_LIMITS[unit]);
              setTyped(String(next));
              setLength({ amount: next, unit });
            }}>
              <option value="HOUR">Hours</option><option value="DAY">Days</option><option value="WEEK">Weeks</option>
            </select>
          </Field>
        </div>
      )}
      {step.unit !== "HOUR" && (
        <Field label="Send it at">
          <select value={step.localTime ?? ""} onChange={(event) => save({ ...step, localTime: event.target.value || null })}>
            <option value="">The time of day they started</option>
            {times.map((time) => <option key={time.value} value={time.value}>{time.label}</option>)}
          </select>
        </Field>
      )}
      <div className={css.toggles}>
        {!automationsConnected && step.unit !== "HOUR" && !!step.localTime && (
          <SettingsToggle title="Use each reader's own time" description="So it is morning for everyone." checked={!!step.useReaderTimezone}
            onChange={(event) => save({ ...step, useReaderTimezone: event.target.checked })} />
        )}
        <SettingsToggle title="Skip weekends" description="Wait until Monday instead." checked={!!step.skipWeekends}
          onChange={(event) => save({ ...step, skipWeekends: event.target.checked })} />
      </div>
      <AutomationNote tone="orange" icon="clock">{waitExample(graph, step.id)}</AutomationNote>
      <RemoveStep label="Remove this wait" remove={remove} />
    </SidePanel>
  );
}

export function StartPanel({ automation, close, save }: { automation: AutomationDetail; close: () => void; save: (graph: WorkflowGraph) => void }) {
  const { publication } = useDashboard();
  const { graph, id, revision } = automation;
  const { trigger, audience } = graph;
  // The revision makes it count again after every saved change.
  const load = useCallback(() => (!automationsConnected ? preflight(publication.id, { id, revision }) : Promise.reject()), [publication.id, id, revision]);
  const readers = useLoad(load).data?.affectedReaders.future ?? undefined;
  const unavailable = useUnavailable()?.triggers;
  const setTrigger = (next: WorkflowTrigger) => save({ ...graph, trigger: next });
  return (
    <SidePanel title="When it starts" detail="It starts for each reader on their own." close={close}>
      <Field label="Starts when someone">
        <select value={trigger.type} onChange={(event) => setTrigger(startChoices.find((choice) => choice.type === event.target.value)!.trigger)}>
          {trigger.type === "FREE_OPEN_THRESHOLD" && <option value={trigger.type}>Opens {trigger.count} emails for free</option>}
          {startChoices.map((choice) => (
            <option key={choice.type} value={choice.type} disabled={!!unavailable?.[choice.type] && choice.type !== trigger.type}>{choice.label}</option>
          ))}
        </select>
      </Field>
      {trigger.type === "FORM_SUBMITTED" && <FormStart trigger={trigger} onChange={setTrigger} />}
      {trigger.type === "SEGMENT_JOINED" && <OptionField kind="segments" label="Which segment?" value={trigger.segmentId} onChange={(segmentId) => setTrigger({ ...trigger, segmentId })} />}
      {trigger.type === "LINK_CLICKED" && <OptionField kind="tracked_links" label="Which link?" any="Any link" value={trigger.url} onChange={(url) => setTrigger({ ...trigger, url })} />}
      {(trigger.type === "STARTS_PAYING" || trigger.type === "STOPS_PAYING") && (
        <OptionField kind="plans" label="Which plan?" any="Any plan" value={trigger.planId} onChange={(planId) => setTrigger({ ...trigger, planId })} />
      )}
      {trigger.type === "QUIET" && (
        <Field label="Opens nothing for">
          <select value={trigger.days} onChange={(event) => setTrigger({ ...trigger, days: Number(event.target.value) })}>
            {[14, 30, 60, 90].map((days) => <option key={days} value={days}>{days} days</option>)}
          </select>
        </Field>
      )}
      <Choices showLabel label="For which readers?" value={audience.type} options={[
        { value: "EVERYONE", title: "Everyone", detail: trigger.type === "SIGNUP" ? "All new readers." : "Every reader who does this." },
        { value: "SEGMENT", title: "Only some readers", detail: "Choose one of your segments." },
      ]} onChange={(type) => save({ ...graph, audience: type === "SEGMENT" ? { type, segmentId: null } : { type } })} />
      {audience.type === "SEGMENT" && (
        <OptionField kind="segments" label="Segment" value={audience.segmentId} onChange={(segmentId) => save({ ...graph, audience: { type: "SEGMENT", segmentId } })} />
      )}
      <Choices showLabel label="Can the same reader get it again?" value={graph.reEntry} options={[
        { value: "ONCE", title: "No, only once", detail: trigger.type === "SIGNUP" ? "Best for a welcome." : "They get it the first time." },
        { value: "EVERY_TIME", title: "Yes, every time", detail: "Starts again each time they do this." },
      ]} onChange={(reEntry) => save({ ...graph, reEntry })} />
      {readers !== undefined && <AutomationNote icon="users">About {count(readers)} {trigger.type === "SIGNUP" ? "of your new readers" : "readers"} each month.</AutomationNote>}
    </SidePanel>
  );
}

export function CheckPanel({ automation, step, close, save, remove }: {
  automation: AutomationDetail; step: CheckStep; close: () => void; save: (step: CheckStep) => void; remove: () => void;
}) {
  const { graph, emails } = automation;
  const { rule } = step;
  const before = stepsBefore(graph, step.id).filter((item) => item.type === "EMAIL");
  const lastEmail = before.at(-1)?.id ?? null;
  const setRule = (next: CheckRule) => save({ ...step, rule: next });
  function pick(type: CheckRule["type"]) {
    if (type === "PAID") setRule({ type, planId: null });
    else if (type === "IN_SEGMENT") setRule({ type, segmentId: null });
    else setRule({ type, emailStepId: "emailStepId" in rule ? rule.emailStepId : lastEmail });
  }
  const asksEmail = rule.type === "OPENED" || rule.type === "CLICKED";
  const chosen = asksEmail && rule.emailStepId ? emails[rule.emailStepId] : undefined;
  const links = chosen ? [...new Set(emailBlocks(chosen.design).map(({ props }) => String(props.href ?? "")).filter((href) => /^https?:/.test(href)))] : [];
  return (
    <SidePanel title="Check something" detail="Do one thing if yes, another if no." close={close}>
      <Choices showLabel label="What do you want to check?" value={rule.type} onChange={pick} options={[
        { value: "OPENED", title: "Did they open an email?", detail: "We look at the wait time before this step." },
        { value: "CLICKED", title: "Did they click a link?", detail: "Any link, or one you pick." },
        { value: "PAID", title: "Are they on a paid plan?", detail: "Free or paid." },
        { value: "IN_SEGMENT", title: "Are they in a segment?", detail: "Pick one of your segments." },
      ]} />
      {asksEmail && (before.length ? (
        <Field label="Which email?">
          <select value={rule.emailStepId ?? ""} onChange={(event) => setRule({ type: rule.type, emailStepId: event.target.value })}>
            <option value="" disabled>Choose one</option>
            {before.map(({ id }) => <option key={id} value={id}>{emailName(graph, id)}, {emails[id]?.subject || "no subject yet"}</option>)}
          </select>
        </Field>
      ) : <AutomationNote tone="yellow">There is no email before this check yet. Add one first, or check something else.</AutomationNote>)}
      {rule.type === "CLICKED" && chosen && (
        <Field label="Which link?">
          <select value={rule.linkUrl ?? ""} onChange={(event) => setRule({ ...rule, linkUrl: event.target.value || null })}>
            <option value="">Any link</option>
            {links.map((link) => <option key={link} value={link}>{link.replace("https://", "")}</option>)}
          </select>
        </Field>
      )}
      {rule.type === "PAID" && <OptionField kind="plans" label="Which plan?" any="Any paid plan" value={rule.planId} onChange={(planId) => setRule({ type: "PAID", planId })} />}
      {rule.type === "IN_SEGMENT" && <OptionField kind="segments" label="Which segment?" value={rule.segmentId} onChange={(segmentId) => setRule({ type: "IN_SEGMENT", segmentId })} />}
      <AutomationNote>You always get two paths. Leave one empty if there is nothing to send.</AutomationNote>
      <RemoveStep label="Remove this check" remove={remove} />
    </SidePanel>
  );
}

export function TagPanel({ step, close, save, remove }: { step: TagStep; close: () => void; save: (step: TagStep) => void; remove: () => void }) {
  const { publication } = useDashboard();
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState("");
  async function create() {
    if (!name?.trim()) return;
    try {
      const tag = await createTag(publication.id, name.trim());
      setName(null);
      save({ ...step, tagId: tag.id });
    } catch (problem) {
      setError(errorMessage(problem));
    }
  }
  return (
    <SidePanel title="Add a tag" detail="Mark the reader, so you can find them later." close={close}>
      {name === null ? (
        <>
          <OptionField kind="tags" label="Which tag?" value={step.tagId} onChange={(tagId) => save({ ...step, tagId })} />
          {automationsConnected ? <p className={css.quiet}>You can only pick a tag that you already have.</p> : <Button onClick={() => setName("")}>New tag</Button>}
        </>
      ) : (
        <form className={css.newTag} onSubmit={(event) => { event.preventDefault(); void create(); }}>
          <Field label="Tag name" hint="Keep it short, like VIP or Book club">
            <input autoFocus maxLength={80} value={name} onChange={(event) => setName(event.target.value)} />
          </Field>
          <SegmentProblem error={error} />
          <div className={css.sideActions}>
            <Button type="submit" variant="primary" disabled={!name.trim()}>Create tag</Button>
            <Button onClick={() => setName(null)}>Back</Button>
          </div>
        </form>
      )}
      <AutomationNote>Readers do not see tags. Their other tags stay as they are.</AutomationNote>
      <RemoveStep label="Remove this tag step" remove={remove} />
    </SidePanel>
  );
}
