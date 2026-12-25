"use client";

import { useState, type ReactNode } from "react";
import { draftFromPlan, money, paidPlanToastDuration, planPrice, type PaidPlan, type PlanDraft } from "@/dashboard/paid-plans";
import {
  exampleUpgradeLink, offerLink, offerStatus, priceChangeNotice, readPlanOffers,
  type ManagedPlan, type ManagementTab, type PlanOffer,
} from "@/dashboard/paid-plans-management";
import { Icon } from "./icon";
import { PaidIcon, ReaderCard } from "./paid-plan-editor";
import { ChangePriceDialog } from "./paid-plan-management-dialogs";
import { ManagementLoading, PaidPlansOverview } from "./paid-plans-overview";
import { NewOfferDialog, OffersList, ShareOfferDialog } from "./paid-plans-offers";
import { Button, Modal, Panel, Tabs, Toast, type ToastMessage } from "./ui";
import css from "./paid-plans-management.module.css";

const tabs = [{ value: "overview", label: "Overview" }, { value: "plans", label: "Plans" }, { value: "offers", label: "Offers" }];

export function PaidPlansManagementLoading() {
  return <div className={css.management}>
    <div className={css.toolbar} inert><Tabs items={tabs} value="overview" onChange={() => {}} label="Paid Plans views" /></div>
    <ManagementLoading />
  </div>;
}
type PlanAction = "edit" | "price" | "copy" | "readers" | "draft" | "delete";
type Dialog =
  | { type: "price" | "draft" | "delete" | "readers"; plan: ManagedPlan }
  | { type: "reader-preview" | "new-offer" }
  | { type: "share-offer" | "end-offer"; offer: PlanOffer };

function Benefits({ benefits }: { benefits: string[] }) {
  return <ul className={css.benefits}>{benefits.map((benefit) =>
    <li key={benefit}><Icon name="check" size={16} />{benefit}</li>)}</ul>;
}

function Plans({ plans, busy, onAdd, onAction }: {
  plans: ManagedPlan[]; busy: boolean; onAdd: () => void;
  onAction: (action: PlanAction, plan: ManagedPlan) => void;
}) {
  return <div className={css.planGrid}>
      <Panel className={css.planCard}>
        <div className={css.sectionHeader}><h2>Free</h2><span className={css.status}>Always on</span></div>
        <p className={css.planPrice}><strong>$0</strong></p><p className={css.caption}>Everyone starts here</p>
        <p className={css.readerCount}><Icon name="users" size={16} />0 readers</p>
        <Benefits benefits={["Free posts", "The first part of locked posts"]} />
      </Panel>
      {plans.map((plan) => {
        const { draft, status } = plan;
        const active = status === "LIVE";
        const name = draft.name || "Plan without a name";
        return <Panel className={`${css.planCard} ${active ? css.activePlan : ""}`} key={plan.id}>
          <div className={css.sectionHeader}><h2>{name}</h2>
            <div className={css.rowActions}>
              <span className={css.status} data-tone={active ? "green" : "gray"}>
                {active ? "On" : "Draft"}
              </span>
              <details className={css.menu} onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
              }}>
                <summary aria-label={`Actions for ${name}`}><Icon name="more" size={17} /></summary>
                <div className={css.menuItems}>
                  {([
                    ["edit", "edit", "Edit plan"], ["price", "tag", "Change price"],
                    ...(active ? [["copy", "domain", "Copy example upgrade link"] as const] : []), ["readers", "users", "Preview reader activity"],
                    active ? ["draft", "close", "Back to draft"] as const : ["delete", "close", "Delete draft"] as const,
                  ] as const).map(([action, icon, label]) => <Button key={action} variant="ghost" disabled={busy} onClick={(event) => {
                    event.currentTarget.closest("details")?.removeAttribute("open");
                    onAction(action, plan);
                  }}><Icon name={icon} size={15} />{label}</Button>)}
                </div>
              </details>
            </div>
          </div>
          {draft.monthly ? <>
            <p className={css.planPrice}><strong>{money(planPrice(draft, "monthly"))}</strong> a month</p>
            <p className={css.caption}>or {money(planPrice(draft, "yearly"))} a year{draft.trial && `, with ${draft.days} free days`}</p>
          </> : <p className={css.caption}>No price yet</p>}
          <p className={css.readerCount}><Icon name="users" size={16} />0 paid readers</p>
          <Benefits benefits={draft.benefits} />
          <div className={css.planActions}>
            <Button disabled={busy} onClick={() => onAction("edit", plan)}>{active ? "Edit plan" : "Continue setup"}</Button>
            {active && <Button disabled={busy} onClick={() => onAction("price", plan)}>Change price</Button>}
          </div>
        </Panel>;
      })}
      <div className={css.addPlan}>
        <PaidIcon name="plus" /><h2>Add another plan</h2>
        <p>One plan is enough for most newsletters. Readers decide faster when there is less to compare.</p>
        <Button disabled={busy} onClick={onAdd}>Add a plan</Button>
      </div>
  </div>;
}

export function PaidPlansManagement({ plans, storageKey, tab, onTab, busy, error, onClearError, stripeCard, onAdd, onEdit, onPrice, onDraft, onDelete }: {
  plans: PaidPlan[]; storageKey: string; tab: ManagementTab; onTab: (tab: ManagementTab) => void; busy: boolean;
  error: string; onClearError: () => void;
  stripeCard: ReactNode; onAdd: () => void; onEdit: (id: string) => void;
  onPrice: (id: string, draft: PlanDraft) => Promise<boolean>;
  onDraft: (id: string) => Promise<boolean>; onDelete: (id: string) => Promise<boolean>;
}) {
  const [notice, setNotice] = useState<ToastMessage | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [offerError, setOfferError] = useState("");
  const key = `${storageKey}:management`;
  const [storedOffers, setStoredOffers] = useState(() => {
    try {
      return readPlanOffers(window.localStorage.getItem(key));
    } catch {
      return [];
    }
  });
  const managedPlans = plans.map((plan) => ({ id: plan.id, status: plan.status, draft: draftFromPlan(plan) }));

  function saveOffers(next: PlanOffer[], message: ToastMessage) {
    try {
      window.localStorage.setItem(key, JSON.stringify({ offers: next }));
      setOfferError("");
      setStoredOffers(next);
      setNotice(message);
      return true;
    } catch {
      setOfferError("This browser couldn’t save the offer preview.");
      return false;
    }
  }

  async function copy(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      setNotice({ title: "Example link copied" });
      return true;
    } catch {
      setNotice({ title: "Could not copy the example link.", detail: link, tone: "error" });
      return false;
    }
  }

  const salePlans = managedPlans.filter(({ status }) => status === "LIVE");
  const livePlanIds = new Set(salePlans.map(({ id }) => id));
  const previewPlan = salePlans[0];
  const copyUpgrade = previewPlan ? () => void copy(exampleUpgradeLink) : undefined;
  const close = () => { setDialog(null); setOfferError(""); onClearError(); };
  function planAction(action: PlanAction, plan: ManagedPlan) {
    if (action === "edit") onEdit(plan.id);
    else if (action === "copy") {
      if (livePlanIds.has(plan.id)) void copy(exampleUpgradeLink);
    }
    else setDialog({ type: action, plan });
  }
  function newOffer() {
    if (salePlans.length) setDialog({ type: "new-offer" });
    else setNotice({ title: "Turn on a plan before making an offer.", tone: "info" });
  }
  return <div className={css.management}>
    <div className={css.toolbar}>
      <Tabs items={tabs} value={tab} onChange={(value) => onTab(value as ManagementTab)} label="Paid Plans views" />
      <div className={css.actions}>
        {tab === "overview" && copyUpgrade && <Button className={css.previewAction} onClick={copyUpgrade}>Copy example upgrade link</Button>}
        {tab !== "offers" && <Button className={css.previewAction} onClick={() => setDialog({ type: "reader-preview" })}>See the page</Button>}
        {tab === "offers" && storedOffers.length > 0 && <Button variant="primary" onClick={newOffer}><Icon name="plus" size={16} />New offer preview</Button>}
      </div>
    </div>
    {tab === "overview" && <><PaidPlansOverview onCopy={copyUpgrade} />{stripeCard}</>}
    {tab === "plans" && <Plans plans={managedPlans} busy={busy} onAction={planAction} onAdd={onAdd} />}
    {tab === "offers" && <OffersList offers={storedOffers} livePlanIds={livePlanIds} onNew={newOffer}
      onShare={(offer) => {
        if (offerStatus(offer, livePlanIds) !== "preview") return;
        void copy(offerLink(offer));
        setDialog({ type: "share-offer", offer });
      }}
      onEnd={(offer) => setDialog({ type: "end-offer", offer })} />}
    {notice && <Toast message={notice} placement="top-right" dismissAfterMs={paidPlanToastDuration}
      onDismiss={(dismissed) => setNotice((current) => current === dismissed ? null : current)} />}

    {dialog?.type === "reader-preview" && <Modal title="Reader page preview" onClose={close}>
      {previewPlan ? <ReaderCard draft={previewPlan.draft} /> : <p>No paid plans are live. Turn on a plan to preview the reader page.</p>}
    </Modal>}
    {dialog?.type === "readers" && <Modal title={`${dialog.plan.draft.name} reader activity preview`} onClose={close} wide>
      <p>Paid reader activity isn’t available yet.</p>
    </Modal>}
    {dialog?.type === "price" && <ChangePriceDialog draft={dialog.plan.draft} busy={busy} error={error} onClose={close} onSave={async (next) => {
      if (await onPrice(dialog.plan.id, next)) {
        setNotice(priceChangeNotice(dialog.plan.draft, next));
        close();
      }
    }} />}
    {(dialog?.type === "draft" || dialog?.type === "delete") && <Modal
      title={dialog.type === "draft" ? "Turn this plan back into a draft?" : "Delete this draft?"} className={css.modal} onClose={close}>
      <p className={css.modalIntro}>{dialog.type === "draft" ? "You can go live again from the Plans tab." : "This draft will be permanently deleted."}</p>
      {error && <p className={`${css.note} ${css.warning}`} role="alert">{error}</p>}
      <div className={css.dialogActions}><Button onClick={close}>Cancel</Button>
        <Button variant={dialog.type === "draft" ? "primary" : "danger"} disabled={busy} onClick={async () => {
          const turningOff = dialog.type === "draft";
          if (await (turningOff ? onDraft : onDelete)(dialog.plan.id)) {
            setNotice({ title: turningOff ? "Plan moved to drafts." : "Draft deleted." });
            close();
          }
        }}>{dialog.type === "draft" ? "Back to draft" : "Delete draft"}</Button></div>
    </Modal>}
    {dialog?.type === "new-offer" && <NewOfferDialog plans={salePlans} saveError={offerError} onClose={close} onSave={(offer) => {
      if (offerStatus(offer, livePlanIds) !== "preview") return;
      if (saveOffers([offer, ...storedOffers], { title: "Offer preview saved." })) setDialog({ type: "share-offer", offer });
    }} />}
    {dialog?.type === "share-offer" && (offerStatus(dialog.offer, livePlanIds) === "preview"
      ? <ShareOfferDialog offer={dialog.offer} onClose={close} onCopy={copy} />
      : <Modal title="Offer preview unavailable" onClose={close}><p>This offer preview can’t be shared.</p></Modal>)}
    {dialog?.type === "end-offer" && <Modal title={`End the ${dialog.offer.name} preview?`} className={css.modal} onClose={close}>
      <p className={css.modalIntro}>The offer will show as ended in this preview.</p>
      {offerError && <p className={`${css.note} ${css.warning}`} role="alert">{offerError}</p>}
      <div className={css.dialogActions}><Button onClick={close}>Cancel</Button>
        <Button variant="primary" onClick={() => {
          const next = storedOffers.map((offer) => offer.id === dialog.offer.id ? { ...offer, ended: true } : offer);
          if (saveOffers(next, { title: "Offer preview ended." })) close();
        }}>End offer preview</Button></div>
    </Modal>}
  </div>;
}
