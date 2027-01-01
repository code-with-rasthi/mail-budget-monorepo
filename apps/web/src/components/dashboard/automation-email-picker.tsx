"use client";

import { useCallback, useState } from "react";
import { automationsConnected } from "@/dashboard/automation-source";
import { listEmailTemplates, listSentEmails, type EmailSource, type EmailVariant } from "@/dashboard/automations-api";
import { useDashboard } from "@/dashboard/store";
import { AutomationDialog, AutomationIcon, Choices, rate, shortDate } from "./automation-shared";
import { SegmentProblem, useLoad } from "./segment-shared";
import { Button, Tabs } from "./ui";
import css from "./automations.module.css";

const tabs = [{ value: "sent", label: "My emails" }, { value: "templates", label: "Publinn templates" }];

/** Picks what a new or changed email step is copied from. */
export function EmailPicker({ adding, close, pick }: { adding: boolean; close: () => void; pick: (source: EmailSource) => void }) {
  const [tab, setTab] = useState("sent");
  const [chosen, setChosen] = useState("");
  const { publication: { id } } = useDashboard();
  const sent = useLoad(useCallback(() => listSentEmails(id), [id]));
  const templates = useLoad(useCallback(() => listEmailTemplates(id), [id]));
  const mine = tab === "sent";
  const { error, refresh } = mine ? sent : templates;
  const rows = mine
    ? sent.data?.map((email) => ({ id: email.id, image: email.image, title: email.subject, detail: `Sent ${shortDate(email.sentAt)}` + (email.openRate === null ? "" : `, opened by ${rate(email.openRate)}`) }))
    : templates.data?.map((template) => ({ id: template.id, image: template.image, title: template.name, detail: template.description }));

  return (
    <AutomationDialog title={adding ? "Which email?" : "Use another email"}
      detail={mine ? "We make a copy, so the first one stays as it is." : "Pick a design. You can change every word after."} close={close}>
      <Tabs items={tabs} value={tab} label="Where the email comes from" onChange={(value) => { setTab(value); setChosen(""); }} />
      <SegmentProblem error={error} retry={refresh} />
      {!rows && !error && <p role="status">Loading your emails…</p>}
      {mine && rows?.length === 0 && <p className={css.quiet}>You have not sent an email yet. Pick a Publinn template instead.</p>}
      <div className={css.choices} role="radiogroup" aria-label="Emails">
        {rows?.map((row) => (
          <label key={row.id} className={css.choice} data-email>
            <input className={css.hidden} type="radio" name="email" checked={chosen === row.id} onChange={() => setChosen(row.id)} />
            {/* eslint-disable-next-line @next/next/no-img-element -- Small pictures of emails, from any host. */}
            {row.image ? <img src={row.image} alt="" /> : <AutomationIcon name="mail" />}
            <span><strong>{row.title}</strong><small>{row.detail}</small></span>
          </label>
        ))}
      </div>
      <div className={css.dialogActions}>
        <Button onClick={close}>Cancel</Button>
        <Button variant="primary" disabled={!chosen} onClick={() => pick({ type: mine ? "SENT_EMAIL" : automationsConnected ? "STARTER" : "TEMPLATE", id: chosen })}>
          {mine ? "Use this email" : "Use this template"}
        </Button>
      </div>
    </AutomationDialog>
  );
}

/** A paid post went out as the whole post and as its opening. */
export function VariantDialog({ close, pick }: { close: () => void; pick: (variant: EmailVariant) => void }) {
  const [variant, setVariant] = useState<EmailVariant>("OPENING");
  return (
    <AutomationDialog title="Full post or free opening?" detail="This paid post was sent in two versions." close={close}>
      <Choices label="Version" value={variant} onChange={setVariant} options={[
        { value: "OPENING", title: "The free opening", detail: "What readers without a paid plan got." },
        { value: "FULL", title: "The full post", detail: "Everyone who gets this email can read all of it." },
      ]} />
      <div className={css.dialogActions}>
        <Button onClick={close}>Cancel</Button>
        <Button variant="primary" onClick={() => pick(variant)}>Use this version</Button>
      </div>
    </AutomationDialog>
  );
}
