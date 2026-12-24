import type { EmailDetails, NewsletterData } from "./model";

export const EMAIL_SUBJECT_LIMIT = 200;
export const EMAIL_PREHEADER_LIMIT = 1000;
export const TEMPLATE_PREHEADER_LIMIT = 300;

export type EmailEnvelope = { subject: string; preheader: string };

export function postEmailFields({ title, excerpt, emailTemplate }: {
  title: string;
  excerpt: string;
  emailTemplate?: NewsletterData | null;
}) {
  const props = emailTemplate?.root.props;
  const subject = typeof props?.subjectOverride === "string" ? props.subjectOverride.replace(/[\r\n]+/g, " ").trim() : "";
  const preheader = typeof props?.preheaderOverride === "string" ? props.preheaderOverride.trim() : excerpt;
  return { emailSubject: subject || title, emailPreheader: preheader };
}

/** Post overrides are issue-specific. Reusable designs keep their own sample fields. */
export function withoutPostEnvelope(data: NewsletterData): NewsletterData {
  const root = data.root.props;
  if (!root || (root.subjectOverride === undefined && root.preheaderOverride === undefined)) return data;
  const props: EmailDetails = { ...root };
  delete props.subjectOverride;
  delete props.preheaderOverride;
  return { ...data, root: { ...data.root, props } };
}
