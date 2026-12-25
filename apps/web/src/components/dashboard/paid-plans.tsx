"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { can } from "@/dashboard/access";
import type { Publication } from "@/dashboard/model";
import { useDashboard } from "@/dashboard/store";
import {
  draftFromPlan, estimateEarnings, money, newPlanDraft, planErrors, planFromDraft, planPrice, steps,
  stripeLabels, type PaidPlan, type Payments, type PlanDraft, type Step,
} from "@/dashboard/paid-plans";
import { connectStripe, deletePlan, getPayments, listPlans, savePlan, setPlanLive } from "@/dashboard/paid-plans-api";
import { ApiError } from "@/lib/api";
import { Icon } from "./icon";
import { Button, Empty, Modal, Panel } from "./ui";
import { PaidPlanEditor, PaidPlanGlyph, ReaderCard } from "./paid-plan-editor";
import { ReaderPagePreview } from "./paid-plan-management-dialogs";
import { Detail, StripeCard, StripeStep } from "./paid-plan-stripe";
import {
  planEditPatch, planPriceChanges, priceChangeNotice, readerPreviewState,
} from "@/dashboard/paid-plans-management";
import css from "./paid-plans.module.css";

const sampleReaders = 12480;
const priceOptions = [5, 8, 12, 20];
const stepDescriptions = ["A name, a price and what readers get.", "Stripe sends the money to your bank.", "See what readers will see, then turn it on."];

function Start({ onStart }: { onStart: () => void }) {
  const [conversion, setConversion] = useState(2);
  const [price, setPrice] = useState(8);
  const { payingReaders, monthlyEarnings } = estimateEarnings(sampleReaders, conversion, price);
  return <Panel className={css.start}>
    <div className={css.intro}>
      <h2>Get paid for your best writing</h2>
      <p>Let readers pay to read more. You choose the price.</p>
      <div className={css.details}>
        <Detail icon="tag" title="Make a plan" text={stepDescriptions[0]} />
        <Detail icon="bank" title="Connect your bank" text={stepDescriptions[1]} />
        <Detail icon="star" title="Check and go live" text={stepDescriptions[2]} />
      </div>
      <div className={css.startAction}>
        <Button variant="primary" className={css.action} onClick={onStart}>Make my plan</Button>
      </div>
    </div>
    <aside className={css.calculator} aria-labelledby="earnings-heading">
      <h2 id="earnings-heading">What could you earn?</h2>
      <p>Move the dot and pick a price.</p>
      <label className={css.rangeLabel}>
        <span>If {conversion} in every 100 readers pay</span>
        <input type="range" aria-label="Paying readers in every 100" min={1} max={10} value={conversion}
          style={{ "--range-fill": `${(conversion - 1) * 100 / 9}%` } as CSSProperties}
          onChange={(event) => setConversion(Number(event.target.value))} />
      </label>
      <div className={css.ends}><span>1</span><span>10 in every 100</span></div>
      <p className={css.calculatorLabel}>And they pay each month</p>
      <div className={css.priceOptions} aria-label="Example monthly price" role="group">
        {priceOptions.map((option) => <Button key={option} aria-pressed={price === option}
          onClick={() => setPrice(option)}>{money(option)}</Button>)}
      </div>
      <div className={css.estimate} aria-live="polite">
        <p>You could earn about</p>
        <div><strong>{money(monthlyEarnings)}</strong> a month</div>
        <small>{payingReaders.toLocaleString("en-US")} of {sampleReaders.toLocaleString("en-US")} example readers × {money(price)}, before fees</small>
      </div>
      <small>This is only a guess to help you pick a price.</small>
    </aside>
  </Panel>;
}

function StepDot({ index, current }: { index: number; current: Step }) {
  return <span className={css.dot} data-state={index < current ? "done" : index === current ? "current" : "later"}>
    {index < current ? <PaidPlanGlyph name="check" size={17} /> : index + 1}
  </span>;
}

function Review({ draft, live, payments, busy, onBack, onEdit, onSave, onLive }: {
  draft: PlanDraft; live: boolean; payments: Payments; busy: boolean;
  onBack: () => void; onEdit: () => void; onSave: () => void; onLive: () => void;
}) {
  const ready = payments.available && payments.status === "READY";
  return <div className={css.split}>
    <Panel className={css.panel}>
      <h2>Last look</h2>
      <dl className={css.summary}>
        <div><dt>Plan</dt><dd>{draft.name.trim()}<button type="button" className={css.textAction} onClick={onEdit}>Edit</button></dd></div>
        <div><dt>Each month</dt><dd>{money(planPrice(draft, "monthly"))}</dd></div>
        <div><dt>Each year</dt><dd>{money(planPrice(draft, "yearly"))}</dd></div>
        <div><dt>Free first</dt><dd>{draft.trial ? `${draft.days} days` : "None"}</dd></div>
        <div><dt>Stripe</dt><dd>{payments.available ? stripeLabels[payments.status] : "Unavailable"}</dd></div>
      </dl>
      <p className={css.hint}><Icon name="info" size={16} />{ready
        ? "You can turn a live plan back into a draft at any time."
        : "You can go live when Stripe is ready to take payments."}</p>
      <div className={css.footer}>
        <Button className={css.action} disabled={busy} onClick={onBack}>Back</Button>
        {!live && ready && <Button className={css.action} disabled={busy} onClick={onSave}>Save draft</Button>}
        <Button className={css.action} variant="primary" disabled={busy} onClick={live || !ready ? onSave : onLive}>
          {busy ? "Saving…" : live ? "Save changes" : ready ? "Go live" : "Save draft"}
        </Button>
      </div>
    </Panel>
    <aside className={css.preview}>
      <div className={css.previewHeader}><h2>What readers will see</h2></div>
      <ReaderCard draft={draft} />
    </aside>
  </div>;
}

function Live({ plan, plans, payments, isOwner, onDone }: {
  plan: PaidPlan; plans: PaidPlan[]; payments: Payments; isOwner: boolean; onDone: () => void;
}) {
  const [showPreview, setShowPreview] = useState(false);
  const preview = readerPreviewState(plans, payments, isOwner);
  return <Panel className={css.saved}>
    <div className={css.liveMark}><PaidPlanGlyph name="check" size={27} /></div>
    <h2>{plan.name} is live</h2>
    <p>New readers can choose this plan right after signing up on your published website.</p>
    <Button variant="primary" className={css.action} onClick={onDone}>Go to Paid Plans</Button>
    <button className={css.textAction} type="button" onClick={() => setShowPreview(true)}>Preview what readers will see</button>
    {showPreview && <Modal title="What readers will see" wide={preview.status === "ready"} onClose={() => setShowPreview(false)}>
      <ReaderPagePreview preview={preview} />
    </Modal>}
  </Panel>;
}

function PlanList({ plans, busy, onAdd, onEdit, onDraft, onDelete }: {
  plans: PaidPlan[]; busy: boolean; onAdd: () => void; onEdit: (plan: PaidPlan) => void;
  onDraft: (plan: PaidPlan) => void; onDelete: (plan: PaidPlan) => Promise<boolean>;
}) {
  const [deleting, setDeleting] = useState<PaidPlan | null>(null);
  return <Panel className={css.panel}>
    <div className={css.listHeader}>
      <h2>Your plans</h2>
      <Button className={css.action} variant="primary" disabled={busy} onClick={onAdd}>Add another plan</Button>
    </div>
    <ul className={css.options}>
      {plans.map((plan) => {
        const name = plan.name || "Plan without a name";
        const draft = draftFromPlan(plan);
        const price = plan.monthlyCents
          ? `${money(planPrice(draft, "monthly"))} a month or ${money(planPrice(draft, "yearly"))} a year`
          : "No price yet";
        return <li className={css.option} key={plan.id}>
          <Detail icon="tag" title={name} text={price}>
            <span className={css.status} data-status={plan.status === "LIVE" ? "success" : undefined}>{plan.status === "LIVE" ? "Live" : "Draft"}</span>
          </Detail>
          <div className={css.planActions}>
            <button className={css.textAction} type="button" disabled={busy} aria-label={`Edit ${name}`} onClick={() => onEdit(plan)}>Edit</button>
            {plan.status === "LIVE"
              ? <button className={css.textAction} type="button" disabled={busy} aria-label={`Turn ${name} back into a draft`} onClick={() => onDraft(plan)}>Back to draft</button>
              : <button className={css.textAction} type="button" disabled={busy} aria-label={`Delete ${name}`} onClick={() => setDeleting(plan)}>Delete</button>}
          </div>
        </li>;
      })}
    </ul>
    {deleting && <Modal title="Delete this plan?" onClose={() => setDeleting(null)}>
      <p>{deleting.name || "This plan"} will be deleted. You can’t undo this.</p>
      <div className={css.footer}>
        <Button onClick={() => setDeleting(null)}>Keep plan</Button>
        <Button variant="danger" disabled={busy} onClick={async () => { await onDelete(deleting); setDeleting(null); }}>Delete plan</Button>
      </div>
    </Modal>}
  </Panel>;
}

/** Stripe sends people back with `?stripe=return`, or `refresh` when its link had expired. */
function readArrival() {
  const query = new URLSearchParams(window.location.search);
  return { stripe: query.get("stripe"), planId: query.get("plan") };
}

export function PaidPlansSetup() {
  const { publication } = useDashboard();
  return <PaidPlans key={publication.id} publication={publication} />;
}

interface Editing { plan: PaidPlan | null; draft: PlanDraft; step: Step }

function PaidPlans({ publication }: { publication: Publication }) {
  const { notify } = useDashboard();
  const [arrival] = useState(readArrival);
  const [data, setData] = useState<{ plans: PaidPlan[]; payments: Payments } | null>(null);
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [live, setLive] = useState<PaidPlan | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const isOwner = can(publication, "payments.connect");

  useEffect(() => {
    let current = true;
    Promise.all([listPlans(publication.id), getPayments(publication.id)]).then(([plans, payments]) => {
      if (!current) return;
      setData({ plans, payments });
      if (!arrival.stripe) return;
      window.history.replaceState(null, "", window.location.pathname);
      const plan = plans.find(({ id }) => id === arrival.planId);
      if (plan) setEditing({ plan, draft: draftFromPlan(plan), step: payments.available && payments.status === "READY" ? 2 : 1 });
      // Stripe's link had expired: get a new one and carry on, as Stripe asks for.
      if (arrival.stripe === "refresh" && isOwner && payments.available && payments.status !== "NOT_CONNECTED") void openStripe(undefined, plan?.id);
    }, (reason) => {
      if (current) setLoadError(messageOf(reason));
    });
    return () => { current = false; };
    // Loaded once per publication, and again on retry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [publication.id, attempt]);

  // Coming back with the browser's Back button can restore the page as it was left.
  useEffect(() => {
    const restored = (event: PageTransitionEvent) => { if (event.persisted) setBusy(false); };
    window.addEventListener("pageshow", restored);
    return () => window.removeEventListener("pageshow", restored);
  }, []);

  if (loadError) return <Panel><Empty title="We couldn’t load your plans" description={loadError}>
    <Button onClick={() => { setLoadError(""); setAttempt((n) => n + 1); }}>Try again</Button>
  </Empty></Panel>;
  if (!data) return <Panel className={css.loading}><p role="status">Loading your plans…</p></Panel>;
  const { plans, payments } = data;

  /** Runs one change at a time and shows what went wrong. */
  async function run(change: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await change();
      return true;
    } catch (reason) {
      setError(messageOf(reason));
      return false;
    } finally {
      setBusy(false);
    }
  }
  const keep = (plan: PaidPlan) => setData((now) => now && {
    ...now,
    plans: now.plans.some(({ id }) => id === plan.id)
      ? now.plans.map((item) => (item.id === plan.id ? plan : item))
      : [...now.plans, plan],
  });
  function open(next: Editing | null) {
    setEditing(next);
    setError("");
    window.scrollTo(0, 0);
  }
  async function save({ plan, draft }: Editing) {
    let saved: PaidPlan;
    if (plan) {
      const patch = planEditPatch(plan, draft);
      if (!patch) return plan;
      saved = await savePlan(publication.id, plan.id, patch);
    } else {
      saved = await savePlan(publication.id, null, planFromDraft(draft));
    }
    keep(saved);
    return saved;
  }
  const saveAndGo = (step: Step) => editing && run(async () => {
    const saved = await save(editing);
    open({ plan: saved, draft: { ...draftFromPlan(saved), custom: editing.draft.custom }, step });
  });
  const saveAndExit = () => editing && run(async () => {
    const previous = editing.plan?.status === "LIVE" ? draftFromPlan(editing.plan) : null;
    await save(editing);
    open(null);
    if (previous && planPriceChanges(previous, editing.draft).length) {
      const notice = priceChangeNotice(previous, editing.draft);
      notify(notice.detail ? `${notice.title}. ${notice.detail}` : notice.title);
    } else {
      notify("Plan saved");
    }
  });
  const checkStripe = () => run(async () => {
    const fresh = await getPayments(publication.id);
    setData((now) => now && { ...now, payments: fresh });
  });
  async function openStripe(country?: string, planId?: string) {
    setBusy(true);
    setError("");
    try {
      const { url } = await connectStripe(publication.id, { country, planId });
      window.location.assign(url); // stays busy until the page is gone
    } catch (reason) {
      setError(messageOf(reason));
      setBusy(false);
    }
  }

  const update = (patch: Partial<PlanDraft>) =>
    setEditing((now) => now && { ...now, draft: { ...now.draft, ...patch } });
  const addPlan = () => open({ plan: null, draft: newPlanDraft(), step: 0 });
  const errors = editing && planErrors(editing.draft);
  const complete = !!errors && !errors.name && !errors.monthly && !errors.yearly;

  return <div className={css.root} data-paid-plans-viewport={live || (!editing && !plans.length) ? "" : undefined}>
    {error && <p className={css.storageError} role="alert">{error}</p>}
    {live ? <Live plan={live} plans={plans} payments={payments} isOwner={isOwner} onDone={() => setLive(null)} />
      : !editing ? plans.length ? <div className={css.split}>
        <PlanList plans={plans} busy={busy} onAdd={addPlan}
          onEdit={(plan) => open({ plan, draft: draftFromPlan(plan), step: 0 })}
          onDraft={(plan) => run(async () => keep(await setPlanLive(publication.id, plan.id, false)))}
          onDelete={(plan) => run(async () => {
            await deletePlan(publication.id, plan.id);
            setData((now) => now && { ...now, plans: now.plans.filter(({ id }) => id !== plan.id) });
          })} />
        <StripeCard payments={payments} isOwner={isOwner} busy={busy} onConnect={(country) => openStripe(country)} onCheck={checkStripe} />
      </div> : <Start onStart={addPlan} />
      : <>
        <div className={css.stepBar}>
          <ol aria-label="Setup progress">
            {steps.map((step, index) => <li key={step} aria-current={editing.step === index ? "step" : undefined}>
              <StepDot index={index} current={editing.step} />{step}
            </li>)}
          </ol>
          {editing.plan?.status === "LIVE" ? <Button className={css.action} disabled={busy} onClick={() => open(null)}>Back to plans</Button>
            : <Button className={css.action} disabled={busy} onClick={saveAndExit}>Save and exit</Button>}
        </div>
        {editing.step === 0 && <PaidPlanEditor draft={editing.draft} savedDraft={editing.plan ? draftFromPlan(editing.plan) : undefined}
          update={update} busy={busy} editingLive={editing.plan?.status === "LIVE"}
          onNext={() => editing.plan?.status === "LIVE" ? saveAndExit() : saveAndGo(1)} />}
        {editing.step === 1 && <StripeStep price={money(planPrice(editing.draft, "monthly"))} payments={payments} isOwner={isOwner}
          busy={busy} onConnect={(country) => openStripe(country, editing.plan?.id)} onCheck={checkStripe}
          onBack={() => open({ ...editing, step: 0 })} onNext={() => open({ ...editing, step: complete ? 2 : 0 })} />}
        {editing.step === 2 && <Review draft={editing.draft} live={editing.plan?.status === "LIVE"} payments={payments} busy={busy}
          onBack={() => open({ ...editing, step: 1 })} onEdit={() => open({ ...editing, step: 0 })} onSave={saveAndExit}
          onLive={() => run(async () => {
            const saved = await save(editing);
            const plan = await setPlanLive(publication.id, saved.id, true);
            keep(plan);
            open(null);
            setLive(plan);
          })} />}
      </>}
  </div>;
}

const messageOf = (reason: unknown) =>
  reason instanceof ApiError ? reason.message : "Something went wrong. Please try again.";
