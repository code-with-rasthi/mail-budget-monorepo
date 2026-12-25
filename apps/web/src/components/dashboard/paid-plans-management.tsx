"use client";

import { useEffect, useState } from "react";
import { money, newPlanDraft, paidPlanToastDuration, planPrice, type PlanDraft } from "@/dashboard/paid-plans";
import {
  exampleUpgradeLink, offerLink, priceChangeNotice, readManagement,
  type ManagedPlan, type ManagementState, type ManagementTab, type PlanOffer,
} from "@/dashboard/paid-plans-management";
import { Icon } from "./icon";
import { PaidIcon, PaidPlanEditor, ReaderCard } from "./paid-plan-editor";
import { ChangePriceDialog, StopSellingDialog } from "./paid-plan-management-dialogs";
import { ManagementLoading, PaidPlansOverview } from "./paid-plans-overview";
import { NewOfferDialog, OffersList, ShareOfferDialog } from "./paid-plans-offers";
import { Button, Modal, Panel, Tabs, Toast, type ToastMessage } from "./ui";
import css from "./paid-plans-management.module.css";

const tabs = [{ value: "overview", label: "Overview" }, { value: "plans", label: "Plans" }, { value: "offers", label: "Offers" }];
type PlanAction = "edit" | "price" | "copy" | "readers" | "stop" | "resume";
type Dialog =
  | { type: "reader-preview" | "price" | "stop" | "readers"; plan: ManagedPlan }
  | { type: "new-offer" }
  | { type: "share-offer" | "end-offer"; offer: PlanOffer };

function Benefits({ benefits }: { benefits: string[] }) {
  return <ul className={css.benefits}>{benefits.map((benefit) =>
    <li key={benefit}><Icon name="check" size={16} />{benefit}</li>)}</ul>;
}

function Plans({ plans, onAdd, onAction }: {
  plans: ManagedPlan[]; onAdd: () => void;
  onAction: (action: PlanAction, plan: ManagedPlan) => void;
}) {
  const stopped = plans.find(({ status }) => status === "paused");
  return <>
    <div className={css.planGrid}>
      <Panel className={css.planCard}>
        <div className={css.sectionHeader}><h2>Free</h2><span className={css.status}>Always on</span></div>
        <p className={css.planPrice}><strong>$0</strong></p><p className={css.caption}>Everyone starts here</p>
        <p className={css.readerCount}><Icon name="users" size={16} />0 readers</p>
        <Benefits benefits={["Free posts", "The first part of locked posts"]} />
      </Panel>
      {plans.map((plan) => {
        const { draft, status } = plan;
        return <Panel className={`${css.planCard} ${status === "active" ? css.activePlan : ""}`} key={plan.id}>
          <div className={css.sectionHeader}><h2>{draft.name}</h2>
            <div className={css.rowActions}>
              <span className={css.status} data-tone={status === "active" ? "green" : status === "paused" ? "yellow" : "gray"}>
                {status === "active" ? "On" : status === "paused" ? "Paused" : "Ended"}
              </span>
              <details className={css.menu} onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
              }}>
                <summary aria-label={`Actions for ${draft.name}`}><Icon name="more" size={17} /></summary>
                <div className={css.menuItems}>
                  {([
                    ["edit", "edit", "Edit plan"], ["price", "tag", "Change price"],
                    ["copy", "domain", "Copy upgrade link"], ["readers", "users", "See its readers"],
                    ...(status === "active" ? [["stop", "close", "Stop selling it"]] as const : []),
                  ] as const).map(([action, icon, label]) => <Button key={action} variant="ghost" onClick={(event) => {
                    event.currentTarget.closest("details")?.removeAttribute("open");
                    onAction(action, plan);
                  }}><Icon name={icon} size={15} />{label}</Button>)}
                </div>
              </details>
            </div>
          </div>
          <p className={css.planPrice}><strong>{money(planPrice(draft, "monthly"))}</strong> a month</p>
          <p className={css.caption}>or {money(planPrice(draft, "yearly"))} a year{draft.trial && `, with ${draft.days} free days`}</p>
          <p className={css.readerCount}><Icon name="users" size={16} />0 paid readers</p>
          <Benefits benefits={draft.benefits} />
          <div className={css.planActions}>
            {status === "active" ? <>
              <Button onClick={() => onAction("edit", plan)}>Edit plan</Button>
              <Button onClick={() => onAction("price", plan)}>Change price</Button>
            </> : <Button variant="primary" onClick={() => onAction("resume", plan)}>Sell it again</Button>}
          </div>
        </Panel>;
      })}
      <div className={css.addPlan}>
        <PaidIcon name="plus" /><h2>Add another plan</h2>
        <p>One plan is enough for most newsletters. Readers decide faster when there is less to compare.</p>
        <Button onClick={onAdd}>Add a plan</Button>
      </div>
    </div>
    {stopped && <p className={`${css.note} ${css.warning}`}><Icon name="info" size={16} />
      New readers cannot buy {stopped.draft.name} right now. Readers who already pay keep their plan.
    </p>}
  </>;
}

export function PaidPlansManagement({ draft, storageKey, firstTab = "overview" }: {
  draft: PlanDraft; storageKey: string; firstTab?: ManagementTab;
}) {
  const [state, setState] = useState<ManagementState | null>(null);
  const [tab, setTab] = useState<ManagementTab>(firstTab);
  const [notice, setNotice] = useState<ToastMessage | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(firstTab === "offers" ? { type: "new-offer" } : null);
  const [editor, setEditor] = useState<{ id: string | null; draft: PlanDraft } | null>(null);
  const key = `${storageKey}:management`;

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      try {
        setState(readManagement(window.localStorage.getItem(key), draft));
      } catch {
        setState(readManagement(null, draft));
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [draft, key]);

  function save(next: ManagementState, message: ToastMessage) {
    try {
      window.localStorage.setItem(key, JSON.stringify(next));
      setNotice(message);
    } catch {
      setNotice({ title: "This browser couldn’t save the changes.", detail: "Keep this tab open to continue.", tone: "error" });
    }
    setState(next);
  }

  async function copy(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      setNotice({ title: "Link copied" });
      return true;
    } catch {
      setNotice({ title: "Could not copy the example link.", detail: link, tone: "error" });
      return false;
    }
  }

  if (!state) return <div className={css.management}>
    <div className={css.toolbar}>
      <Tabs items={tabs} value={tab} onChange={(value) => setTab(value as ManagementTab)} label="Paid Plans views" />
    </div>
    <ManagementLoading />
  </div>;

  const salePlans = state.plans.filter(({ status }) => status === "active");
  const previewPlan = salePlans[0] ?? state.plans[0];
  const close = () => setDialog(null);
  const updatePlan = (plan: ManagedPlan, message: ToastMessage) => {
    save({ ...state, plans: state.plans.map((item) => item.id === plan.id ? plan : item) }, message);
    close();
  };
  function planAction(action: PlanAction, plan: ManagedPlan) {
    if (action === "edit") setEditor({ id: plan.id, draft: plan.draft });
    if (action === "copy") void copy(exampleUpgradeLink);
    if (action === "price" || action === "readers" || action === "stop") setDialog({ type: action, plan });
    if (action === "resume") updatePlan({ ...plan, status: "active" }, { title: `${plan.draft.name} is on again.` });
  }
  function newOffer() {
    if (salePlans.length) setDialog({ type: "new-offer" });
    else setNotice({ title: "Turn on a plan before making an offer.", tone: "info" });
  }
  if (editor) return <div className={css.management}>
    <div className={css.toolbar}>
      <button className={`${css.textAction} ${css.backAction}`} type="button" onClick={() => setEditor(null)}><Icon name="arrow" size={16} />Back to plans</button>
      <Button onClick={() => setEditor(null)}>Cancel</Button>
    </div>
    <PaidPlanEditor key={editor.id ?? "new"} draft={editor.draft} mode={editor.id ? "edit" : "add"}
      update={(patch) => setEditor({ ...editor, draft: { ...editor.draft, ...patch } })}
      onNext={() => {
        const selected = state.plans.find(({ id }) => id === editor.id);
        if (selected) updatePlan({ ...selected, draft: { ...editor.draft, custom: null } }, { title: "Plan changes saved." });
        else save({
          ...state,
          plans: [...state.plans, { id: crypto.randomUUID(), status: "active", draft: { ...editor.draft, custom: null } }],
        }, { title: "Plan added." });
        setEditor(null);
      }} />
  </div>;

  return <div className={css.management}>
    <div className={css.toolbar}>
      <Tabs items={tabs} value={tab} onChange={(value) => setTab(value as ManagementTab)} label="Paid Plans views" />
      <div className={css.actions}>
        {tab === "overview" && <Button className={css.previewAction} onClick={() => void copy(exampleUpgradeLink)}>Copy upgrade link</Button>}
        {tab !== "offers" && <Button className={css.previewAction} onClick={() => setDialog({ type: "reader-preview", plan: previewPlan })}>See the page</Button>}
        {tab === "offers" && state.offers.length > 0 && <Button variant="primary" onClick={newOffer}><Icon name="plus" size={16} />New offer</Button>}
      </div>
    </div>
    {tab === "overview" && <PaidPlansOverview onCopy={() => void copy(exampleUpgradeLink)} />}
    {tab === "plans" && <Plans plans={state.plans} onAction={planAction} onAdd={() => setEditor({ id: null, draft: newPlanDraft() })} />}
    {tab === "offers" && <OffersList offers={state.offers} onNew={newOffer}
      onShare={(offer) => { void copy(offerLink(offer)); setDialog({ type: "share-offer", offer }); }}
      onEnd={(offer) => setDialog({ type: "end-offer", offer })} />}
    {notice && <Toast message={notice} placement="top-right" dismissAfterMs={paidPlanToastDuration}
      onDismiss={(dismissed) => setNotice((current) => current === dismissed ? null : current)} />}

    {dialog?.type === "reader-preview" && <Modal title="What readers will see" onClose={close}><ReaderCard draft={dialog.plan.draft} /></Modal>}
    {dialog?.type === "readers" && <Modal title={`${dialog.plan.draft.name} readers`} onClose={close} wide>
      <p>No paid readers for this plan yet.</p>
    </Modal>}
    {dialog?.type === "price" && <ChangePriceDialog draft={dialog.plan.draft} onClose={close} onSave={(next, everyone) => {
      updatePlan({ ...dialog.plan, draft: next }, priceChangeNotice(dialog.plan.draft, next, everyone));
    }} />}
    {dialog?.type === "stop" && <StopSellingDialog draft={dialog.plan.draft} onClose={close} onSave={(end) => {
      updatePlan({ ...dialog.plan, status: end ? "ended" : "paused" }, { title: end ? "Plan ended in this preview." : "Plan paused." });
    }} />}
    {dialog?.type === "new-offer" && <NewOfferDialog plans={salePlans} onClose={close} onSave={(offer) => {
      save({ ...state, offers: [offer, ...state.offers] }, { title: "Offer saved." });
      setDialog({ type: "share-offer", offer });
    }} />}
    {dialog?.type === "share-offer" && <ShareOfferDialog offer={dialog.offer} onClose={close} onCopy={copy} />}
    {dialog?.type === "end-offer" && <Modal title={`End ${dialog.offer.name}?`} className={css.modal} onClose={close}>
      <p className={css.modalIntro}>The offer will show as ended in this preview.</p>
      <div className={css.dialogActions}><Button onClick={close}>Cancel</Button>
        <Button variant="primary" onClick={() => {
          save({ ...state, offers: state.offers.map((offer) => offer.id === dialog.offer.id ? { ...offer, ended: true } : offer) }, { title: "Offer ended." });
          close();
        }}>End offer</Button></div>
    </Modal>}
  </div>;
}
