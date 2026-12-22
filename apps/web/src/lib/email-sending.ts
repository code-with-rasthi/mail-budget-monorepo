import { api } from "./api";

/** A DNS record for sending email from the writer's own domain. */
export interface SendingRecord {
  type: "CNAME" | "MX" | "TXT";
  name: string;
  value: string;
  priority?: number;
  /** dkim: required. bounce and dmarc: recommended. */
  purpose: "dkim" | "bounce" | "dmarc";
  status: "pending" | "verified" | "failed" | "unchecked";
}

export interface SendingDomain {
  id: string;
  hostname: string;
  /** The address newsletters come from once the domain is verified. */
  address: string | null;
  status: "PENDING" | "VERIFIED" | "FAILED";
  dnsRecords: SendingRecord[];
  lastError: string | null;
  verifiedAt: string | null;
  lastCheckedAt: string | null;
  createdAt: string;
}

export interface Sender {
  name: string;
  address: string;
  replyTo: string | null;
  /** From the publication's own verified domain. */
  own: boolean;
}

export interface SendingDomains {
  available: boolean;
  /** Development without SES: verification is simulated. */
  simulated: boolean;
  /** <slug>@news.<platform domain>, used until a domain is verified. */
  platformAddress: string;
  /** Who newsletters are From right now. */
  sender: Sender;
  domain: SendingDomain | null;
}

export interface EmailSend {
  id: string;
  postId: string | null;
  subject: string;
  status: "QUEUED" | "SENDING" | "SENT" | "FAILED" | "CANCELED";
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

const base = (publicationId: string) => "/publications/" + publicationId + "/sending-domains";

export const listSendingDomains = (publicationId: string) =>
  api<SendingDomains>(base(publicationId));

export const addSendingDomain = (publicationId: string, address: string) =>
  api<SendingDomain>(base(publicationId), { method: "POST", body: { address } });

export const setSendingAddress = (publicationId: string, domainId: string, address: string) =>
  api<SendingDomain>(base(publicationId) + "/" + domainId, { method: "PATCH", body: { address } });

export const checkSendingDomain = (publicationId: string, domainId: string) =>
  api<SendingDomain>(base(publicationId) + "/" + domainId + "/check", { method: "POST" });

export const removeSendingDomain = (publicationId: string, domainId: string) =>
  api<void>(base(publicationId) + "/" + domainId, { method: "DELETE" });

export const listEmailSends = (publicationId: string, postId?: string) =>
  api<{ sends: EmailSend[] }>(
    "/publications/" + publicationId + "/email-sends" + (postId ? "?postId=" + postId : ""),
  );

export const retryEmailSend = (publicationId: string, sendId: string) =>
  api<EmailSend>("/publications/" + publicationId + "/email-sends/" + sendId + "/retry", {
    method: "POST",
  });

export const sendTestEmail = (publicationId: string, postId: string) =>
  api<{ to: string; from: string }>(
    "/publications/" + publicationId + "/posts/" + postId + "/test-email",
    { method: "POST" },
  );

/** One line on how a post's email went. `undefined`: still loading; `null`: never emailed. */
export function describeEmailSend(send: EmailSend | null | undefined, published: boolean) {
  if (send === undefined) return "Checking email…";
  if (!send)
    return published
      ? "This post was published without emailing subscribers."
      : "Publishing emails this post to your active subscribers.";
  const n = (count: number, word: string) => count + " " + word + (count === 1 ? "" : "s");
  switch (send.status) {
    case "QUEUED":
      return "Email queued. It starts going out in a few seconds.";
    case "SENDING":
      return (
        "Emailing subscribers: " +
        send.sentCount +
        (send.recipientCount ? " of " + send.recipientCount : "") +
        " sent so far."
      );
    case "SENT":
      return [
        "Emailed to " + n(send.sentCount, "subscriber"),
        send.deliveredCount + " delivered",
        send.openCount + " opened",
        send.clickCount + " clicked",
        ...(send.bounceCount ? [n(send.bounceCount, "bounce")] : []),
        ...(send.failedCount ? [send.failedCount + " not sent"] : []),
      ].join(" · ");
    case "FAILED":
      return "Email stopped after " + n(send.sentCount, "subscriber") + ".";
    default:
      return "Email canceled.";
  }
}
