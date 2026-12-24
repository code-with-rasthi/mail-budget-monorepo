import type { EmailAudience, EmailDeliveryStatus } from "../content/email-delivery";

/** One newsletter email, as the API returns it. */
export interface EmailSend {
  id: string;
  postId: string | null;
  subject: string;
  audience: EmailAudience;
  /** The segments it was sent with, which the open draft may no longer have. */
  includeSegments: string[];
  excludeSegments: string[];
  status: "QUEUED" | "SENDING" | "SENT" | "FAILED" | "CANCELED";
  /** What to show. An email that can still be stopped already counts as sending. */
  state: EmailDeliveryStatus["state"];
  /** Only while it waits for a time the writer chose. */
  scheduledAt: string | null;
  timeZone: string | null;
  /** How long sending can still be stopped. */
  undoMs: number;
  /** It failed before anyone was emailed, so the post can be sent again. */
  canStartOver: boolean;
  fromAddress: string | null;
  recipientCount: number;
  sentCount: number;
  failedCount: number;
  deliveredCount: number;
  openCount: number;
  clickCount: number;
  bounceCount: number;
  complaintCount: number;
  lastError: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
}

/** A post's email as the post itself carries it; null while the post was never emailed. */
export type PostEmail = {
  sendId: string;
  state: EmailDeliveryStatus["state"];
  scheduledAt: string | null;
} | null;

const count = (value: number, word: string) =>
  value.toLocaleString("en") + " " + word + (value === 1 ? "" : "s");

export const deviceTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/**
 * The time zone to suggest for scheduling: the publication's own. Every publication starts
 * on UTC, so that means nobody chose one, and this device's is the better guess.
 */
export function suggestedTimeZone(publicationZone: string | undefined, deviceZone = deviceTimeZone()) {
  try {
    const zone = publicationZone && new Intl.DateTimeFormat("en", { timeZone: publicationZone }).resolvedOptions().timeZone;
    return zone && zone !== "UTC" ? zone : deviceZone;
  } catch {
    return deviceZone;
  }
}

/** "Fri, 25 Dec 2026, 09:00 (Australia/Sydney)" */
export function sendTimeText(scheduledAt: string, timeZone?: string | null) {
  const text = new Date(scheduledAt).toLocaleString("en-GB", {
    weekday: "short", day: "numeric", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit",
    ...(timeZone ? { timeZone } : {}),
  });
  return timeZone ? `${text} (${timeZone.replaceAll("_", " ")})` : text;
}

/** What the Send window shows for an email. Counts appear once there is something to count. */
export function toDeliveryStatus(send: EmailSend, now = Date.now()): EmailDeliveryStatus {
  const started = !!send.fromAddress;
  const notSent = send.failedCount
    ? `${count(send.failedCount, "email")} couldn’t be sent.`
    : "";
  return {
    id: send.id,
    state: send.state,
    subject: send.subject,
    audience: { audience: send.audience, emailIncludeSegments: send.includeSegments, emailExcludeSegments: send.excludeSegments },
    recipientCount: send.recipientCount,
    ...(send.scheduledAt ? { scheduledAt: send.scheduledAt } : {}),
    ...(send.timeZone ? { timeZone: send.timeZone } : {}),
    ...(send.undoMs > 0 ? { canCancelUntil: new Date(now + send.undoMs).toISOString() } : {}),
    ...(started ? { deliveredCount: send.deliveredCount, bouncedCount: send.bounceCount } : {}),
    ...(send.canStartOver ? { canStartOver: true } : {}),
    ...(send.state === "failed"
      ? { message: [send.lastError, notSent].filter(Boolean).join(" ") }
      : notSent ? { message: notSent } : {}),
  };
}

/** The editor's Send button: it also says how far the post's email is. */
export function sendButtonLabel(email: PostEmail | undefined) {
  switch (email?.state) {
    case "scheduled": return "Scheduled";
    case "sending": return "Sending";
    case "sent": return "Sent";
    default: return "Send";
  }
}

/** One line on how a post's email went. `undefined`: still loading; `null`: never emailed. */
export function describeEmailSend(send: EmailSend | null | undefined, canSend = true) {
  if (send === undefined) return "Checking email…";
  if (!send)
    return canSend
      ? "Not emailed yet. Use Send to email it to your subscribers."
      : "Not emailed yet. A Member can email it after review.";
  switch (send.state) {
    case "scheduled":
      return "Email scheduled for " + sendTimeText(send.scheduledAt!, send.timeZone) + ".";
    case "sending":
      return send.fromAddress
        ? "Emailing subscribers: " + send.sentCount + " of " + send.recipientCount + " sent so far."
        : "The email starts going out in a few seconds.";
    case "sent":
      return [
        "Emailed to " + count(send.sentCount, "subscriber"),
        send.deliveredCount + " delivered",
        send.openCount + " opened",
        send.clickCount + " clicked",
        ...(send.bounceCount ? [count(send.bounceCount, "bounce")] : []),
        ...(send.failedCount ? [send.failedCount + " not sent"] : []),
      ].join(" · ") + ".";
    case "failed":
      return send.canStartOver
        ? "The email couldn’t be sent, and nobody was emailed."
        : "Email stopped after " + count(send.sentCount, "subscriber") + ".";
    default:
      return "Email stopped before it went out.";
  }
}
