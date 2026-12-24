"use client";
import { useEffect, useState } from "react";
import { describeEmailSend, listEmailSends, type EmailSend } from "@/lib/email-sending";

const POLL_MS = 5_000;

/** Under "Where this post goes": whether the post was emailed, and how that went. */
export function PostEmailNote({
  publicationId,
  postId,
  emailed,
  canSend,
  canReadResults,
}: {
  publicationId: string;
  postId: string;
  /** An email exists: planned, going out or done. */
  emailed: boolean;
  canSend: boolean;
  /** Contributors don't see how emails went. */
  canReadResults: boolean;
}) {
  const [send, setSend] = useState<EmailSend | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    // Nothing to look up before the post was sent.
    if (!emailed || !canReadResults) return;
    let active = true;
    const read = () =>
      listEmailSends(publicationId, postId)
        .then(({ sends }) => {
          if (!active) return;
          setSend(sends[0] ?? null);
          setFailed(false);
        })
        .catch(() => active && setFailed(true));
    void read();
    // Follow the email while it goes out, and the delivered and opened counts after that.
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void read();
    }, POLL_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [publicationId, postId, emailed, canReadResults]);

  if (!emailed) return <small>{describeEmailSend(null, canSend)}</small>;
  if (!canReadResults) return null;
  // Never claim "not emailed" just because the status couldn't be read.
  if (failed && !send) return <small>Couldn’t check this post’s email status.</small>;
  return (
    <small>
      {describeEmailSend(send)}
      {send?.state === "failed" && send.lastError ? " " + send.lastError : ""}
      {send && send.state !== "failed" ? " Edits you make now aren’t in it." : ""}
    </small>
  );
}
