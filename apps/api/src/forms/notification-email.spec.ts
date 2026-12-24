import type { FormField } from './form-rules.js';
import { safeName } from './form-receivers.service.js';
import {
  answerText,
  oneLine,
  renderFormNotification,
  replyAddress,
  type FormNotificationInput,
} from './notification-email.js';

const field = (
  id: string,
  type: FormField['type'],
  extra: Partial<FormField> = {},
): FormField => ({
  id,
  type,
  label: id,
  placeholder: '',
  required: false,
  width: 'full',
  options: [],
  ...extra,
});
const input = (
  extra: Partial<FormNotificationInput> = {},
): FormNotificationInput => ({
  publicationName: 'Daily',
  formName: 'Contact form',
  pageName: 'Contact',
  fields: [field('Name', 'text'), field('Email', 'email')],
  values: { Name: 'Ada', Email: 'ada@reader.test' },
  receivedAt: new Date('2026-12-24T10:30:00Z'),
  timeZone: 'Australia/Melbourne',
  messageUrl: 'https://app.test/dashboard/messages?form=1&message=2',
  settingsUrl: 'https://app.test/dashboard/messages#email-receivers',
  stopUrl: null,
  ...extra,
});

describe('form notification email', () => {
  it('holds the publication, form, page, answers, time and link', () => {
    const mail = renderFormNotification(input());
    expect(mail.subject).toBe('New message: Contact form – Daily');
    expect(mail.replyTo).toBe('ada@reader.test');
    for (const body of [mail.text, mail.html]) {
      expect(body).toContain('Daily');
      expect(body).toContain('Contact form on the page “Contact”');
      expect(body).toContain('ada@reader.test');
      expect(body).toMatch(/Dec 24, 2026, 9:30\sPM \(Australia\/Melbourne\)/);
    }
    expect(mail.text).toContain(
      'https://app.test/dashboard/messages?form=1&message=2',
    );
    expect(mail.html).toContain('messages?form=1&amp;message=2');
    expect(mail.text).toContain('Change who receives these emails');
  });

  it('escapes everything visitors and publishers wrote', () => {
    const evil = '<img src=x onerror=alert(1)>"\'&';
    const { html } = renderFormNotification(
      input({
        publicationName: evil,
        formName: evil,
        pageName: evil,
        fields: [field('a', 'textarea', { label: evil })],
        values: { a: `${evil}\nsecond line` },
      }),
    );
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('<br>second line');
  });

  it('keeps line breaks and control characters out of the subject', () => {
    const { subject } = renderFormNotification(
      input({
        formName: 'Hi\r\nBcc: x@evil.test\u2028\u0000\u202E',
        publicationName: 'A\nB',
      }),
    );
    expect(subject).toBe('New message: Hi Bcc: x@evil.test – A B');
    expect(oneLine('🎄'.repeat(200))).toBe('🎄'.repeat(99) + '…');
  });

  it('only replies to one plain address', () => {
    const fields = [field('note', 'text'), field('a', 'email'), field('b', 'email')];
    const reply = (a: unknown, b: unknown = '') =>
      replyAddress(fields, { note: 'x@y.test', a, b });
    expect(reply('ada+1@mail.reader.test')).toBe('ada+1@mail.reader.test');
    expect(reply('', 'second@reader.test')).toBe('second@reader.test');
    for (const bad of [
      '',
      undefined,
      'x,y@reader.test',
      '<x@reader.test>',
      '"x"@reader.test',
      'x@reader.test\r\nBcc:z@evil.test',
      'x;y@reader.test',
      'x@reader',
      '.x@reader.test',
      `${'x'.repeat(65)}@reader.test`,
      `x@${'long.'.repeat(60)}test`,
    ])
      expect(reply(bad), String(bad)).toBeNull();
    expect(
      renderFormNotification(input({ values: { Name: 'Ada', Email: '' } })).text,
    ).toContain('left no email address');
  });

  it('writes answers as people read them', () => {
    const choices = [
      { id: 'c1', label: 'News' },
      { id: 'c2', label: 'Art' },
    ];
    expect(answerText(field('x', 'checkbox'), true)).toBe('Yes');
    expect(answerText(field('x', 'checkbox'), false)).toBe('No');
    expect(
      answerText(field('x', 'multi-select', { choices }), ['c2', 'gone']),
    ).toBe('Art');
    expect(answerText(field('x', 'text'), 'a\r\nb\u0007')).toBe('a\nb');
  });

  it('survives a time zone it does not know', () => {
    expect(
      renderFormNotification(input({ timeZone: 'Mars/Base' })).text,
    ).toContain('(UTC)');
  });

  it('gives receivers outside the dashboard a link to stop', () => {
    const { text, html } = renderFormNotification(
      input({ stopUrl: 'https://app.test/contact-emails/stop#token=t' }),
    );
    expect(text).toContain('https://app.test/contact-emails/stop#token=t');
    expect(html).toContain('Stop receiving these emails');
    expect(text).not.toContain('Change who receives');
  });
});

describe('publication name in an email to a stranger', () => {
  it('leaves out names that advertise a link', () => {
    expect(safeName('Ada’s Letters')).toBe('“Ada’s Letters”');
    expect(safeName('St. Kilda News')).toBe('“St. Kilda News”');
    for (const name of ['', 'Win at https://x.test', 'www.x', 'casino.com now'])
      expect(safeName(name)).toBe('A publication on Publinn');
  });
});
