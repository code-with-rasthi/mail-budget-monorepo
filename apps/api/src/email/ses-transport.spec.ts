import { createHash, createHmac } from 'node:crypto';
import { Mailer, MailConnectionError, MailModule, MailProviderError, MailTimeoutError } from '@nestjs/mail';
import { Test } from '@nestjs/testing';
import { describe, expect, it, vi } from 'vitest';
import { TaggingSesTransport } from './ses-transport.js';

const accepted = () => new Response(JSON.stringify({ MessageId: 'ses-id' }), { status: 200 });
const mail = { to: 'ada@reader.test', subject: 'Hi', html: '<p>Hi</p>', from: { name: 'Zoë', address: 'news@writer.test' } };
const TAG = 'automation_delivery=0b7e6a3c-1111-4222-8333-444455556666';

async function setup(answer: (url: string, init: RequestInit) => Promise<Response>, timeout = 5000) {
  const fetch = vi.fn(answer);
  const transport = new TaggingSesTransport({
    region: 'eu-west-1',
    configurationSetName: 'events',
    credentials: () => Promise.resolve({ accessKeyId: 'test-key', secretAccessKey: 'test-secret', sessionToken: 'test-token' }),
    timeout,
    fetch: fetch as unknown as typeof globalThis.fetch,
  });
  const module = await Test.createTestingModule({ imports: [MailModule.forRoot({ transport })] }).compile();
  const send = (options: { idempotencyKey?: string; signal?: AbortSignal } = {}) => module.get(Mailer).send({ ...mail, retry: false, ...options });
  const request = (call = 0) => {
    const [url, init] = fetch.mock.calls[call];
    return { url, headers: init.headers as Record<string, string>, raw: init.body as string, body: JSON.parse(init.body as string) as Record<string, unknown> };
  };
  return { fetch, send, request };
}

/** Signature Version 4 as AWS checks it, over the headers and body that were sent. */
function signature(headers: Record<string, string>, body: string) {
  const sha = (text: string) => createHash('sha256').update(text).digest('hex');
  const names = /SignedHeaders=([^,]+)/.exec(headers.authorization)![1];
  const all: Record<string, string> = { ...headers, host: 'email.eu-west-1.amazonaws.com' };
  const canonical = ['POST', '/v2/email/outbound-emails', '', ...names.split(';').map((n) => `${n}:${all[n]}`), '', names, sha(body)].join('\n');
  const date = headers['x-amz-date'];
  const scope = [date.slice(0, 8), 'eu-west-1', 'ses', 'aws4_request'];
  const key = scope.reduce<string | Buffer>((k, part) => createHmac('sha256', k).update(part).digest(), 'AWS4test-secret');
  const signed = createHmac('sha256', key).update(['AWS4-HMAC-SHA256', date, scope.join('/'), sha(canonical)].join('\n')).digest('hex');
  expect(names.split(';')).toEqual(expect.arrayContaining(['content-type', 'host', 'x-amz-date', 'x-amz-security-token']));
  return `AWS4-HMAC-SHA256 Credential=test-key/${scope.join('/')}, SignedHeaders=${names}, Signature=${signed}`;
}

describe('TaggingSesTransport', () => {
  it('sends the tag as EmailTags, and signs that request', async () => {
    const { fetch, send, request } = await setup(() => Promise.resolve(accepted()));
    expect(await send({ idempotencyKey: TAG })).toMatchObject({ providerMessageId: 'ses-id' });
    expect(fetch).toHaveBeenCalledTimes(1);
    const { url, headers, raw, body } = request();
    expect(url).toBe('https://email.eu-west-1.amazonaws.com/v2/email/outbound-emails');
    expect(body).toEqual({
      FromEmailAddress: expect.stringContaining('<news@writer.test>'),
      Destination: { ToAddresses: ['ada@reader.test'] },
      Content: { Raw: { Data: expect.any(String) } },
      ConfigurationSetName: 'events',
      EmailTags: [{ Name: 'automation_delivery', Value: TAG.split('=')[1] }],
    });
    expect(headers).toMatchObject({ 'content-type': 'application/json', 'x-amz-security-token': 'test-token' });
    expect(headers.authorization).toBe(signature(headers, raw));
  });

  it('leaves other email as it is, also at the same time', async () => {
    const { send, request, fetch } = await setup(() => Promise.resolve(accepted()));
    await Promise.all([send(), send({ idempotencyKey: TAG }), send()]);
    const tags = fetch.mock.calls.map((_, i) => request(i).body.EmailTags);
    expect(tags.filter(Boolean)).toHaveLength(1);
  });

  it.each([undefined, TAG])('fails the same way, after one request, with the tag %s', async (idempotencyKey) => {
    const refused = await setup(() =>
      Promise.resolve(new Response('{"message":"Slow down"}', { status: 429, headers: { 'x-amzn-errortype': 'TooManyRequestsException:' } })),
    );
    const error = await refused.send({ idempotencyKey }).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(MailProviderError);
    expect(error).toMatchObject({ code: 429, providerCode: 'TooManyRequestsException', permanent: false });
    expect(refused.fetch).toHaveBeenCalledTimes(1);

    const dropped = await setup(() => Promise.reject(new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } })));
    expect(await dropped.send({ idempotencyKey }).catch((err: unknown) => err)).toBeInstanceOf(MailConnectionError);
    expect(dropped.fetch).toHaveBeenCalledTimes(1);

    const never = (_: string, { signal }: RequestInit) =>
      new Promise<Response>((_resolve, reject) => signal!.addEventListener('abort', () => reject(signal!.reason as Error)));
    const slow = await setup(never, 30);
    expect(await slow.send({ idempotencyKey }).catch((err: unknown) => err)).toBeInstanceOf(MailTimeoutError);
    const aborted = await setup(never);
    const reason = await aborted.send({ idempotencyKey, signal: AbortSignal.timeout(30) }).catch((err: unknown) => err);
    expect(reason).toMatchObject({ name: 'TimeoutError' });
    expect([slow, aborted].map(({ fetch }) => fetch.mock.calls.length)).toEqual([1, 1]);
  });
});
