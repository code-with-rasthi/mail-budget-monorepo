import { escapeHtml } from '../email/subscriber-mailer.js';
import type { FormField } from './form-rules.js';

export interface FormNotificationInput {
  publicationName: string;
  formName: string;
  /** Null once the page is deleted. */
  pageName: string | null;
  fields: FormField[];
  values: Record<string, unknown>;
  receivedAt: Date;
  timeZone: string;
  messageUrl: string;
  /** For receivers who can't change the list in the dashboard. */
  stopUrl: string | null;
  settingsUrl: string;
}

/**
 * Text that goes into a header or a single line: no line breaks or other control
 * characters, nor the marks that reverse the reading direction.
 */
export function oneLine(text: string, max = 100): string {
  const line = text
    .replace(/[\p{Cc}\p{Zl}\p{Zp}\u202A-\u202E\u2066-\u2069]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const characters = Array.from(line);
  return characters.length > max
    ? characters.slice(0, max - 1).join('') + '…'
    : line;
}

/** A publication's name as one line, or null when it holds a web address or nothing at all. */
export function nameWithoutLink(name: string): string | null {
  const line = oneLine(name, 80);
  return !line || /:\/\/|\bwww\.|[\p{L}\p{N}]\.\p{L}{2,}/iu.test(line)
    ? null
    : line;
}

/** Keeps line breaks and tabs, drops every other control character. */
const plain = (text: string) =>
  text.replace(/\r\n?/g, '\n').replace(/(?![\n\t])\p{Cc}/gu, '');

/** An answer as people read it. */
export function answerText(field: FormField, value: unknown): string {
  if (field.type === 'checkbox') return value === true ? 'Yes' : 'No';
  if (field.type === 'multi-select') {
    const chosen = Array.isArray(value) ? value : [];
    return (field.choices ?? [])
      .filter(({ id }) => chosen.includes(id))
      .map(({ label }) => plain(label))
      .join(', ');
  }
  return typeof value === 'string' ? plain(value) : '';
}

// Stricter than the form's own check: this one ends up in a header.
const ADDRESS =
  /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i;

/** The visitor's address: the first email answer that is safe to reply to. */
export function replyAddress(
  fields: FormField[],
  values: Record<string, unknown>,
): string | null {
  for (const { id, type } of fields) {
    const value = values[id];
    if (
      type === 'email' &&
      typeof value === 'string' &&
      value.length <= 254 &&
      value.indexOf('@') <= 64 &&
      ADDRESS.test(value)
    )
      return value;
  }
  return null;
}

function formatTime(date: Date, timeZone: string) {
  const format = (zone: string) =>
    new Intl.DateTimeFormat('en-US', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: zone,
    }).format(date) + ` (${zone})`;
  try {
    return format(timeZone);
  } catch {
    return format('UTC'); // a time zone this server doesn't know
  }
}

/** The email about one answer. All text in it comes from visitors or publishers. */
export function renderFormNotification(input: FormNotificationInput) {
  const publication = oneLine(input.publicationName) || 'Your publication';
  const form = oneLine(input.formName) || 'Form';
  const page = input.pageName ? oneLine(input.pageName) : '';
  const source = page ? `${form} on the page “${page}”` : form;
  const time = formatTime(input.receivedAt, input.timeZone);
  const answers = input.fields.map((field) => ({
    label: oneLine(field.label, 200) || 'Field',
    answer: answerText(field, input.values[field.id]) || '—',
  }));
  const replyTo = replyAddress(input.fields, input.values);
  const replyHint = replyTo
    ? 'Reply to this email to answer the visitor.'
    : 'The visitor left no email address to reply to.';
  const footer = input.stopUrl
    ? { text: 'Stop receiving these emails', url: input.stopUrl }
    : { text: 'Change who receives these emails', url: input.settingsUrl };

  const text = [
    `New message for ${publication}`,
    `${source}\n${time}`,
    ...answers.map(({ label, answer }) => `${label}:\n${answer}`),
    replyHint,
    `Open it in your dashboard:\n${input.messageUrl}`,
    `${footer.text}:\n${footer.url}`,
  ].join('\n\n');

  // ses:no-track keeps SES from rewriting the links for click statistics.
  const link = (url: string, label: string, style: string) =>
    `<a ses:no-track href="${escapeHtml(url)}" style="${style}">${escapeHtml(label)}</a>`;
  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;background:#f6f7f9;color:#182336;font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e0e5ed;border-radius:12px;"><tr><td style="padding:28px 24px;">
<h1 style="margin:0 0 6px;font-size:20px;line-height:1.3;">New message for ${escapeHtml(publication)}</h1>
<p style="margin:0 0 22px;font-size:14px;line-height:1.5;color:#5b667a;">${escapeHtml(source)}<br>${escapeHtml(time)}</p>
${answers
  .map(
    ({ label, answer }) =>
      `<p style="margin:0 0 4px;font-size:13px;font-weight:bold;color:#5b667a;">${escapeHtml(label)}</p>
<p style="margin:0 0 18px;font-size:15px;line-height:1.55;word-break:break-word;">${escapeHtml(answer).replaceAll('\n', '<br>')}</p>`,
  )
  .join('\n')}
<p style="margin:4px 0 20px;font-size:14px;line-height:1.5;">${escapeHtml(replyHint)}</p>
<p style="margin:0;">${link(input.messageUrl, 'Open in dashboard', 'display:inline-block;padding:11px 18px;border-radius:8px;background:#17233b;color:#ffffff;font-size:14px;font-weight:bold;text-decoration:none;')}</p>
</td></tr></table>
<p style="margin:16px 0 0;font-size:12px;">${link(footer.url, footer.text, 'color:#5b667a;')}</p>
</td></tr></table>
</body>
</html>`;

  return {
    subject: `New message: ${form} – ${publication}`,
    text,
    html,
    replyTo,
  };
}
