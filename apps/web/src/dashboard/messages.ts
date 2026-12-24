/** Messages from the forms on a publication's website, and who is emailed about them. */

export interface FormSummary {
  id: string;
  name: string;
  /** On the published website now. */
  isLive: boolean;
  acceptingSubmissions: boolean;
  page: { id: string; path: string; title: string } | null;
  submissionCount: number;
  subscriberOnboarding: boolean;
}

export interface MessageField {
  id: string;
  label: string;
  type: string;
  choices?: { id: string; label: string }[];
}

export interface Message {
  id: string;
  createdAt: string;
  data: Record<string, unknown>;
  fields: MessageField[];
}

export type ReceiverStatus = "ACTIVE" | "PENDING" | "STOPPED" | "BOUNCED" | "COMPLAINED";

export interface Receiver {
  id: string;
  email: string;
  status: ReceiverStatus;
  owner: boolean;
  teamMember: boolean;
}

export interface ReceiverList {
  enabled: boolean;
  max: number;
  items: Receiver[];
}

/** The forms worth showing: on the website now, or holding messages from before. */
export const messageForms = (forms: FormSummary[]) =>
  forms.filter((form) => !form.subscriberOnboarding && (form.isLive || form.submissionCount > 0));

export const formLabel = ({ name, page }: Pick<FormSummary, "name" | "page">) =>
  page ? `${page.title}: ${name}` : name;

/** What to say when there is no form to show, or null when there is one. */
export function emptyReason(forms: FormSummary[], websitePublished: boolean) {
  if (messageForms(forms).length) return null;
  return websitePublished ? ("no-form" as const) : ("not-published" as const);
}

/** The form a link asks for, else the first one. */
export const pickForm = (forms: FormSummary[], wanted: string | null) =>
  messageForms(forms).find(({ id }) => id === wanted) ?? messageForms(forms)[0];

/** An answer as people read it. Empty if the visitor left it out. */
export function answerText(field: MessageField, value: unknown): string {
  if (field.type === "checkbox") return value === true ? "Yes" : "No";
  if (field.type === "multi-select") {
    const chosen = Array.isArray(value) ? value : [];
    return (field.choices ?? [])
      .filter(({ id }) => chosen.includes(id))
      .map(({ label }) => label)
      .join(", ");
  }
  return typeof value === "string" ? value : "";
}

const answered = (message: Message, matches: (field: MessageField) => boolean) =>
  message.fields
    .filter(matches)
    .map((field) => answerText(field, message.data[field.id]))
    .filter(Boolean);

export const messageEmail = (message: Message): string | undefined =>
  answered(message, ({ type }) => type === "email")[0];

const isPersonName = ({ type, label }: MessageField) =>
  type === "text" && /\bname\b/i.test(label) && !/company|business|organi[sz]ation|brand|site/i.test(label);

/** Who wrote it: their name, else their email address. */
export const messageSender = (message: Message) =>
  answered(message, isPersonName).join(" ") || messageEmail(message) || "Visitor";

/** The start of what they wrote. */
export const messagePreview = (message: Message) =>
  (
    answered(message, ({ type }) => type === "textarea")[0] ??
    answered(message, (field) => !isPersonName(field) && !["email", "checkbox"].includes(field.type))[0] ??
    ""
  ).slice(0, 200);

/** Opens the person's own email app. Encoded, so an address can't add a recipient or a subject. */
export const replyLink = (email: string) => "mailto:" + encodeURIComponent(email).replace("%40", "@");

/** The badge colour (a status the dashboard knows) and the words for a receiver. */
export const RECEIVER_STATUS: Record<ReceiverStatus, { badge: string; label: string; help?: string }> = {
  ACTIVE: { badge: "Active", label: "Active" },
  PENDING: {
    badge: "Invited",
    label: "Waiting for confirmation",
    help: "Gets messages after pressing the button in our email.",
  },
  STOPPED: { badge: "Suspended", label: "Stopped", help: "This person chose to stop these emails." },
  BOUNCED: { badge: "Suspended", label: "Not delivered", help: "Emails to this address bounced. Check the spelling." },
  COMPLAINED: { badge: "Suspended", label: "Marked as spam", help: "We no longer email this address." },
};

export const receiverRole = ({ owner, teamMember }: Pick<Receiver, "owner" | "teamMember">) =>
  owner ? "Owner" : teamMember ? "Team member" : "";

/** What the switch and the list add up to, when nobody would get an email. */
export function receiversWarning({ enabled, items }: Pick<ReceiverList, "enabled" | "items">) {
  if (!enabled) return "Emails are off. New messages are still saved here.";
  if (!items.some(({ status }) => status === "ACTIVE"))
    return "Nobody gets an email right now. New messages are still saved here.";
  return "";
}
