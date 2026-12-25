"use client";

import Link from "next/link";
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

export function PaidPlansOverview({ onCopy }: { onCopy?: () => void }) {
  return <>
    <div className={css.metrics}>
      <Panel className={css.metric}><h2>Paid readers</h2>
        <div><strong>0</strong></div><small>No paid readers yet</small>
      </Panel>
      <Panel className={css.metric}><h2>You earn each month</h2>
        <div><strong>$0</strong></div><small>Before fees</small>
      </Panel>
      <Panel className={css.metric}><h2>Stopped paying this month</h2>
        <div><strong>0</strong></div><small>Nobody yet</small>
      </Panel>
    </div>
    <ManagementEmpty title={onCopy ? "Your first paid reader will show up here" : "No paid plans are live"}
      text={onCopy ? "Your plan is ready. The best way to get started is to lock part of your next post."
        : "Go to Plans to finish setup and turn on a plan."}>
      {onCopy && <Button className={css.previewAction} onClick={onCopy}>Copy example upgrade link</Button>}
      <Link className={css.primaryLink} href="/dashboard/posts">Lock part of a post</Link>
    </ManagementEmpty>
  </>;
}
