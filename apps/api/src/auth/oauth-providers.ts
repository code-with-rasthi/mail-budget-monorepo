import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';

// Add a provider here (and to the OAuthProvider enum) to offer another sign-in button.
export const PROVIDERS = ['google'] as const;
export type ProviderName = (typeof PROVIDERS)[number];

export function isProviderName(value: string): value is ProviderName {
  return (PROVIDERS as readonly string[]).includes(value);
}

/** What we keep from a provider's profile. */
export interface OAuthProfile {
  providerAccountId: string;
  email: string;
  emailVerified: boolean;
  name: string | null;
  avatarUrl: string | null;
}

const GOOGLE = {
  authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenUrl: 'https://oauth2.googleapis.com/token',
  userInfoUrl: 'https://openidconnect.googleapis.com/v1/userinfo',
  scope: 'openid email profile',
};

/**
 * Talks to Google: builds the consent URL, swaps the code for an access token,
 * and reads the profile. Authorization code flow with PKCE.
 */
@Injectable()
export class OAuthProviders {
  constructor(private readonly config: ConfigService<Env, true>) {}

  /** Providers that have a client id and secret configured. */
  enabled(): ProviderName[] {
    return this.credentials() ? ['google'] : [];
  }

  authorizeUrl(
    provider: ProviderName,
    state: string,
    codeChallenge: string,
  ): string {
    const creds = this.requireCredentials();
    const params = new URLSearchParams({
      client_id: creds.clientId,
      redirect_uri: this.callbackUrl(provider),
      response_type: 'code',
      scope: GOOGLE.scope,
      state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      prompt: 'select_account',
    });
    return `${GOOGLE.authorizeUrl}?${params}`;
  }

  async fetchProfile(
    provider: ProviderName,
    code: string,
    codeVerifier: string,
  ): Promise<OAuthProfile> {
    const accessToken = await this.exchangeCode(provider, code, codeVerifier);
    const res = await fetch(GOOGLE.userInfoUrl, {
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
    });
    if (!res.ok) throw new Error(`Google userinfo failed: ${res.status}`);
    const p = (await res.json()) as {
      sub: string;
      email?: string;
      email_verified?: boolean;
      name?: string;
      picture?: string;
    };
    if (!p.email) throw new Error('Google account has no email');
    return {
      providerAccountId: p.sub,
      email: p.email,
      emailVerified: p.email_verified === true,
      name: p.name ?? null,
      avatarUrl: p.picture ?? null,
    };
  }

  callbackUrl(provider: ProviderName): string {
    return `${this.config.get('API_URL', { infer: true })}/v1/auth/${provider}/callback`;
  }

  private credentials() {
    const clientId = this.config.get('GOOGLE_CLIENT_ID', { infer: true });
    const clientSecret = this.config.get('GOOGLE_CLIENT_SECRET', {
      infer: true,
    });
    return clientId && clientSecret ? { clientId, clientSecret } : null;
  }

  private requireCredentials() {
    const creds = this.credentials();
    if (!creds) throw new Error('Google sign-in is not configured');
    return creds;
  }

  private async exchangeCode(
    provider: ProviderName,
    code: string,
    codeVerifier: string,
  ) {
    const creds = this.requireCredentials();
    const res = await fetch(GOOGLE.tokenUrl, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        code_verifier: codeVerifier,
        redirect_uri: this.callbackUrl(provider),
        client_id: creds.clientId,
        client_secret: creds.clientSecret,
      }),
    });
    const body = (await res.json()) as {
      access_token?: string;
      error?: string;
    };
    if (!res.ok || !body.access_token) {
      throw new Error(
        `Google token exchange failed: ${body.error ?? res.status}`,
      );
    }
    return body.access_token;
  }
}
