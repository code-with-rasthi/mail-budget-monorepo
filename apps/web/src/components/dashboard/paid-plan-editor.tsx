"use client";

import { useCallback, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { defaultBenefits, money, planErrors, planPrice, planPriceChange, trialDays, type PlanDraft } from "@/dashboard/paid-plans";
import { planPriceChangeSummary } from "@/dashboard/paid-plans-management";
import { planOffer, yearlyLabel, type BillingPeriod, type PlanForSale } from "@/lib/reader-checkout";
import { Icon } from "./icon";
import { PaidSelect } from "./paid-plan-select";
import { SettingsSwitch } from "./settings-toggle";
import { Button, Field, Panel } from "./ui";
import css from "./paid-plans.module.css";

type EditorProps = { draft: PlanDraft; update: (patch: Partial<PlanDraft>) => void };
const suggestions = ["No ads", "Monthly live chat"];
const planGlyphs = {
  tag: { file: "make-plan.svg", size: 22 },
  bank: { file: "bank.svg", size: 22 },
  star: { file: "orange-star.svg", size: 22 },
  card: { file: "strip-.svg", size: 20 },
  user: { file: "user.svg", size: 18 },
  text: { file: "text.svg", size: 18 },
  check: { file: "green-tick.svg", size: 20 },
};
export type PlanGlyph = keyof typeof planGlyphs;

export function PaidPlanGlyph({ name, size }: { name: PlanGlyph; size?: number }) {
  const glyph = planGlyphs[name];
  const dimension = size ?? glyph.size;
  return <span aria-hidden="true" className={css.glyph} style={{
    width: dimension,
    height: dimension,
    "--glyph-mask": `url(/plan-icons/${glyph.file})`,
  } as CSSProperties} />;
}

export function PaidIcon({ name }: { name: PlanGlyph | "plus" }) {
  return <span className={css.icon}>{name === "plus" ? <Icon name="plus" size={19} /> : <PaidPlanGlyph name={name} />}</span>;
}

export function ReaderCard(props: { draft: PlanDraft } | { plan: PlanForSale }) {
  const [period, setPeriod] = useState<BillingPeriod>("MONTHLY");
  const plan = "plan" in props ? props.plan : {
    id: "",
    name: props.draft.name.trim(),
    monthlyCents: Math.round(planPrice(props.draft, "monthly") * 100),
    yearlyCents: Math.round(planPrice(props.draft, "yearly") * 100),
    benefits: props.draft.benefits.length ? props.draft.benefits : ["What readers get shows up here"],
    trialDays: props.draft.trial ? props.draft.days : 0,
  };
  const { price, cadence, action, terms } = planOffer(plan, period);
  const yearly = plan.monthlyCents && plan.yearlyCents ? yearlyLabel(plan) : "Yearly";
  return (
    <section className={css.readerCard} aria-label={plan.name || "Plan preview"}>
      <h3 data-empty={!plan.name}>{plan.name || "Your plan name"}</h3>
      <div className={css.period} role="group" aria-label="Billing period">
        <button type="button" aria-pressed={period === "MONTHLY"} onClick={() => setPeriod("MONTHLY")}>Monthly</button>
        <button type="button" aria-pressed={period === "YEARLY"} onClick={() => setPeriod("YEARLY")}>{yearly}</button>
      </div>
      <div className={css.readerPrice} aria-live="polite"><strong>{price}</strong> <span>{cadence}</span></div>
      {plan.benefits.length > 0 && <ul className={css.readerBenefits}>
        {plan.benefits.map((benefit) => <li key={benefit}><PaidPlanGlyph name="check" />{benefit}</li>)}
      </ul>}
      <span className={css.readerAction}>{action}</span>
      <p className={css.readerFoot}>{terms}</p>
    </section>
  );
}

export function PaidPlanEditor({ draft, savedDraft, update, onNext, busy, editingLive = false }: EditorProps & {
  savedDraft?: PlanDraft; onNext: () => void; busy: boolean; editingLive?: boolean;
}) {
  const [submitted, setSubmitted] = useState(false);
  const [touched, setTouched] = useState({ monthly: false, yearly: false });
  const [editingPrice, setEditingPrice] = useState<"monthly" | "yearly" | null>(null);
  const customButton = useRef<HTMLButtonElement>(null);
  const focusCustom = useCallback((input: HTMLInputElement | null) => input?.focus(), []);
  const errors = planErrors(draft);
  const available = [...suggestions, ...defaultBenefits].filter((benefit) => !draft.benefits.includes(benefit));
  const priceSummary = editingLive && savedDraft && !errors.monthly && !errors.yearly
    ? planPriceChangeSummary(savedDraft, draft)
    : null;

  function closeCustom(save: boolean) {
    const benefit = draft.custom?.trim();
    if (save && benefit && !draft.benefits.includes(benefit)) {
      update({ benefits: [...draft.benefits, benefit], custom: null });
    } else {
      update({ custom: null });
    }
    customButton.current?.focus();
  }

  function priceField(period: "monthly" | "yearly", label: string): ReactNode {
    const error = submitted || (touched[period] && draft[period] !== "") ? errors[period] : undefined;
    const value = draft[period];
    const price = money(planPrice(draft, period), true);
    const automatic = period === "yearly" && value === "";
    return <Field label={label} error={error}>
      <input inputMode="decimal" maxLength={12} placeholder={automatic ? price : money(0, true)}
        value={editingPrice !== period && (value || automatic) ? price : value}
        aria-invalid={!!error} onFocus={() => setEditingPrice(period)}
        onBlur={() => {
          setEditingPrice(null);
          setTouched({ ...touched, [period]: true });
        }}
        onChange={(event) => {
          const value = event.target.value;
          if (/^\d*(?:[.,]\d{0,2})?$/.test(value)) update(planPriceChange(period, value));
        }}
      />
    </Field>;
  }

  return (
    <div className={css.split}>
      <Panel className={css.panel}>
        <h2>{editingLive ? `Edit ${draft.name.trim()}` : "Make your plan"}</h2>
        <p className={css.subtitle}>You can change all of this later.</p>
        <form className={css.form} onSubmit={(event) => {
          event.preventDefault();
          setSubmitted(true);
          if (!busy && !errors.name && !errors.monthly && !errors.yearly) onNext();
        }}>
          <Field label="Plan name" error={submitted ? errors.name : undefined}>
            <input placeholder="For example, Publication Plus" maxLength={80} value={draft.name}
              aria-invalid={submitted && !!errors.name} onChange={(event) => update({ name: event.target.value })} />
          </Field>
          <div className={css.prices}>
            {priceField("monthly", "Price each month")}
            {priceField("yearly", "Price each year")}
            <Field label="Currency">
              <input value={draft.currency} readOnly />
            </Field>
          </div>
          {priceSummary && <p className={css.hint} role="status"><Icon name="info" size={16} />{priceSummary}</p>}
          <fieldset className={css.benefits}>
            <legend>What readers get</legend>
            <ul aria-label="Plan benefits">
              {draft.benefits.map((benefit) => <li key={benefit}>
                <span>{benefit}</span>
                <Button variant="ghost" className={css.iconButton} aria-label={`Remove ${benefit}`}
                  onClick={() => update({ benefits: draft.benefits.filter((item) => item !== benefit) })}>
                  <Icon name="close" size={15} />
                </Button>
              </li>)}
            </ul>
            {draft.custom !== null && <div className={css.customField}>
              <input type="text" aria-label="Custom benefit" placeholder="Add a benefit" maxLength={120} value={draft.custom}
                ref={focusCustom}
                onChange={(event) => update({ custom: event.target.value })}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === "Escape") {
                    event.preventDefault();
                    if (event.key === "Escape" || draft.custom?.trim()) closeCustom(event.key === "Enter");
                  }
                }} />
              <Button variant="ghost" className={css.iconButton} aria-label="Cancel custom benefit" onClick={() => closeCustom(false)}>
                <Icon name="close" size={16} />
              </Button>
              <Button variant="ghost" className={css.iconButton} aria-label="Add custom benefit"
                disabled={!draft.custom.trim()} onClick={() => closeCustom(true)}>
                <Icon name="check" size={16} />
              </Button>
            </div>}
            <div className={css.chips}>
              {available.map((benefit) => <Button key={benefit} className={css.chip}
                onClick={() => update({ benefits: [...draft.benefits, benefit] })}>
                <Icon name="plus" size={14} />{benefit}
              </Button>)}
              <Button ref={customButton} variant="soft" className={css.chip}
                aria-expanded={draft.custom !== null} onClick={() => update({ custom: draft.custom ?? "" })}>Write custom</Button>
            </div>
          </fieldset>
          <div className={css.option}>
            <div className={css.optionText}>
              <strong>Let readers try it for free first</strong>
              <small>They add a card, but pay nothing until the free days end.</small>
            </div>
            {draft.trial && <PaidSelect className={css.trialSelect} name="trialDuration" aria-label="Free trial duration" value={draft.days}
              onChange={(event) => update({ days: Number(event.target.value) as PlanDraft["days"] })}>
              {trialDays.map((days) => <option key={days} value={days}>{days} days</option>)}
            </PaidSelect>}
            <SettingsSwitch aria-label="Let readers try it for free first" checked={draft.trial}
              onChange={(event) => update({ trial: event.target.checked })} />
          </div>
          <div className={css.footer}><Button className={css.action} variant="primary" type="submit" disabled={busy}>
            {busy ? "Saving…" : editingLive ? "Save changes" : "Next, your bank"}
          </Button></div>
        </form>
      </Panel>
      <aside className={css.preview}>
        <div className={css.previewHeader}><h2>What readers will see</h2><span>Updates as you type</span></div>
        <ReaderCard draft={draft} />
      </aside>
    </div>
  );
}
