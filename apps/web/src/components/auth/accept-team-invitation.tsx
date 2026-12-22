"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { rememberSelectedPublication } from "@/dashboard/selected-publication";
import { api, type ApiError } from "@/lib/api";
import { AuthHeading, FormAlert, Loading, SubmitButton } from "./shell";
import s from "./auth.module.css";

export function AcceptTeamInvitation({ token }: { token: string }) {
  const [session, setSession] = useState<"loading" | "signed-in" | "signed-out" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const next = "/invitations/" + encodeURIComponent(token);

  useEffect(() => {
    let active = true;
    api("/auth/me")
      .then(() => { if (active) setSession("signed-in"); })
      .catch((problem: ApiError) => {
        if (!active) return;
        setSession(problem.status === 401 ? "signed-out" : "error");
        setError(problem.status === 401 ? "" : problem.message);
      });
    return () => { active = false; };
  }, [attempt]);

  async function accept() {
    setBusy(true);
    setError("");
    try {
      const { publicationId } = await api<{ publicationId: string }>("/invitations/accept", {
        method: "POST",
        body: { token },
      });
      rememberSelectedPublication(publicationId);
      window.location.replace("/dashboard/settings?tab=team&publication=" + encodeURIComponent(publicationId));
    } catch (problem) {
      setError((problem as ApiError).message);
      setBusy(false);
    }
  }

  if (session === "loading") return <Loading label="Checking your session…" />;

  return (
    <>
      <AuthHeading title="Join a publication">Use the email address the invitation was created for.</AuthHeading>
      {error && <FormAlert>{error}</FormAlert>}
      {session === "signed-out" ? (
        <div className={s.authOptions}>
          <p><Link href={"/login?next=" + encodeURIComponent(next)}>Sign in</Link></p>
          <p><Link href={"/signup?next=" + encodeURIComponent(next)}>Create an account</Link></p>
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
        <form onSubmit={(event) => { event.preventDefault(); if (!busy) void accept(); }}>
          <SubmitButton busy={busy}>Accept invitation</SubmitButton>
        </form>
      )}
    </>
  );
}
