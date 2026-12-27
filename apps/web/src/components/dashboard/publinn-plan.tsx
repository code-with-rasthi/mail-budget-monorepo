"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { can } from "@/dashboard/access";
import type { Publication } from "@/dashboard/model";
import { getPublinnPlan, type PublinnPlan, type PublinnPlanCard } from "@/dashboard/publinn-plan";
import { useDashboard } from "@/dashboard/store";
import { Icon } from "./icon";
import { BillingNotice, BillingSummary, ChangeDialog, PlanButton, usePublinnBilling, type BillingActions } from "./publinn-billing";
import { Badge, Button, Empty, Panel } from "./ui";
import s from "./dashboard.module.css";
import css from "./publinn-plan.module.css";

type PlanState = { data?: PublinnPlan; error?: string; refresh: () => void };
const PlanContext = createContext<PlanState>({ refresh: () => {} });
const settingsPath = "/dashboard/settings";

/** The Publinn plan here. Without data (switched off, loading or failed) nothing is locked; the API decides. */
export const usePublinnPlan = () => useContext(PlanContext);

export function PublinnPlanProvider({ publication, children }: { publication: Publication; children: ReactNode }) {
  const pathname = usePathname();
  const [state, setState] = useState<Omit<PlanState, "refresh">>({});
  const [attempt, setAttempt] = useState(0);
  const { id } = publication;
  const enabled = !!publication.publinnPlansEnabled && can(publication, "publinnPlan.read");
  // Again on every page, so the numbers follow what was just added or removed.
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    getPublinnPlan(id).then(
      (data) => { if (current) setState({ data }); },
      (reason: Error) => { if (current) setState(({ data }) => ({ data, error: reason.message })); },
    );
    return () => { current = false; };
  }, [id, enabled, pathname, attempt]);
  const refresh = useCallback(() => setAttempt((value) => value + 1), []);
  const value = useMemo(() => ({ ...state, refresh }), [state, refresh]);
  return <PlanContext value={value}>
    {pathname !== settingsPath && state.data?.billing?.subscription?.paymentFailed && <BillingNotice tone="danger" banner>
      <p>Your last payment to Publinn failed. <Link href={settingsPath + "?tab=billing"}>Pay or change your card</Link></p>
    </BillingNotice>}
    {pathname !== settingsPath && state.data && <LimitNotice plan={state.data} link />}
    {children}
  </PlanContext>;
}

/** Tells people about a subscriber limit that is almost full, full, or passed. */
function LimitNotice({ plan: { subscribers: { state, message }, isOwner }, link }: { plan: PublinnPlan; link?: boolean }) {
  if (!message) return null;
  return <div className={css.notice + (link ? " " + css.banner : "")} data-tone={state === "over" ? "danger" : "warning"} role="status">
    <Icon name="info" size={17} />
    <p>{message} {!isOwner ? "Please tell the Owner." : link && <Link href={settingsPath + "?tab=billing"}>See your plan</Link>}</p>
  </div>;
}

/** Says why something can't be added on this plan. */
export function PlanLocked({ message, banner }: { message?: string; banner?: boolean }) {
  if (!message) return null;
  return <div className={css.notice + (banner ? " " + css.banner : "")} role="note">
    <Icon name="lock" size={17} />
    <p>{message} <Link href={settingsPath + "?tab=billing"}>See your plan</Link></p>
  </div>;
}

export function PublinnPlanSettings() {
  const { publication } = useDashboard();
  const { data, error, refresh } = usePublinnPlan();
  const actions = usePublinnBilling(refresh);
  if (!data) return error
    ? <Panel><Empty title="We couldn’t load your plan" description={error}><Button onClick={refresh}>Try again</Button></Empty></Panel>
    : <p className={s.muted} role="status">Loading your plan…</p>;

  const { plan, isOwner, subscribers: { used, limit, publications = 0 }, plans, everyPlan, contactEmail, billing } = data;
  const refused = Object.values(data.refused);
  return <div className={s.settingsStack}>
    <LimitNotice plan={data} />
    <Panel className={s.settingsPanel}>
      <h2>{isOwner ? "Your Publinn plan" : "The Owner’s Publinn plan"}: {plan.name}</h2>
      <p>{isOwner
        ? "This is what you pay Publinn. One plan covers every publication you own."
        : `${publication.name} follows the plan of its Owner. Only the Owner can change it.`}</p>
      {isOwner && billing && <BillingSummary billing={billing} actions={actions} />}
      {used !== undefined && <Usage used={used} limit={limit} publications={publications} />}
      {!isOwner && refused.length > 0 && <ul className={css.refused}>
        {refused.map((message) => <li key={message}><Icon name="lock" size={15} />{message}</li>)}
      </ul>}
    </Panel>
    {!isOwner && billing?.subscription && <Panel className={s.settingsPanel}>
      <h2>Your own Publinn plan: {billing.subscription.planName}</h2>
      <p>This is what you pay Publinn yourself. It covers publications you own, not {publication.name}.</p>
      <BillingSummary billing={billing} actions={actions} />
    </Panel>}
    {billing && <ChangeDialog actions={actions} given={billing.given}
      planName={billing.subscription?.planName ?? plan.name} />}
    {plans && <>
      <div className={css.heading}>
        <h2>All plans</h2>
        <p>{!billing?.ready ? "Upgrades open soon. You can’t change your plan here yet."
          : billing.given ? "Publinn gave you your plan. Ask us if you need another one."
            : billing.subscription?.paymentFailed ? "You can change your plan when your payment has gone through."
              : billing.subscription?.cancelsAt || billing.subscription?.next ? `To choose another plan, first press “Keep ${billing.subscription.planName}”.`
                : "Upgrades start at once. A smaller plan starts when your paid month ends."}</p>
      </div>
      <div className={css.plans}>
        {plans.map((card) => <PlanCard key={card.id} card={card} current={card.id === plan.id} contactEmail={contactEmail} actions={actions} />)}
      </div>
      {!!everyPlan?.length && <Panel className={s.settingsPanel}>
        <h2>Every plan has</h2>
        <ul className={css.features}>{everyPlan.map((text) => <Feature key={text} text={text} included />)}</ul>
      </Panel>}
    </>}
  </div>;
}

function Usage({ used, limit, publications }: { used: number; limit: number | null; publications: number }) {
  const number = (value: number) => value.toLocaleString("en-US");
  return <div className={css.usage}>
    <strong>{number(used)}{limit !== null && ` of ${number(limit)}`} subscribers</strong>
    {limit !== null && <progress value={Math.min(used, limit)} max={limit} data-full={used >= limit || undefined}
      aria-label="Subscribers used" />}
    <small>Active subscribers{publications > 1 && `, together in your ${publications} publications`}. People who unsubscribed don’t count.</small>
  </div>;
}

function PlanCard({ card, current, contactEmail, actions }: { card: PublinnPlanCard; current: boolean; contactEmail?: string | null; actions: BillingActions }) {
  return <section className={css.card} data-current={current || undefined} aria-label={card.name}>
    <div className={css.cardTitle}><h3>{card.name}</h3>{current && <Badge status="Active">Your plan</Badge>}</div>
    <p className={css.price}><strong>{card.price}</strong>{card.monthly && " a month"}</p>
    <p className={css.description}>{card.description}</p>
    <ul className={css.features}>
      <Feature text={card.subscribers} included />
      {card.features.map((feature) => <Feature key={feature.text} {...feature} />)}
    </ul>
    <PlanButton card={card} actions={actions} />
    {!card.monthly && !current && contactEmail && <a className={s.button + " " + s.secondary}
      href={"mailto:" + contactEmail + "?subject=" + encodeURIComponent("Publinn " + card.name)}>Email us</a>}
  </section>;
}

function Feature({ text, included }: { text: string; included: boolean }) {
  return <li data-included={included}>
    <Icon name={included ? "check" : "close"} size={15} />
    <span>{!included && <span className={css.srOnly}>Not included: </span>}{text}</span>
  </li>;
}
