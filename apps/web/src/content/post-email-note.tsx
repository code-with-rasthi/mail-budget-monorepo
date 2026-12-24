"use client";
import { useEffect, useState } from "react";
import { describeEmailSend, listEmailSends, type EmailSend } from "@/lib/email-sending";

const POLL_MS = 5_000;

/** Under "Where this post goes": what publishing will email, or how the email went. */
export function PostEmailNote({
  publicationId,
  postId,
  published,
  canReadResults,
}: {
  publicationId: string;
  postId: string;
  published: boolean;
  /** Contributors don't see how emails went. */
  canReadResults: boolean;
}) {
  const [send, setSend] = useState<EmailSend | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    // Nothing is sent before the first publish, so there is nothing to look up.
    if (!published || !canReadResults) return;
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
  }, [publicationId, postId, published, canReadResults]);

  if (!published) return <small>{describeEmailSend(null, false)}</small>;
  if (!canReadResults) return null;
  // Never claim "not emailed" just because the status couldn't be read.
  if (failed && !send) return <small>Couldn’t check this post’s email status.</small>;
  return (
    <small>
      {describeEmailSend(send, true)}
      {send?.status === "FAILED" && send.lastError ? " " + send.lastError : ""}
      {send?.status === "SENT" ? "." : ""}
      {send ? " Publishing changes updates the website only." : ""}
    </small>
  );
}
