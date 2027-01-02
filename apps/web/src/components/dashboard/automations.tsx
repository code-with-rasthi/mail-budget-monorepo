"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { openSamples } from "@/dashboard/automation-demo";
import { automationsConnected } from "@/dashboard/automation-source";
import { plural } from "@/dashboard/automation-workflow";
import { triggerIcon } from "@/dashboard/automation-starters";
import {
  activate, copyAutomation, deleteAutomation, getAutomation, listAutomations, restoreSample, undoChange, type AutomationList, type AutomationRow,
} from "@/dashboard/automations-api";
import { canUndo, keepUndo } from "@/dashboard/automation-undo";
import { useDashboard } from "@/dashboard/store";
import {
  AutomationDialog, AutomationIcon, AutomationNote, automationPath, count, newAutomationPath, rate, readersInside, SampleBar, useToast,
} from "./automation-shared";
import { Goals } from "./automation-start";
import { afterTurningOff, TurnOffDialog } from "./automation-turn-off";
import { TurnOnFlow } from "./automation-turn-on";
import { UndoBar, undoneMessage } from "./automation-undo";
import { Icon } from "./icon";
import { ActionPopover } from "./segment-actions";
import { errorMessage, SegmentProblem, useLoad } from "./segment-shared";
import { SettingsSwitch } from "./settings-toggle";
import { Badge, Button, PageIntro, Panel } from "./ui";
import css from "./automations.module.css";
import table from "./segments.module.css";
import s from "./dashboard.module.css";

export function AutomationsScreen() {
  const { publication } = useDashboard();
  const publicationId = publication.id;
  const load = useCallback(() => {
    if (!automationsConnected) openSamples(publicationId, publication.name);
    return listAutomations(publicationId);
  }, [publicationId, publication.name]);
  const { data, error, refresh } = useLoad(load);
  const { show, toast } = useToast();
  const [deleting, setDeleting] = useState<AutomationRow | null>(null);
  const [turningOff, setTurningOff] = useState<AutomationRow | null>(null);
  const [turningOn, setTurningOn] = useState<AutomationRow | null>(null);
  const router = useRouter();
  /** One that Publinn turned off needs another form first, which its own page asks for. */
  const turnOn = (row: AutomationRow) => (row.offReason ? router.push(automationPath(row.id, automationsConnected ? "steps" : "results")) : setTurningOn(row));

  const run = (action: () => Promise<void>) =>
    void action().then(refresh, (problem) => {
      show({ title: "That did not work", detail: errorMessage(problem), tone: "error" });
      // The list may be older than what is saved.
      refresh();
    });
  const copy = (row: AutomationRow) => run(async () => {
    await copyAutomation(publicationId, row);
    show({ title: "Copy made", detail: "It stays off until you turn it on." });
  });
  const remove = (row: AutomationRow) => run(async () => {
    const undo = await deleteAutomation(publicationId, row);
    const message = { title: row.name + " is deleted", detail: "No more emails go out from it." };
    show(null);
    if (undo) keepUndo({ ...undo, ...message, publicationId, id: row.id, name: row.name, kind: "deleted" });
    else show({ ...message, action: { label: "Undo", onClick: () => run(() => restoreSample(publicationId, row.id)) } });
  });

  return (
    <div className={css.page}>
      {!automationsConnected && <SampleBar publicationId={publicationId} changed={refresh} />}
      {error ? <Panel className={css.padded}><SegmentProblem error={error} retry={refresh} /></Panel>
        : !data ? <AutomationsLoading />
        : !data.items.length ? <NoAutomations />
        : (
          <>
            <PageIntro description="Emails that send themselves when a reader does something.">
              <Link className={`${s.button} ${s.primary} ${css.linkButton}`} href={newAutomationPath}><Icon name="plus" size={16} /> New automation</Link>
            </PageIntro>
            <Totals summary={data.summary} />
            <Panel className={`${table.recordsPanel} ${css.listPanel}`}>
              <h2>Your automations</h2>
              <p className={css.quiet}>Use the switch to turn one on or off.</p>
              <div className={table.tableWrap}>
                <table className={s.table}>
                  <thead>
                    <tr>
                      <th>Automation</th><th>Sends</th><th>Readers inside</th><th>Finished</th><th>Opened</th><th>On or off</th>
                      <th><span className={table.srOnly}>More</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((row) => (
                      <Row key={row.id} row={row} copy={() => copy(row)} remove={() => setDeleting(row)} turn={() => (row.state === "ON" ? setTurningOff(row) : turnOn(row))} />
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          </>
        )}
      {deleting && (
        <DeleteDialog row={deleting} close={() => setDeleting(null)}
          remove={() => { setDeleting(null); remove(deleting); }}
          turnOff={() => { setDeleting(null); setTurningOff(deleting); }} />
      )}
      {turningOff && (
        <TurnOffDialog id={turningOff.id} close={() => setTurningOff(null)} done={(automation) => {
          setTurningOff(null);
          refresh();
          const { id, name, undo } = automation;
          const message = { title: name + " is off", detail: afterTurningOff(automation, automation.wasInside ?? turningOff.metrics.inside ?? 0) };
          show(undo ? null : message);
          if (undo) keepUndo({ ...undo, ...message, publicationId, id, name, kind: "off" });
        }} />
      )}
      {turningOn && (
        <TurnOnFlow close={() => setTurningOn(null)} done={refresh} load={() => getAutomation(publicationId, turningOn.id)}
          activate={async (input) => activate(publicationId, await getAutomation(publicationId, turningOn.id), input)} />
      )}
      {toast || (
        <UndoBar valid={(pending) => canUndo(pending, data?.items.find((row) => row.id === pending.id))}
          undo={(pending) => run(async () => show(undoneMessage(pending, await undoChange(publicationId, pending.id, pending))))} />
      )}
    </div>
  );
}

function Row({ row, copy, remove, turn }: { row: AutomationRow; copy: () => void; remove: () => void; turn: () => void }) {
  const draft = row.state === "DRAFT";
  return (
    <tr>
      <td>
        <Link className={css.nameCell} href={automationPath(row.id, draft ? "steps" : "results")}>
          <AutomationIcon name={triggerIcon(row.trigger.type)} />
          <span>
            <strong>{row.name}</strong>
            {row.offReason && <small className={css.problemText}>We turned this off. Its form {row.offReason === "form_deleted" ? "was deleted" : "changed"}.</small>}
            {row.needsAttention && !row.offReason && <small className={css.problemText}>Needs your attention</small>}
          </span>
        </Link>
      </td>
      <td data-label="Sends">{plural(row.emailCount, "email")}</td>
      <td data-label="Readers inside">{draft ? "–" : count(row.metrics.inside)}</td>
      <td data-label="Finished">{count(row.metrics.completed)}</td>
      <td data-label="Opened">{rate(row.metrics.openRate)}</td>
      <td data-label="On or off">
        {draft ? <Badge status="Draft">Not finished</Badge> : (
          <span className={css.switchCell}>
            <SettingsSwitch checked={row.state === "ON"} aria-label={`${row.name} is ${row.state === "ON" ? "on" : "off"}`}
              onChange={turn} />
            {row.state === "ON" ? "On" : "Off"}
          </span>
        )}
      </td>
      <td className={css.menuCell}>
        <ActionPopover label={"More for " + row.name} triggerContent={<Icon name="more" size={17} />}>
          <Link href={automationPath(row.id)}><Icon name="edit" size={16} /> Change steps</Link>
          {!draft && <Link href={automationPath(row.id, "results")}><Icon name="openRate" size={16} /> See results</Link>}
          {!draft && <Link href={automationPath(row.id, "readers")}><Icon name="users" size={16} /> See readers inside</Link>}
          <button type="button" onClick={copy}><Icon name="copy" size={16} /> Make a copy</button>
          <hr />
          <button type="button" className={table.deleteMenuItem} onClick={remove}><Icon name="trash" size={16} /> Delete</button>
        </ActionPopover>
      </td>
    </tr>
  );
}

function Totals({ summary }: { summary: AutomationList["summary"] }) {
  const signed = (value: number) => (value > 0 ? "+" : "") + count(value);
  return (
    <div className={css.totals}>
      <Panel className={css.total}>
        <p>Sent for you this month</p>
        <strong>{count(summary.sent)} emails {summary.sentChange !== 0 && <em>{signed(summary.sentChange)}</em>}</strong>
        <small>You did not have to press send</small>
      </Panel>
      <Panel className={css.total}>
        <p>Opened</p>
        <strong>{rate(summary.opened)} {!!summary.openedChange && <em>{signed(summary.openedChange)} pts</em>}</strong>
        <small>{summary.newsletterOpened === null ? "No numbers from your newsletters yet" : `Your normal newsletters get ${rate(summary.newsletterOpened)}`}</small>
      </Panel>
      <Panel className={css.total}>
        <p>Readers inside right now</p>
        <strong>{count(summary.insideNow)}</strong>
        <small>{summary.insideNow ? "They get their next email soon" : "Nobody is waiting"}</small>
      </Panel>
    </div>
  );
}

function DeleteDialog({ row, close, remove, turnOff }: { row: AutomationRow; close: () => void; remove: () => void; turnOff: () => void }) {
  const inside = row.metrics.inside ?? 0;
  return (
    <AutomationDialog
      title={`Delete “${row.name}”?`}
      detail={inside ? `${readersInside(inside)} inside right now. They will not get the rest of the emails.` : "Nobody is inside right now."}
      close={close}
    >
      {row.state === "ON" && <AutomationNote>You can turn it off instead. Then your emails and results stay here.</AutomationNote>}
      <div className={css.dialogActions}>
        <Button variant="danger" onClick={remove}>Delete</Button>
        {row.state === "ON" ? <Button onClick={turnOff}>Turn it off instead</Button> : <Button onClick={close}>Cancel</Button>}
      </div>
    </AutomationDialog>
  );
}

function NoAutomations() {
  return (
    <>
      <Panel className={css.empty}>
        <div>
          <h2>Let your emails send themselves</h2>
          <p>Pick a goal. The steps and emails are already written, so you only change what you like.</p>
        </div>
        <Link className={`${s.button} ${s.secondary}`} href={newAutomationPath + "?from=scratch"}>Start from scratch</Link>
      </Panel>
      <Goals />
      <p className={css.footnote}><Icon name="info" size={15} /> Nothing is sent until you turn it on.</p>
    </>
  );
}

function AutomationsLoading() {
  return (
    <Panel className={css.padded}>
      <p className={css.quiet} role="status">Loading your automations…</p>
      {[1, 2, 3].map((line) => <span key={line} className={`${table.skeleton} ${css.skeletonLine}`} />)}
    </Panel>
  );
}
