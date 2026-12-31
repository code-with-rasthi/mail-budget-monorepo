"use client";

import { useState } from "react";
import { readyEmails } from "@/dashboard/automation-emails";
import { emailTemplates } from "@/dashboard/automation-starters";
import { listSentEmails, type EmailSource } from "@/dashboard/automations-api";
import { AutomationDialog, rate, shortDate } from "./automation-shared";
import { SegmentProblem, useLoad } from "./segment-shared";
import { Button, Tabs } from "./ui";
import css from "./automations.module.css";

const tabs = [{ value: "sent", label: "My emails" }, { value: "templates", label: "Publinn templates" }];

/** Picks what a new or changed email step is copied from. */
export function EmailPicker({ adding, close, pick }: { adding: boolean; close: () => void; pick: (source: EmailSource) => void }) {
  const [tab, setTab] = useState("sent");
  const [chosen, setChosen] = useState("");
  const sent = useLoad(listSentEmails);
  const mine = tab === "sent";
  const rows = mine
    ? sent.data?.map((email) => ({ id: email.id, image: email.image, title: email.subject, detail: `Sent ${shortDate(email.sentAt)}, opened by ${rate(email.openRate)}` }))
    : emailTemplates.map((template) => ({ id: template.id, image: readyEmails[template.email].image, title: template.name, detail: template.description }));

  return (
    <AutomationDialog title={adding ? "Which email?" : "Use another email"}
      detail={mine ? "We make a copy, so the first one stays as it is." : "Pick a design. You can change every word after."} close={close}>
      <Tabs items={tabs} value={tab} label="Where the email comes from" onChange={(value) => { setTab(value); setChosen(""); }} />
      {mine && <SegmentProblem error={sent.error} retry={sent.refresh} />}
      {mine && !rows && !sent.error && <p role="status">Loading your emails…</p>}
      {rows?.length === 0 && <p className={css.quiet}>You have not sent an email yet. Pick a Publinn template instead.</p>}
      <div className={css.choices} role="radiogroup" aria-label="Emails">
        {rows?.map((row) => (
          <label key={row.id} className={css.choice} data-email>
            <input className={css.hidden} type="radio" name="email" checked={chosen === row.id} onChange={() => setChosen(row.id)} />
            {/* eslint-disable-next-line @next/next/no-img-element -- Small pictures of emails, from any host. */}
            <img src={row.image ?? undefined} alt="" />
            <span><strong>{row.title}</strong><small>{row.detail}</small></span>
          </label>
        ))}
      </div>
      <div className={css.dialogActions}>
        <Button onClick={close}>Cancel</Button>
        <Button variant="primary" disabled={!chosen} onClick={() => pick({ type: mine ? "SENT_EMAIL" : "TEMPLATE", id: chosen })}>
          {mine ? "Use this email" : "Use this template"}
        </Button>
      </div>
    </AutomationDialog>
  );
}
