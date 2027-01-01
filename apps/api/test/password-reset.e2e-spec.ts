import { INestApplication } from '@nestjs/common';
import { InMemoryMailTransport, MailTransport } from '@nestjs/mail';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { TokenService } from '../src/auth/token.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';

const origin = process.env.WEB_ORIGIN ?? 'http://localhost:3000';
const runId = `reset-${Date.now().toString(36)}`;
const emailFor = (name: string) => `${name}@${runId}.test`;
const oldPassword = 'the-old-password';
const newPassword = 'a-brand-new-password';

async function createApp(opts: { throttle: boolean }) {
  let builder = Test.createTestingModule({ imports: [AppModule] });
  if (!opts.throttle)
    builder = builder
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true });
  const app = setupApp(
    (await builder.compile()).createNestApplication({ bodyParser: false }),
  ) as INestApplication<App>;
  await app.init();
  return app;
}

const cookieValue = (res: request.Response, name: string) =>
  ((res.headers['set-cookie'] as unknown as string[] | undefined) ?? [])
    .find((c) => c.startsWith(`${name}=`))
    ?.split(';')[0]
    .slice(name.length + 1);

describe('Password reset (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let mailbox: InMemoryMailTransport;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createApp({ throttle: false });
    prisma = app.get(PrismaService);
    mailbox = app.get(MailTransport);
  });

  afterAll(async () => {
    await prisma.user.deleteMany({
      where: { email: { endsWith: `@${runId}.test` } },
    });
    await app.close();
  });

  const signUp = (email: string) =>
    http()
      .post('/v1/auth/signup')
      .send({ email, password: oldPassword })
      .expect(201);
  const forgot = (email: string) =>
    http().post('/v1/auth/forgot-password').send({ email });
  const reset = (token: string, password = newPassword) =>
    http().post('/v1/auth/reset-password').send({ token, password });
  const login = (email: string, password: string) =>
    http().post('/v1/auth/login').send({ email, password });

  const mailTo = (email: string) => mailbox.filter({ to: email });

  /** Requests a link and reads its token from the email. */
  async function requestToken(email: string) {
    const before = mailTo(email).length;
    await forgot(email).expect(204);
    await vi.waitFor(() => expect(mailTo(email)).toHaveLength(before + 1), {
      timeout: 5000,
    });
    const token = /\/reset-password#token=([\w-]+)/.exec(
      mailTo(email).at(-1)!.text!,
    )?.[1];
    expect(token).toBeTruthy();
    return token!;
  }

  /** Moves the last request back in time, past the one-minute wait. */
  const skipWait = (email: string) =>
    prisma.passwordReset.updateMany({
      where: { user: { email } },
      data: { requestedAt: new Date(Date.now() - 61_000) },
    });

  async function expectInvalid(token: string) {
    const res = await reset(token, 'should-not-be-saved').expect(400);
    expect(res.body.code).toBe('password_reset_invalid');
  }

  it('sets the password, signs out every device and verifies the email', async () => {
    const email = emailFor('ada');
    const devices = [
      await signUp(email),
      await login(email, oldPassword).expect(200),
    ];
    const token = await requestToken(email);

    const stored = await prisma.passwordReset.findFirstOrThrow({
      where: { user: { email } },
    });
    expect(stored.tokenHash).toBe(app.get(TokenService).hash(token));

    const res = await reset(token).expect(204);
    expect(cookieValue(res, 'mb_access')).toBe('');
    expect(cookieValue(res, 'mb_refresh')).toBe('');

    for (const device of devices) {
      await http()
        .get('/v1/auth/me')
        .set('Cookie', `mb_access=${cookieValue(device, 'mb_access')}`)
        .expect(401);
      await http()
        .post('/v1/auth/refresh')
        .set('Cookie', `mb_refresh=${cookieValue(device, 'mb_refresh')}`)
        .set('Origin', origin)
        .expect(401);
    }
    await login(email, oldPassword).expect(401);
    const me = await login(email, newPassword).expect(200);
    expect(me.body.emailVerified).toBe(true);
  });

  it('gives an unknown email the same answer and sends nothing', async () => {
    const email = emailFor('known');
    await signUp(email);
    const known = await forgot(email);
    const unknown = await forgot(emailFor('nobody'));
    expect([unknown.status, unknown.text]).toEqual([known.status, known.text]);
    expect(unknown.status).toBe(204);
    await vi.waitFor(() => expect(mailTo(email)).toHaveLength(1));
    expect(mailTo(emailFor('nobody'))).toEqual([]);
  });

  it('refuses an expired link', async () => {
    const email = emailFor('expired');
    await signUp(email);
    const token = await requestToken(email);
    await prisma.passwordReset.updateMany({
      where: { user: { email } },
      data: { expiresAt: new Date(Date.now() - 1) },
    });
    await expectInvalid(token);
    await login(email, oldPassword).expect(200);
  });

  it('refuses a used link and a made-up one', async () => {
    const email = emailFor('reused');
    await signUp(email);
    const token = await requestToken(email);
    await reset(token).expect(204);
    await expectInvalid(token);
    await expectInvalid('made-up-token');
    await login(email, newPassword).expect(200);
  });

  it('lets only one of two simultaneous resets win', async () => {
    const email = emailFor('race');
    await signUp(email);
    const token = await requestToken(email);
    const results = await Promise.all([
      reset(token, 'first-password'),
      reset(token, 'second-password'),
    ]);
    expect(results.map((r) => r.status).toSorted((a, b) => a - b)).toEqual([204, 400]);
  });

  it('a new link replaces the old one', async () => {
    const email = emailFor('superseded');
    await signUp(email);
    const older = await requestToken(email);
    await skipWait(email);
    const newer = await requestToken(email);
    await expectInvalid(older);
    await reset(newer).expect(204);
  });

  it('sends one email when asked several times at once', async () => {
    const email = emailFor('flood');
    await signUp(email);
    await Promise.all([forgot(email), forgot(email), forgot(email)]);
    await vi.waitFor(() => expect(mailTo(email)).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(mailTo(email)).toHaveLength(1);
  });

  it('uses the sign-up password rules, and keeps the link after a mistake', async () => {
    const email = emailFor('rules');
    await signUp(email);
    const token = await requestToken(email);
    const res = await reset(token, 'short').expect(400);
    expect(res.body.fieldErrors).toEqual([
      { path: 'password', message: 'Password must be at least 8 characters' },
    ]);
    await reset(token).expect(204);
  });

  it('lets a Google-only user add a password and keeps Google linked', async () => {
    const email = emailFor('google');
    const user = await prisma.user.create({
      data: {
        email,
        emailVerifiedAt: new Date(),
        accounts: {
          create: { provider: 'GOOGLE', providerAccountId: `acct-${runId}` },
        },
      },
    });
    await reset(await requestToken(email)).expect(204);
    const me = await login(email, newPassword).expect(200);
    expect(me.body).toMatchObject({
      id: user.id,
      hasPassword: true,
      providers: ['google'],
    });
  });
});

describe('Password reset rate limits (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    app = await createApp({ throttle: true });
  });
  afterAll(() => app.close());

  it.each([
    ['forgot-password', 5, { email: emailFor('brute') }, 204],
    ['reset-password', 10, { token: 'guess', password: newPassword }, 400],
  ])('limits %s to %i a minute', async (route, limit, body, status) => {
    const attempt = () =>
      request(app.getHttpServer()).post(`/v1/auth/${route}`).send(body);
    for (let i = 0; i < limit; i++)
      expect((await attempt()).status).toBe(status);
    expect((await attempt()).status).toBe(429);
  });
});
