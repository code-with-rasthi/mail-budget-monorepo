import type { ExecutionContext } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { CsrfGuard } from './csrf.guard.js';

const web = 'https://app.example.test';
const guard = new CsrfGuard({
  get: () => `${web}/`,
} as unknown as ConfigService<Env, true>);

function allowed(
  headers: Record<string, string>,
  {
    method = 'POST',
    url = '/v1/auth/logout',
    cookies = { mb_access: 'token' } as Record<string, string>,
  } = {},
) {
  const req = { method, originalUrl: url, cookies, headers };
  const ctx = { switchToHttp: () => ({ getRequest: () => req }) };
  try {
    return guard.canActivate(ctx as unknown as ExecutionContext);
  } catch {
    return false;
  }
}

describe('CsrfGuard', () => {
  it.each([
    [{ origin: web }, true],
    [{ origin: 'https://evil.example.test' }, false],
    [{ origin: `${web}.evil.test` }, false],
    [{ origin: 'null' }, false],
    // Origin decides when it is there.
    [
      {
        origin: 'https://evil.example.test',
        'content-type': 'application/json',
      },
      false,
    ],
    [
      { origin: 'https://evil.example.test', 'sec-fetch-site': 'same-origin' },
      false,
    ],
    [{ 'sec-fetch-site': 'same-origin' }, true],
    [{ 'sec-fetch-site': 'none' }, true],
    [
      { 'sec-fetch-site': 'same-site', 'content-type': 'application/json' },
      false,
    ],
    [{ 'sec-fetch-site': 'cross-site' }, false],
    [{ 'content-type': 'application/json' }, true],
    [{ 'content-type': 'Application/JSON; charset=utf-8' }, true],
    [{ 'content-type': 'text/plain; application/json' }, false],
    [{ 'content-type': 'application/x-www-form-urlencoded' }, false],
    [{}, false],
  ] as [Record<string, string>, boolean][])('%j: %s', (headers, expected) =>
    expect(allowed(headers)).toBe(expected),
  );

  it('checks the refresh cookie too, and nothing without a staff cookie', () => {
    const headers = { origin: 'https://evil.example.test' };
    expect(allowed(headers, { cookies: { mb_refresh: 'token' } })).toBe(false);
    expect(allowed(headers, { cookies: { other: 'token' } })).toBe(true);
    expect(allowed(headers, { cookies: {} })).toBe(true);
  });

  it('leaves reading and the public routes alone', () => {
    const headers = { origin: 'https://evil.example.test' };
    expect(allowed(headers, { method: 'GET' })).toBe(true);
    expect(allowed(headers, { url: '/v1/public/unsubscribe' })).toBe(true);
    expect(allowed(headers, { url: '/v1/publications' })).toBe(false);
  });
});
