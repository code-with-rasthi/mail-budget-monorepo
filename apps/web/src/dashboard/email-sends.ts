"use client";
import { useEffect, useState } from "react";
import { listEmailSends, type EmailSend } from "@/lib/email-sending";

/** The publication's latest newsletter sends (up to 50); null while loading or unavailable. */
export function useEmailSends(publicationId: string) {
  const [loaded, setLoaded] = useState<{ publicationId: string; sends: EmailSend[] } | null>(null);
  useEffect(() => {
    let active = true;
    listEmailSends(publicationId)
      .then(({ sends }) => active && setLoaded({ publicationId, sends }))
      .catch(() => {}); // the numbers stay as "—"
    return () => {
      active = false;
    };
  }, [publicationId]);
  return loaded?.publicationId === publicationId ? loaded.sends : null;
}

/** Share of delivered emails that were opened or clicked, e.g. "42%"; "—" before any delivery. */
export function emailRate(sends: EmailSend[] | null, count: "openCount" | "clickCount") {
  const delivered = sends?.reduce((sum, send) => sum + send.deliveredCount, 0) ?? 0;
  if (!sends || !delivered) return "—";
  const people = sends.reduce((sum, send) => sum + send[count], 0);
  // An open can be recorded before its delivery is, so the share is capped.
  return Math.min(100, Math.round((people / delivered) * 100)) + "%";
}
