import { readOAuthCookie, safeRedirectPath } from './cookies.js';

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
