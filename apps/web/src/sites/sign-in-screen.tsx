"use client";
import { useEffect, useState, type FormEvent } from "react";
import { ApiError } from "@/lib/api";
import { LINK_SENT, confirmSignIn, requestSignInLink } from "@/lib/reader-sign-in";
import css from "./subscribe-screen.module.css";

/** Asks for an address and emails a link, in the look of our own screens. */
export function EmailLinkForm({ slug, returnTo, subscribe, email = "" }: {
  slug: string; returnTo: string; subscribe?: boolean; email?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [problem, setProblem] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const address = String(new FormData(event.currentTarget).get("email"));
    setBusy(true);
    setProblem("");
    try {
      await requestSignInLink(slug, { email: address, returnTo, subscribe });
      setSent(true);
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (sent)
    return <p className={css.note} role="status">{subscribe ? "Check your email. Open the link we sent you to continue." : LINK_SENT}</p>;
  return <>
    <form className={css.emailForm} onSubmit={(event) => void submit(event)}>
      <input type="email" name="email" aria-label="Email address" placeholder="Your email address" autoComplete="email"
        required maxLength={254} defaultValue={email} readOnly={busy} />
      <button type="submit" className={css.action} disabled={busy}>{busy ? "Sending…" : "Email me a link"}</button>
    </form>
    {problem && <p className={css.problem} role="alert">{problem}</p>}
  </>;
}

/**
 * Where the emailed link leads. Mail scanners open links too, so opening it changes nothing:
 * the reader presses the button.
 */
export function SignInScreen({ slug, name }: { slug: string; name: string }) {
  const [token, setToken] = useState<string | null>();
  const [busy, setBusy] = useState(false);
  const [expired, setExpired] = useState(false);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    const read = () => {
      setToken(new URLSearchParams(window.location.hash.slice(1)).get("token"));
      setExpired(false);
    };
    read();
    // Another link opened in this tab changes only the part after "#".
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  async function confirm() {
    setBusy(true);
    setProblem("");
    try {
      window.location.replace(await confirmSignIn(token!));
    } catch (error) {
      setBusy(false);
      if (error instanceof ApiError && error.code === "sign_in_link_invalid") setExpired(true);
      else setProblem((error as Error).message);
    }
  }

  if (token === undefined) return <p className={css.note} role="status">Loading…</p>;
  if (token && !expired)
    return <>
      <h1>Sign in to {name}</h1>
      <p className={css.note}>Press the button to finish signing in on this device.</p>
      <button type="button" className={css.action} disabled={busy} aria-busy={busy} onClick={() => void confirm()}>
        {busy ? "Signing in…" : "Sign in"}
      </button>
      {problem && <p className={css.problem} role="alert">{problem}</p>}
    </>;
  return <>
    <h1>{expired ? "This link no longer works" : `Sign in to ${name}`}</h1>
    <p className={css.note}>{expired
      ? "It has expired or was already used. We can email you a new one."
      : "We’ll email you a link. You don’t need a password."}</p>
    <EmailLinkForm slug={slug} returnTo="/" />
  </>;
}
