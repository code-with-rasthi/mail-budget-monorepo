"use client";
import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { Render, type Data } from "@puckeditor/core";
import { websiteConfig } from "@/puck/website/config";
import { WebsitePageFrame } from "@/puck/website/page-frame";
import { setPageSitePartVisibility } from "@/puck/website/page-site-parts";
import type { WebsiteRoot } from "@/puck/website/model";
import { ApiError } from "@/lib/api";
import {
  DONE_PATH, getPlans, isPaid, planOffer, readSignup, startCheckout, yearlyLabel,
  type BillingPeriod, type PlanForSale, type ReaderSignup,
} from "@/lib/reader-checkout";
import { STEP_PATHS, type SubscribeStep } from "./subscribe-steps";
import { SignInScreen } from "./sign-in-screen";
import type { PublicSite } from "./site-api";
import { siteLook } from "./site-look";
import { SiteEnvironment } from "./site-view";
import css from "./subscribe-screen.module.css";

const { content } = setPageSitePartVisibility(
  { root: { props: {} }, content: [] } as Data, "header", true, () => "subscribe",
);
const HEADER = { root: { props: { partOnly: true } }, content } as Data;

const Tick = () => (
  <svg className={css.tick} viewBox="0 0 16 16" aria-hidden="true">
    <path d="m2.5 8.5 3.4 3.4 7.6-7.8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/** A screen of ours inside someone's website: their header, colours and fonts around it. */
export function SubscribeScreen({ site, step }: { site: PublicSite; step: SubscribeStep }) {
  const { pages, parts } = site.website;
  const look = useMemo(() => siteLook({ header: parts.header, pages }), [parts.header, pages]);
  const home = pages.find(({ path }) => path === "/")?.data.root.props as Partial<WebsiteRoot> | undefined;
  return (
    <SiteEnvironment site={site} pagePath={STEP_PATHS[step]}>
      <main
        className={css.site}
        aria-label={site.publication.name}
        style={{ "--accent": look.accent, "--heading-font": look.headingFont, "--body-font": look.bodyFont } as CSSProperties}
      >
        <WebsitePageFrame
          background="transparent" showHeader
          contentWidth={home?.contentWidth} gutter={home?.gutter} customCss={home?.customCss}
        >
          <Render config={websiteConfig} data={HEADER} />
          <div className={css.screen}>
            {step === "plan" && <ChoosePlan slug={site.publication.slug} />}
            {step === "done" && <Done slug={site.publication.slug} name={site.publication.name} />}
            {step === "sign-in" && <SignInScreen slug={site.publication.slug} name={site.publication.name} />}
          </div>
        </WebsitePageFrame>
      </main>
    </SiteEnvironment>
  );
}

type Offer = { signup: ReaderSignup | null; plans: PlanForSale[] };

function ChoosePlan({ slug }: { slug: string }) {
  const [offer, setOffer] = useState<Offer | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [problem, setProblem] = useState<ReactNode>(null);

  const load = useCallback(async () => {
    const signup = readSignup(slug);
    try {
      const plans = signup ? await getPlans(slug) : [];
      setOffer({ signup, plans });
    } catch (error) {
      setProblem((error as Error).message);
    }
  }, [slug]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the sign-up is only known in the browser
    void load();
    // Coming back from Stripe can bring this page back as it was, still "opening".
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) setOpening(null);
    };
    window.addEventListener("pageshow", restore);
    return () => window.removeEventListener("pageshow", restore);
  }, [load]);

  async function choose(signup: ReaderSignup, planId: string, period: BillingPeriod) {
    setOpening(planId);
    setProblem(null);
    try {
      window.location.assign(await startCheckout(slug, { token: signup.token, planId, period }));
    } catch (error) {
      const code = error instanceof ApiError ? error.code : "";
      if (code === "already_subscribed") return window.location.assign(DONE_PATH);
      setOpening(null);
      setProblem(code === "invalid_checkout_session"
        ? "We can’t open the payment page from this sign-up. This happens after an hour, or when this address had signed up before. You can still read for free."
        : (error as Error).message);
      if (code === "plan_unavailable") void load();
    }
  }

  if (!offer)
    return problem
      ? <>
          <h1>We couldn’t load the plans</h1>
          <p className={css.note} role="alert">{problem}</p>
          <button type="button" className={css.link} onClick={() => { setProblem(null); void load(); }}>Try again</button>
          <a className={css.link} href={readSignup(slug)?.next ?? "/"}>Continue for free</a>
        </>
      : <p className={css.note} role="status">Loading…</p>;

  const { signup, plans } = offer;
  if (!signup)
    return <>
      <h1>Sign up first</h1>
      <p className={css.note}>Plans show up here right after you sign up on the website.</p>
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- this "/" is the website's home, not the app's */}
      <a className={css.link} href="/">Go to the website</a>
    </>;

  return <>
    <p className={css.pill}><Tick />You are signed up</p>
    <h1>{plans.length ? "Want to read everything?" : "You’re all set"}</h1>
    {!plans.length && <p className={css.note}>There is no paid plan to choose right now.</p>}
    {plans.length > 0 && <div className={css.plans}>
      {plans.map((plan) => (
        <PlanCard key={plan.id} plan={plan} opening={opening === plan.id} disabled={opening !== null}
          onChoose={(period) => void choose(signup, plan.id, period)} />
      ))}
    </div>}
    {problem && <p className={css.problem} role="alert">{problem}</p>}
    <a className={css.link} href={signup.next}>{plans.length ? "No thanks, stay free" : "Continue"}</a>
  </>;
}

function PlanCard({ plan, opening, disabled, onChoose }: {
  plan: PlanForSale; opening: boolean; disabled: boolean; onChoose: (period: BillingPeriod) => void;
}) {
  const [period, setPeriod] = useState<BillingPeriod>("MONTHLY");
  const { price, cadence, action, terms } = planOffer(plan, period);
  return (
    <section className={css.card} aria-label={plan.name}>
      <h2>{plan.name}</h2>
      <div className={css.periods} role="group" aria-label="Billing period">
        <button type="button" disabled={disabled} aria-pressed={period === "MONTHLY"} onClick={() => setPeriod("MONTHLY")}>Monthly</button>
        <button type="button" disabled={disabled} aria-pressed={period === "YEARLY"} onClick={() => setPeriod("YEARLY")}>{yearlyLabel(plan)}</button>
      </div>
      <p className={css.price} aria-live="polite"><strong>{price}</strong> {cadence}</p>
      {plan.benefits.length > 0 && <ul>{plan.benefits.map((benefit) => <li key={benefit}><Tick />{benefit}</li>)}</ul>}
      <div className={css.buy}>
        <button type="button" className={css.action} disabled={disabled} aria-busy={opening} onClick={() => onChoose(period)}>
          {opening ? "Opening Stripe…" : action}
        </button>
        <p>{terms}</p>
      </div>
    </section>
  );
}

const CHECK_EVERY_MS = 2_000;
const CHECKS = 20;

/** After paying. It only reads what Stripe has confirmed to our server; it never makes anyone paid. */
function Done({ slug, name }: { slug: string; name: string }) {
  const [state, setState] = useState<"checking" | "paid" | "waiting">("checking");
  const [next, setNext] = useState("/");

  useEffect(() => {
    let timer: number | undefined;
    let left = CHECKS;
    const signup = readSignup(slug);
    const check = async () => {
      const paid = signup ? await isPaid(slug, signup.token).catch(() => false) : false;
      if (left < 0) return;
      left -= 1;
      if (signup) setNext(signup.next);
      if (paid) setState("paid");
      else if (!signup || left <= 0) setState("waiting");
      else timer = window.setTimeout(() => void check(), CHECK_EVERY_MS);
    };
    void check();
    return () => {
      left = -1;
      window.clearTimeout(timer);
    };
  }, [slug]);

  return <>
    {state === "paid" && <p className={css.pill}><Tick />Subscription confirmed</p>}
    <div role="status" className={css.result}>
      <h1>{{ checking: "Confirming your payment…", paid: "You’re in", waiting: "Almost there" }[state]}</h1>
      <p className={css.note}>{{
        checking: "This takes a few seconds.",
        paid: `Thank you for supporting ${name}.`,
        waiting: "If you paid, your subscription starts as soon as Stripe confirms it. You can close this page, and there is no need to pay again.",
      }[state]}</p>
    </div>
    {state !== "checking" && <a className={css.action} href={next}>Continue to {name}</a>}
  </>;
}
