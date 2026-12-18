"use client";

import { useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import { API_URL } from "@/lib/api";
import styles from "./unsubscribe.module.css";

export function UnsubscribeForm() {
  const token = useSearchParams().get("token") ?? "";
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  const validLink = token.length <= 512 && /^[\w-]+\.[\w-]+\.[\w-]+$/.test(token);

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !validLink) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(API_URL + "/v1/public/unsubscribe", {
        method: "POST",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      if (response.ok) setDone(true);
      else if (response.status === 400 || response.status === 404)
        setError("This unsubscribe link is invalid.");
      else
        setError("We couldn’t unsubscribe you right now. Please try again.");
    } catch {
      setError("We couldn’t reach the server. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  if (done) return (
    <div role="status">
      <h1>You’re unsubscribed</h1>
      <p>You won’t receive any more emails from this publication.</p>
    </div>
  );

  if (!validLink) return (
    <>
      <h1>Unsubscribe</h1>
      <p>This unsubscribe link is invalid.</p>
    </>
  );

  return (
    <form onSubmit={confirm}>
      <h1>Unsubscribe</h1>
      <p>Confirm that you want to stop receiving emails from this publication.</p>
      <button type="submit" disabled={busy}>{busy ? "Unsubscribing…" : "Confirm unsubscribe"}</button>
      {error && <p role="alert" className={styles.error}>{error}</p>}
    </form>
  );
}
