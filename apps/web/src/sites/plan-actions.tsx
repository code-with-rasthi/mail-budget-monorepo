"use client";
import { useEffect, useRef, useState } from "react";
import type { accountLabels } from "@/components/editor/my-account-model";
import styles from "@/components/editor/my-account.module.css";
import { cancelPlan, cardPage, saveCard } from "@/lib/reader-plan";
import { cancelTerms, type ReaderPlan } from "./reader-account";

type Busy = "card" | "saving" | "cancel" | null;

/** "Update card" and "Cancel plan" for the signed-in reader. The page shows only what the server says. */
export function PlanActions({ plan, labels, publicationName }: {
  plan: ReaderPlan;
  labels: Pick<typeof accountLabels, "updateCard" | "cancel">;
  publicationName?: string;
}) {
  const [busy, setBusy] = useState<Busy>(null);
  const [confirming, setConfirming] = useState(false);
  const [cardSaved, setCardSaved] = useState(false);
  const [problem, setProblem] = useState("");
  const question = useRef<HTMLParagraphElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);

  async function change(kind: Busy, action: () => Promise<string>) {
    setBusy(kind);
    setProblem("");
    try {
      window.location.assign(await action());
    } catch (error) {
      setProblem((error as Error).message);
      setBusy(null);
    }
  }

  useEffect(() => {
    // Stripe's page leads back here with ?card=updated. It stays in the address until the card is
    // saved, so refreshing the page tries again.
    const card = new URLSearchParams(window.location.search).get("card");
    if (card === "saved") {
      window.history.replaceState(null, "", window.location.pathname);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the address is only known in the browser
      setCardSaved(true);
    }
    if (card === "updated") void change("saving", async () => {
      await saveCard(plan.id).catch(() => {
        throw new Error("We couldn’t confirm your new card yet. Refresh the page to try again.");
      });
      return "/my-account?card=saved";
    });
    // The browser's Back button can bring this page back as it was, still "opening".
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) setBusy(null);
    };
    window.addEventListener("pageshow", restore);
    return () => window.removeEventListener("pageshow", restore);
  }, [plan.id]);

  useEffect(() => {
    if (confirming) question.current?.focus();
  }, [confirming]);

  if (!plan.canManage)
    return <p className={styles.planNote}>
      You can’t change this plan here right now. Please contact {publicationName || "the publication"}.
    </p>;

  const notice = busy === "saving"
    ? "Saving your new card…"
    : cardSaved && plan.paymentFailed
      ? "Your new card is saved, but the payment didn’t go through. Try another card."
      : cardSaved
        ? "Your new card is saved."
        : plan.paymentFailed
          ? `Your last payment didn’t go through. ${plan.status === "UNPAID" ? "Paid posts are locked until it does. " : ""}Update your card and we’ll try again right away.`
          : "";

  return <>
    <p role="status" className={notice ? styles.planNote : undefined}>{notice}</p>
    {confirming
      ? <div role="group" aria-labelledby="cancel-plan-question" className={styles.confirm}>
          <p ref={question} tabIndex={-1} id="cancel-plan-question"><strong>Cancel your plan?</strong></p>
          <p>{cancelTerms(plan)}</p>
          <div className={styles.planActions}>
            <button type="button" disabled={busy !== null} aria-busy={busy === "cancel"} onClick={() => void change("cancel", async () => {
              await cancelPlan(plan.id);
              return window.location.pathname;
            })}>{busy === "cancel" ? "Cancelling…" : "Yes, cancel plan"}</button>
            <button type="button" disabled={busy !== null} className={styles.action} onClick={() => {
              setConfirming(false);
              setProblem("");
              window.setTimeout(() => cancelButton.current?.focus());
            }}>Keep plan</button>
          </div>
        </div>
      : <div className={styles.planActions}>
          <button type="button" disabled={busy !== null} aria-busy={busy === "card"} className={styles.action}
            onClick={() => void change("card", () => cardPage(plan.id))}>
            {busy === "card" ? "Opening Stripe…" : labels.updateCard}
          </button>
          {!plan.cancelsAt && <button ref={cancelButton} type="button" disabled={busy !== null} className={styles.action}
            onClick={() => setConfirming(true)}>{labels.cancel}</button>}
        </div>}
    {problem && <p role="alert">{problem}</p>}
  </>;
}
