import { SESv2Client } from '@aws-sdk/client-sesv2';
import {
  InMemoryMailTransport,
  Mailer,
  MailConnectionError,
  MailMessageError,
  MailModule,
  MailProviderError,
  MailTimeoutError,
} from '@nestjs/mail';
import { Test } from '@nestjs/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EmailConfig } from './email.config.js';
import { SendPacer } from './send-pacer.js';
import type { UnsubscribeTokens } from '../subscribers/unsubscribe-tokens.js';
import {
  certainlyNotSent,
  maybeSent,
  SubscriberMailer,
} from './subscriber-mailer.js';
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

  it('finds them percent-encoded in links, and leaves CSS alone', () => {
    expect(tidyPlaceholders('https://a.example/%7B%7Bfirst_name%7D%7D')).toBe(
      'https://a.example/{{first_name}}',
    );
    const css = '@media only screen{.a{width:100%!important;}}';
    expect(tidyPlaceholders(css)).toBe(css);
  });
});

const ses = (status: number, permanent?: boolean) =>
  new MailProviderError({ provider: 'ses', status, permanent });
const network = (code: string) =>
  new MailConnectionError(code, {
    permanent: false,
    cause: new TypeError('fetch failed', { cause: { code } }),
  });

describe('certainlyNotSent', () => {
  it('repeats only what SES did not take', () => {
    expect(certainlyNotSent(ses(429))).toBe(true);
    expect(certainlyNotSent(ses(400, false))).toBe(true); // throttled
    expect(certainlyNotSent(network('ECONNREFUSED'))).toBe(true);
    expect(certainlyNotSent(new Error('no AWS credentials'))).toBe(true);
    expect(maybeSent(new Error('no AWS credentials'))).toBe(false);
  });

  it('does not repeat a refusal', () => {
    for (const err of [
      ses(400),
      ses(403),
      new MailMessageError('to', 'is invalid'),
    ]) {
      expect(certainlyNotSent(err)).toBe(false);
      expect(maybeSent(err)).toBe(false);
    }
  });

  it('does not repeat an email that may have gone out', () => {
    for (const err of [
      ses(500),
      ses(503),
      network('ECONNRESET'),
      new MailTimeoutError('request', 30_000),
    ]) {
      expect(certainlyNotSent(err)).toBe(false);
      expect(maybeSent(err)).toBe(true);
    }
  });
});

describe('SubscriberMailer', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  async function setup() {
    const transport = new InMemoryMailTransport();
    const attempts = vi.spyOn(transport, 'send');
    const module = await Test.createTestingModule({
      imports: [MailModule.forRoot({ transport })],
    }).compile();
    const turn = vi.fn(() => Promise.resolve());
    const mailer = new SubscriberMailer(
      module.get(Mailer),
      {
        webOrigin: 'https://web.test',
        apiUrl: 'https://api.test',
      } as EmailConfig,
      { sign: () => Promise.resolve('token') } as unknown as UnsubscribeTokens,
      { turn } as unknown as SendPacer,
    );
    const send = async (options?: { retry?: false }) => {
      const result = mailer
        .send(
          {
            publicationId: 'publication',
            from: { name: 'Ada', address: 'ada@writer.test' },
            replyTo: null,
            subject: 'Hi',
            html: '<p>Hi</p>',
          },
          {
            id: 'reader',
            email: 'bob@reader.test',
            name: null,
            subscribedAt: new Date(),
          },
          options,
        )
        .catch((err: unknown) => err);
      await vi.runAllTimersAsync();
      return result;
    };
    return { transport, attempts, turn, send };
  }

  it('takes a turn for every attempt after the first', async () => {
    const { transport, attempts, turn, send } = await setup();
    transport.failNext(ses(429));
    transport.failNext(network('ECONNREFUSED'));
    expect(await send()).toEqual(expect.any(String));
    expect(attempts).toHaveBeenCalledTimes(3);
    expect(turn).toHaveBeenCalledTimes(2);
    expect(turn.mock.invocationCallOrder[0]).toBeGreaterThan(
      attempts.mock.invocationCallOrder[0],
    );
    expect(turn.mock.invocationCallOrder[0]).toBeLessThan(
      attempts.mock.invocationCallOrder[1],
    );
  });

  it('gives up after three attempts, or one when the caller counts them', async () => {
    for (const [options, count] of [
      [undefined, 3],
      [{ retry: false }, 1],
    ] as const) {
      const { transport, attempts, send } = await setup();
      for (let i = 0; i < count; i++) transport.failNext(ses(429));
      expect(await send(options)).toMatchObject({ code: 429 });
      expect(attempts).toHaveBeenCalledTimes(count);
    }
  });

  it('waits as long as SES asks, up to 30 seconds', async () => {
    for (const [retryAfterMs, wait] of [
      [5_000, 5_000],
      [3_600_000, 30_000],
    ]) {
      const { transport, send } = await setup();
      transport.failNext(
        new MailProviderError({ provider: 'ses', status: 429, retryAfterMs }),
      );
      const start = Date.now();
      expect(await send()).toEqual(expect.any(String));
      expect(Date.now() - start).toBe(wait);
    }
  });

  it('never repeats an email after a server error', async () => {
    const { transport, attempts, turn, send } = await setup();
    transport.failNext(ses(503));
    expect(await send()).toMatchObject({ code: 503 });
    expect(attempts).toHaveBeenCalledTimes(1);
    expect(turn).not.toHaveBeenCalled();
  });
});

describe('SendPacer', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const sesConfig = { mode: 'ses', region: 'eu-west-1' } as EmailConfig;
  /** What SES answers, in order; the last answer is repeated. */
  const quota = (...answers: (number | Error)[]) =>
    vi.spyOn(SESv2Client.prototype, 'send').mockImplementation((() => {
      const answer = answers.length > 1 ? answers.shift()! : answers[0];
      return answer instanceof Error
        ? Promise.reject(answer)
        : Promise.resolve({ SendQuota: { MaxSendRate: answer } });
    }) as never);
  /** How long the second of two turns waits. */
  const gap = async (pacer: SendPacer) => {
    await vi.advanceTimersByTimeAsync(2_000); // earlier turns are over
    await pacer.turn();
    const start = Date.now();
    const second = pacer.turn().then(() => Date.now() - start);
    await vi.advanceTimersByTimeAsync(2_000);
    return second;
  };

  it('reads the rate again after a failure, and recovers', async () => {
    const read = quota(new Error('down'), new Error('down'), 50);
    const pacer = new SendPacer(sesConfig);
    expect(await gap(pacer)).toBe(1000);
    expect(read).toHaveBeenCalledTimes(1); // not once per email
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await gap(pacer)).toBe(1000);
    expect(read).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(10_000);
    await gap(pacer);
    expect(read).toHaveBeenCalledTimes(3);
    expect(await gap(pacer)).toBe(25); // 80% of 50 a second
  });

  it('reads the rate again every few minutes, and keeps it when that fails', async () => {
    const read = quota(50, 125, new Error('down'));
    const pacer = new SendPacer(sesConfig);
    expect(await gap(pacer)).toBe(25);
    expect(await gap(pacer)).toBe(25);
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    await gap(pacer);
    expect(read).toHaveBeenCalledTimes(2);
    expect(await gap(pacer)).toBe(10);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    await gap(pacer);
    expect(read).toHaveBeenCalledTimes(3);
    expect(await gap(pacer)).toBe(10);
  });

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
