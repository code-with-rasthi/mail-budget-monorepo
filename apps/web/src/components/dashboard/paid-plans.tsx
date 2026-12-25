"use client";

import Link from "next/link";
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { useAccount } from "@/dashboard/account";
import { useDashboard } from "@/dashboard/store";
import {
  estimateEarnings, money, newPlanDraft, paidPlanDraftKey, paidPlanToastDuration, placements, planPrice, readPlanDraft, steps,
  type PlanDraft, type Step,
} from "@/dashboard/paid-plans";
import { Icon } from "./icon";
import { Button, Modal, Panel, Toast, type ToastMessage } from "./ui";
import { PaidIcon, PaidPlanEditor, PaidPlanGlyph, PaidSwitch, ReaderCard } from "./paid-plan-editor";
import { PaidPlansManagement } from "./paid-plans-management";
import type { ManagementTab } from "@/dashboard/paid-plans-management";
import css from "./paid-plans.module.css";

const sampleReaders = 12480;
const priceOptions = [5, 8, 12, 20];
const exampleLink = "https://publication.example/plus";
const stepDescriptions = ["A name, a price and what readers get.", "The money goes straight to you, through Stripe.", "Readers can upgrade right away."];

function Detail({ icon, title, text, children }: { icon: string; title: string; text: string; children?: ReactNode }) {
  return <div className={css.detail}>
    <PaidIcon name={icon} />
    <div className={css.optionText}><strong>{title}</strong><small>{text}</small></div>
    {children}
  </div>;
}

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
        <Detail icon="star" title="Go live" text={stepDescriptions[2]} />
      </div>
      <div className={css.startAction}>
        <Button variant="primary" className={css.action} onClick={onStart}>Make my plan</Button>
        <span>Takes about 5 minutes</span>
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

function Bank({ draft, onBack, onExit, onWait, onNext }: {
  draft: PlanDraft; onBack: () => void; onExit: () => void; onWait: () => void; onNext: () => void;
}) {
  const waiting = draft.bank === "waiting";
  const connected = draft.bank === "connected";
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setTimeout(onNext, 2500);
    return () => window.clearTimeout(timer);
  }, [waiting, onNext]);
  return <div className={css.split}>
    <Panel className={`${css.panel} ${css.bank}`}>
      <div className={css.bankHeader}>
        <span className={css.stripe}>stripe</span>
        <span className={css.status} data-status={connected ? "success" : waiting ? "info" : "warning"}>
          {connected ? "Connected" : waiting ? "Preview in progress" : "Not connected"}
        </span>
      </div>
      {waiting ? <div className={css.waiting} role="status">
        <PaidIcon name="refresh" />
        <h2>Connecting your bank</h2>
        <p>Previewing the Stripe connection.</p>
      </div> : <>
        <h2>Where should your money go?</h2>
        <p>Stripe keeps payments safe and pays you. Your plan is already saved.</p>
        <div className={css.checklist}>
          <strong>Have this ready</strong>
          <ul>
            <li><PaidPlanGlyph name="bank" size={18} />Your bank account number</li>
            <li><PaidPlanGlyph name="user" />An ID card, passport or driving license</li>
            <li><PaidPlanGlyph name="text" />Your tax number</li>
          </ul>
        </div>
      </>}
      <div className={css.footer}>
        <Button className={css.action} onClick={onBack}>Back</Button>
        <Button className={css.action} onClick={onExit}>Do this later</Button>
        {!waiting && <Button className={css.action} variant="primary" onClick={connected ? onNext : onWait}>
          {connected ? "Next, go live" : "Continue with Stripe"}
        </Button>}
      </div>
    </Panel>
    <Panel className={`${css.panel} ${css.moneyMoves}`}>
      <h2>How the money moves</h2>
      <div className={css.details}>
        <Detail icon="user" title={`A reader pays ${money(planPrice(draft, "monthly"))}`} text="Their card details stay with Stripe." />
        <Detail icon="card" title="Stripe takes a small fee" text="It is taken from each payment." />
        <Detail icon="bank" title="The rest goes to your bank" text="Stripe sends it every week." />
      </div>
    </Panel>
  </div>;
}

function Review({ draft, update, onBack, onEdit, onLive }: {
  draft: PlanDraft; update: (patch: Partial<PlanDraft>) => void; onBack: () => void; onEdit: () => void; onLive: () => void;
}) {
  return <div className={css.split}>
    <Panel className={css.panel}>
      <h2>Where can readers upgrade?</h2>
      <p className={css.subtitle}>We picked the places that work best. Turn off what you do not want.</p>
      <div className={css.options}>
        {placements.map(([key, icon, title, text]) => <div className={css.option} key={key}>
          <Detail icon={icon} title={title} text={text}>
            <PaidSwitch label={title} checked={draft.placements[key]}
              onChange={() => update({ placements: { ...draft.placements, [key]: !draft.placements[key] } })} />
          </Detail>
        </div>)}
        <div className={css.option}>
          <Detail icon="lock" title="Inside locked posts" text="Shows where the free part ends.">
            <span className={css.status}>Always on</span>
          </Detail>
        </div>
      </div>
      <div className={css.footer}>
        <Button className={css.action} onClick={onBack}>Back</Button>
        <Button className={css.action} variant="primary" onClick={onLive}>Go live</Button>
      </div>
    </Panel>
    <Panel className={css.panel}>
      <h2>Last look</h2>
      <dl className={css.summary}>
        <div><dt>Plan</dt><dd>{draft.name.trim()}<button type="button" className={css.textAction} onClick={onEdit}>Edit</button></dd></div>
        <div><dt>Each month</dt><dd>{money(planPrice(draft, "monthly"))}</dd></div>
        <div><dt>Each year</dt><dd>{money(planPrice(draft, "yearly"))}</dd></div>
        <div><dt>Free first</dt><dd>{draft.trial ? `${draft.days} days` : "None"}</dd></div>
        <div><dt>Your bank</dt><dd>Ending in 0000 <span className={css.status} data-status="success">Preview</span></dd></div>
      </dl>
      <p className={css.hint}><Icon name="info" size={16} />You can pause the plan or change the price at any time.</p>
    </Panel>
  </div>;
}

function Saved({ draft, onEdit, onResume }: { draft: PlanDraft; onEdit: () => void; onResume: () => void }) {
  const labels = ["Make your plan", "Connect your bank", "Go live"];
  const notes = ["A name, a price and what readers get.", "Takes about 3 minutes with Stripe.", "Readers can upgrade right away."];
  return <Panel className={css.saved}>
    <h2>Your plan is saved</h2>
    <p>Come back any time to finish setting up your plan.</p>
    <ol className={css.savedSteps}>
      {labels.map((label, index) => <li key={label} data-current={index === draft.step}>
        <StepDot index={index} current={draft.step} />
        <div className={css.optionText}>
          <strong>{index === 0 && draft.name.trim() ? `${draft.name.trim()}, ${money(planPrice(draft, "monthly"))} a month` : label}</strong>
          <small>{index === 0 && draft.step > 0 ? "Your plan is ready." : notes[index]}</small>
        </div>
        {index === 0 && draft.step > 0 && <button className={css.textAction} type="button" onClick={onEdit}>Edit</button>}
      </li>)}
    </ol>
    <Button variant="primary" className={css.action} onClick={onResume}>
      {["Continue my plan", "Connect my bank", "Continue to go live"][draft.step]}
    </Button>
  </Panel>;
}

function Live({ draft, onDone }: { draft: PlanDraft; onDone: (tab?: ManagementTab) => void }) {
  const [copyNotice, setCopyNotice] = useState<ToastMessage | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  return <Panel className={css.live}>
    <div className={css.liveIntro}>
      <div className={css.liveMark}><PaidPlanGlyph name="check" size={27} /></div>
      <h2>{draft.name.trim()} is live</h2>
      <p>This is a preview of your live plan. Use the example link below.</p>
      <div className={css.share}>
        <Icon name="domain" size={17} />
        <input aria-label="Example plan link" readOnly value={exampleLink.replace("https://", "")} onFocus={(event) => event.target.select()} />
        <Button className={css.action} variant="primary" onClick={async () => {
          try {
            await navigator.clipboard.writeText(exampleLink);
            setCopyNotice({ title: "Link copied" });
          } catch {
            setCopyNotice({ title: "Could not copy the link.", detail: "You can select and copy it.", tone: "error" });
          }
        }}>Copy link</Button>
      </div>
      {copyNotice && <Toast message={copyNotice} placement="top-right" dismissAfterMs={paidPlanToastDuration}
        onDismiss={(dismissed) => setCopyNotice((current) => current === dismissed ? null : current)} />}
      <button className={css.textAction} type="button" onClick={() => setShowPreview(true)}>See the page</button>
    </div>
    <section className={css.next}>
      <h3>Good things to do next</h3>
      <div className={css.nextGrid}>
        <article><PaidIcon name="lock" /><h4>Lock part of a post</h4><p>Give readers a reason to upgrade.</p>
          <Link className={css.textAction} href="/dashboard/posts">Pick a post</Link></article>
        <article><PaidIcon name="mail" /><h4>Tell your free readers</h4><p>Write a short email for your readers.</p>
          <Link className={css.textAction} href="/dashboard/email">Go to Email</Link></article>
        <article><PaidIcon name="tag" /><h4>Make a welcome offer</h4><p>A lower price for the first months.</p>
          <button className={css.textAction} type="button" onClick={() => onDone("offers")}>Make an offer</button></article>
      </div>
    </section>
    <Button className={css.action} onClick={() => onDone()}>Go to Paid Plans</Button>
    {showPreview && <Modal title="What readers will see" onClose={() => setShowPreview(false)}><ReaderCard draft={draft} /></Modal>}
  </Panel>;
}

export function PaidPlansSetup() {
  const { publication } = useDashboard();
  const { me } = useAccount();
  const storageKey = paidPlanDraftKey(me.id, publication.id);
  return <Setup key={storageKey} storageKey={storageKey} />;
}

function Setup({ storageKey }: { storageKey: string }) {
  const [draft, setDraft] = useState(() => {
    try {
      return readPlanDraft(window.localStorage.getItem(storageKey));
    } catch {
      return newPlanDraft();
    }
  });
  const [storageError, setStorageError] = useState(false);
  const [managementTab, setManagementTab] = useState<ManagementTab>("overview");

  function update(patch: Partial<PlanDraft>) {
    const next = { ...draft, ...patch };
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(next));
      setStorageError(false);
    } catch {
      setStorageError(true);
      if (patch.phase === "saved") return;
    }
    setDraft(next);
    if (next.phase !== draft.phase || next.step !== draft.step) window.scrollTo(0, 0);
  }

  const exit = () => update({ phase: "saved" });
  const go = (step: Step) => update({ step, phase: "setup" });

  const fitViewport = draft.phase !== "setup";

  return <div className={css.root} data-paid-plans-viewport={fitViewport ? "" : undefined}>
    {storageError && <p className={css.storageError} role="alert">This browser couldn’t save your changes. Keep this tab open to continue.</p>}
    {draft.phase === "start" && <Start onStart={() => go(0)} />}
    {draft.phase === "saved" && <Saved draft={draft} onEdit={() => go(0)} onResume={() => go(draft.step)} />}
    {draft.phase === "live" && <Live draft={draft} onDone={(tab = "overview") => {
      setManagementTab(tab);
      update({ phase: "complete" });
    }} />}
    {draft.phase === "complete" && <PaidPlansManagement draft={draft} storageKey={storageKey} firstTab={managementTab} />}
    {draft.phase === "setup" && <>
      <div className={css.stepBar}>
        <ol aria-label="Setup progress">
          {steps.map((step, index) => <li key={step} aria-current={draft.step === index ? "step" : undefined}>
            <StepDot index={index} current={draft.step} />{step}
          </li>)}
        </ol>
        <Button className={css.action} onClick={exit}>Save and exit</Button>
      </div>
      {draft.step === 0 && <PaidPlanEditor draft={draft} update={update} onNext={() => go(draft.bank === "connected" ? 2 : 1)} />}
      {draft.step === 1 && <Bank draft={draft} onBack={() => go(0)} onExit={exit}
        onWait={() => update({ bank: "waiting" })} onNext={() => update({ bank: "connected", step: 2 })} />}
      {draft.step === 2 && <Review draft={draft} update={update} onBack={() => go(1)} onEdit={() => go(0)}
        onLive={() => update({ phase: "live" })} />}
    </>}
  </div>;
}
