/**
 * What the sender makes of `{{placeholders}}`. The check before an automation is turned on
 * and the automation mailer must both use these, so an email is judged as readers get it.
 * SubscriberMailer then fills in what is left. The old welcome email has its own rules
 * (tidyPlaceholders), without `{{first_name|fallback}}`.
 */

/** Keeps the placeholders we fill in, in the exact form SubscriberMailer reads; removes any other. */
export function normalizePlaceholders(text: string): string {
  return text.replace(/\{\{([^{}<>]*)\}\}|%7B%7B([^{}<>%]*)%7D%7D/gi, (_, plain?: string, encoded?: string) => {
    const [name, ...fallback] = (plain ?? encoded ?? '').split('|');
    const known = name.trim().toLowerCase();
    if (known === 'unsubscribe_url') return '{{unsubscribe_url}}';
    if (known !== 'first_name') return '';
    const word = fallback.join('').trim();
    return word ? `{{first_name|${word}}}` : '{{first_name}}';
  });
}

/** A subject, preview text or other words: a link of one's own only makes sense behind a link. */
export const sendableText = (text: string) => wordsOnly(text).trim();

export const wordsOnly = (text: string) => normalizePlaceholders(text).replaceAll('{{unsubscribe_url}}', '');

/** Where the visible part of a rendered email starts; before it are the title and preview text. */
export const visibleStart = (html: string) => Math.max(0, html.search(/<table class="email-frame"/));

/** A rendered email, ready for SubscriberMailer.send. */
export function sendableEmail({ subject, html }: { subject: string; html: string }) {
  const start = visibleStart(html);
  return {
    subject: sendableText(subject),
    html: normalizePlaceholders(html.slice(0, start)).replaceAll('{{unsubscribe_url}}', '') + normalizePlaceholders(html.slice(start)),
  };
}
