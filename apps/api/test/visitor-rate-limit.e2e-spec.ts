import { networkInterfaces } from 'node:os';
import type { AddressInfo } from 'node:net';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';

// On live, cloudflared runs next to the API and connects from this machine's own address,
// as supertest does here. Cloudflare puts the visitor's address in CF-Connecting-IP.
const runId = Date.now().toString(36);
const LOGIN_LIMIT = 10;

/** This machine's network address: a connection to it doesn't come from the tunnel. */
const networkAddress = Object.values(networkInterfaces())
  .flat()
  .find((a) => a && !a.internal && a.family === 'IPv4')?.address;

describe('Rate limits per visitor (e2e)', () => {
  let app: INestApplication<App>;
  let port: number;

  // A fresh app for each test: limits are kept in its memory.
  beforeEach(async () => {
    const testing = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = setupApp(testing.createNestApplication({ bodyParser: false })) as INestApplication<App>;
    await app.listen(0);
    port = (app.getHttpServer() as unknown as { address(): AddressInfo }).address().port;
  });
  afterEach(() => app.close());

  const login = async (headers: Record<string, string>, host = '127.0.0.1') =>
    (
      await request(`http://${host}:${port}`)
        .post('/v1/auth/login')
        .set(headers)
        .send({ email: `nobody@${runId}.test`, password: 'guess' })
    ).status;
  const useUpLogins = async (headers: Record<string, string>, host?: string) => {
    for (let i = 0; i < LOGIN_LIMIT; i++)
      expect(await login(headers, host)).toBe(401);
    expect(await login(headers, host)).toBe(429);
  };

  it('gives two visitors behind the proxy separate limits', async () => {
    await useUpLogins({ 'CF-Connecting-IP': '203.0.113.1' });
    expect(await login({ 'CF-Connecting-IP': '203.0.113.2' })).toBe(401);
  });

  it.each([
    ['post', '/v1/public/sites/none/checkout', { token: 'x', planId: 'x' }, 10],
    ['post', '/v1/public/sites/none/subscribe', { email: 'bad' }, 10],
    ['post', '/v1/public/forms/00000000-0000-4000-8000-000000000000/submissions', {}, 10],
    ['post', '/v1/auth/signup', {}, 5],
    ['post', '/v1/auth/forgot-password', {}, 5],
    ['post', '/v1/auth/reset-password', {}, 10],
    ['post', '/v1/public/unsubscribe', {}, 20],
  ] as const)('separates visitors on %s %s', async (method, path, body, limit) => {
    const send = async (ip: string) =>
      (
        await request(app.getHttpServer())
          [method](path)
          .set('CF-Connecting-IP', ip)
          .send(body)
      ).status;
    for (let i = 0; i < limit; i++) expect(await send('203.0.113.1')).not.toBe(429);
    expect(await send('203.0.113.1')).toBe(429);
    expect(await send('203.0.113.2')).not.toBe(429);
  });

  it('is not fooled by addresses the visitor adds', async () => {
    // Cloudflare replaces CF-Connecting-IP, but passes on what a visitor put in these.
    for (let i = 0; i < LOGIN_LIMIT; i++)
      expect(
        await login({
          'CF-Connecting-IP': '203.0.113.1',
          'X-Forwarded-For': `198.51.100.${i}, 203.0.113.1`,
          'X-Real-IP': `198.51.100.${i}`,
          Forwarded: `for=198.51.100.${i}`,
        }),
      ).toBe(401);
    expect(
      await login({ 'CF-Connecting-IP': '203.0.113.1', 'X-Forwarded-For': '198.51.100.99' }),
    ).toBe(429);
    // The visitor whose address was used in the made-up headers is not blocked.
    expect(await login({ 'CF-Connecting-IP': '198.51.100.1' })).toBe(401);
  });

  it.skipIf(!networkAddress)(
    'ignores the header on a connection that skips the proxy',
    async () => {
      for (let i = 0; i < LOGIN_LIMIT; i++)
        expect(
          await login({ 'CF-Connecting-IP': `203.0.113.${i}` }, networkAddress),
        ).toBe(401);
      expect(
        await login({ 'CF-Connecting-IP': '203.0.113.99' }, networkAddress),
      ).toBe(429);
      expect(await login({ 'CF-Connecting-IP': '203.0.113.99' })).toBe(401);
    },
  );

  it('counts one IPv6 network as one visitor', async () => {
    for (let i = 0; i < LOGIN_LIMIT; i++)
      expect(await login({ 'CF-Connecting-IP': `2001:db8:1:1::${i + 1}` })).toBe(401);
    expect(await login({ 'CF-Connecting-IP': '2001:db8:1:1:ffff::1' })).toBe(429);
    expect(await login({ 'CF-Connecting-IP': '2001:db8:1:2::1' })).toBe(401);
  });

  it('still limits requests without a proxy, as in local development', async () => {
    await useUpLogins({});
  });

  it("saves the visitor's address with a sign-in", async () => {
    const prisma = app.get(PrismaService);
    const email = `visitor@${runId}.test`;
    try {
      await request(app.getHttpServer())
        .post('/v1/auth/signup')
        .set('CF-Connecting-IP', '203.0.113.7')
        .send({ email, password: 'a-long-test-password' })
        .expect(201);
      const session = await prisma.session.findFirstOrThrow({ where: { user: { email } } });
      expect(session.ipAddress).toBe('203.0.113.7');
    } finally {
      await prisma.user.deleteMany({ where: { email } });
    }
  });
});
