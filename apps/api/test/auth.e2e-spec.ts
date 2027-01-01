import { INestApplication, StandardSchemaValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_PIPE } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { AuthGuard } from '../src/auth/auth.guard.js';
import { AuthModule } from '../src/auth/auth.module.js';
import {
  OAuthProviders,
  type OAuthProfile,
} from '../src/auth/oauth-providers.js';
import { HttpErrorFilter, validationException } from '../src/common/errors.js';
import { validateEnv } from '../src/config/env.js';
import { PrismaModule } from '../src/prisma/prisma.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';

// Every test user gets an address under this domain and is deleted afterwards.
// The API's own host (API_URL); Google sends the browser back there.
const API_HOST = 'localhost:4000';
const runId = Date.now().toString(36);
const emailFor = (name: string) => `${name}@${runId}.test`;

// Stands in for Google so the test never leaves the machine.
let nextProfile: OAuthProfile;
const fakeProviders = {
  enabled: () => ['google'],
  authorizeUrl: (p: string, state: string, challenge: string) =>
    `https://provider.test/${p}?state=${state}&code_challenge=${challenge}`,
  fetchProfile: vi.fn(async () => nextProfile),
};

const cookiesOf = (res: request.Response): string[] =>
  (res.headers['set-cookie'] as unknown as string[] | undefined) ?? [];
const cookieValue = (res: request.Response, name: string) =>
  cookiesOf(res)
    .find((c) => c.startsWith(`${name}=`))
    ?.split(';')[0]
    .slice(name.length + 1);

async function createApp(opts: { throttle: boolean }) {
  let builder = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(OAuthProviders)
    .useValue(fakeProviders);
  if (!opts.throttle)
    builder = builder
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true });
  const app = setupApp(
    (await builder.compile()).createNestApplication(),
  ) as INestApplication<App>;
  await app.init();
  return app;
}

describe('Auth (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createApp({ throttle: false });
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await prisma.user.deleteMany({
      where: { email: { endsWith: `@${runId}.test` } },
    });
    await app.close();
  });

  /** Runs the Google redirect + callback and returns the callback response. */
  async function googleSignIn(
    profile: OAuthProfile,
    redirectTo = '/dashboard',
  ) {
    nextProfile = profile;
    const start = await http()
      .get(`/v1/auth/google?redirectTo=${redirectTo}`)
      .set('Host', API_HOST)
      .expect(302);
    const state = new URL(start.headers.location as string).searchParams.get(
      'state',
    );
    return http()
      .get(`/v1/auth/google/callback?code=abc&state=${state}`)
      .set(
        'Cookie',
        cookiesOf(start).map((c) => c.split(';')[0]),
      );
  }

  const googleProfile = (over: Partial<OAuthProfile> = {}): OAuthProfile => ({
    providerAccountId: `acct-${Math.random()}`,
    email: emailFor('ada'),
    emailVerified: true,
    name: 'Ada',
    avatarUrl: null,
    ...over,
  });

  describe('general', () => {
    it('lists the enabled providers', () =>
      http()
        .get('/v1/auth/providers')
        .expect(200)
        .expect({ providers: ['google'] }));

    it('404s on a provider that is not offered', () =>
      http().get('/v1/auth/github').expect(404));

    it('requires a token for /auth/me', () =>
      http().get('/v1/auth/me').expect(401));
  });

  describe('email and password', () => {
    const password = 'a-long-enough-password';

    it('signs up, returns the user and sets session cookies', async () => {
      const res = await http()
        .post('/v1/auth/signup')
        .send({
          email: `  ${emailFor('Lin').toUpperCase()} `,
          password,
          name: 'Lin',
        })
        .expect(201);
      expect(res.body).toMatchObject({
        email: emailFor('lin'), // trimmed and lower-cased
        name: 'Lin',
        emailVerified: false,
        hasPassword: true,
        providers: [],
        publications: [],
      });
      expect(res.body).not.toHaveProperty('passwordHash');

      const access = cookieValue(res, 'mb_access');
      await http()
        .get('/v1/auth/me')
        .set('Cookie', `mb_access=${access}`)
        .expect(200);
    });

    it('refuses a second sign-up with the same email', () =>
      http()
        .post('/v1/auth/signup')
        .send({ email: emailFor('lin'), password })
        .expect(409));

    it('validates the body', async () => {
      const res = await http()
        .post('/v1/auth/signup')
        .send({ email: 'not-an-email', password: 'short' })
        .expect(400);
      expect(JSON.stringify(res.body)).toMatch(/valid email/);
      expect(JSON.stringify(res.body)).toMatch(/at least 8/);
    });

    it('logs in with the right password', async () => {
      const res = await http()
        .post('/v1/auth/login')
        .send({ email: emailFor('LIN'), password })
        .expect(200);
      expect(res.body.email).toBe(emailFor('lin'));
      expect(cookieValue(res, 'mb_refresh')).toBeTruthy();
    });

    it('gives the same error for a wrong password and an unknown email', async () => {
      const wrong = await http()
        .post('/v1/auth/login')
        .send({ email: emailFor('lin'), password: 'nope-nope' })
        .expect(401);
      const unknown = await http()
        .post('/v1/auth/login')
        .send({ email: emailFor('nobody'), password })
        .expect(401);
      expect(wrong.body.message).toBe(unknown.body.message);
    });
  });

  describe('Google', () => {
    it('signs up a new user, then refreshes and logs out', async () => {
      const profile = googleProfile();
      const res = await googleSignIn(profile);
      expect(res.status).toBe(302);
      expect(res.headers.location).toBe('http://localhost:3000/onboarding');
      const access = cookieValue(res, 'mb_access')!;
      const refresh = cookieValue(res, 'mb_refresh')!;
      expect(cookiesOf(res).find((c) => c.startsWith('mb_access='))).toMatch(
        /HttpOnly/,
      );

      const me = await http()
        .get('/v1/auth/me')
        .set('Cookie', `mb_access=${access}`)
        .expect(200);
      expect(me.body).toMatchObject({
        email: profile.email,
        emailVerified: true,
        hasPassword: false,
        providers: ['google'],
      });

      // Bearer header works too.
      await http()
        .get('/v1/auth/me')
        .set('Authorization', `Bearer ${access}`)
        .expect(200);

      // Refresh rotates the token; the old one is dead afterwards.
      const refreshed = await http()
        .post('/v1/auth/refresh')
        .set('Cookie', `mb_refresh=${refresh}`)
        .expect(200);
      const newRefresh = cookieValue(refreshed, 'mb_refresh')!;
      expect(newRefresh).not.toBe(refresh);
      const late = await http()
        .post('/v1/auth/refresh')
        .set('Cookie', `mb_refresh=${refresh}`)
        .expect(401);
      // A late duplicate must not wipe the cookies the first request just renewed.
      expect(cookiesOf(late)).toEqual([]);

      // Logout revokes the session.
      await http()
        .post('/v1/auth/logout')
        .set('Cookie', `mb_refresh=${newRefresh}`)
        .expect(204);
      await http()
        .post('/v1/auth/refresh')
        .set('Cookie', `mb_refresh=${newRefresh}`)
        .expect(401);
    });

    it('returns a new invited user to their invitation after signing in', async () => {
      const destination = '/invitations/' + 'example-token-'.repeat(3);
      const res = await googleSignIn(
        googleProfile({ email: emailFor('invitee') }),
        destination,
      );
      expect(res.headers.location).toBe('http://localhost:3000' + destination);
    });

    it('sends a returning user to the page they asked for', async () => {
      const profile = googleProfile({ email: emailFor('grace') });
      await googleSignIn(profile);
      const again = await googleSignIn(profile, '/posts');
      expect(again.headers.location).toBe('http://localhost:3000/posts');
    });

    it('a Google-only user cannot log in with a password', () =>
      http()
        .post('/v1/auth/login')
        .send({ email: emailFor('grace'), password: 'anything-at-all' })
        .expect(401));

    it('takes over an unverified email sign-up: drops its password and sessions', async () => {
      const email = emailFor('mallory-target');
      const squatter = await http()
        .post('/v1/auth/signup')
        .send({ email, password: 'squatters-password' })
        .expect(201);
      const squatterRefresh = cookieValue(squatter, 'mb_refresh');

      const res = await googleSignIn(googleProfile({ email }));
      expect(res.headers.location).toBe('http://localhost:3000/dashboard'); // existing account, not onboarding

      await http()
        .post('/v1/auth/refresh')
        .set('Cookie', `mb_refresh=${squatterRefresh}`)
        .expect(401);
      await http()
        .post('/v1/auth/login')
        .send({ email, password: 'squatters-password' })
        .expect(401);
      const me = await http()
        .get('/v1/auth/me')
        .set('Cookie', `mb_access=${cookieValue(res, 'mb_access')}`)
        .expect(200);
      expect(me.body).toMatchObject({
        emailVerified: true,
        hasPassword: false,
        providers: ['google'],
      });
      expect(await prisma.user.count({ where: { email } })).toBe(1);
    });

    it('refuses an unverified Google email', async () => {
      const res = await googleSignIn(
        googleProfile({ email: emailFor('eve'), emailVerified: false }),
      );
      expect(res.headers.location).toBe(
        'http://localhost:3000/login?error=email_not_verified',
      );
      expect(
        await prisma.user.count({ where: { email: emailFor('eve') } }),
      ).toBe(0);
    });

    it('rejects a callback whose state does not match', async () => {
      const start = await http()
        .get('/v1/auth/google')
        .set('Host', API_HOST)
        .expect(302);
      const res = await http()
        .get('/v1/auth/google/callback?code=abc&state=forged')
        .set(
          'Cookie',
          cookiesOf(start).map((c) => c.split(';')[0]),
        )
        .expect(302);
      expect(res.headers.location).toBe(
        'http://localhost:3000/login?error=invalid_state',
      );
    });

    it('keeps an earlier sign-in valid when a second one is started', async () => {
      nextProfile = googleProfile({ email: emailFor('tabs') });
      const start = () =>
        http().get('/v1/auth/google').set('Host', API_HOST).expect(302);
      const first = await start();
      const second = await start(); // e.g. a second tab or a retry
      const stateOf = (r: request.Response) =>
        new URL(r.headers.location as string).searchParams.get('state');
      const res = await http()
        .get(`/v1/auth/google/callback?code=abc&state=${stateOf(first)}`)
        .set(
          'Cookie',
          [...cookiesOf(first), ...cookiesOf(second)].map(
            (c) => c.split(';')[0],
          ),
        )
        .expect(302);
      expect(res.headers.location).toBe('http://localhost:3000/onboarding');
    });

    it('moves a sign-in started on another host name to API_URL first', async () => {
      const res = await http()
        .get('/v1/auth/google?redirectTo=/posts')
        .set('Host', '127.0.0.1:4000')
        .expect(302);
      expect(res.headers.location).toBe(
        'http://localhost:4000/v1/auth/google?redirectTo=/posts',
      );
      expect(cookiesOf(res)).toEqual([]);
    });

    it('ignores an open-redirect attempt', async () => {
      const profile = googleProfile({ email: emailFor('oscar') });
      await googleSignIn(profile);
      const res = await googleSignIn(profile, '//evil.com');
      expect(res.headers.location).toBe('http://localhost:3000/');
    });
  });
});

const cookieHeader = (res: request.Response, name: string) =>
  cookiesOf(res).find((c) => c.startsWith(`${name}=`));

function expectHostCookie(header: string | undefined) {
  expect(header).toBeDefined();
  expect(header).toMatch(/;\s*Secure\b/);
  expect(header).toMatch(/;\s*HttpOnly\b/);
  expect(header).toMatch(/;\s*Path=\/(?:;|$)/);
  expect(header).toMatch(/;\s*SameSite=Lax\b/);
  expect(header).not.toMatch(/;\s*Domain=/i);
}

describe('Auth cookies in production (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    const mod = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          cache: true,
          validate: (cfg) => validateEnv({ ...cfg, NODE_ENV: 'production' }),
        }),
        PrismaModule,
        AuthModule,
      ],
      providers: [
        { provide: APP_GUARD, useExisting: AuthGuard },
        {
          provide: APP_PIPE,
          useValue: new StandardSchemaValidationPipe({
            exceptionFactory: validationException,
          }),
        },
        { provide: APP_FILTER, useClass: HttpErrorFilter },
      ],
    })
      .overrideProvider(OAuthProviders)
      .useValue(fakeProviders)
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = setupApp(mod.createNestApplication()) as INestApplication<App>;
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await prisma.user.deleteMany({
      where: { email: { endsWith: `@${runId}.test` } },
    });
    await app.close();
  });

  it('uses __Host- cookies for login, refresh and logout, rejects old names, and clears legacy cookies', async () => {
    const email = emailFor('prod-user');
    const password = 'a-long-enough-password';

    const signedUp = await http()
      .post('/v1/auth/signup')
      .send({ email, password, name: 'Prod' })
      .expect(201);
    expectHostCookie(cookieHeader(signedUp, '__Host-mb_access'));
    expectHostCookie(cookieHeader(signedUp, '__Host-mb_refresh'));
    expect(cookieValue(signedUp, 'mb_access')).toBe('');
    expect(cookieValue(signedUp, 'mb_refresh')).toBe('');

    const loggedIn = await http()
      .post('/v1/auth/login')
      .send({ email, password })
      .expect(200);
    expectHostCookie(cookieHeader(loggedIn, '__Host-mb_access'));
    expectHostCookie(cookieHeader(loggedIn, '__Host-mb_refresh'));
    expect(cookieValue(loggedIn, 'mb_access')).toBe('');
    expect(cookieValue(loggedIn, 'mb_refresh')).toBe('');

    const access = cookieValue(loggedIn, '__Host-mb_access')!;
    const refresh = cookieValue(loggedIn, '__Host-mb_refresh')!;
    expect(access).toBeTruthy();
    expect(refresh).toBeTruthy();

    // Old-name cookies are rejected in production (prevents cookie tossing).
    await http()
      .get('/v1/auth/me')
      .set('Cookie', `mb_access=${access}`)
      .expect(401);
    await http()
      .post('/v1/auth/refresh')
      .set('Cookie', `mb_refresh=${refresh}`)
      .expect(401);

    // __Host- cookies work for authenticated routes and refresh.
    await http()
      .get('/v1/auth/me')
      .set('Cookie', `__Host-mb_access=${access}`)
      .expect(200);

    const refreshed = await http()
      .post('/v1/auth/refresh')
      .set('Cookie', `__Host-mb_refresh=${refresh}`)
      .expect(200);
    expectHostCookie(cookieHeader(refreshed, '__Host-mb_access'));
    expectHostCookie(cookieHeader(refreshed, '__Host-mb_refresh'));
    expect(cookieValue(refreshed, 'mb_access')).toBe('');
    expect(cookieValue(refreshed, 'mb_refresh')).toBe('');
    const newRefresh = cookieValue(refreshed, '__Host-mb_refresh')!;
    expect(newRefresh).not.toBe(refresh);

    // Logout revokes the session and clears both __Host- and old names.
    const loggedOut = await http()
      .post('/v1/auth/logout')
      .set('Cookie', `__Host-mb_refresh=${newRefresh}`)
      .expect(204);
    expectHostCookie(cookieHeader(loggedOut, '__Host-mb_access'));
    expectHostCookie(cookieHeader(loggedOut, '__Host-mb_refresh'));
    expect(cookieValue(loggedOut, '__Host-mb_access')).toBe('');
    expect(cookieValue(loggedOut, '__Host-mb_refresh')).toBe('');
    expect(cookieValue(loggedOut, 'mb_access')).toBe('');
    expect(cookieValue(loggedOut, 'mb_refresh')).toBe('');
    expect(cookieHeader(loggedOut, 'mb_refresh')).toMatch(
      /;\s*Path=\/v1\/auth(?:;|$)/,
    );

    await http()
      .post('/v1/auth/refresh')
      .set('Cookie', `__Host-mb_refresh=${newRefresh}`)
      .expect(401);
  });

  it('uses __Host- OAuth state cookies and rejects old-name OAuth state cookies', async () => {
    nextProfile = {
      providerAccountId: `prod-acct-${runId}`,
      email: emailFor('prod-google'),
      emailVerified: true,
      name: 'Prod Google',
      avatarUrl: null,
    };

    const start = await http()
      .get('/v1/auth/google?redirectTo=/dashboard')
      .set('Host', API_HOST)
      .expect(302);
    const state = new URL(start.headers.location as string).searchParams.get(
      'state',
    )!;
    const oauthName = `__Host-mb_oauth_${state.slice(0, 16)}`;
    const oauthHeader = cookieHeader(start, oauthName);
    expectHostCookie(oauthHeader);

    // An old-name cookie carrying the same payload is rejected in production.
    const oauthVal = cookieValue(start, oauthName)!;
    const legacyAttempt = await http()
      .get(`/v1/auth/google/callback?code=abc&state=${state}`)
      .set('Cookie', `mb_oauth_${state.slice(0, 16)}=${oauthVal}`)
      .expect(302);
    expect(legacyAttempt.headers.location).toBe(
      'http://localhost:3000/login?error=invalid_state',
    );

    const callback = await http()
      .get(`/v1/auth/google/callback?code=abc&state=${state}`)
      .set('Cookie', `${oauthName}=${oauthVal}`)
      .expect(302);
    expect(callback.headers.location).toBe('http://localhost:3000/onboarding');
    expectHostCookie(cookieHeader(callback, oauthName));
    expect(cookieValue(callback, oauthName)).toBe('');
    expectHostCookie(cookieHeader(callback, '__Host-mb_access'));
    expectHostCookie(cookieHeader(callback, '__Host-mb_refresh'));
    expect(cookieValue(callback, 'mb_access')).toBe('');
    expect(cookieValue(callback, 'mb_refresh')).toBe('');
  });
});

describe('Auth rate limits (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    app = await createApp({ throttle: true });
  });
  afterAll(() => app.close());

  it('blocks the 11th login attempt in a minute', async () => {
    const attempt = () =>
      request(app.getHttpServer())
        .post('/v1/auth/login')
        .send({ email: emailFor('brute'), password: 'guess' });
    for (let i = 0; i < 10; i++) expect((await attempt()).status).toBe(401);
    expect((await attempt()).status).toBe(429);
  });
});
