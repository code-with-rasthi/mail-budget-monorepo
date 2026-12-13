"use client";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useId, useState, type ReactNode } from "react";
import { API_URL, api } from "@/lib/api";
import s from "./auth.module.css";

export function BrandMark() {
  return (
    <svg className={s.brandMark} viewBox="0 0 26 22" aria-hidden="true">
      <path d="M1.2 19.6 8.4 2.2A2.4 2.4 0 0 1 12.8 4l-7.2 17.4a2.4 2.4 0 0 1-4.4-1.8Z" />
      <path d="M24.8 19.6 17.6 2.2A2.4 2.4 0 0 0 13.2 4l7.2 17.4a2.4 2.4 0 0 0 4.4-1.8Z" />
    </svg>
  );
}

/** Split screen: the form on the left, a calm product picture on the right. */
export function AuthShell({ children }: { children: ReactNode }) {
  return (
    <div className={s.root}>
      <main className={s.formSide}>
        <Link href="/" className={s.brand} aria-label="Mail Budget home">
          <BrandMark />
          <strong>Mail Budget</strong>
        </Link>
        <div className={s.formWrap}>{children}</div>
        <p className={s.footnote}>Mail Budget · Newsletters and websites for independent writers</p>
      </main>
      <aside className={s.artSide} aria-hidden="true">
        <div className={s.artCopy}>
          <h2>
            Write once.
            <br />
            Reach every reader.
          </h2>
          <p>Your newsletter, website and audience in one calm place.</p>
        </div>
        <div className={s.artCard}>
          <Image
            src="/templates/cloudline/previews/hero.webp"
            alt=""
            width={1200}
            height={800}
            priority
          />
        </div>
        <ul className={s.artPoints}>
          <li>Beautiful templates for email and web</li>
          <li>Your own address, ready in minutes</li>
          <li>Bring your existing subscribers</li>
        </ul>
      </aside>
    </div>
  );
}

export function AuthHeading({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className={s.heading}>
      <h1>{title}</h1>
      {children && <p>{children}</p>}
    </header>
  );
}

/** Shows "Continue with Google" only when the API has Google sign-in configured. */
export function GoogleButton({ redirectTo, label }: { redirectTo: string; label: string }) {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  useEffect(() => {
    api<{ providers: string[] }>("/auth/providers")
      .then((r) => setEnabled(r.providers.includes("google")))
      .catch(() => setEnabled(false));
  }, []);
  if (enabled === false) return null;
  return (
    <>
      <a
        className={s.googleButton}
        aria-disabled={enabled === null}
        href={API_URL + "/v1/auth/google?redirectTo=" + encodeURIComponent(redirectTo)}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path
            fill="#4285F4"
            d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.7Z"
          />
          <path
            fill="#34A853"
            d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.3v3.1A12 12 0 0 0 12 24Z"
          />
          <path fill="#FBBC05" d="M5.3 14.3a7.2 7.2 0 0 1 0-4.6V6.6h-4a12 12 0 0 0 0 10.8l4-3.1Z" />
          <path
            fill="#EA4335"
            d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.3 6.6l4 3.1c.9-2.9 3.6-4.9 6.7-4.9Z"
          />
        </svg>
        {label}
      </a>
      <div className={s.divider}>
        <span>or</span>
      </div>
    </>
  );
}

export function TextField({
  label,
  error,
  hint,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & { label: string; error?: string; hint?: string }) {
  const id = useId();
  return (
    <div className={s.field}>
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        aria-invalid={!!error}
        aria-describedby={error || hint ? id + "-note" : undefined}
        {...props}
      />
      {(error || hint) && (
        <small id={id + "-note"} className={error ? s.fieldError : undefined}>
          {error ?? hint}
        </small>
      )}
    </div>
  );
}

export function PasswordField({
  label,
  error,
  hint,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & { label: string; error?: string; hint?: string }) {
  const id = useId();
  const [shown, setShown] = useState(false);
  return (
    <div className={s.field}>
      <label htmlFor={id}>{label}</label>
      <div className={s.passwordWrap}>
        <input
          id={id}
          type={shown ? "text" : "password"}
          aria-invalid={!!error}
          aria-describedby={error || hint ? id + "-note" : undefined}
          {...props}
        />
        <button
          type="button"
          onClick={() => setShown((v) => !v)}
          aria-label={shown ? "Hide password" : "Show password"}
          aria-pressed={shown}
        >
          {shown ? "Hide" : "Show"}
        </button>
      </div>
      {(error || hint) && (
        <small id={id + "-note"} className={error ? s.fieldError : undefined}>
          {error ?? hint}
        </small>
      )}
    </div>
  );
}

export function FormAlert({ children }: { children: ReactNode }) {
  return (
    <p className={s.alert} role="alert">
      {children}
    </p>
  );
}

export function SubmitButton({ busy, children }: { busy: boolean; children: ReactNode }) {
  return (
    <button type="submit" className={s.primaryButton} disabled={busy} aria-busy={busy}>
      {busy && <span className={s.spinner} aria-hidden="true" />}
      {children}
    </button>
  );
}

export function Loading({ label }: { label: string }) {
  return (
    <div className={s.loading} role="status">
      <span className={s.spinner} aria-hidden="true" />
      {label}
    </div>
  );
}
