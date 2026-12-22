"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { rememberSelectedPublication } from "@/dashboard/selected-publication";
import { api, type ApiError, type Me } from "@/lib/api";
import { AuthHeading, FormAlert, Loading, SubmitButton } from "./shell";
import s from "./auth.module.css";

export function AcceptTeamInvitation({ token }: { token: string }) {
  const [session, setSession] = useState<"loading" | "signed-in" | "signed-out" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [verified, setVerified] = useState(false);
  const [verificationToken, setVerificationToken] = useState("");
  const [emailSent, setEmailSent] = useState(false);
  const next = "/invitations/" + encodeURIComponent(token);

  useEffect(() => {
    let active = true;
    api<Me>("/auth/me")
      .then((me) => {
        if (!active) return;
        setVerified(me.emailVerified);
        setSession("signed-in");
      })
      .catch((problem: ApiError) => {
        if (!active) return;
        setSession(problem.status === 401 ? "signed-out" : "error");
        setError(problem.status === 401 ? "" : problem.message);
      });
    return () => { active = false; };
  }, [attempt]);

  useEffect(() => {
    function readVerificationLink() {
      const value = new URLSearchParams(window.location.hash.slice(1)).get("verify");
      if (!value) return;
      setVerificationToken(value);
      setError("");
      window.history.replaceState(window.history.state, "", next);
    }
    readVerificationLink();
    window.addEventListener("hashchange", readVerificationLink);
    return () => window.removeEventListener("hashchange", readVerificationLink);
  }, [next]);

  async function accept() {
    setBusy(true);
    setError("");
    try {
      const { publicationId } = await api<{ publicationId: string }>("/invitations/accept", {
        method: "POST",
        body: { token, ...(verificationToken ? { verificationToken } : {}) },
      });
      rememberSelectedPublication(publicationId);
      window.location.replace("/dashboard/settings?tab=team&publication=" + encodeURIComponent(publicationId));
    } catch (problem) {
      const issue = problem as ApiError;
      setError(issue.message);
      if (issue.code === "invitation_email_verification_required" || issue.code === "invitation_verification_invalid") {
        setVerified(false);
        setVerificationToken("");
      }
      setBusy(false);
    }
  }

  async function sendVerification() {
    setBusy(true);
    setError("");
    try {
      const { alreadyVerified } = await api<{ alreadyVerified: boolean }>("/invitations/verification", {
        method: "POST",
        body: { token },
      });
      setVerified(alreadyVerified);
      setEmailSent(!alreadyVerified);
    } catch (problem) {
      setError((problem as ApiError).message);
    } finally {
      setBusy(false);
    }
  }

  async function switchAccount() {
    setBusy(true);
    setError("");
    try {
      await api("/auth/logout", { method: "POST" });
      setVerified(false);
      setVerificationToken("");
      setEmailSent(false);
      setSession("signed-out");
    } catch (problem) {
      setError((problem as ApiError).message);
    } finally {
      setBusy(false);
    }
  }

  if (session === "loading") return <Loading label="Checking your session…" />;
  const canAccept = verified || !!verificationToken;

  return (
    <>
      <AuthHeading title="Join a publication">Use the email address the invitation was created for.</AuthHeading>
      {error && <FormAlert>{error}</FormAlert>}
      {session === "signed-out" ? (
        <div className={s.invitationActions}>
          <Link className={s.primaryButton} href={"/login?next=" + encodeURIComponent(next)}>
            Sign in
          </Link>
          <Link className={s.secondaryButton} href={"/signup?next=" + encodeURIComponent(next)}>
            Create an account
          </Link>
        </div>
      ) : session === "error" ? (
        <form onSubmit={(event) => {
          event.preventDefault();
          setSession("loading");
          setError("");
          setAttempt((value) => value + 1);
        }}>
          <SubmitButton busy={false}>Try again</SubmitButton>
        </form>
      ) : (
        <div className={s.authOptions}>
          {emailSent && !canAccept && (
            <p role="status">Check your inbox and open the verification link in this browser.</p>
          )}
          <form onSubmit={(event) => {
            event.preventDefault();
            if (!busy) void (canAccept ? accept() : sendVerification());
          }}>
            <SubmitButton busy={busy}>
              {verified ? "Accept invitation" : verificationToken ? "Verify email and join" : emailSent ? "Send another verification email" : "Send verification email"}
            </SubmitButton>
          </form>
          <button type="button" className={s.signInOption} disabled={busy} onClick={switchAccount}>Use a different account</button>
        </div>
      )}
    </>
  );
}
