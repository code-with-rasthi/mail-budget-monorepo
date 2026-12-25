"use client";

import { useEffect, useRef, useState } from "react";
import { getPaymentOverview, getPaymentPayout, listPaymentHistory } from "@/dashboard/paid-plans-api";
import type { ReaderPreviewState } from "@/dashboard/paid-plans-management";
import {
  billingPeriodLabel, formatCurrency, formatFailedCards, formatMonthBar, formatPaymentDate,
  formatReaderChange, formatReaderCount, formatReaderShare, formatSignedCurrency,
  formatStoppedPercent, hasNoPaymentsEver, hasOverviewPayments, mergePaymentItems,
  paymentReaderDisplay, paymentStatusMeta, payoutNotice, showEmptyPayoutNotice,
  type PaidPlansOverviewData, type PaymentHistoryItem, type PaymentPayoutData, type PaymentStatus,
} from "@/dashboard/paid-plans-overview";
import { ApiError } from "@/lib/api";
import { Icon } from "./icon";
import { PaidPlanGlyph } from "./paid-plan-editor";
import { Button, Modal, Panel } from "./ui";
import css from "./paid-plans-management.module.css";

const stripeDashboardUrl = "https://dashboard.stripe.com";
const modalPageSize = 25;
type LoadState<T> = { state: "loading" } | { state: "ready"; data: T } | { state: "error"; message: string };
const errorMessage = (reason: unknown) =>
  reason instanceof ApiError ? reason.message : "Something went wrong. Please try again.";

function useResource<T>(load: () => Promise<T>, key: string, enabled = true) {
  const [loaded, setLoaded] = useState<{ key: string; state: LoadState<T> }>({ key, state: { state: "loading" } });
  const [attempt, setAttempt] = useState(0);
  const [retryingKey, setRetryingKey] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    load().then(
      (data) => { if (current) { setRetryingKey(null); setLoaded({ key, state: { state: "ready", data } }); } },
      (reason) => { if (current) { setRetryingKey(null); setLoaded({ key, state: { state: "error", message: errorMessage(reason) } }); } },
    );
    return () => { current = false; setLoaded({ key, state: { state: "loading" } }); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled, attempt]);
  const state: LoadState<T> = loaded.key === key ? loaded.state : { state: "loading" };
  return {
    state,
    retrying: state.state === "loading" && retryingKey === key,
    retry: () => { setRetryingKey(key); setLoaded({ key, state: { state: "loading" } }); setAttempt((n) => n + 1); },
  };
}

function SkeletonRows({ count, label }: { count: number; label: string }) {
  return <div className={css.skeleton} role="status">
    <span className={css.srOnly}>{label}</span>
    {Array.from({ length: count }, (_, row) => <div className={css.skeletonPaymentRow} key={row} aria-hidden="true"><i /><i /><i /><i /></div>)}
  </div>;
}

function OverviewSkeleton() {
  return <>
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
  </>;
}

export function ManagementLoading() {
  return <div className={css.loading} role="status">
    <span className={css.srOnly}>Loading Paid Plans</span>
    <OverviewSkeleton />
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

function MetricCards({ data }: { data: PaidPlansOverviewData }) {
  const readerDelta = formatReaderChange(data.paidReaders.changeThisMonth);
  const readerShare = formatReaderShare(data.paidReaders.now, data.totalReaders);
  const earningsDelta = formatSignedCurrency(data.monthlyEarnings.changeCents, data.monthlyEarnings.currency);
  const stoppedPercent = formatStoppedPercent(data.stoppedThisMonth.percent);
  return <div className={css.metrics}>
    <Panel className={css.metric}><h2>Paid readers</h2>
      <div><strong>{data.paidReaders.now.toLocaleString("en-US")}</strong>
        {readerDelta && <span className={css.delta} data-tone={data.paidReaders.changeThisMonth > 0 ? "up" : "down"}>{readerDelta}</span>}</div>
      {readerShare && <small>{readerShare}</small>}</Panel>
    <Panel className={css.metric}><h2>You earn each month</h2>
      <div><strong>{formatCurrency(data.monthlyEarnings.cents, data.monthlyEarnings.currency)}</strong>
        {earningsDelta && <span className={css.delta} data-tone={data.monthlyEarnings.changeCents > 0 ? "up" : "down"}>{earningsDelta}</span>}</div>
      <small>Before fees. Yearly plans are counted month by month.</small></Panel>
    <Panel className={css.metric}><h2>Stopped paying this month</h2>
      <div><strong>{data.stoppedThisMonth.readers.toLocaleString("en-US")}</strong></div>
      {stoppedPercent && <small>{stoppedPercent}</small>}</Panel>
  </div>;
}

function PaidReadersChart({ months }: { months: PaidPlansOverviewData["months"] }) {
  const [active, setActive] = useState<number | null>(null);
  const max = months.reduce((highest, entry) => Math.max(highest, entry.paidReaders), 0);
  return <Panel className={`${css.surface} ${css.chartPanel}`}>
    <h2>Paid readers over time</h2>
    <p className={css.caption}>Paid readers at the end of each month, and today.</p>
    <div className={css.barChart} role="group" aria-label="Paid readers over the last 12 months">
      {months.map((entry, index) => {
        const isLatest = index === months.length - 1;
        const label = formatMonthBar(entry.month);
        const height = max > 0 ? Math.max((entry.paidReaders / max) * 100, entry.paidReaders > 0 ? 4 : 0) : 0;
        const edge = index <= 1 ? "start" : index >= months.length - 2 ? "end" : "center";
        return <button key={entry.month} type="button" className={css.barColumn}
          aria-label={`${label.full}${isLatest ? " (current month)" : ""}: ${formatReaderCount(entry.paidReaders)}`}
          onMouseEnter={() => setActive(index)}
          onMouseLeave={(event) => { if (document.activeElement !== event.currentTarget) setActive((cur) => cur === index ? null : cur); }}
          onFocus={() => setActive(index)}
          onBlur={(event) => { if (!event.currentTarget.matches(":hover")) setActive((cur) => cur === index ? null : cur); }}
          onKeyDown={(event) => { if (event.key === "Escape") setActive(null); }}>
          {active === index && <span className={css.barTooltip} data-edge={edge} role="tooltip">
            <strong>{label.compact}</strong><span>{formatReaderCount(entry.paidReaders)}</span>
          </span>}
          <span className={css.barTrack} aria-hidden="true">
            <span className={`${css.bar} ${isLatest ? css.barLatest : ""} ${entry.paidReaders === 0 ? css.barEmpty : ""}`}
              style={entry.paidReaders > 0 ? { height: `${height}%` } : undefined}>
              {isLatest && <span className={css.barValue}>{entry.paidReaders.toLocaleString("en-US")}</span>}
            </span>
          </span>
          <span className={css.barLabel} aria-hidden="true">{label.short}</span>
        </button>;
      })}
    </div>
  </Panel>;
}

function NoticeRow({ tone, icon, children }: { tone: "yellow" | "green"; icon: "card" | "bank"; children: React.ReactNode }) {
  return <div className={css.noticeItem}>
    <span className={css.noticeIcon} data-tone={tone} aria-hidden="true"><PaidPlanGlyph name={icon} size={18} /></span>
    <div className={css.noticeBody}>{children}</div>
  </div>;
}

function GoodToKnow({ failedCards, isOwner, payout, onRetryPayout, onSeeFailed }: {
  failedCards: PaidPlansOverviewData["failedCards"]; isOwner: boolean;
  payout: LoadState<PaymentPayoutData>; onRetryPayout: () => void; onSeeFailed: () => void;
}) {
  const failed = formatFailedCards(failedCards);
  const stripeNotice = isOwner && payout.state === "ready" ? payoutNotice(payout.data) : null;
  const payoutVisible = isOwner && (payout.state !== "ready" || (stripeNotice && stripeNotice.kind !== "none"));
  return <Panel className={css.surface}><h2>Good to know</h2>
    {!failed && !payoutVisible ? <p className={css.noticeEmpty}>Nothing needs your attention right now.</p> : <div className={css.noticeList}>
      {failed && <NoticeRow tone="yellow" icon="card"><strong>{failed.title}</strong><p>{failed.detail}</p>
        <button type="button" className={css.textAction} onClick={onSeeFailed}>See who</button></NoticeRow>}
      {isOwner && payout.state === "loading" && <div className={css.noticeSkeleton} role="status">
        <span className={css.srOnly}>Checking Stripe payouts</span><i aria-hidden="true" /><div aria-hidden="true"><i /><i /></div></div>}
      {isOwner && payout.state === "error" && <div className={css.noticeError} role="status">
        <span>We couldn’t check Stripe.</span><button type="button" className={css.textAction} onClick={onRetryPayout}>Try again</button></div>}
      {stripeNotice && stripeNotice.kind !== "none" && <NoticeRow tone="green" icon="bank">
        {stripeNotice.kind === "payout" ? <strong>{stripeNotice.title}</strong> : stripeNotice.lines.map((line) => <strong key={line}>{line}</strong>)}
        <p>{stripeNotice.detail}</p>
        <a href={stripeDashboardUrl} target="_blank" rel="noopener noreferrer" className={css.textAction}>Open Stripe</a></NoticeRow>}
    </div>}
  </Panel>;
}

function PaymentsTable({ items, label }: { items: readonly PaymentHistoryItem[]; label: string }) {
  return <div className={`${css.tableWrap} ${css.paymentsTableWrap}`}>
    <table className={`${css.table} ${css.paymentsTable}`} aria-label={label}>
      <thead><tr><th>Reader</th><th>Pays</th><th>Amount</th><th>Date</th><th>Status</th></tr></thead>
      <tbody>{items.map((item) => {
        const reader = paymentReaderDisplay(item.reader);
        const status = paymentStatusMeta(item.status);
        return <tr key={item.id}>
          <th scope="row"><div className={css.readerCell}>
            <span className={css.readerAvatar} aria-hidden="true">{reader.initials ?? <PaidPlanGlyph name="user" size={15} />}</span>
            <div className={css.readerIdentity}><strong>{reader.primary}</strong>{reader.secondary && <small>{reader.secondary}</small>}</div>
          </div></th>
          <td><span className={css.mobileColumn} aria-hidden="true">Pays</span>{billingPeriodLabel(item.billingPeriod)}</td>
          <td className={css.amountCell}><span className={css.mobileColumn} aria-hidden="true">Amount</span>
            {formatCurrency(item.amountCents, item.currency, true)}
            {item.status === "PARTLY_REFUNDED" && item.refundedCents > 0 && <small>{formatCurrency(item.refundedCents, item.currency, true)} refunded</small>}
          </td>
          <td className={css.dateCell}><span className={css.mobileColumn} aria-hidden="true">Date</span>{formatPaymentDate(item.date)}</td>
          <td><span className={css.mobileColumn} aria-hidden="true">Status</span>
            <span className={css.status} data-tone={status.tone}>{status.label}</span></td>
        </tr>;
      })}</tbody>
    </table>
  </div>;
}

const emptyList = { items: [] as PaymentHistoryItem[], next: null as string | null, loading: true, loadingMore: false, error: "", moreError: "" };

function PaymentsHistoryModal({ publicationId, status, onStatusChange, onClose }: {
  publicationId: string; status?: PaymentStatus; onStatusChange: (status?: PaymentStatus) => void; onClose: () => void;
}) {
  const [list, setList] = useState(() => ({ status, ...emptyList }));
  const [attempt, setAttempt] = useState(0);
  const requestRef = useRef(0);

  useEffect(() => {
    const id = ++requestRef.current;
    listPaymentHistory(publicationId, { status, limit: modalPageSize }).then(
      (page) => { if (requestRef.current === id) setList({ status, ...emptyList, items: page.items, next: page.next, loading: false }); },
      (reason) => { if (requestRef.current === id) setList({ status, ...emptyList, loading: false, error: errorMessage(reason) }); },
    );
    return () => { requestRef.current += 1; setList({ status, ...emptyList }); };
  }, [publicationId, status, attempt]);

  const current = list.status === status ? list : { status, ...emptyList };
  const retry = () => { setList({ status, ...emptyList }); setAttempt((n) => n + 1); };
  function loadMore() {
    if (!current.next || current.loadingMore) return;
    const id = ++requestRef.current;
    setList((cur) => cur.status === status ? { ...cur, loadingMore: true, moreError: "" } : cur);
    listPaymentHistory(publicationId, { status, after: current.next, limit: modalPageSize }).then(
      (page) => {
        if (requestRef.current === id) {
          setList((cur) => cur.status === status
            ? { ...cur, items: mergePaymentItems(cur.items, page.items), next: page.next, loadingMore: false }
            : cur);
        }
      },
      (reason) => {
        if (requestRef.current === id) {
          setList((cur) => cur.status === status ? { ...cur, loadingMore: false, moreError: errorMessage(reason) } : cur);
        }
      },
    );
  }

  const title = status === "TRYING_AGAIN" ? "Cards that did not go through" : "Payments";
  return <Modal title={title} wide onClose={onClose} className={css.paymentsModal}>
    {status === "TRYING_AGAIN" && <div className={css.modalFilter}><p>Showing payments Stripe is trying again.</p>
      <button type="button" className={css.textAction} onClick={(event) => {
        event.currentTarget.closest("dialog")?.querySelector<HTMLElement>('button[aria-label="Close dialog"]')?.focus();
        onStatusChange(undefined);
      }}>Show all payments</button></div>}
    {current.loading ? <SkeletonRows count={4} label="Loading payments" />
      : current.error ? <div className={css.sectionError} role="alert"><p>{current.error}</p><Button onClick={retry}>Try again</Button></div>
      : current.items.length === 0 ? <p className={css.noticeEmpty}>{status === "TRYING_AGAIN" ? "No cards are trying again right now." : "No payments to show yet."}</p>
      : <>
        <PaymentsTable items={current.items} label={title} />
        {current.moreError && <div className={css.sectionError} role="alert"><p>{current.moreError}</p><Button onClick={loadMore}>Try again</Button></div>}
        {current.next && !current.moreError && <div className={css.modalMore}><Button disabled={current.loadingMore} onClick={loadMore}>{current.loadingMore ? "Loading…" : "Show more"}</Button></div>}
      </>}
  </Modal>;
}

export function PaidPlansOverview({ publicationId, isOwner, preview, onManagePlans }: {
  publicationId: string; isOwner: boolean; preview: ReaderPreviewState; onManagePlans: () => void;
}) {
  const [overview, history, payout] = [
    useResource(() => getPaymentOverview(publicationId), publicationId),
    useResource(() => listPaymentHistory(publicationId, { limit: 5 }), publicationId),
    useResource(() => getPaymentPayout(publicationId), publicationId, isOwner),
  ];
  const [modal, setModal] = useState<{ status?: PaymentStatus } | null>(null);
  const [ov, hist] = [overview.state, history.state];
  if (ov.state === "loading" && hist.state === "loading") return <ManagementLoading />;
  if (ov.state === "error" && hist.state === "error") {
    return <Panel className={css.surface}><div className={css.sectionError} role="alert">
      <h2>We couldn’t load Paid Plans</h2><p>{ov.message}</p>
      <Button onClick={() => { overview.retry(); history.retry(); }}>Try again</Button></div></Panel>;
  }
  if (ov.state === "ready" && hist.state === "ready" && hasNoPaymentsEver(ov.data, hist.data)) {
    const ready = preview.status === "ready";
    const text = ready
      ? "New readers see your live plans right after signing up on your published website. Payments will show up here once your first reader subscribes."
      : preview.status === "empty" ? "Go to Plans to finish setup and turn on a plan. Payments will show up here once readers subscribe." : preview.description;
    const showEmptyPayout = showEmptyPayoutNotice(isOwner, payout.state, payout.retrying);
    return <><MetricCards data={ov.data} />
      <ManagementEmpty title={ready ? "Paid plans are live" : preview.title} text={text}>
        <Button variant={preview.status === "unavailable" ? "secondary" : "primary"} onClick={onManagePlans}>
          {preview.status === "empty" ? "Go to Plans" : "Manage plans"}</Button></ManagementEmpty>
      {showEmptyPayout && <GoodToKnow failedCards={ov.data.failedCards} isOwner={isOwner} payout={payout.state}
        onRetryPayout={payout.retry} onSeeFailed={() => setModal({ status: "TRYING_AGAIN" })} />}</>;
  }
  const waitingForEmptyCheck = ov.state === "ready" && hist.state === "loading" && !hasOverviewPayments(ov.data);
  return <>
    {ov.state === "ready" ? <><MetricCards data={ov.data} />
      {!waitingForEmptyCheck && <div className={css.activityGrid}><PaidReadersChart months={ov.data.months} />
        <GoodToKnow failedCards={ov.data.failedCards} isOwner={isOwner} payout={payout.state}
          onRetryPayout={payout.retry} onSeeFailed={() => setModal({ status: "TRYING_AGAIN" })} /></div>}</>
      : ov.state === "loading" ? <div className={css.loading} role="status">
        <span className={css.srOnly}>Loading Paid Plans numbers</span><OverviewSkeleton /></div>
      : <Panel className={css.surface}><div className={css.sectionError} role="alert">
        <h2>We couldn’t load your Paid Plans numbers</h2><p>{ov.message}</p><Button onClick={overview.retry}>Try again</Button></div></Panel>}
    <Panel className={css.surface}>
      <div className={css.sectionHeader}><h2>Latest payments</h2>
        {hist.state === "ready" && hist.data.next && (
          <button type="button" className={css.textAction} onClick={() => setModal({ status: undefined })}>See all</button>)}</div>
      {hist.state === "loading" ? <SkeletonRows count={3} label="Loading latest payments" />
        : hist.state === "error" ? <div className={css.sectionError} role="alert"><p>{hist.message}</p><Button onClick={history.retry}>Try again</Button></div>
        : hist.data.items.length === 0 ? <p className={css.noticeEmpty}>No payments to show yet.</p>
        : <PaymentsTable items={hist.data.items} label="Latest payments" />}
    </Panel>
    {modal && <PaymentsHistoryModal publicationId={publicationId} status={modal.status}
      onStatusChange={(status) => setModal({ status })} onClose={() => setModal(null)} />}
  </>;
}
