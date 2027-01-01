import type { CookieOptions, Response } from 'express';
import type { IssuedTokens } from './auth.service.js';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  REFRESH_TOKEN_TTL_MS,
} from './token.service.js';

const LEGACY_ACCESS_COOKIE = 'mb_access';
const LEGACY_REFRESH_COOKIE = 'mb_refresh';
const LEGACY_OAUTH_COOKIE = 'mb_oauth';

const HOST_PREFIX = '__Host-';
const LEGACY_AUTH_PATH = '/v1/auth';
const PRODUCTION_COOKIES = process.env.NODE_ENV === 'production';

/**
 * In production (HTTPS), staff cookies use the __Host- prefix so sibling
 * subdomains (published writer sites) can't plant parent-domain cookies
 * (cookie tossing). Browsers require __Host- cookies to have Secure, Path=/,
 * and no Domain attribute. Plain-HTTP dev keeps the unprefixed names.
 */
export function accessCookieName(secure: boolean): string {
  return secure
    ? `${HOST_PREFIX}${LEGACY_ACCESS_COOKIE}`
    : LEGACY_ACCESS_COOKIE;
}

export function refreshCookieName(secure: boolean): string {
  return secure
    ? `${HOST_PREFIX}${LEGACY_REFRESH_COOKIE}`
    : LEGACY_REFRESH_COOKIE;
}

export function oauthCookiePrefix(secure: boolean): string {
  return secure
    ? `${HOST_PREFIX}${LEGACY_OAUTH_COOKIE}`
    : LEGACY_OAUTH_COOKIE;
}

export const ACCESS_COOKIE = accessCookieName(PRODUCTION_COOKIES);
export const REFRESH_COOKIE = refreshCookieName(PRODUCTION_COOKIES);
export const OAUTH_COOKIE = oauthCookiePrefix(PRODUCTION_COOKIES);

/**
 * HttpOnly so page scripts can't read them; SameSite=Lax so they ride along on
 * the redirect back from Google but not on cross-site POSTs. In production the
 * __Host- prefix requires Path=/ on every cookie; locally over HTTP the refresh
 * and OAuth cookies stay scoped to /v1/auth.
 */
function base(secure: boolean): CookieOptions {
  return { httpOnly: true, secure, sameSite: 'lax' };
}

function clearLegacySessionCookies(res: Response) {
  res.clearCookie(LEGACY_ACCESS_COOKIE, { ...base(true), path: '/' });
  res.clearCookie(LEGACY_REFRESH_COOKIE, {
    ...base(true),
    path: LEGACY_AUTH_PATH,
  });
}

export function setSessionCookies(
  res: Response,
  tokens: IssuedTokens,
  secure: boolean,
) {
  res.cookie(accessCookieName(secure), tokens.accessToken, {
    ...base(secure),
    path: '/',
    maxAge: ACCESS_TOKEN_TTL_SECONDS * 1000,
  });
  res.cookie(refreshCookieName(secure), tokens.refreshToken, {
    ...base(secure),
    path: secure ? '/' : LEGACY_AUTH_PATH,
    maxAge: REFRESH_TOKEN_TTL_MS,
  });
  if (secure) clearLegacySessionCookies(res);
}

export function clearSessionCookies(res: Response, secure: boolean) {
  res.clearCookie(accessCookieName(secure), { ...base(secure), path: '/' });
  res.clearCookie(refreshCookieName(secure), {
    ...base(secure),
    path: secure ? '/' : LEGACY_AUTH_PATH,
  });
  if (secure) clearLegacySessionCookies(res);
}

/** Short-lived cookie that carries OAuth state and the PKCE verifier across the provider redirect. */
export interface OAuthTransaction {
  provider: string;
  state: string;
  verifier: string;
  redirectTo: string;
}

/**
 * One cookie per sign-in attempt, named after its state. Starting a second
 * sign-in (another tab, a retry) then doesn't overwrite the first one, which
 * would make finishing the first fail with invalid_state.
 */
export function oauthCookieName(state: string, secure: boolean): string {
  return `${oauthCookiePrefix(secure)}_${state.slice(0, 16)}`;
}

export function setOAuthCookie(
  res: Response,
  tx: OAuthTransaction,
  secure: boolean,
) {
  res.cookie(oauthCookieName(tx.state, secure), JSON.stringify(tx), {
    ...base(secure),
    path: secure ? '/' : LEGACY_AUTH_PATH,
    maxAge: 10 * 60 * 1000,
  });
}

export function clearOAuthCookie(
  res: Response,
  state: string,
  secure: boolean,
) {
  res.clearCookie(oauthCookieName(state, secure), {
    ...base(secure),
    path: secure ? '/' : LEGACY_AUTH_PATH,
  });
  if (secure) {
    res.clearCookie(oauthCookieName(state, false), {
      ...base(true),
      path: LEGACY_AUTH_PATH,
    });
  }
}

export function readOAuthCookie(raw: unknown): OAuthTransaction | null {
  if (typeof raw !== 'string') return null;
  try {
    const v = JSON.parse(raw) as Partial<OAuthTransaction>;
    return typeof v.provider === 'string' &&
      typeof v.state === 'string' &&
      typeof v.verifier === 'string' &&
      typeof v.redirectTo === 'string'
      ? (v as OAuthTransaction)
      : null;
  } catch {
    return null;
  }
}

/** Only same-site relative paths, so the sign-in flow can't be used as an open redirect. */
export function safeRedirectPath(value: unknown): string {
  return typeof value === 'string' && /^\/(?![/\\])/.test(value) ? value : '/';
}
