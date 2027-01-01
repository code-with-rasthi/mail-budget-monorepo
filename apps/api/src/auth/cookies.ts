import type { CookieOptions, Response } from 'express';
import { localPath } from '../common/local-path.js';
import type { IssuedTokens } from './auth.service.js';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  REFRESH_TOKEN_TTL_MS,
} from './token.service.js';

export const ACCESS_COOKIE = 'mb_access';
export const REFRESH_COOKIE = 'mb_refresh';
export const OAUTH_COOKIE = 'mb_oauth';

/**
 * HttpOnly so page scripts can't read them; SameSite=Lax so they ride along on
 * the redirect back from Google but not on cross-site POSTs. The refresh
 * cookie is only sent to /auth, so ordinary API calls never carry it.
 */
function base(secure: boolean): CookieOptions {
  return { httpOnly: true, secure, sameSite: 'lax' };
}

export function setSessionCookies(
  res: Response,
  tokens: IssuedTokens,
  secure: boolean,
) {
  res.cookie(ACCESS_COOKIE, tokens.accessToken, {
    ...base(secure),
    path: '/',
    maxAge: ACCESS_TOKEN_TTL_SECONDS * 1000,
  });
  res.cookie(REFRESH_COOKIE, tokens.refreshToken, {
    ...base(secure),
    path: '/v1/auth',
    maxAge: REFRESH_TOKEN_TTL_MS,
  });
}

export function clearSessionCookies(res: Response, secure: boolean) {
  res.clearCookie(ACCESS_COOKIE, { ...base(secure), path: '/' });
  res.clearCookie(REFRESH_COOKIE, { ...base(secure), path: '/v1/auth' });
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
export function oauthCookieName(state: string): string {
  return `${OAUTH_COOKIE}_${state.slice(0, 16)}`;
}

export function setOAuthCookie(
  res: Response,
  tx: OAuthTransaction,
  secure: boolean,
) {
  res.cookie(oauthCookieName(tx.state), JSON.stringify(tx), {
    ...base(secure),
    path: '/v1/auth',
    maxAge: 10 * 60 * 1000,
  });
}

export function clearOAuthCookie(
  res: Response,
  state: string,
  secure: boolean,
) {
  res.clearCookie(oauthCookieName(state), {
    ...base(secure),
    path: '/v1/auth',
  });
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
  return localPath(value) ?? '/';
}
