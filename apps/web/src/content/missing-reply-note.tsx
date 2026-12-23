"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { getEmailSettings } from "@/dashboard/email-settings-api";
import { emailSettingsHref } from "@/lib/editor-routes";
import { mayLoseReplies, missingReplyAction } from "@/lib/reply-address";

/** Before a post is first emailed: a reminder that replies have nowhere to go. Never blocks publishing. */
export function MissingReplyNote({
  publicationId,
  sendEmail,
  everPublished,
  canEditSettings,
}: {
  publicationId: string;
  sendEmail?: boolean;
  everPublished: boolean;
  canEditSettings: boolean;
}) {
  // Undefined until it is known: a failed check says nothing.
  const [replyToEmail, setReplyToEmail] = useState<string | null>();

  useEffect(() => {
    if (everPublished) return;
    let active = true;
    const read = () =>
      getEmailSettings(publicationId)
        .then((settings) => active && setReplyToEmail(settings.replyToEmail))
        .catch(() => {});
    void read();
    // The settings open in another tab; notice the change on the way back.
    window.addEventListener("focus", read);
    return () => {
      active = false;
      window.removeEventListener("focus", read);
    };
  }, [publicationId, everPublished]);

  if (replyToEmail === undefined || !mayLoseReplies({ sendEmail, everPublished }, replyToEmail)) return null;
  return (
    <small role="status">
      Replies to this email may be lost. {missingReplyAction(canEditSettings)}{" "}
      <Link href={emailSettingsHref(publicationId)} target="_blank">
        Email settings<span className="sr-only"> (opens in a new tab)</span>
      </Link>
    </small>
  );
}
