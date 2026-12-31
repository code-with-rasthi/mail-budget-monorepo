"use client";

import { useCallback } from "react";
import { emailPeek } from "@/dashboard/automation-emails";
import { emailName, emailSteps } from "@/dashboard/automation-workflow";
import { triggerDoes } from "@/dashboard/automation-words";
import { getResults, type AutomationDetail, type AutomationResults } from "@/dashboard/automations-api";
import { useDashboard } from "@/dashboard/store";
import { AutomationIcon, count, rate, shortDate } from "./automation-shared";
import { Icon } from "./icon";
import { SegmentProblem, useLoad } from "./segment-shared";
import { Button, Panel } from "./ui";
import css from "./automations.module.css";
import table from "./segments.module.css";
import s from "./dashboard.module.css";

export function Results({ automation, changeEmail }: { automation: AutomationDetail; changeEmail: (stepId: string) => void }) {
  const { publication } = useDashboard();
  const { id, revision } = automation;
  // The revision makes it count again after every change.
  const load = useCallback(() => (revision ? getResults(publication.id, id) : Promise.reject()), [publication.id, id, revision]);
  const { data, error, refresh } = useLoad(load);
  // What readers get, which is not always what is being changed.
  const { graph, emails } = (automation.state === "ON" && automation.live) || automation;
  const on = automation.state === "ON";

  if (error) return <Panel className={css.padded}><SegmentProblem error={error} retry={refresh} /></Panel>;
  if (data === undefined) return <Panel className={css.padded}><p role="status">Loading your results…</p></Panel>;
  if (!data)
    return (
      <Panel className={css.waiting}>
        <AutomationIcon name="bolt" size={22} />
        <h2>{on ? "It is on and waiting" : "No results yet"}</h2>
        <p>{on ? `Results show up here after the first person ${triggerDoes(graph.trigger, automation.names)}${emailSteps(graph).length ? " and opens an email" : ""}.`
          : "It was turned off before anyone got an email."}</p>
      </Panel>
    );
  const total = emailSteps(graph).length;
  return (
    <>
      <div className={css.totals}>
        <Panel className={css.total}>
          <p>{total === 1 ? "Got the email" : `Finished all ${total} emails`}</p>
          <strong>{count(data.finished)} {on && data.finishedThisMonth > 0 && <em>+{count(data.finishedThisMonth)} this month</em>}</strong>
          <small>{on ? `Since you turned it on, ${shortDate(data.since)}` : "Before it was turned off"}</small>
        </Panel>
        <Panel className={css.total}>
          <p>Opened</p>
          <strong>{rate(data.openRate)}</strong>
          <small>Your normal newsletters get {rate(data.newsletterOpenRate)}</small>
        </Panel>
        <Panel className={css.total}>
          <p>Inside right now</p>
          <strong>{count(data.inside)}</strong>
          <small>{data.inside ? "Waiting for their next email" : "Nobody is waiting"}</small>
        </Panel>
      </div>
      <Panel className={`${table.recordsPanel} ${css.listPanel}`}>
        <h2>How each email does</h2>
        <p className={css.quiet}>All readers since you turned it on.</p>
        <div className={table.tableWrap}>
          <table className={s.table}>
            <thead><tr><th>Email</th><th>Got it</th><th>Opened</th><th>Clicked</th></tr></thead>
            <tbody>
              {data.emails.map((email) => (
                <tr key={email.stepId}>
                  <td><span className={css.nameCell}><AutomationIcon name="mail" /><span><small>{emailName(graph, email.stepId)}</small><strong>{emails[email.stepId]?.subject}</strong></span></span></td>
                  <td data-label="Got it">{count(email.got)}</td>
                  <td data-label="Opened"><Bar value={email.opened} /></td>
                  <td data-label="Clicked"><Bar value={email.clicked} light /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      <Tip data={data} graph={graph} emails={emails} changeEmail={changeEmail} />
    </>
  );
}

const Bar = ({ value, light = false }: { value: number | null; light?: boolean }) => (
  <span className={css.bar} data-light={light}>
    <span aria-hidden="true"><i style={{ width: (value ?? 0) + "%" }} /></span> {rate(value)}
  </span>
);

/** Points at the email that is opened the least, when there is something to compare it with. */
function Tip({ data, graph, emails, changeEmail }: Pick<AutomationDetail, "graph" | "emails"> & {
  data: AutomationResults;
  changeEmail: (stepId: string) => void;
}) {
  const measured = data.emails.flatMap(({ stepId, opened }) => (opened === null ? [] : [{ stepId, opened }]));
  if (measured.length < 2) return null;
  const { stepId } = measured.reduce((least, email) => (email.opened < least.opened ? email : least));
  const name = emailName(graph, stepId);
  const { subject, design } = emails[stepId];
  const { button } = emailPeek(design);
  return (
    <Panel className={css.tip}>
      <AutomationIcon name="edit" />
      <div>
        <strong>{name} is opened the least</strong>
        <p className={css.quiet}>A shorter subject often helps.{button && button.length < subject.length && ` Try “${button}”.`}</p>
      </div>
      <Button onClick={() => changeEmail(stepId)}>Change {name} <Icon name="arrow" size={14} /></Button>
    </Panel>
  );
}
