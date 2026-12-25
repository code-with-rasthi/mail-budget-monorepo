"use client";

import { useState } from "react";
import { money, planErrors, planPrice, planPriceChange, type PlanDraft } from "@/dashboard/paid-plans";
import { planPriceChanges } from "@/dashboard/paid-plans-management";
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

  return <Modal title="Change the price" className={css.modal} onClose={onClose}>
    <p className={css.modalIntro}>{draft.name} is {money(planPrice(draft, "monthly"))} a month or {money(planPrice(draft, "yearly"))} a year today.</p>
    <form className={css.modalForm} onSubmit={(event) => {
      event.preventDefault();
      setSubmitted(true);
      if (!busy && !errors.monthly && !errors.yearly) onSave(prices);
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
      {changes.length > 0 && <p className={css.note} role="status">
        {changes.map(({ period, from, to }) =>
          `${period === "monthly" ? "Monthly" : "Yearly"} price changes from ${money(from)} to ${money(to)}.${period === "yearly" && prices.yearly === "" ? " The yearly price is calculated from the monthly price × 12." : ""}`
        ).join(" ")}
      </p>}
      {error && <p className={`${css.note} ${css.warning}`} role="alert">{error}</p>}
      <div className={css.dialogActions}>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" type="submit" disabled={busy}>{busy ? "Saving…" : "Change price"}</Button>
      </div>
    </form>
  </Modal>;
}
