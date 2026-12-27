"use client";

import { useState } from "react";
import { money, planErrors, planPrice, planPriceChange, type PlanDraft } from "@/dashboard/paid-plans";
import {
  planPriceChanges, planPriceChangeSummary, type ReaderPreviewState,
} from "@/dashboard/paid-plans-management";
import { PaidPlanGlyph, ReaderCard } from "./paid-plan-editor";
import { Button, Field, Modal } from "./ui";
import css from "./paid-plans-management.module.css";

export function ManagementChoice({ name, value, checked, onChange, title, description }: {
  name: string; value: string; checked: boolean; onChange: () => void; title: string; description: string;
}) {
  return <label className={css.choice} data-checked={checked}>
    <input type="radio" name={name} value={value} checked={checked} onChange={onChange} />
    <span><strong>{title}</strong><small>{description}</small></span>
  </label>;
}

export function ChangePriceDialog({ draft, busy, error, onClose, onSave }: {
  draft: PlanDraft; busy: boolean; error: string; onClose: () => void; onSave: (draft: PlanDraft) => void;
}) {
  const [prices, setPrices] = useState(draft);
  const [submitted, setSubmitted] = useState(false);
  const errors = planErrors(prices);
  const changes = planPriceChanges(draft, prices);
  const valid = !errors.monthly && !errors.yearly;
  const summary = valid ? planPriceChangeSummary(draft, prices) : null;
  const unchanged = valid && !changes.length;

  return <Modal title="Change the price" className={css.modal} onClose={onClose}>
    <p className={css.modalIntro}>{draft.name || "This plan"} is {money(planPrice(draft, "monthly"))} a month or {money(planPrice(draft, "yearly"))} a year today.</p>
    <form className={css.modalForm} onSubmit={(event) => {
      event.preventDefault();
      setSubmitted(true);
      if (!busy && valid && changes.length) onSave(prices);
    }}>
      <div className={css.fieldGrid}>
        {(["monthly", "yearly"] as const).map((period) => <Field key={period}
          label={period === "monthly" ? "New price each month" : "New price each year"}
          hint={`It was ${money(planPrice(draft, period))}.`} error={submitted ? errors[period] : undefined}>
          <input inputMode="decimal" value={prices[period]} placeholder={money(planPrice(prices, period), true)} maxLength={12}
            aria-invalid={submitted && !!errors[period]}
            onChange={(event) => {
              if (/^\d*(?:[.,]\d{0,2})?$/.test(event.target.value)) {
                setPrices({ ...prices, ...planPriceChange(period, event.target.value) });
              }
            }} />
        </Field>)}
      </div>
      {summary && <p className={css.note} role="status">{summary}</p>}
      {error && <p className={`${css.note} ${css.warning}`} role="alert">{error}</p>}
      <div className={css.dialogActions}>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" type="submit" disabled={busy || unchanged}>{busy ? "Saving…" : "Change price"}</Button>
      </div>
    </form>
  </Modal>;
}

/** Non-interactive preview of what new readers see on `/subscribe/plan` right after signing up. */
export function ReaderPagePreview({ preview }: { preview: ReaderPreviewState }) {
  if (preview.status !== "ready") {
    return <div className={css.previewUnavailable}>
      <p className={css.previewStateTitle}>{preview.title}</p>
      <p>{preview.description}</p>
    </div>;
  }
  return <div className={css.previewWrap}>
    <p className={css.note}>This preview shows what new readers see after signup. Checkout is disabled here.</p>
    <div className={css.previewScreen}>
      <p className={css.previewPill}><PaidPlanGlyph name="check" size={16} />You are signed up</p>
      <h3 className={css.previewHeading}>Want to read everything?</h3>
      <div className={css.previewPlans}>
        {preview.plans.map((plan) => <ReaderCard key={plan.id} plan={plan} />)}
      </div>
      <span className={css.previewDismiss}>No thanks, stay free</span>
    </div>
  </div>;
}
