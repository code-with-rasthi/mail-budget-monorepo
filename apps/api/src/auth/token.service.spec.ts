import { ConfigService } from '@nestjs/config';
import { SignJWT } from 'jose';
import { pkceChallenge, TokenService } from './token.service.js';

const secret = 'test-secret-that-is-at-least-32-chars!!';
const make = (s = secret) =>
  new TokenService(new ConfigService({ JWT_SECRET: s }) as never);

describe('TokenService', () => {
  const user = {
    id: '0190a000-0000-7000-8000-000000000001',
    sessionId: '0190a000-0000-7000-8000-000000000002',
  };

  it('round-trips an access token', async () => {
    const tokens = make();
    expect(
      await tokens.verifyAccessToken(await tokens.signAccessToken(user)),
    ).toEqual(user);
  });

  it('rejects a token signed with another key', async () => {
    const token = await make(
      'another-secret-that-is-at-least-32-chars',
    ).signAccessToken(user);
    expect(await make().verifyAccessToken(token)).toBeNull();
  });

  it('rejects an expired token', async () => {
    const token = await new SignJWT({ sid: user.sessionId })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(user.id)
      .setIssuer('mail-budget-api')
      .setAudience('mail-budget')
      .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
      .sign(new TextEncoder().encode(secret));
    expect(await make().verifyAccessToken(token)).toBeNull();
  });

  it('rejects garbage', async () => {
    expect(await make().verifyAccessToken('not.a.jwt')).toBeNull();
  });

  it('makes distinct refresh tokens and stable hashes', () => {
    const tokens = make();
    const a = tokens.newRefreshToken();
    expect(a).not.toBe(tokens.newRefreshToken());
    expect(tokens.hash(a)).toBe(tokens.hash(a));
    expect(tokens.hash(a)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('computes the RFC 7636 PKCE challenge', () => {
    // Test vector from RFC 7636 appendix B.
    expect(pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    );
  });
});
