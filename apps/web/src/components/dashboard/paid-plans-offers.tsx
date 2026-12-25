"use client";

import { useState } from "react";
import { money, planPrice } from "@/dashboard/paid-plans";
import {
  offerDescription, offerDiscounts, offerEnded, offerEndLabel, offerFreeDays, offerLink, offerMonths, offerStatus,
  type ManagedPlan, type PlanOffer,
} from "@/dashboard/paid-plans-management";
import { Icon } from "./icon";
import { ManagementChoice } from "./paid-plan-management-dialogs";
import { PaidSelect } from "./paid-plan-select";
import { ManagementEmpty } from "./paid-plans-overview";
import { Button, Field, Modal, Panel } from "./ui";
import css from "./paid-plans-management.module.css";

const draftOffer = {
  name: "", kind: "discount", percent: 20, months: 3, days: 14, ends: "", audience: "link", ended: false,
} satisfies Partial<PlanOffer>;

const statusLabels = { ended: "Ended", unavailable: "Unavailable", preview: "Example" };

export function OffersList({ offers, livePlanIds, checkoutReady, onNew, onShare, onEnd }: {
  offers: PlanOffer[];
  livePlanIds: ReadonlySet<string>;
  checkoutReady: boolean;
  onNew: () => void;
  onShare: (offer: PlanOffer) => void;
  onEnd: (offer: PlanOffer) => void;
}) {
  if (!offers.length) return <ManagementEmpty title="Preview an example offer"
    text="Try out a lower price or extra free days. Offer previews are examples saved only in this browser and can’t be redeemed by readers.">
    <Button variant="primary" onClick={onNew}><Icon name="plus" size={16} />Make an example offer</Button>
  </ManagementEmpty>;

  return <Panel className={css.surface}>
    <h2>Offer previews</h2><p className={css.caption}>Examples saved only in this browser. Readers can’t redeem these offers.</p>
    <div className={css.tableWrap}>
      <table className={`${css.table} ${css.offerTable}`} aria-label="Offer previews">
        <thead><tr><th>Offer</th><th>What readers get</th><th>Ends</th><th>Status</th><th><span className={css.srOnly}>Actions</span></th></tr></thead>
        <tbody>{offers.map((offer) => {
          const status = offerStatus(offer, livePlanIds);
          return <tr key={offer.id}>
            <th scope="row">{offer.name}<small>{offer.audience === "link" ? "Anyone with the link" : "Readers who want to cancel"}</small></th>
            <td><span className={css.mobileColumn} aria-hidden="true">What readers get</span>{offerDescription(offer)}</td>
            <td><span className={css.mobileColumn} aria-hidden="true">Ends</span>{offerEndLabel(offer.ends)}</td>
            <td><span className={css.mobileColumn} aria-hidden="true">Status</span>
              <span className={css.status} data-tone={status === "preview" ? "green" : "gray"}>{statusLabels[status]}</span>
              {status === "unavailable" && <small>{checkoutReady ? "The linked plan isn’t live." : "Checkout isn’t available right now."}</small>}</td>
            <td><div className={css.rowActions}>
              {status === "preview" && <Button variant="soft" onClick={() => onShare(offer)}>Copy example link</Button>}
              {status !== "ended" && <OfferMenu offer={offer} onEnd={() => onEnd(offer)} />}
            </div></td>
          </tr>;
        })}</tbody>
      </table>
    </div>
  </Panel>;
}

function OfferMenu({ offer, onEnd }: { offer: PlanOffer; onEnd: () => void }) {
  return <details className={`${css.menu} ${css.offerMenu}`} onBlur={(event) => {
    if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
  }}>
    <summary aria-label={`Actions for ${offer.name}`}><Icon name="more" size={17} /></summary>
    <div className={css.menuItems}>
      <Button variant="ghost" onClick={(event) => {
        event.currentTarget.closest("details")?.removeAttribute("open");
        onEnd();
      }}>End offer preview</Button>
    </div>
  </details>;
}

export function NewOfferDialog({ plans, saveError, onClose, onSave }: {
  plans: ManagedPlan[]; saveError: string; onClose: () => void; onSave: (offer: PlanOffer) => void;
}) {
  const [offer, setOffer] = useState<PlanOffer>({ id: "", planId: plans[0]?.id ?? "", ...draftOffer });
  const plan = plans.find(({ id }) => id === offer.planId);
  const earlyRate = plan ? Math.round(planPrice(plan.draft, "monthly") * (100 - offer.percent)) / 100 : 0;

  const subtitle = plans.length > 1 ? <label className={css.offerContext}>
    For <PaidSelect aria-label="Plan" value={offer.planId} onChange={(event) => setOffer({ ...offer, planId: event.target.value })}>
      {plans.map(({ id, draft }) => <option value={id} key={id}>{draft.name}</option>)}
    </PaidSelect>
  </label> : plan && <p className={css.offerContext}>For {plan.draft.name}</p>;

  return <Modal title="New offer preview" subtitle={subtitle} onClose={onClose} className={`${css.modal} ${css.offerDialog}`}>
    <form className={css.modalForm} onSubmit={(event) => {
      event.preventDefault();
      if (!offer.name.trim() || !plan || offerEnded(offer)) return;
      onSave({ ...offer, id: crypto.randomUUID(), name: offer.name.trim() });
    }}>
      <Field label="Name" hint="Only you see this.">
        <input required placeholder="Winter welcome" maxLength={80} value={offer.name}
          onChange={(event) => setOffer({ ...offer, name: event.target.value })} />
      </Field>
      <fieldset className={`${css.choices} ${css.offerKinds}`} aria-label="What readers get">
        <ManagementChoice name="offer-kind" value="discount" checked={offer.kind === "discount"} onChange={() => setOffer({ ...offer, kind: "discount" })}
          title="Lower price" description="A percent off" />
        <ManagementChoice name="offer-kind" value="free-days" checked={offer.kind === "free-days"} onChange={() => setOffer({ ...offer, kind: "free-days" })}
          title="Free days" description={plan?.draft.trial ? `Instead of the usual ${plan.draft.days} days` : "More time to try the plan"} />
      </fieldset>
      <div className={`${css.fieldGrid} ${css.offerTerms}`}>
        {offer.kind === "discount" ? <>
          <Field label="How much off?"><PaidSelect value={offer.percent} onChange={(event) => setOffer({ ...offer, percent: Number(event.target.value) })}>
            {offerDiscounts.map((percent) => <option key={percent} value={percent}>{percent}%</option>)}
          </PaidSelect></Field>
          <Field label="For how long?"><PaidSelect value={offer.months} onChange={(event) => setOffer({ ...offer, months: Number(event.target.value) })}>
            {offerMonths.map((months) => <option value={months} key={months}>First {months} {months === 1 ? "month" : "months"}</option>)}
          </PaidSelect></Field>
        </> : <Field label="Free days"><PaidSelect value={offer.days} onChange={(event) => setOffer({ ...offer, days: Number(event.target.value) })}>
          {offerFreeDays.map((days) => <option value={days} key={days}>{days} days</option>)}
        </PaidSelect></Field>}
        <Field label="Ends on"><input type="date" min={new Date().toLocaleDateString("sv-SE")} value={offer.ends}
          onChange={(event) => setOffer({ ...offer, ends: event.target.value })} /></Field>
      </div>
      <Field label="Who can use it?"><PaidSelect value={offer.audience}
        onChange={(event) => setOffer({ ...offer, audience: event.target.value === "retention" ? "retention" : "link" })}>
        <option value="link">Anyone with the link</option><option value="retention">Readers who want to cancel</option>
      </PaidSelect></Field>
      {plan && <div className={`${css.note} ${css.offerEstimate}`}><Icon name="tag" size={17} /><div><strong>
        {offer.kind === "discount"
          ? `Example: ${money(earlyRate, true)} a month for ${offer.months} ${offer.months === 1 ? "month" : "months"}`
          : `Example: ${offer.days} free days`}
      </strong><small>After that it would be {money(planPrice(plan.draft, "monthly"))} a month. Saved only in this browser; readers can’t redeem this.</small></div></div>}
      {saveError && <p className={`${css.note} ${css.warning}`} role="alert">{saveError}</p>}
      <div className={css.dialogActions}><Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" type="submit" disabled={!plan}>Save offer preview</Button></div>
    </form>
  </Modal>;
}

export function ShareOfferDialog({ offer, onClose, onCopy }: {
  offer: PlanOffer; onClose: () => void; onCopy: (link: string) => Promise<boolean>;
}) {
  const [status, setStatus] = useState("");
  const link = offerLink(offer);
  return <Modal title={`Offer preview for ${offer.name}`} onClose={onClose} className={css.modal}>
    <p className={css.modalIntro}>This example link is for previewing the URL format. Readers can’t redeem this offer.</p>
    <div className={css.linkBox}><Icon name="domain" size={16} />
      <input aria-label="Example offer link" value={link.replace("https://", "")} readOnly onFocus={(event) => event.target.select()} />
      <Button variant="primary" onClick={async () => setStatus(await onCopy(link) ? "Example link copied" : "Select the example link to copy it.")}>Copy example link</Button>
    </div>
    <span className={css.copyStatus} role="status">{status}</span>
    <p className={css.note}><Icon name="clock" size={16} />
      {offer.ends ? `In this preview, it ends on ${offerEndLabel(offer.ends)}.` : "This example offer has no end date."}</p>
    <div className={css.dialogActions}><Button onClick={onClose}>Done</Button></div>
  </Modal>;
}
