"use client";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { api, type ApiError } from "@/lib/api";
import { resetTokenFromHash } from "@/lib/password-reset";
import { AuthHeading, FormAlert, Loading, PasswordField, SubmitButton, TextField } from "./shell";
import s from "./auth.module.css";

function BackToLogin() {
  return (
    <p className={s.switch}>
      <Link href="/login">Back to log in</Link>
    </p>
  );
}

export function ForgotPasswordForm() {
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState("");

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const email = String(new FormData(e.currentTarget).get("email") ?? "").trim();
    setBusy(true);
    setError(null);
    try {
      await api("/auth/forgot-password", { method: "POST", body: { email } });
      setSentTo(email);
    } catch (err) {
      setError(err as ApiError);
    } finally {
      setBusy(false);
    }
  }

  if (sentTo)
    return (
      <>
        <div role="status">
          <AuthHeading title="Check your email">
            If {sentTo} has an account, we sent it a link to set a new password. The link works for 1
            hour.
          </AuthHeading>
        </div>
        <p>No email? Check your spam folder, or wait a minute and try again.</p>
        <p className={s.switch}>
          <button type="button" className={s.linkButton} onClick={() => setSentTo("")}>
            Try again
          </button>
        </p>
        <BackToLogin />
      </>
    );

  return (
    <>
      <AuthHeading title="Forgot your password?">
        Enter your email and we’ll send you a link to set a new one.
      </AuthHeading>
      <form className={s.form} onSubmit={submit}>
        {error && !error.fieldErrors.length && <FormAlert>{error.message}</FormAlert>}
        <TextField
          label="Email"
          name="email"
          type="email"
          autoComplete="email"
          required
          maxLength={254}
          placeholder="you@example.com"
          error={error?.field("email")}
          autoFocus
        />
        <SubmitButton busy={busy}>{busy ? "Sending…" : "Send link"}</SubmitButton>
      </form>
      <BackToLogin />
    </>
  );
}

export function ResetPasswordForm() {
  // null until the link has been read in the browser; "" when it can't be used.
  const [token, setToken] = useState<string | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    function readLink() {
      const { hash, pathname } = window.location;
      if (hash) {
        setToken(resetTokenFromHash(hash));
        setError(null);
        setDone(false);
        // Take the secret out of the address bar and history.
        window.history.replaceState(window.history.state, "", pathname);
      } else setToken((current) => current ?? "");
    }
    readLink();
    window.addEventListener("hashchange", readLink);
    return () => window.removeEventListener("hashchange", readLink);
  }, []);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const password = new FormData(e.currentTarget).get("password");
    setBusy(true);
    setError(null);
    try {
      await api("/auth/reset-password", { method: "POST", body: { token, password } });
      setDone(true);
    } catch (err) {
      const problem = err as ApiError;
      if (problem.code === "password_reset_invalid") setToken("");
      else setError(problem);
    } finally {
      setBusy(false);
    }
  }

  if (token === null) return <Loading label="Opening your link…" />;

  if (done)
    return (
      <>
        <div role="status">
          <AuthHeading title="Password changed">
            You’re signed out on all devices. Log in with your new password.
          </AuthHeading>
        </div>
        <div className={s.invitationActions}>
          <Link className={s.primaryButton} href="/login">
            Log in
          </Link>
        </div>
      </>
    );

  if (!token)
    return (
      <>
        <div role="alert">
          <AuthHeading title="This link doesn’t work">
            It has expired, was already used, or was replaced by a newer one.
          </AuthHeading>
        </div>
        <div className={s.invitationActions}>
          <Link className={s.primaryButton} href="/forgot-password">
            Get a new link
          </Link>
        </div>
        <BackToLogin />
      </>
    );

  return (
    <>
      <AuthHeading title="Set a new password">
        This will sign you out on all your devices.
      </AuthHeading>
      <form className={s.form} onSubmit={submit}>
        {error && !error.fieldErrors.length && <FormAlert>{error.message}</FormAlert>}
        <PasswordField
          label="New password"
          name="password"
          autoComplete="new-password"
          required
          minLength={8}
          maxLength={128}
          hint="At least 8 characters."
          error={error?.field("password")}
          autoFocus
        />
        <SubmitButton busy={busy}>{busy ? "Saving…" : "Save password"}</SubmitButton>
      </form>
    </>
  );
}
