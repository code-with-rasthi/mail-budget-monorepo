import type { ArticleDocument, NewsletterDesign } from "./model";
import { newsletterColumnSlots } from "./columns.ts";
import { renderNewsletter } from "../puck/newsletter/render.ts";
import { hasUnsubscribe } from "../puck/newsletter/widgets.ts";
import type { EmailFooterPublication } from "../puck/newsletter/footer";
import { visibleEmailBlocks, type EmailMasthead } from "../puck/newsletter/masthead.ts";
import { audienceBlocker, type CampaignAudience, type CampaignAudienceStatus, type CampaignTier } from "../dashboard/campaign-audience-model.ts";

export type EmailAudience = CampaignTier;

export const POST_DESTINATIONS = {
  web: "Web only",
  email: "Email only",
  both: "Web and Email",
} as const;

export type PostDestination = keyof typeof POST_DESTINATIONS;

/** Posts go to both places unless a channel is switched off. */
export function postDestination({ publishOnWeb, sendEmail }: Pick<ArticleDocument, "publishOnWeb" | "sendEmail">): PostDestination {
  return sendEmail === false ? "web" : publishOnWeb === false ? "email" : "both";
}

export function destinationChannels(destination: PostDestination) {
  return { publishOnWeb: destination !== "email", sendEmail: destination !== "web" };
}

export function sendBlocker(draft: { saveError?: string; saving?: boolean }, audience?: CampaignAudienceStatus): ReturnType<typeof audienceBlocker> {
  if (draft.saveError) return { message: "Your latest changes aren’t saved, so this email can’t go out." };
  if (draft.saving) return { message: "Saving your latest changes…", pending: true };
  return audience && audienceBlocker(audience);
}

export type EmailDispatch = { audience: EmailAudience; warningsAccepted: boolean } & (
  { when: "now" } | { when: "later"; scheduledAt: string; timeZone: string }
);

export type EmailDeliveryStatus = {
  id: string;
  state: "scheduled" | "sending" | "sent" | "failed" | "cancelled";
  scheduledAt?: string;
  timeZone?: string;
  canCancelUntil?: string;
  recipientCount?: number;
  deliveredCount?: number;
  bouncedCount?: number;
  message?: string;
  /** What was sent, which the open draft may no longer match. */
  subject?: string;
  audience?: CampaignAudience;
  /** It failed before anyone was emailed, so the post can be sent again from the start. */
  canStartOver?: boolean;
};

/** The operations behind the Send window. */
export type EmailDeliveryActions = {
  sendTest: (recipients: string[]) => Promise<void>;
  send: (request: EmailDispatch) => Promise<EmailDeliveryStatus>;
  getStatus: (id: string) => Promise<EmailDeliveryStatus>;
  cancel: (id: string) => Promise<EmailDeliveryStatus>;
  /** Continues a failed email with the readers it didn't reach. */
  retry: (id: string) => Promise<EmailDeliveryStatus>;
  reschedule: (id: string, timing: { scheduledAt: string; timeZone: string }) => Promise<EmailDeliveryStatus>;
};

export type DeliveryCheck = {
  kind: "links" | "pictures" | "envelope" | "layout";
  tone: "pass" | "warning" | "blocking";
  title: string;
  detail: string;
  fix?: { label: string; blockId?: string };
};

function missingDescriptions(design: NewsletterDesign) {
  const items: { name: string; id: string }[] = [];
  const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
  function walk(nodes: unknown) {
    if (!Array.isArray(nodes)) return;
    for (const node of nodes as { type: string; props: Record<string, unknown> }[]) {
      const { type, props } = node;
      const add = (source: unknown, alt: unknown) => {
        if (text(source) && !text(alt)) items.push({ name: text(props.name) || "Picture", id: text(props.id) });
      };
      if (type === "EmailImage") {
        const masthead = props.masthead as EmailMasthead | undefined;
        if (masthead?.mode !== "color") add(props.src, (props.style as { alt?: string } | undefined)?.alt);
        if (masthead?.logoSource === "custom") add(masthead.logoSrc, masthead.logoAlt);
        if (masthead?.showLine) add(masthead.lineLogoSrc, masthead.lineLogoAlt);
      } else if (type === "BodyImage") {
        add(props.src, props.alt);
      } else if (type === "EmailArticleBody") {
        walk(design.body.content);
      }
      if (type === "EmailColumns" || type === "BodyColumns") {
        for (const slot of newsletterColumnSlots(props)) walk(props[slot]);
      } else if (type === "EmailSection" || type === "EmailContainer" || type === "BodyContainer") {
        walk(props.content);
      }
    }
  }
  walk(visibleEmailBlocks(design.email));
  return items;
}

/** A template's button that the writer hasn't linked yet. The email would send readers to the post instead. */
function firstEmptyButton(nodes: unknown): { id: string; label: string } | undefined {
  if (!Array.isArray(nodes)) return;
  for (const { type, props } of nodes as { type: string; props: Record<string, unknown> }[]) {
    if (type === "BodyButton" && !String(props.href ?? "").trim())
      return { id: String(props.id), label: String(props.label ?? "").trim() || "Button" };
    const slots = type === "BodyColumns" ? newsletterColumnSlots(props) : type === "BodyContainer" ? ["content"] : [];
    for (const slot of slots) {
      const found = firstEmptyButton(props[slot]);
      if (found) return found;
    }
  }
}

export function reviewEmail(design: NewsletterDesign, article: ArticleDocument, publication?: EmailFooterPublication, baseUrl?: string) {
  const result = renderNewsletter(design.email, {
    article: { ...article, body: design.body, emailTemplate: design.email }, publication, baseUrl,
    unsubscribeUrl: "{{unsubscribe_url}}", // the API fills this in, whatever the footer says
  });
  // Inspect the renderer's escaped output. This validates link addresses without requesting their destinations.
  const anchors = result.html.match(/<a\b[^>]*>/gi) ?? [];
  const linkIssues = result.issues.filter(({ message }) => /link|profile|unsubscribe url/i.test(message));
  const missingTargets = anchors.filter((tag) => !/\shref="[^"]+"/i.test(tag)).length;
  // A refused button has no address either, so count it once.
  const linkWarnings = linkIssues.length || missingTargets;
  const pictures = missingDescriptions(design);
  const checks: DeliveryCheck[] = [
    linkWarnings ? {
      // The API refuses every issue. It sends a link without an address: a button gets the post's own.
      kind: "links", tone: linkIssues.length ? "blocking" : "warning", title: linkWarnings === 1 ? "One link needs attention" : `${linkWarnings} links need attention`,
      detail: linkIssues[0]?.message ?? "Add a valid destination to each link.",
      fix: { label: "Show me", blockId: linkIssues[0]?.blockId },
    } : {
      kind: "links", tone: "pass", title: `${anchors.length} ${anchors.length === 1 ? "link address" : "link addresses"} checked`,
      detail: "Address format checked. Open the preview to check where they go.",
    },
    result.subject.trim() && result.preheader.trim() ? {
      kind: "envelope", tone: "pass", title: "Subject and preview text are set", detail: result.subject,
    } : {
      kind: "envelope", tone: result.subject.trim() ? "warning" : "blocking",
      title: result.subject.trim() ? "Preview text is missing" : "Add an email subject",
      detail: "Edit the subject and preview text in the inbox settings.", fix: { label: "Edit" },
    },
    pictures.length ? {
      kind: "pictures", tone: "warning", title: pictures.length === 1 ? "One picture has no description" : `${pictures.length} pictures have no description`,
      detail: pictures[0].name, fix: { label: "Add it", blockId: pictures[0].id },
    } : {
      kind: "pictures", tone: "pass", title: "Every picture has a description", detail: "Helps readers who cannot see pictures.",
    },
  ];
  const emptyButton = missingTargets && !linkIssues.length ? firstEmptyButton(design.body.content) : undefined;
  if (emptyButton) {
    checks[0] = { ...checks[0], detail: `“${emptyButton.label}” has no link.`, fix: { label: "Show me", blockId: emptyButton.id } };
  }
  const layoutIssue = result.issues.find((issue) => !linkIssues.includes(issue));
  const unsubscribe = hasUnsubscribe(visibleEmailBlocks(design.email));
  if (!unsubscribe || layoutIssue) {
    checks.push({ kind: "layout", tone: "blocking", title: "Update your email layout",
      detail: unsubscribe ? layoutIssue!.message : "Add an Unsubscribe widget to your email.",
      fix: { label: "Show me", blockId: unsubscribe ? layoutIssue?.blockId : undefined } });
  }
  return { subject: result.subject, checks };
}

/** The API's limit for one test. */
export const MAX_TEST_RECIPIENTS = 5;

export function testRecipients(values: string[], pending = "") {
  const recipients = pending.trim() ? [...values, pending] : values;
  const addresses = recipients.map((value) => value.trim());
  if (!addresses.length || addresses.some((value) => !/^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/.test(value) || value.length > 254)) {
    return { error: "Enter a valid email address for each recipient." };
  }
  if (new Set(addresses.map((address) => address.toLowerCase())).size !== addresses.length) {
    return { error: "Enter each email address once." };
  }
  if (addresses.length > MAX_TEST_RECIPIENTS) {
    return { error: `Send a test to ${MAX_TEST_RECIPIENTS} addresses at most.` };
  }
  return { addresses };
}

const dateTimeFormatter = (timeZone: string) => new Intl.DateTimeFormat("en-CA", {
  timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

function wallTime(format: Intl.DateTimeFormat, instant: number) {
  const parts = Object.fromEntries(format.formatToParts(instant).map(({ type, value }) => [type, Number(value)]));
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
}

export function localDateKey(date: Date, timeZone: string) {
  return new Date(wallTime(dateTimeFormatter(timeZone), date.valueOf())).toISOString().slice(0, 10);
}

/** The time of day in a time zone, as a time field holds it: "09:00". */
export function localTimeKey(date: Date, timeZone: string) {
  return new Date(wallTime(dateTimeFormatter(timeZone), date.valueOf())).toISOString().slice(11, 16);
}

export function scheduleTime(date: string, time: string, timeZone: string, now = Date.now()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
    return { error: "Choose a date and time." };
  }
  const requested = new Date(`${date}T${time}:00Z`);
  if (!Number.isFinite(requested.valueOf()) || requested.toISOString().slice(0, 10) !== date) {
    return { error: "Choose a valid date." };
  }
  let format: Intl.DateTimeFormat;
  try {
    format = dateTimeFormatter(timeZone);
  } catch {
    return { error: "Choose a valid time zone." };
  }
  const target = requested.valueOf();
  const day = 86_400_000;
  const offsets = new Set([target - day, target, target + day].map((instant) => wallTime(format, instant) - instant));
  const matches = [...offsets].map((offset) => target - offset).filter((instant) => wallTime(format, instant) === target);
  if (matches.length !== 1) return { error: "Choose a different time. This time is skipped or repeated in the selected time zone." };
  if (matches[0] <= now) return { error: "Choose a time in the future." };
  return { scheduledAt: new Date(matches[0]).toISOString(), timeZone };
}
