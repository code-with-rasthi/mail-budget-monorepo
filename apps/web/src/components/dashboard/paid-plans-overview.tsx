"use client";

import type { ReaderPreviewState } from "@/dashboard/paid-plans-management";
import { Icon } from "./icon";
import { Button, Panel } from "./ui";
import css from "./paid-plans-management.module.css";

export function ManagementLoading() {
  return <div className={css.loading} role="status">
    <span className={css.srOnly}>Loading Paid Plans</span>
    <div className={css.metrics} aria-hidden="true">
      {["readers", "earnings", "stopped"].map((key) =>
        <Panel className={`${css.skeleton} ${css.skeletonMetric}`} key={key}><i /><i /><i /></Panel>)}
    </div>
    <div className={css.activityGrid} aria-hidden="true">
      <Panel className={css.skeleton}><i className={css.skeletonHeading} /><i className={css.skeletonChart} /></Panel>
      <Panel className={css.skeleton}>
        <i className={css.skeletonHeading} /><i className={css.skeletonNote} /><i className={css.skeletonNote} />
      </Panel>
    </div>
    <div aria-hidden="true">
      <Panel className={css.skeleton}>
        <i className={css.skeletonHeading} />
        {[1, 2, 3].map((row) => <div className={css.skeletonPaymentRow} key={row}><i /><i /><i /><i /></div>)}
      </Panel>
    </div>
  </div>;
}

export function ManagementEmpty({ title, text, children }: { title: string; text: string; children: React.ReactNode }) {
  return <Panel className={css.empty}>
    <div className={css.emptyArt} aria-hidden="true">
      <span /><span><Icon name="card" size={32} /></span><i><Icon name="plus" size={15} /></i>
    </div>
    <h2>{title}</h2>
    <p>{text}</p>
    <div className={css.actions}>{children}</div>
  </Panel>;
}

export function PaidPlansOverview({ preview, onManagePlans }: {
  preview: ReaderPreviewState;
  onManagePlans: () => void;
}) {
  const ready = preview.status === "ready";
  const title = ready ? "Paid plans are live" : preview.title;
  const text = ready
    ? "New readers see your live plans right after signing up on your published website. Paid reader counts and revenue aren’t shown here yet."
    : preview.status === "empty"
      ? "Go to Plans to finish setup and turn on a plan. Paid reader counts and revenue aren’t shown here yet."
      : preview.description;

  return <>
    <div className={css.metrics}>
      <Panel className={css.metric}><h2>Paid readers</h2>
        <div><strong aria-label="Not available">—</strong></div><small>Not available yet</small>
      </Panel>
      <Panel className={css.metric}><h2>Monthly revenue</h2>
        <div><strong aria-label="Not available">—</strong></div><small>Not available yet</small>
      </Panel>
      <Panel className={css.metric}><h2>Stopped paying this month</h2>
        <div><strong aria-label="Not available">—</strong></div><small>Not available yet</small>
      </Panel>
    </div>
    <ManagementEmpty title={title} text={text}>
      <Button variant={preview.status === "unavailable" ? "secondary" : "primary"} onClick={onManagePlans}>
        {preview.status === "empty" ? "Go to Plans" : "Manage plans"}
      </Button>
    </ManagementEmpty>
  </>;
}
