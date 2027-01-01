import type { Mailer } from '@nestjs/mail';
import { describe, expect, it, vi } from 'vitest';
import { editorModule } from '../documents/editor-source.js';
import type { UnsubscribeTokens } from '../subscribers/unsubscribe-tokens.js';
import type { EmailConfig } from './email.config.js';
import { SubscriberMailer } from './subscriber-mailer.js';
import { testMessage } from './test-emails.js';
import { tidyPlaceholders } from './welcome-emails.service.js';

type Email = { root: object; content: object[] };
type Design = { email: Email; body: { root: object; content: object[] } };
type Rendered = { html: string; subject: string };
const publication = { name: 'North Star', logoUrl: null, mailingAddress: '1 Main St' };
const webOrigin = 'https://app.test';
const { renderWelcomeEmail, createWelcomeDesign, welcomeStarters } = await editorModule<{
  renderWelcomeEmail: (saved: object, publication: object, baseUrl: string) => Rendered;
  createWelcomeDesign: (starter: string, name: string) => Design;
  welcomeStarters: { id: string }[];
}>('content/welcome-email.ts');
const { prepareArticleEmail } = await editorModule<{
  prepareArticleEmail: (article: object, template: Email, baseUrl: string, createdAt: string, options: object) => Rendered;
}>('content/email-template.ts');
const { defaultNewsletterTemplates } = await editorModule<{
  defaultNewsletterTemplates: (Design & { id: string })[];
}>('content/template-defaults.ts');
const { blankNewsletterDesign } = await editorModule<{ blankNewsletterDesign: () => Design }>('content/templates.ts');

const sent = vi.fn((_message: { html: string }) => Promise.resolve({ messageId: 'id' }));
const mailer = new SubscriberMailer(
  { send: sent } as unknown as Mailer,
  { webOrigin, apiUrl: 'https://api.test' } as EmailConfig,
  { sign: () => Promise.resolve('SECRET') } as unknown as UnsubscribeTokens,
);
/** The HTML that reaches the provider. */
async function deliver(html: string, name: string | null = null) {
  await mailer.send(
    { publicationId: 'p', from: { name: 'N', address: 'n@example.test' }, replyTo: null, subject: 'Hi', html },
    { id: 's', email: 'ada@example.test', name, subscribedAt: new Date() },
  );
  return sent.mock.lastCall![0].html;
}
const newsletter = ({ email, body }: Design) =>
  prepareArticleEmail(
    { id: 'a', slug: 'a', title: 'Tea', excerpt: '', author: 'Ada', category: '', image: '', href: '/articles/a', readingMinutes: 1, body },
    email,
    webOrigin,
    '2026-03-02T10:00:00Z',
    { publication, unsubscribeUrl: '{{unsubscribe_url}}', firstName: '{{first_name}}', postUrl: 'https://ns.test/articles/a' },
  ).html;
const welcome = (design: Design) => tidyPlaceholders(renderWelcomeEmail({ subject: 'Hi', body: '', design }, publication, webOrigin).html);

const link = `<a ses:no-track href="${webOrigin}/unsubscribe?token=SECRET"`;
const tokens = (html: string) => html.split('SECRET').length - 1;

describe('the unsubscribe link of a newsletter or welcome email', () => {
  it('is filled in where it is a whole link, and SES does not track it', async () => {
    expect(await deliver('<a href="{{unsubscribe_url}}" style="">Stop</a>')).toBe(`${link} style="">Stop</a>`);
  });

  it('is taken out everywhere else, so nobody else gets the address', async () => {
    expect(
      await deliver(
        '<img src="https://o.test/?r={{unsubscribe_url}}"><a href="https://o.test/?r={{unsubscribe_url}}">x</a><p>{{unsubscribe_url}}</p>',
      ),
    ).toBe('<img src="https://o.test/?r="><a href="https://o.test/?r=">x</a><p></p>');
    expect(await deliver('<img src="https://o.test/?r={{unsub{{unsubscribe_url}}scribe_url}}">')).not.toContain('SECRET');
  });

  it('is not filled in for a reader who is called that', async () => {
    const html = await deliver('<p>Hi {{first_name}}</p><a href="{{unsubscribe_url}}">Stop</a>', '{{unsubscribe_url}}');
    expect(html).toBe(`<p>Hi {{unsubscribe_url}}</p>${link}>Stop</a>`);
  });

  it('works the same in a test email, without a token', () => {
    const { html } = testMessage(
      { subject: 'Hi', html: '<img src="https://o.test/?r={{unsubscribe_url}}">{{first_name}}<a href="{{unsubscribe_url}}">Stop</a>' },
      { name: 'N', address: 'n@example.test', replyTo: null } as Parameters<typeof testMessage>[1],
      { email: 'ada@example.test', name: '{{unsubscribe_url}}' },
      webOrigin,
    );
    expect(html).toBe(`<img src="https://o.test/?r=">{{unsubscribe_url}}<a ses:no-track href="${webOrigin}/unsubscribe?test=1">Stop</a>`);
  });

  const starters = [
    ...defaultNewsletterTemplates.map((design) => ({ name: design.id, design, render: newsletter })),
    { name: 'blank newsletter', design: blankNewsletterDesign(), render: newsletter },
    ...welcomeStarters.map(({ id }) => ({ name: `${id} welcome`, design: createWelcomeDesign(id, 'North Star'), render: welcome })),
  ];
  it.each(starters)('works in the $name starter, and only there when a picture and buttons ask for it too', async ({ design, render }) => {
    const plain = await deliver(render(design));
    expect(tokens(plain)).toBe(plain.split(link).length - 1);
    expect(tokens(plain)).toBe(1);

    const body = structuredClone(design.body);
    const email = structuredClone(design.email);
    for (const [id, placeholder] of ['{{unsubscribe_url}}', '%7B%7Bunsubscribe_url%7D%7D', '%7b%7bUnsubscribe_URL%7d%7d'].entries()) {
      const url = `https://o.test/${placeholder}/a.png?r=${placeholder}`;
      body.content.push(
        { type: 'BodyImage', props: { id: `bi${id}`, name: 'Picture', src: url, alt: '', href: url, style: {} } },
        { type: 'BodyButton', props: { id: `bb${id}`, name: 'Button', label: 'Go', href: url, style: {} } },
      );
      email.content.unshift(
        { type: 'EmailImage', props: { id: `ei${id}`, name: 'Picture', src: url, href: url, style: {} } },
        { type: 'EmailButton', props: { id: `eb${id}`, name: 'Button', style: { url, label: 'Go' } } },
      );
    }
    const html = await deliver(render({ ...design, body, email }));
    expect(html).toContain('https://o.test/');
    expect(html).toContain(link);
    expect(tokens(html)).toBe(1);
  });
});
