"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import { api, ApiError, homeFor, isInvitationPath, type Me } from "@/lib/api";
import { safeNext } from "@/lib/local-path";
import { keepsLoginForm } from "@/lib/sign-in-again";
import {
  AuthHeading,
  FormAlert,
  GoogleButton,
  Loading,
  PasswordField,
  SubmitButton,
  TextField,
} from "./shell";
import s from "./auth.module.css";

// Reasons the API puts in /login?error= after a failed Google sign-in.
const OAUTH_ERRORS: Record<string, string> = {
  access_denied: "Google sign-in was cancelled. You can try again or use your email.",
  invalid_state: "That sign-in took too long or was started in another browser. Please try again.",
  missing_code: "Google didn’t finish signing you in. Please try again.",
  email_not_verified: "Your Google email address isn’t verified yet. Verify it with Google first.",
  oauth_failed: "We couldn’t sign you in with Google. Please try again.",
};

/** Sends people who are already signed in straight on, instead of showing the form, unless `stay` is set. */
function useSignedInRedirect(next: string, stay = false) {
  const router = useRouter();
  const [checking, setChecking] = useState(true);
  useEffect(() => {
    if (stay) return;
    let active = true;
    api<Me>("/auth/me")
      .then((me) => active && router.replace(homeFor(me, next)))
      .catch(() => active && setChecking(false));
    return () => {
      active = false;
    };
  }, [router, next, stay]);
  return checking && !stay;
}

function EmailAuthForm({
  label,
  busy,
  onToggle,
  onSubmit,
  children,
}: {
  label: string;
  busy: boolean;
  onToggle: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  children: ReactNode;
}) {
  const formId = useId();
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        className={s.signInOption}
        aria-expanded={open}
        aria-controls={formId}
        onClick={() => {
          onToggle();
          setOpen((expanded) => !expanded);
        }}
        disabled={busy}
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          aria-hidden="true"
        >
          <rect x="3" y="5" width="18" height="14" rx="2" />
          <path d="m4 7 8 6 8-6" />
        </svg>
        {label}
      </button>
      <div id={formId} hidden={!open}>
        {open && (
          <form className={s.form} onSubmit={onSubmit}>
            {children}
          </form>
        )}
      </div>
    </>
  );
}

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get("next"));
  const again = params.get("again") === "1";
  const checking = useSignedInRedirect(next, keepsLoginForm(params));
  const oauthError = OAUTH_ERRORS[params.get("error") ?? ""];
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      const me = await api<Me>("/auth/login", {
        method: "POST",
        body: { email: data.get("email"), password: data.get("password") },
      });
      router.replace(homeFor(me, next));
    } catch (err) {
      setError(err as ApiError);
      setBusy(false);
    }
  }

  if (checking) return <Loading label="Checking your session…" />;
  return (
    <>
      {again ? (
        <AuthHeading title="Sign in again">
          We need to check it’s you. Use the same account, then go back to your other tab and try again.
        </AuthHeading>
      ) : <AuthHeading title="Welcome to Publinn!">Publish. Grow. Connect.</AuthHeading>}
      <div className={s.authOptions}>
        {oauthError && !error && <FormAlert>{oauthError}</FormAlert>}
        <GoogleButton
          label="Sign in with Google"
          redirectTo={isInvitationPath(next) ? next : "/onboarding?next=" + encodeURIComponent(next)}
        />
        <EmailAuthForm
          label="Sign in with Email"
          busy={busy}
          onToggle={() => setError(null)}
          onSubmit={submit}
        >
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
          <PasswordField
            label="Password"
            name="password"
            autoComplete="current-password"
            required
            maxLength={128}
            error={error?.field("password")}
          />
          <Link className={s.forgotLink} href="/forgot-password">
            Forgot password?
          </Link>
          <SubmitButton busy={busy}>{busy ? "Logging in…" : "Log in"}</SubmitButton>
        </EmailAuthForm>
      </div>
      {!again && (
        <p className={s.switch}>
          New to Publinn?{" "}
          <Link href={"/signup" + (params.get("next") ? "?next=" + encodeURIComponent(next) : "")}>
            Create an account
          </Link>
        </p>
      )}
    </>
  );
}

export function SignupForm() {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get("next"));
  const checking = useSignedInRedirect(next);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const name = String(data.get("name") ?? "").trim();
    setBusy(true);
    setError(null);
    try {
      await api<Me>("/auth/signup", {
        method: "POST",
        body: {
          email: data.get("email"),
          password: data.get("password"),
          ...(name ? { name } : {}),
        },
      });
      router.replace(isInvitationPath(next) ? next : "/onboarding?next=" + encodeURIComponent(next));
    } catch (err) {
      setError(err as ApiError);
      setBusy(false);
    }
  }

  if (checking) return <Loading label="Checking your session…" />;
  return (
    <>
      <AuthHeading title="Create your account">
        Start your publication in a few minutes. No card needed.
      </AuthHeading>
      <div className={s.authOptions}>
        <GoogleButton
          label="Sign up with Google"
          redirectTo={isInvitationPath(next) ? next : "/onboarding?next=" + encodeURIComponent(next)}
        />
        <EmailAuthForm
          label="Sign up with Email"
          busy={busy}
          onToggle={() => setError(null)}
          onSubmit={submit}
        >
          {error && !error.fieldErrors.length && (
            <FormAlert>
              {error.message}
              {error.status === 409 && (
                <>
                  {" "}
                  <Link href="/login">Go to log in</Link>
                </>
              )}
            </FormAlert>
          )}
          <TextField
            label="Your name"
            name="name"
            autoComplete="name"
            maxLength={100}
            placeholder="Alex Morgan"
            error={error?.field("name")}
            autoFocus
          />
          <TextField
            label="Email"
            name="email"
            type="email"
            autoComplete="email"
            required
            maxLength={254}
            placeholder="you@example.com"
            error={error?.field("email")}
          />
          <PasswordField
            label="Password"
            name="password"
            autoComplete="new-password"
            required
            minLength={8}
            maxLength={128}
            hint="At least 8 characters."
            error={error?.field("password")}
          />
          <SubmitButton busy={busy}>{busy ? "Creating account…" : "Create account"}</SubmitButton>
        </EmailAuthForm>
      </div>
      <p className={s.switch}>
        Already have an account?{" "}
        <Link href={"/login" + (params.get("next") ? "?next=" + encodeURIComponent(next) : "")}>
          Log in
        </Link>
      </p>
    </>
  );
}
