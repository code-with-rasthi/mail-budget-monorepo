import type { EmailAudience } from "../content/email-delivery";
import { api } from "./api";
import type { EmailSend } from "./email-status";

export { describeEmailSend, type EmailSend } from "./email-status";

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

const sendsUrl = (publicationId: string) => "/publications/" + publicationId + "/email-sends";
const sendUrl = (publicationId: string, sendId: string) => sendsUrl(publicationId) + "/" + sendId;

/** Emails of a publication or of one post, newest first. Stopped ones are left out. */
export const listEmailSends = (publicationId: string, postId?: string) =>
  api<{ sends: EmailSend[] }>(sendsUrl(publicationId) + (postId ? "?postId=" + postId : ""));

export const getEmailSend = (publicationId: string, sendId: string) =>
  api<EmailSend>(sendUrl(publicationId, sendId));

/** How many people each audience has right now. */
export const getAudienceCounts = (publicationId: string) =>
  api<Record<EmailAudience, number>>(sendsUrl(publicationId) + "/audiences");

/** Stops an email that hasn't started going out. */
export const cancelEmailSend = (publicationId: string, sendId: string) =>
  api<EmailSend>(sendUrl(publicationId, sendId) + "/cancel", { method: "POST" });

export const rescheduleEmailSend = (
  publicationId: string,
  sendId: string,
  timing: { scheduledAt: string; timeZone: string },
) =>
  api<EmailSend>(sendUrl(publicationId, sendId) + "/reschedule", { method: "POST", body: timing });

export const retryEmailSend = (publicationId: string, sendId: string) =>
  api<EmailSend>(sendUrl(publicationId, sendId) + "/retry", { method: "POST" });

/** Emails a post's saved draft to a few people as a test. */
export const sendTestEmails = (publicationId: string, postId: string, to: string[]) =>
  api<{ to: string[]; from: string }>(
    "/publications/" + publicationId + "/posts/" + postId + "/test-emails",
    { method: "POST", body: { to } },
  );

/** Emails the test to the signed-in person only. */
export const sendTestEmail = (publicationId: string, postId: string) =>
  api<{ to: string; from: string }>(
    "/publications/" + publicationId + "/posts/" + postId + "/test-email",
    { method: "POST" },
  );
