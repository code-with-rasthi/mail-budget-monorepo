import type { CookieOptions, Response } from 'express';
import {
  clearOAuthCookie,
  clearSessionCookies,
  readOAuthCookie,
  safeRedirectPath,
  setOAuthCookie,
  setSessionCookies,
} from './cookies.js';

function fakeResponse() {
  const set: Array<{ name: string; value: string; options: CookieOptions }> =
    [];
  const cleared: Array<{ name: string; options: CookieOptions }> = [];
  const res = {
    cookie: (name: string, value: string, options: CookieOptions) => {
      set.push({ name, value, options });
      return res;
    },
    clearCookie: (name: string, options: CookieOptions) => {
      cleared.push({ name, options });
      return res;
    },
  } as unknown as Response;
  return { res, set, cleared };
}

describe('safeRedirectPath', () => {
  it.each(['/', '/dashboard', '/posts?id=1'])('keeps %s', (p) =>
    expect(safeRedirectPath(p)).toBe(p),
  );
  it.each([
    '//evil.com',
    '/\\evil.com',
    'https://evil.com',
    'dashboard',
    '',
    undefined,
    ['/a'],
  ])('replaces %s with /', (p) => expect(safeRedirectPath(p)).toBe('/'));
});

describe('readOAuthCookie', () => {
  it('parses a valid cookie', () => {
    const tx = {
      provider: 'google',
      state: 's',
      verifier: 'v',
      redirectTo: '/',
    };
    expect(readOAuthCookie(JSON.stringify(tx))).toEqual(tx);
  });
  it('returns null for missing, malformed or partial values', () => {
    expect(readOAuthCookie(undefined)).toBeNull();
    expect(readOAuthCookie('{nope')).toBeNull();
    expect(readOAuthCookie(JSON.stringify({ provider: 'google' }))).toBeNull();
  });
});

describe('cookie names and attributes', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('exports __Host- cookie constants when NODE_ENV=production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.resetModules();
    const cookies = await import('./cookies.js');
    expect(cookies.ACCESS_COOKIE).toBe('__Host-mb_access');
    expect(cookies.REFRESH_COOKIE).toBe('__Host-mb_refresh');
    expect(cookies.OAUTH_COOKIE).toBe('__Host-mb_oauth');
  });

  it('exports unprefixed cookie constants in development', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.resetModules();
    const cookies = await import('./cookies.js');
    expect(cookies.ACCESS_COOKIE).toBe('mb_access');
    expect(cookies.REFRESH_COOKIE).toBe('mb_refresh');
    expect(cookies.OAUTH_COOKIE).toBe('mb_oauth');
  });

  it('sets __Host- session cookies with Secure, HttpOnly, Path=/ and no Domain in production, and clears legacy names', () => {
    const { res, set, cleared } = fakeResponse();
    setSessionCookies(
      res,
      { accessToken: 'a-tok', refreshToken: 'r-tok' },
      true,
    );
    expect(set.map((c) => c.name)).toEqual([
      '__Host-mb_access',
      '__Host-mb_refresh',
    ]);
    for (const c of set) {
      expect(c.options).toMatchObject({
        httpOnly: true,
        secure: true,
        sameSite: 'lax',
        path: '/',
      });
      expect(c.options.domain).toBeUndefined();
    }
    expect(cleared).toEqual([
      {
        name: 'mb_access',
        options: { httpOnly: true, secure: true, sameSite: 'lax', path: '/' },
      },
      {
        name: 'mb_refresh',
        options: {
          httpOnly: true,
          secure: true,
          sameSite: 'lax',
          path: '/v1/auth',
        },
      },
    ]);
  });

  it('clears both __Host- and legacy session cookies on logout in production', () => {
    const { res, cleared } = fakeResponse();
    clearSessionCookies(res, true);
    expect(cleared).toEqual([
      {
        name: '__Host-mb_access',
        options: { httpOnly: true, secure: true, sameSite: 'lax', path: '/' },
      },
      {
        name: '__Host-mb_refresh',
        options: { httpOnly: true, secure: true, sameSite: 'lax', path: '/' },
      },
      {
        name: 'mb_access',
        options: { httpOnly: true, secure: true, sameSite: 'lax', path: '/' },
      },
      {
        name: 'mb_refresh',
        options: {
          httpOnly: true,
          secure: true,
          sameSite: 'lax',
          path: '/v1/auth',
        },
      },
    ]);
  });

  it('uses unprefixed session and OAuth cookies in development', () => {
    const { res, set, cleared } = fakeResponse();
    setSessionCookies(
      res,
      { accessToken: 'a-tok', refreshToken: 'r-tok' },
      false,
    );
    expect(set.map((c) => [c.name, c.options.secure, c.options.path])).toEqual([
      ['mb_access', false, '/'],
      ['mb_refresh', false, '/v1/auth'],
    ]);
    expect(cleared).toEqual([]);

    clearSessionCookies(res, false);
    expect(
      cleared.map((c) => [c.name, c.options.secure, c.options.path]),
    ).toEqual([
      ['mb_access', false, '/'],
      ['mb_refresh', false, '/v1/auth'],
    ]);

    const tx = {
      provider: 'google',
      state: 'state1234567890abcdef',
      verifier: 'v',
      redirectTo: '/dashboard',
    };
    setOAuthCookie(res, tx, false);
    clearOAuthCookie(res, tx.state, false);
    expect(set.at(-1)?.name).toBe('mb_oauth_state1234567890a');
    expect(set.at(-1)?.options).toMatchObject({
      httpOnly: true,
      secure: false,
      sameSite: 'lax',
      path: '/v1/auth',
    });
    expect(cleared.at(-1)).toEqual({
      name: 'mb_oauth_state1234567890a',
      options: {
        httpOnly: true,
        secure: false,
        sameSite: 'lax',
        path: '/v1/auth',
      },
    });
  });

  it('sets and clears __Host- OAuth cookie with Secure, HttpOnly, Path=/ and no Domain in production', () => {
    const { res, set, cleared } = fakeResponse();
    const tx = {
      provider: 'google',
      state: 'state1234567890abcdef',
      verifier: 'v',
      redirectTo: '/dashboard',
    };
    setOAuthCookie(res, tx, true);
    expect(set).toHaveLength(1);
    expect(set[0].name).toBe('__Host-mb_oauth_state1234567890a');
    expect(set[0].options).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
    });
    expect(set[0].options.domain).toBeUndefined();

    clearOAuthCookie(res, tx.state, true);
    expect(cleared).toEqual([
      {
        name: '__Host-mb_oauth_state1234567890a',
        options: { httpOnly: true, secure: true, sameSite: 'lax', path: '/' },
      },
      {
        name: 'mb_oauth_state1234567890a',
        options: {
          httpOnly: true,
          secure: true,
          sameSite: 'lax',
          path: '/v1/auth',
        },
      },
    ]);
  });
});
