"use client";
import { useEffect, useState } from "react";
import { can } from "@/dashboard/access";
import { useDashboard } from "@/dashboard/store";
import {
  describeEmailSend,
  listEmailSends,
  retryEmailSend,
  sendTestEmail,
  type EmailSend,
} from "@/lib/email-sending";
import s from "./dashboard.module.css";

const POLL_MS = 5_000;

/** Whether a post was emailed, how it went, and a test email to check it first. */
export function PostEmailStatus({
  publicationId,
  postId,
  emailed,
}: {
  publicationId: string;
  postId: string;
  /** An email exists: planned, going out or done. */
  emailed: boolean;
}) {
  const { notify, publication } = useDashboard();
  const [send, setSend] = useState<EmailSend | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const canPublish = can(publication, "posts.publish");
  const canReadResults = can(publication, "analytics.read");
  const settled = send && send.state !== "failed" && send.state !== "scheduled";

  useEffect(() => {
    if (!canReadResults) return;
    let active = true;
    const read = () =>
      listEmailSends(publicationId, postId)
        .then(({ sends }) => active && setSend(sends[0] ?? null))
        .catch(() => {}); // keep what is known: never claim "not emailed" on a failed check
    void read();
    // Follow the email while it goes out.
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void read();
    }, POLL_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [publicationId, postId, emailed, canReadResults]);

  async function test() {
    setBusy(true);
    setError("");
    try {
      const sent = await sendTestEmail(publicationId, postId);
      notify("Test email sent to " + sent.to + ".");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t send the test email.");
    } finally {
      setBusy(false);
    }
  }

  async function retry() {
    if (!send) return;
    setBusy(true);
    setError("");
    try {
      setSend(await retryEmailSend(publicationId, send.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t send it again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={s.info}>
      {canReadResults ? (
        <p>{describeEmailSend(send, canPublish)}</p>
      ) : (
        !emailed && <p>{describeEmailSend(null, canPublish)}</p>
      )}
      {send?.state === "failed" && send.lastError && <p>{send.lastError}</p>}
      {error && (
        <p className={s.error} role="alert">
          {error}
        </p>
      )}
      <p>
        {!settled && (
          <button
            type="button"
            className={s.linkButton}
            disabled={busy}
            onClick={() => void test()}
          >
            {busy ? "Sending…" : "Send me a test email"}
          </button>
        )}
        {send?.state === "failed" && !send.canStartOver && canPublish && (
          <>
            {" · "}
            <button
              type="button"
              className={s.linkButton}
              disabled={busy}
              onClick={() => void retry()}
            >
              Send to the rest
            </button>
          </>
        )}
      </p>
    </div>
  );
}
