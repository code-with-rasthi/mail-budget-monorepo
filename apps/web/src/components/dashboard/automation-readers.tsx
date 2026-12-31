"use client";

import { useCallback, useState } from "react";
import { sampleNote } from "@/dashboard/automation-source";
import { emailName, plural } from "@/dashboard/automation-workflow";
import { listReaders, sendNextNow, takeOutReader, type AutomationDetail, type AutomationReader } from "@/dashboard/automations-api";
import { useDashboard } from "@/dashboard/store";
import { AddReadersDialog } from "./automation-add-readers";
import { AutomationDialog, count, shortDate } from "./automation-shared";
import { Icon } from "./icon";
import { ActionPopover } from "./segment-actions";
import { errorMessage, SegmentProblem, useLoad } from "./segment-shared";
import { Button, Panel, type ToastMessage } from "./ui";
import css from "./automations.module.css";
import table from "./segments.module.css";
import s from "./dashboard.module.css";

const pageSize = 25;
const firstName = (reader: AutomationReader) => reader.name.split(" ")[0] || reader.email;

export function Readers({ automation, refresh, show }: {
  automation: AutomationDetail;
  /** Gets the automation again, because the numbers changed. */
  refresh: () => Promise<unknown>;
  show: (message: ToastMessage) => void;
}) {
  const { publication } = useDashboard();
  const { id, revision, state } = automation;
  // The revision makes it load again after every change.
  const load = useCallback(() => (revision ? listReaders(publication.id, id) : Promise.reject()), [publication.id, id, revision]);
  const { data: readers, error, refresh: retry } = useLoad(load);
  const [shown, setShown] = useState(pageSize);
  const [seeing, setSeeing] = useState<AutomationReader | null>(null);
  const [adding, setAdding] = useState(false);
  const { graph } = (state === "ON" && automation.live) || automation;
  const next = (reader: AutomationReader) => (reader.next ? `${emailName(graph, reader.next.stepId)}, ${shortDate(reader.next.at)}` : "–");

  const run = (action: () => Promise<ToastMessage>) => void action().then(
    (message) => refresh().then(() => show(message)),
  ).catch((problem) => show({ title: "That did not work", detail: errorMessage(problem), tone: "error" }));
  const sendNow = (reader: AutomationReader) => run(async () => {
    const email = await sendNextNow(publication.id, id, reader.id);
    return { title: `${email} is on its way to ${firstName(reader)}`, detail: "It arrives in about a minute." + sampleNote };
  });
  const takeOut = (reader: AutomationReader) => run(async () => {
    await takeOutReader(publication.id, id, reader.id);
    return { title: firstName(reader) + " was taken out", detail: "No more emails from this one." };
  });

  if (error) return <Panel className={css.padded}><SegmentProblem error={error} retry={retry} /></Panel>;
  if (!readers) return <Panel className={css.padded}><p role="status">Loading the readers inside…</p></Panel>;
  return (
    <Panel className={`${table.recordsPanel} ${css.listPanel}`}>
      <div className={css.readersHead}>
        <div>
          <h2>{readers.length ? plural(readers.length, "reader") + " inside" : "Nobody is inside right now"}</h2>
          <p className={css.quiet}>{readers.length ? "They leave by themselves after the last email." : state === "ON" ? "New readers come in by themselves. You can also add some." : "Turn it on to let readers in."}</p>
        </div>
        {state === "ON" && <Button onClick={() => setAdding(true)}><Icon name="plus" size={15} /> Add readers</Button>}
      </div>
      {readers.length > 0 && (
        <div className={table.tableWrap}>
          <table className={s.table}>
            <thead><tr><th>Reader</th><th>Signed up</th><th>Gets next</th><th>Opened</th><th><span className={table.srOnly}>More</span></th></tr></thead>
            <tbody>
              {readers.slice(0, shown).map((reader) => (
                <tr key={reader.id}>
                  <td><span className={css.nameCell}><span><strong>{reader.name}</strong><small>{reader.email}</small></span></span></td>
                  <td data-label="Signed up">{shortDate(reader.signedUpAt)}</td>
                  <td data-label="Gets next">{next(reader)}</td>
                  <td data-label="Opened">{reader.opened} of {reader.received}</td>
                  <td className={css.menuCell}>
                    <ActionPopover label={"More for " + reader.name} triggerContent={<Icon name="more" size={17} />}>
                      {reader.next && <button type="button" onClick={() => sendNow(reader)}><Icon name="send" size={16} /> Send the next one now</button>}
                      <button type="button" onClick={() => setSeeing(reader)}><Icon name="user" size={16} /> See this reader</button>
                      <hr />
                      <button type="button" className={table.deleteMenuItem} onClick={() => takeOut(reader)}><Icon name="close" size={16} /> Take out</button>
                    </ActionPopover>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {readers.length > shown && (
        <p className={css.more}>Showing {shown} of {count(readers.length)}. <Button variant="ghost" onClick={() => setShown(shown + pageSize)}>Show more</Button></p>
      )}
      {seeing && (
        <AutomationDialog title={seeing.name} detail={seeing.email} close={() => setSeeing(null)}>
          <dl className={css.facts}>
            <dt>Signed up</dt><dd>{shortDate(seeing.signedUpAt)}</dd>
            <dt>Got</dt><dd>{seeing.received} of these emails, opened {seeing.opened}</dd>
            <dt>Gets next</dt><dd>{next(seeing)}</dd>
          </dl>
          <div className={css.dialogActions}><Button onClick={() => setSeeing(null)}>Close</Button></div>
        </AutomationDialog>
      )}
      {adding && (
        <AddReadersDialog automation={automation} close={() => setAdding(false)} done={(message) => {
          setAdding(false);
          run(async () => message);
        }} />
      )}
    </Panel>
  );
}
