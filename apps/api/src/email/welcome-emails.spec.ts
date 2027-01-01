import {
  MailConnectionError,
  MailMessageError,
  MailProviderError,
  MailTimeoutError,
} from '@nestjs/mail';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EmailConfig } from './email.config.js';
import { SendPacer } from './send-pacer.js';
import { certainlyNotSent } from './subscriber-mailer.js';
import { tidyPlaceholders } from './welcome-emails.service.js';

describe('tidyPlaceholders', () => {
  it('keeps the placeholders we fill in and removes the others', () => {
    expect(
      tidyPlaceholders(
        'Hi {{ First_Name }}{{company}}, {{first_name}} <a href="{{unsubscribe_url}}">x</a>{{}}',
      ),
    ).toBe(
      'Hi {{first_name}}, {{first_name}} <a href="{{unsubscribe_url}}">x</a>',
    );
  });

  it('keeps the unsubscribe address only as a whole link', () => {
    const link = '<a href="{{unsubscribe_url}}">x</a>';
    expect(tidyPlaceholders(link)).toBe(link);
    expect(
      tidyPlaceholders('<a href="%7B%7BUnsubscribe_URL%7D%7D">x</a>'),
    ).toBe(link);
    for (const placeholder of [
      '{{unsubscribe_url}}',
      '%7B%7Bunsubscribe_url%7D%7D',
      '%7b%7bUnsubscribe_URL%7d%7d',
    ])
      expect(
        tidyPlaceholders(
          `<img src="https://a.example/${placeholder}"><a href="https://a.example/?u=${placeholder}">x</a><p>${placeholder}</p>`,
        ),
      ).toBe(
        '<img src="https://a.example/"><a href="https://a.example/?u=">x</a><p></p>',
      );
  });

  it('finds them percent-encoded in links, and leaves CSS alone', () => {
    expect(tidyPlaceholders('https://a.example/%7B%7Bfirst_name%7D%7D')).toBe(
      'https://a.example/{{first_name}}',
    );
    const css = '@media only screen{.a{width:100%!important;}}';
    expect(tidyPlaceholders(css)).toBe(css);
  });
});

describe('certainlyNotSent', () => {
  const ses = (status: number, permanent?: boolean) =>
    new MailProviderError({ provider: 'ses', status, permanent });
  const network = (code: string) =>
    new MailConnectionError(code, {
      permanent: false,
      cause: new TypeError('fetch failed', { cause: { code } }),
    });

  it('repeats only what SES did not take', () => {
    expect(certainlyNotSent(ses(429))).toBe(true);
    expect(certainlyNotSent(ses(400, false))).toBe(true); // throttled
    expect(certainlyNotSent(ses(503))).toBe(true);
    expect(certainlyNotSent(network('ECONNREFUSED'))).toBe(true);
    expect(certainlyNotSent(new Error('no AWS credentials'))).toBe(true);
  });

  it('does not repeat a refusal, or an email that may have gone out', () => {
    expect(certainlyNotSent(ses(400))).toBe(false);
    expect(certainlyNotSent(new MailMessageError('to', 'is invalid'))).toBe(
      false,
    );
    expect(certainlyNotSent(network('ECONNRESET'))).toBe(false);
    expect(certainlyNotSent(new MailTimeoutError('request', 30_000))).toBe(
      false,
    );
  });
});

describe('SendPacer', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('shares one rate between workers, taking turns', async () => {
    const pacer = new SendPacer({ mode: 'log' } as EmailConfig); // 10 a second
    const start = Date.now();
    const sent: { who: string; at: number }[] = [];
    const worker = async (who: string, count: number) => {
      for (let i = 0; i < count; i++) {
        await pacer.turn();
        sent.push({ who, at: Date.now() - start });
      }
    };
    const both = Promise.all([worker('newsletter', 20), worker('welcome', 3)]);
    await vi.runAllTimersAsync();
    await both;

    expect(sent.map(({ at }) => at)).toEqual(
      Array.from({ length: 23 }, (_, i) => i * 100),
    );
    // The welcome emails didn't wait for the newsletter to finish.
    expect(sent.findLastIndex(({ who }) => who === 'welcome')).toBeLessThan(7);
  });
});
