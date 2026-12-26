"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  changePublinnPlan, checkoutPublinnPlan, keepPublinnPlan, payPublinnInvoice, previewPublinnPlan,
  publinnPortal, refreshPublinnBilling, type PlanChange, type PublinnBilling, type PublinnPlanCard,
} from "@/dashboard/publinn-plan";
import { useDashboard } from "@/dashboard/store";
import { ApiError } from "@/lib/api";
import { Icon } from "./icon";
import { Button, Modal } from "./ui";
import s from "./dashboard.module.css";
import css from "./publinn-plan.module.css";

const day = (value: string | null) => value
  ? new Date(value).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })
  : "the end of your paid month";
/** Every two seconds for half a minute, then every ten seconds for five minutes. */
const FAST_CHECKS = 15;
const ALL_CHECKS = 45;

export function BillingNotice({ tone = "warning", banner, children }: { tone?: "warning" | "danger" | "info"; banner?: boolean; children: ReactNode }) {
  return <div className={css.notice + (banner ? " " + css.banner : "")} data-tone={tone} role="status">
    <Icon name="info" size={17} />
    <div className={css.noticeBody}>{children}</div>
  </div>;
}

/** What the buttons for paying and changing a plan do. Stripe's own pages do everything with cards. */
export function usePublinnBilling(refreshPlan: () => void) {
  const { notify } = useDashboard();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [offer, setOffer] = useState<{ planId: string; change: PlanChange } | null>(null);
  // What Stripe sent people back with: `paid` from the payment page, `back` from the portal.
  const [arrival] = useState(() => {
    const query = new URLSearchParams(typeof window === "undefined" ? "" : window.location.search);
    return query.has("paid") ? "paid" : query.has("back") ? "back" : null;
  });
  const [confirming, setConfirming] = useState<"checking" | "slow" | null>(arrival === "paid" ? "checking" : null);

  useEffect(() => {
    if (!arrival) return;
    let current = true;
    let timer = 0;
    const url = new URL(window.location.href);
    url.searchParams.delete("paid");
    url.searchParams.delete("back");
    window.history.replaceState(null, "", url.pathname + url.search);
    async function check(round: number) {
      const paid = await refreshPublinnBilling().then((answer) => answer.paid, () => false);
      if (!current) return;
      if (arrival === "back" || paid) {
        refreshPlan();
        setConfirming(null);
        if (arrival === "paid") notify("Payment confirmed. Your new plan is active.");
        return;
      }
      if (round >= FAST_CHECKS) setConfirming("slow");
      if (round < ALL_CHECKS) timer = window.setTimeout(() => check(round + 1), round < FAST_CHECKS ? 2000 : 10_000);
    }
    void check(1);
    return () => { current = false; window.clearTimeout(timer); };
    // Once per arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arrival]);

  // The browser's Back button can show this page as it was left, with a button still busy.
  useEffect(() => {
    const shown = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      setBusy("");
      refreshPublinnBilling().catch(() => {}).finally(refreshPlan);
    };
    window.addEventListener("pageshow", shown);
    return () => window.removeEventListener("pageshow", shown);
  }, [refreshPlan]);

  // Two quick clicks come before React has disabled the button.
  const working = useRef(false);
  const run = useCallback(async (name: string, work: () => Promise<unknown>) => {
    if (working.current) return;
    working.current = true;
    setBusy(name);
    setError("");
    try {
      // On the way to another page the button stays busy.
      if (await work() === "leaving") return;
      setBusy("");
    } catch (reason) {
      setBusy("");
      setError((reason as Error).message);
      // What the screen shows is out of date.
      if (reason instanceof ApiError && [402, 409].includes(reason.status)) {
        // Closed after a declined card too: paying again needs a new look, or Stripe repeats its first answer.
        if (["quote_changed", "plan_unavailable", "payment_failed"].includes(reason.code)) setOffer(null);
        refreshPlan();
      }
    } finally {
      working.current = false;
    }
  }, [refreshPlan]);
  const leave = async (link: Promise<{ url: string }>) => {
    window.location.assign((await link).url);
    return "leaving";
  };

  return {
    busy, error, offer, confirming,
    closeOffer: () => { setOffer(null); setError(""); },
    buy: (planId: string) => run(planId, () => leave(checkoutPublinnPlan(planId))),
    look: (planId: string) => run(planId, async () => setOffer({ planId, change: await previewPublinnPlan(planId) })),
    confirm: () => run("confirm", async () => {
      if (!offer) return;
      const { payUrl } = await changePublinnPlan(offer.planId, offer.change.quote);
      if (payUrl) return leave(Promise.resolve({ url: payUrl }));
      const { action, planName, startsAt } = offer.change;
      setOffer(null);
      refreshPlan();
      notify(action === "upgrade" ? `You’re on ${planName} now.`
        : startsAt ? `Saved. ${planName} starts on ${day(startsAt)}.` : `You’re on ${planName} now.`);
    }),
    keep: () => run("keep", async () => {
      await keepPublinnPlan();
      refreshPlan();
      notify("Your plan stays as it is.");
    }),
    pay: () => run("pay", () => leave(payPublinnInvoice())),
    portal: () => run("portal", () => leave(publinnPortal())),
  };
}
export type BillingActions = ReturnType<typeof usePublinnBilling>;

/** What the person pays Publinn, what is planned, and what needs their attention. */
export function BillingSummary({ billing, actions }: { billing: PublinnBilling; actions: BillingActions }) {
  const { subscription: paid, given, ready, startPlan } = billing;
  const { busy, confirming } = actions;
  const off = !!busy;
  return <div className={css.billing}>
    {confirming === "checking" && <BillingNotice tone="info"><p>Checking your payment with Stripe…</p></BillingNotice>}
    {confirming === "slow" && <BillingNotice tone="info">
      <p>Stripe hasn’t confirmed your payment yet. This page updates by itself, and you can also leave it. Please don’t pay again.</p>
    </BillingNotice>}
    {given && !paid && <p>Publinn gave you this plan. You pay nothing for it.</p>}
    {paid && <>
      {given && <BillingNotice><p>Publinn gave you a plan, but you still pay for {paid.planName}. You can stop paying.</p></BillingNotice>}
      {paid.paymentFailed && <BillingNotice tone="danger">
        <p><strong>Your last payment failed.</strong> You keep {paid.planName} while we try again{paid.retryAt && ` on ${day(paid.retryAt)}`}. If it keeps failing, you move to {startPlan.name}.</p>
        {ready && <div className={s.actions}>
          <Button disabled={off} onClick={actions.pay}>{busy === "pay" ? "Opening…" : "Pay now"}</Button>
          <Button disabled={off} onClick={actions.portal}>Change card</Button>
        </div>}
      </BillingNotice>}
      {paid.pendingPlanName && !paid.paymentFailed && !given && <BillingNotice>
        <p>Your payment for {paid.pendingPlanName} isn’t finished. You stay on {paid.planName} until it is.</p>
        {ready && <div className={s.actions}><Button disabled={off} onClick={actions.pay}>{busy === "pay" ? "Opening…" : "Finish payment"}</Button></div>}
      </BillingNotice>}
      <p className={css.billingText}>You pay <strong>{paid.price} a month</strong> for {paid.planName}.{" "}
        {paid.cancelsAt
          ? `You cancelled it. It stays until ${day(paid.cancelsAt)}${given ? "." : `, then you move to ${startPlan.name}.`}`
          : paid.next
            ? `You move to ${paid.next.planName} on ${day(paid.next.at)}, and then pay ${paid.next.price} a month.`
            : !paid.paymentFailed && `Your next payment is on ${day(paid.renewsAt)}.`}</p>
    </>}
    {paid && ready && <div className={s.actions}>
      {(paid.cancelsAt || paid.next) && <Button variant="primary" disabled={off} onClick={actions.keep}>{busy === "keep" ? "Saving…" : `Keep ${paid.planName}`}</Button>}
      <Button disabled={off} onClick={actions.portal}>{busy === "portal" ? "Opening…" : "Card and invoices"}</Button>
      {!paid.cancelsAt && <Button variant="ghost" disabled={off} onClick={() => actions.look(startPlan.id)}>{busy === startPlan.id ? "Loading…" : given ? "Stop paying" : "Cancel plan"}</Button>}
    </div>}
    {actions.error && !actions.offer && <p className={s.settingsError} role="alert">{actions.error}</p>}
  </div>;
}

export function PlanButton({ card, actions }: { card: PublinnPlanCard; actions: BillingActions }) {
  const { action, id, name } = card;
  // Cancelling has its own button next to what they pay.
  if (!action || action === "cancel") return null;
  const label = { buy: `Choose ${name}`, upgrade: `Upgrade to ${name}`, downgrade: `Move to ${name}` }[action];
  return <Button variant={action === "downgrade" ? "secondary" : "primary"} disabled={!!actions.busy || !!actions.confirming}
    onClick={() => action === "buy" ? actions.buy(id) : actions.look(id)}>
    {actions.busy === id ? "Opening…" : label}
  </Button>;
}

/** Says what changes, when, and what it costs, before anything happens. */
export function ChangeDialog({ actions, planName: current, given }: { actions: BillingActions; planName: string; given: boolean }) {
  const { offer, busy, error } = actions;
  if (!offer) return null;
  const { action, planName, payNow, price, startsAt, renewsAt, notes } = offer.change;
  const saving = busy === "confirm";
  const title = action === "upgrade" ? `Upgrade to ${planName}?` : action === "downgrade" ? `Move to ${planName}?` : given ? "Stop paying?" : "Cancel your plan?";
  const confirm = action === "upgrade" ? (payNow ? `Pay ${payNow} and upgrade` : "Upgrade") : action === "downgrade" ? `Move to ${planName}` : given ? "Stop paying" : "Cancel plan";
  return <Modal title={title} onClose={() => { if (!saving) actions.closeOffer(); }}>
    <div className={css.change}>
      {action === "upgrade" && <>
        <p>You pay <strong>{payNow}</strong> now. That is the price of {planName} for the rest of this month, minus what you already paid.</p>
        <p>{planName} starts at once. From {day(renewsAt)} you pay {price} a month.</p>
      </>}
      {action === "downgrade" && <p>You keep {current} until <strong>{day(startsAt)}</strong>. Then {planName} starts and you pay {price} a month. Until that day you can undo this.</p>}
      {action === "cancel" && <p>{given
        ? `Your payments stop${startsAt ? ` on ${day(startsAt)}` : " now"}. You keep the plan Publinn gave you.`
        : startsAt
          ? <>You keep your plan until <strong>{day(startsAt)}</strong>. Then you move to {planName} and pay nothing. Until that day you can undo this.</>
          : <>Your last payment failed, so you move to {planName} <strong>now</strong>. We won’t try that payment again.</>}</p>}
      {!!notes.length && <ul>{notes.map((note) => <li key={note}><Icon name="info" size={15} />{note}</li>)}</ul>}
      {action !== "upgrade" && !given && <p>Nothing is deleted or disconnected.</p>}
      {error && <p className={s.settingsError} role="alert">{error}</p>}
    </div>
    <div className={s.formActions}>
      <Button disabled={saving} onClick={actions.closeOffer}>{action === "cancel" ? "Go back" : "Not now"}</Button>
      <Button variant={action === "cancel" ? "danger" : "primary"} disabled={saving} onClick={actions.confirm}>{saving ? "One moment…" : confirm}</Button>
    </div>
  </Modal>;
}
