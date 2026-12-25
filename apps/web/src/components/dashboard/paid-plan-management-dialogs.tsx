"use client";

import { useState } from "react";
import { money, planErrors, planPrice, planPriceChange, type PlanDraft } from "@/dashboard/paid-plans";
import { Icon } from "./icon";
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

export function ChangePriceDialog({ draft, onClose, onSave }: {
  draft: PlanDraft; onClose: () => void; onSave: (draft: PlanDraft, everyone: boolean) => void;
}) {
  const [prices, setPrices] = useState(draft);
  const [everyone, setEveryone] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const errors = planErrors(prices);

  return <Modal title="Change the price" className={css.modal} onClose={onClose}>
    <p className={css.modalIntro}>{draft.name} is {money(planPrice(draft, "monthly"))} a month or {money(planPrice(draft, "yearly"))} a year today.</p>
    <form className={css.modalForm} onSubmit={(event) => {
      event.preventDefault();
      setSubmitted(true);
      if (!errors.monthly && !errors.yearly) onSave(prices, everyone);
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
      <fieldset className={css.choices}>
        <legend>Who pays the new price?</legend>
        <ManagementChoice name="price-audience" value="new" checked={!everyone} onChange={() => setEveryone(false)}
          title="New readers only" description="Readers already paying keep their current price." />
        <ManagementChoice name="price-audience" value="everyone" checked={everyone} onChange={() => setEveryone(true)}
          title="Everyone" description="Preview a price change for all paid readers." />
      </fieldset>
      {everyone && <p className={`${css.note} ${css.warning}`}><Icon name="mail" size={16} />
        Readers would get 30 days’ notice. This preview updates the price shown here.
      </p>}
      <div className={css.dialogActions}>
        <Button onClick={onClose}>Cancel</Button><Button variant="primary" type="submit">Change price</Button>
      </div>
    </form>
  </Modal>;
}

export function StopSellingDialog({ draft, onClose, onSave }: {
  draft: PlanDraft; onClose: () => void; onSave: (end: boolean) => void;
}) {
  const [end, setEnd] = useState(false);
  return <Modal title={`Stop selling ${draft.name}?`} className={css.modal} onClose={onClose}>
    <p className={css.modalIntro}>Choose how to stop selling this plan.</p>
    <div className={css.modalForm}>
      <fieldset className={css.choices} aria-label="Who is affected">
        <ManagementChoice name="stop-audience" value="new" checked={!end} onChange={() => setEnd(false)}
          title="Only stop new readers" description="Readers who already pay keep their plan." />
        <ManagementChoice name="stop-audience" value="everyone" checked={end} onChange={() => setEnd(true)}
          title="End it for everyone" description="Nobody is charged again. Readers keep what they already paid for." />
      </fieldset>
      <p className={css.note}><Icon name="mail" size={16} /> Changes here are saved as a local preview.</p>
      <div className={css.dialogActions}>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" onClick={() => onSave(end)}>{end ? "End plan" : "Stop new readers"}</Button>
      </div>
    </div>
  </Modal>;
}
