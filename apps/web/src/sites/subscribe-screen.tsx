"use client";
import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import type { Data } from "@puckeditor/core";
import { WebsiteRender } from "@/puck/website/render";
import { websiteConfig } from "@/puck/website/config";
import { WebsitePageFrame } from "@/puck/website/page-frame";
import { setPageSitePartVisibility } from "@/puck/website/page-site-parts";
import type { WebsiteRoot } from "@/puck/website/model";
import { ApiError } from "@/lib/api";
import {
  DONE_PATH, PLAN_PATH, getPlans, isPaid, nextFrom, planOffer, planPath, readSignup, rememberSignup, signedInReader,
  startCheckout, yearlyLabel,
  type BillingPeriod, type PlanForSale, type ReaderSignup,
} from "@/lib/reader-checkout";
import { STEP_PATHS, type SubscribeStep } from "./subscribe-steps";
import { EmailLinkForm, SignInScreen } from "./sign-in-screen";
import type { ReaderAccount } from "./reader-account";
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
export function SubscribeScreen({ site, step, reader }: { site: PublicSite; step: SubscribeStep; reader: ReaderAccount | null }) {
  const { pages, parts } = site.website;
  const look = useMemo(() => siteLook({ header: parts.header, pages }), [parts.header, pages]);
  const home = pages.find(({ path }) => path === "/")?.data.root.props as Partial<WebsiteRoot> | undefined;
  return (
    <SiteEnvironment site={site} pagePath={STEP_PATHS[step]} reader={reader}>
      <main
        className={css.site}
        aria-label={site.publication.name}
        style={{ "--accent": look.accent, "--heading-font": look.headingFont, "--body-font": look.bodyFont } as CSSProperties}
      >
        <WebsitePageFrame
          background="transparent" showHeader
          contentWidth={home?.contentWidth} gutter={home?.gutter} customCss={home?.customCss}
        >
          <WebsiteRender config={websiteConfig} data={HEADER} />
          <div className={css.screen}>
            {step === "plan" && <ChoosePlan slug={site.publication.slug} />}
            {step === "done" && <Done slug={site.publication.slug} name={site.publication.name} signedIn={reader !== null} />}
            {step === "sign-in" && <SignInScreen slug={site.publication.slug} name={site.publication.name} />}
          </div>
        </WebsitePageFrame>
      </main>
    </SiteEnvironment>
  );
}

type Offer = { signup: ReaderSignup | null; plans: PlanForSale[]; signedIn: boolean };

/**
 * Who is choosing: the reader who is signed in, or the sign-up this tab has just made. A
 * paywall sends readers here with `next`; without it, someone has just used a sign-up form.
 */
async function whoIsChoosing(slug: string): Promise<{ signup: ReaderSignup | null; signedIn: boolean; paid?: boolean }> {
  const next = nextFrom(window.location.search);
  const recent = readSignup(slug);
  if (recent && !next) return { signup: recent, signedIn: false };
  const reader = await signedInReader();
  if (!reader) return { signup: recent && next ? { ...recent, next } : recent, signedIn: false };
  const signup = { email: reader.email, token: reader.token ?? "", next: next ?? "/" };
  if (reader.token) rememberSignup(slug, signup, { signedIn: true });
  return { signup: { ...signup, at: Date.now() }, signedIn: true, paid: reader.tier === "PAID" };
}

function ChoosePlan({ slug }: { slug: string }) {
  const [offer, setOffer] = useState<Offer | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [problem, setProblem] = useState<ReactNode>(null);
  const [confirmEmail, setConfirmEmail] = useState(false);

  const load = useCallback(async () => {
    try {
      const { signup, signedIn, paid } = await whoIsChoosing(slug);
      if (signup && paid) return window.location.replace(signup.next);
      const plans = signup ? await getPlans(slug) : [];
      // The Done screen reads where to continue from what this tab remembers.
      if (signup?.token) rememberSignup(slug, signup, { signedIn });
      setOffer({ signup, plans, signedIn });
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
      // This address had signed up before, or an hour has passed: its owner has to show it is theirs.
      if (code === "invalid_checkout_session") return setConfirmEmail(true);
      setProblem((error as Error).message);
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

  const { signup, plans, signedIn } = offer;
  if (!signup || confirmEmail) {
    const next = signup?.next ?? nextFrom(window.location.search) ?? "/";
    return <>
      <h1>First, your email</h1>
      <p className={css.note}>We’ll send you a link. Open it to choose your plan.</p>
      <EmailLinkForm slug={slug} subscribe email={signup?.email} returnTo={next === "/" ? PLAN_PATH : planPath(next)} />
      <a className={css.link} href={next}>Not now</a>
    </>;
  }

  return <>
    <p className={css.pill}><Tick />{signedIn ? "You are signed in" : "You are signed up"}</p>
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
function Done({ slug, name, signedIn }: { slug: string; name: string; signedIn: boolean }) {
  const [state, setState] = useState<"checking" | "paid" | "waiting">("checking");
  const [next, setNext] = useState("/");
  const [email, setEmail] = useState("");

  useEffect(() => {
    let timer: number | undefined;
    let left = CHECKS;
    const signup = readSignup(slug);
    const check = async () => {
      const paid = signup ? await isPaid(slug, signup.token).catch(() => false) : false;
      if (left < 0) return;
      left -= 1;
      if (signup) {
        setNext(signup.next);
        setEmail(signup.email);
      }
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
    {state === "paid" && !signedIn
      ? <>
          <p className={css.note}>One last step: sign in on this device to open the paid stories.</p>
          <EmailLinkForm slug={slug} returnTo={next} email={email} />
          <a className={css.link} href={next}>Continue to {name}</a>
        </>
      : state !== "checking" && <a className={css.action} href={next}>Continue to {name}</a>}
  </>;
}
