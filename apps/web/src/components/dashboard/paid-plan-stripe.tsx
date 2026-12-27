import { useState, type ReactNode } from "react";
import { stripeLabels, type Payments, type StripeStatus } from "@/dashboard/paid-plans";
import { Icon } from "./icon";
import { PaidIcon, PaidPlanGlyph, type PlanGlyph } from "./paid-plan-editor";
import { PaidSelect } from "./paid-plan-select";
import { Button, Field, Panel } from "./ui";
import css from "./paid-plans.module.css";

const stripeDashboard = "https://dashboard.stripe.com/";
const tones: Record<StripeStatus, string | undefined> = {
  NOT_CONNECTED: undefined, NEEDS_INFORMATION: "warning", IN_REVIEW: "info", READY: "success",
};

interface StripeProps {
  payments: Payments;
  isOwner: boolean;
  busy: boolean;
  onConnect: (country?: string) => void;
  onCheck: () => void;
}

export function Detail({ icon, title, text, children }: { icon: PlanGlyph; title: string; text: string; children?: ReactNode }) {
  return <div className={css.detail}>
    <PaidIcon name={icon} />
    <div className={css.optionText}><strong>{title}</strong><small>{text}</small></div>
    {children}
  </div>;
}

function StripeHeader({ available, status }: Pick<Payments, "available" | "status">) {
  return <div className={css.bankHeader}>
    <span className={css.stripe}>stripe</span>
    <span className={css.status} data-status={available ? tones[status] : undefined} role="status">
      {available ? stripeLabels[status] : "Unavailable"}
    </span>
  </div>;
}

/** What Stripe's state means for this person, and the one thing to do about it. */
function StripeState({ payments, isOwner, busy, onConnect, onCheck, brief }: StripeProps & { brief?: boolean }) {
  const [country, setCountry] = useState("");
  const [asked, setAsked] = useState(false);
  const { status, informationDue } = payments;
  if (!payments.available) return <>
    <h2>Stripe is unavailable</h2>
    <p>You can save plans as drafts until Stripe is configured.</p>
  </>;
  if (!isOwner && status !== "READY") return <>
    <h2>The Owner connects Stripe</h2>
    <p>Payments go to the Owner’s Stripe account, so only they can set it up. You can still make plans.</p>
  </>;
  if (status === "READY") return <>
    <h2>Stripe is ready</h2>
    <p>{informationDue ? "Stripe has a new question. Answer it soon, so your payments don’t stop." : `Payments from readers will go to ${isOwner ? "your" : "the Owner’s"} Stripe account.`}</p>
    {informationDue && isOwner && <Button className={css.action} disabled={busy} onClick={() => onConnect()}>Answer on Stripe</Button>}
  </>;
  if (status === "IN_REVIEW") return <>
    <h2>Nothing to do right now</h2>
    <p>You can go live when Stripe is done checking.</p>
    <Button className={css.action} disabled={busy} onClick={onCheck}>{busy ? "Checking…" : "Check again"}</Button>
  </>;
  if (status === "NEEDS_INFORMATION") return <>
    <h2>Finish setting up Stripe</h2>
    <p>Continue where you stopped. Your answers on Stripe are kept.</p>
    <Button className={css.action} variant="primary" disabled={busy} onClick={() => onConnect()}>{busy ? "Opening Stripe…" : "Continue on Stripe"}</Button>
  </>;
  const names = new Intl.DisplayNames(["en"], { type: "region" });
  const countries = payments.countries
    .map((code) => ({ code, name: names.of(code) ?? code }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return <>
    <h2>Where should your money go?</h2>
    <p>Stripe takes the payments and sends the money to your bank. You enter your details on Stripe’s own page. We never see them.</p>
    {!brief && <div className={css.checklist}>
      <strong>What Stripe may ask for</strong>
      <ul>
        <li><PaidPlanGlyph name="bank" size={18} />Your bank account number</li>
        <li><PaidPlanGlyph name="user" />An ID card, passport or driving license</li>
        <li><PaidPlanGlyph name="text" />Your tax number</li>
      </ul>
    </div>}
    <p className={css.hint}><Icon name="info" size={16} />Already use Stripe? Sign in with the same login to reuse your details. Stripe sets up a separate account for your Publinn earnings.</p>
    <form className={css.country} onSubmit={(event) => {
      event.preventDefault();
      setAsked(true);
      if (country) onConnect(country);
    }}>
      <Field label="Your country" hint="Where you live or your business is registered. You can’t change this later."
        error={asked && !country ? "Choose your country." : undefined}>
        <PaidSelect value={country} aria-invalid={asked && !country} onChange={(event) => setCountry(event.target.value)}>
          <option value="">Choose a country</option>
          {countries.map(({ code, name }) => <option key={code} value={code}>{name}</option>)}
        </PaidSelect>
      </Field>
      <Button className={css.action} variant="primary" type="submit" disabled={busy}>{busy ? "Opening Stripe…" : "Continue to Stripe"}</Button>
    </form>
  </>;
}

function Payouts() {
  return <div className={css.checklist}>
    <strong>Your payouts</strong>
    <ol>
      <li><span>Open the <a href={stripeDashboard} target="_blank" rel="noreferrer">Stripe dashboard</a> and sign in.</span></li>
      <li><span>If you have several accounts, choose the one for your Publinn earnings.</span></li>
      <li><span>Open Balances to see your balance and payouts.</span></li>
    </ol>
    <p>You can see and change how often Stripe pays you there.</p>
  </div>;
}

/** Next to the list of plans. */
export function StripeCard(props: StripeProps) {
  return <Panel className={`${css.panel} ${css.stripeCard}`}>
    <StripeHeader available={props.payments.available} status={props.payments.status} />
    <StripeState {...props} brief />
    {props.isOwner && props.payments.available && props.payments.status !== "NOT_CONNECTED" && <Payouts />}
  </Panel>;
}

/** The second step of making a plan. */
export function StripeStep({ price, onBack, onNext, ...props }: StripeProps & { price: string; onBack: () => void; onNext: () => void }) {
  const ready = props.payments.available && props.payments.status === "READY";
  return <div className={css.split}>
    <Panel className={`${css.panel} ${css.bank}`}>
      <StripeHeader available={props.payments.available} status={props.payments.status} />
      <StripeState {...props} />
      <div className={css.footer}>
        <Button className={css.action} disabled={props.busy} onClick={onBack}>Back</Button>
        <Button className={css.action} variant={ready ? "primary" : "secondary"} disabled={props.busy} onClick={onNext}>
          {ready ? "Next, last look" : "Do this later"}
        </Button>
      </div>
    </Panel>
    <Panel className={`${css.panel} ${css.moneyMoves}`}>
      <h2>How the money moves</h2>
      <div className={css.details}>
        <Detail icon="user" title={`A reader pays ${price}`} text="Their card details stay with Stripe." />
        <Detail icon="card" title="Stripe takes a small fee" text="It is taken from each payment." />
        <Detail icon="bank" title="The rest is yours" text="Stripe sends it from your Stripe account to your bank." />
      </div>
    </Panel>
  </div>;
}
