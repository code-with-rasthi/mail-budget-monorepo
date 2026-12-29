/**
 * What the sender makes of `{{placeholders}}`. The check before an automation is turned on
 * and the automation mailer must both use these, so an email is judged as readers get it.
 * SubscriberMailer then fills in what is left. The old welcome email has its own rules
 * (tidyPlaceholders), without `{{first_name|fallback}}`.
 */

export const UNSUBSCRIBE_URL = '{{unsubscribe_url}}';

/** Tags that start a new line or cell. Any other, such as <strong>, can be in the middle of a word. */
export const LAYOUT_BREAK =
  /^<\/?(?:address|article|aside|blockquote|br|dd|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|tbody|td|tfoot|th|thead|tr|ul)\b/i;

/** Keeps the placeholders we fill in, in the exact form SubscriberMailer reads; removes any other. */
export function normalizePlaceholders(text: string): string {
  return text.replace(/\{\{([^{}<>]*)\}\}|%7B%7B([^{}<>%]*)%7D%7D/gi, (_, plain?: string, encoded?: string) => {
    const [name, ...fallback] = (plain ?? encoded ?? '').split('|');
    const known = name.trim().toLowerCase();
    if (known === 'unsubscribe_url') return UNSUBSCRIBE_URL;
    if (known !== 'first_name') return '';
    const word = fallback.join('').trim();
    return word ? `{{first_name|${word}}}` : '{{first_name}}';
  });
}

/**
 * Puts a placeholder together that has markup in it, such as `{{first_<b>name</b>}}`. Readers see it
 * as one, and the text version of an email has it without the markup.
 */
export function joinPlaceholders(html: string): string {
  return html
    .replace(/&(?:#0*123|#x0*7b|lbrace|lcub);/gi, '{')
    .replace(/&(?:#0*125|#x0*7d|rbrace|rcub);/gi, '}')
    .replace(/\{((?:<[^<>]*>)*)\{((?:[^{}<>]|<[^<>]*>)*)\}((?:<[^<>]*>)*)\}/g, (whole, before: string, inner: string, after: string) => {
      const tags = `${before}${inner}${after}`.match(/<[^<>]*>/g);
      if (!tags) return whole;
      const words = inner.replace(/<[^<>]*>/g, '');
      // Braces far apart are not a placeholder, unless they hold the name of one.
      if (!normalizePlaceholders(`{{${words}}}`) && tags.some((tag) => LAYOUT_BREAK.test(tag))) return whole;
      return `{{${words}}}${tags.join('')}`;
    });
}

/** Until nothing changes: taking one placeholder out can make another of what was around it. */
function settle(text: string, change: (text: string) => string) {
  for (let last = ''; last !== text; ) {
    last = text;
    text = change(text);
  }
  return text;
}

export const wordsOnly = (text: string) => settle(text, (t) => normalizePlaceholders(t).replaceAll(UNSUBSCRIBE_URL, ''));

/** A subject, preview text or other words: a link of one's own only makes sense behind a link. */
export const sendableText = (text: string) => wordsOnly(text).trim();

const normalizeHtml = (html: string) => normalizePlaceholders(joinPlaceholders(html));

/** In any other place, another site or person could get the reader's own address to unsubscribe. */
const onlyAsWholeLink = (html: string) =>
  html.replace(/<a(?:\s+[\w:-]+(?:\s*=\s*"[^"]*")?)*\s*\/?>|\{\{unsubscribe_url\}\}/gi, (found) =>
    found.startsWith('<')
      ? found.replace(/(\s[\w:-]+)\s*=\s*"([^"]*)"/g, (_, name: string, value: string) =>
          name.trim().toLowerCase() === 'href' && value.trim() === UNSUBSCRIBE_URL
            ? ` href="${UNSUBSCRIBE_URL}"`
            : `${name}="${value.replaceAll(UNSUBSCRIBE_URL, '')}"`,
        )
      : '',
  );

/** Where the visible part of a rendered email starts; before it are the title and preview text. */
export const visibleStart = (html: string) => Math.max(0, html.search(/<table class="email-frame"/));

/** A rendered email, ready for SubscriberMailer. */
export function sendableEmail({ subject, html }: { subject: string; html: string }) {
  const start = visibleStart(html);
  return {
    subject: sendableText(subject),
    html:
      settle(html.slice(0, start), (t) => normalizeHtml(t).replaceAll(UNSUBSCRIBE_URL, '')) +
      settle(html.slice(start), (t) => onlyAsWholeLink(normalizeHtml(t))),
  };
}

/** Whether a rendered email has the unsubscribe address where `sendableEmail` takes it out. */
export function misusesUnsubscribeUrl(email: { subject: string; html: string }) {
  const count = (text: string) => text.split(UNSUBSCRIBE_URL).length;
  return count(settle(email.subject + email.html, normalizeHtml)) !== count(sendableEmail(email).html);
}
