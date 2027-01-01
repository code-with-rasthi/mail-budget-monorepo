"use client";

import { useCallback, useState } from "react";
import { sampleNote } from "@/dashboard/automation-source";
import { emailName, plural } from "@/dashboard/automation-workflow";
import { listReaders, sendNextNow, takeOutReader, type AutomationDetail, type AutomationReader, type Operation } from "@/dashboard/automations-api";
import { useDashboard } from "@/dashboard/store";
import { ApiError } from "@/lib/api";
import { AddReadersDialog } from "./automation-add-readers";
import { AutomationDialog, count, shortDate } from "./automation-shared";
import { useOperation, useTyped } from "./automation-state";
import { Icon } from "./icon";
import { ActionPopover } from "./segment-actions";
import { errorMessage, SegmentProblem, useLoad } from "./segment-shared";
import { Button, Panel, type ToastMessage } from "./ui";
import css from "./automations.module.css";
import table from "./segments.module.css";
import s from "./dashboard.module.css";

const firstName = (reader: AutomationReader) => reader.name.split(" ")[0] || reader.email;
/** The time in the time zone the emails go out in. */
const time = (at: string, timeZone?: string) =>
  new Date(at).toLocaleString("en-US", { month: "short", day: "numeric", ...(timeZone && { hour: "numeric", minute: "2-digit", timeZone }) });
/** Of the emails that an inbox confirmed. */
const opened = ({ opened: count, received }: AutomationReader) => (received ? `${count} of ${received}` : "–");
/** They moved on or left since the list was loaded, which is normal. */
const movedOn = (problem: unknown) => problem instanceof ApiError && [
  "version_conflict", "reader_not_inside", "enrollment_not_found", "next_email_changed", "next_email_unclear", "no_next_email", "email_already_due",
].includes(problem.code);

export function Readers({ automation, refresh, show }: {
  automation: AutomationDetail;
  /** Gets the automation again, because the numbers changed. */
  refresh: () => Promise<unknown>;
  show: (message: ToastMessage) => void;
}) {
  const { publication } = useDashboard();
  const { id, revision, state, trigger } = automation;
  const [query, setQuery] = useState("");
  const search = useTyped(query);
  const [pages, setPages] = useState(1);
  // The revision makes it load again after every change.
  const load = useCallback(() => (revision ? listReaders(publication.id, id, search, pages) : Promise.reject()), [publication.id, id, revision, search, pages]);
  const { data: readers, error, pending, refresh: reload } = useLoad(load);
  const [seeing, setSeeing] = useState<AutomationReader | null>(null);
  const [takingOut, setTakingOut] = useState<AutomationReader | null>(null);
  const [adding, setAdding] = useState(false);
  const [operation, setOperation] = useState("");
  const { graph } = (state === "ON" && automation.live) || automation;
  const inside = automation.metrics.inside ?? 0;
  const next = ({ next: email, hold, waiting, timeZone }: AutomationReader) => {
    const name = email && (email.subject ? `“${email.subject}”` : emailName(graph, email.stepId));
    return { title: hold ? "On hold" : name ? name + (email?.at ? ", " + time(email.at, timeZone) : "") : waiting ?? "–", note: hold || !name ? undefined : waiting };
  };

  const run = (action: () => Promise<ToastMessage>) => void action().catch((problem): ToastMessage => (movedOn(problem)
    ? { title: "This reader moved on in the meantime", detail: "The list is new now. Look at it, then try again.", tone: "error" }
    : { title: "That did not work", detail: errorMessage(problem), tone: "error" })).then((message) => {
    reload();
    void refresh().catch(() => {});
    show(message);
  });
  const sendNow = (reader: AutomationReader) => run(async () => {
    const email = await sendNextNow(publication.id, id, reader);
    return { title: `${email} is on its way to ${firstName(reader)}`, detail: "It goes out in about a minute." + sampleNote };
  });
  const takeOut = (reader: AutomationReader) => run(async () => {
    const onItsWay = await takeOutReader(publication.id, id, reader);
    return { title: firstName(reader) + " was taken out", detail: onItsWay ? "One email was already on its way. Nothing more goes out after it." : "No more emails from this one." };
  });
  const added = ({ failed, added: came, total }: Operation) => {
    setOperation("");
    run(async () => ({
      title: came === 1 ? "1 reader is added" : `${count(came)} readers are added`,
      detail: failed ? "Then it stopped, because this automation was changed or turned off." : came < total ? `${count(total - came)} could not come in any more.` : undefined,
      tone: failed ? "error" : undefined,
    }));
  };

  if (error && !readers) return <Panel className={css.padded}><SegmentProblem error={error} retry={reload} /></Panel>;
  if (!readers) return <Panel className={css.padded}><p role="status">Loading the readers inside…</p></Panel>;
  const { items, more } = readers;
  return (
    <Panel className={`${table.recordsPanel} ${css.listPanel}`}>
      <div className={css.readersHead}>
        <div>
          <h2>{inside ? plural(inside, "reader") + " inside" : "Nobody is inside right now"}</h2>
          <p className={css.quiet}>{inside ? "They leave by themselves after the last email." : state !== "ON" ? "Turn it on to let readers in."
            : "New readers come in by themselves." + (trigger.type === "PAYMENT_PROBLEM" ? "" : " You can also add some.")}</p>
        </div>
        {/* Only a payment that failed lets someone in there. */}
        {state === "ON" && trigger.type !== "PAYMENT_PROBLEM" && <Button onClick={() => setAdding(true)}><Icon name="plus" size={15} /> Add readers</Button>}
      </div>
      {operation && <AddingReaders id={id} operationId={operation} finished={added} />}
      {(inside > 10 || query) && (
        <input className={css.search} type="search" aria-label="Find a reader inside" placeholder="Name or email" maxLength={254} value={query}
          onChange={(event) => { setQuery(event.target.value); setPages(1); }} />
      )}
      <SegmentProblem error={error} retry={reload} />
      {search && !pending && !items.length && <p className={css.quiet} role="status">Nobody found. Check the spelling.</p>}
      {items.length > 0 && (
        <div className={table.tableWrap} aria-busy={pending}>
          <table className={s.table}>
            <thead><tr><th>Reader</th><th>Signed up</th><th>Gets next</th><th>Opened</th><th><span className={table.srOnly}>More</span></th></tr></thead>
            <tbody>
              {items.map((reader) => {
                const { title, note } = next(reader);
                return (
                  <tr key={reader.id}>
                    <td><span className={css.nameCell}><span><strong>{reader.name}</strong>{reader.name !== reader.email && <small>{reader.email}</small>}</span></span></td>
                    <td data-label="Signed up">{shortDate(reader.signedUpAt)}</td>
                    <td data-label="Gets next" className={css.wraps}>{title}{note && <small className={css.why}>{note}</small>}</td>
                    <td data-label="Opened">{opened(reader)}</td>
                    <td className={css.menuCell}>
                      <ActionPopover label={"More for " + reader.name} triggerContent={<Icon name="more" size={17} />}>
                        {(reader.canSendNext ?? !!reader.next) && <button type="button" onClick={() => sendNow(reader)}><Icon name="send" size={16} /> Send the next one now</button>}
                        <button type="button" onClick={() => setSeeing(reader)}><Icon name="user" size={16} /> See this reader</button>
                        <hr />
                        <button type="button" className={table.deleteMenuItem} onClick={() => setTakingOut(reader)}><Icon name="close" size={16} /> Take out</button>
                      </ActionPopover>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {more && (
        <p className={css.more}>
          Showing {count(items.length)}{search ? "." : ` of ${count(inside)}.`}{" "}
          <Button variant="ghost" disabled={pending} onClick={() => setPages(pages + 1)}>{pending ? "Loading…" : "Show more"}</Button>
        </p>
      )}
      {seeing && (
        <AutomationDialog title={seeing.name} detail={seeing.email} close={() => setSeeing(null)}>
          <dl className={css.facts}>
            <dt>Signed up</dt><dd>{shortDate(seeing.signedUpAt)}</dd>
            <dt>Opened</dt><dd>{opened(seeing)}{seeing.received ? " emails" : ", no inbox has confirmed an email yet"}</dd>
            <dt>Gets next</dt><dd>{[next(seeing).title, next(seeing).note].filter(Boolean).join(". ")}</dd>
            {seeing.hold && <><dt>Why</dt><dd>{seeing.hold.summary} {seeing.hold.action}</dd></>}
            {seeing.timeZone && <><dt>Time zone</dt><dd>{seeing.timeZone.replaceAll("_", " ")}</dd></>}
          </dl>
          <div className={css.dialogActions}><Button onClick={() => setSeeing(null)}>Close</Button></div>
        </AutomationDialog>
      )}
      {takingOut && (
        <AutomationDialog title={`Take out ${takingOut.name}?`} detail="They get no more emails from this automation. They stay subscribed." close={() => setTakingOut(null)}>
          <p>You cannot add them by hand again later.</p>
          <div className={css.dialogActions}>
            <Button onClick={() => setTakingOut(null)}>Cancel</Button>
            <Button variant="danger" onClick={() => { setTakingOut(null); takeOut(takingOut); }}>Take out</Button>
          </div>
        </AutomationDialog>
      )}
      {adding && (
        <AddReadersDialog automation={automation} close={() => setAdding(false)} done={(result) => {
          setAdding(false);
          if (typeof result === "string") setOperation(result);
          else run(async () => result);
        }} />
      )}
    </Panel>
  );
}

function AddingReaders({ id, operationId, finished }: { id: string; operationId: string; finished: (operation: Operation) => void }) {
  const now = useOperation(id, operationId, finished);
  return <p className={css.quiet} role="status">{now ? `Adding readers: ${count(now.processed)} of ${count(now.total)}.` : "Adding readers…"}</p>;
}
