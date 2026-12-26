import { createHmac } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EncryptJWT, jwtDecrypt } from 'jose';
import { z } from 'zod';
import type { Env } from '../config/env.js';

const audience = 'mail-budget:reader-checkout';
const issuer = 'mail-budget-api';
const claimsSchema = z.object({ sub: z.uuid(), publicationId: z.uuid() });

/** Proves a browser has just signed this reader up. Encrypted, so it can't be told apart from a decoy. */
@Injectable()
export class CheckoutTokens {
  private readonly key: Uint8Array;

  constructor(config: ConfigService<Env, true>) {
    this.key = createHmac('sha256', config.get('JWT_SECRET', { infer: true }))
      .update(audience)
      .digest();
  }

  /** Long enough to choose a plan, pay, and come back from Stripe. */
  issue(publicationId: string, subscriberId: string, expires: string | Date = '1h') {
    return new EncryptJWT({ publicationId })
      .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
      .setIssuer(issuer)
      .setAudience(audience)
      .setSubject(subscriberId)
      .setExpirationTime(expires)
      .encrypt(this.key);
  }

  async verify(token: string) {
    try {
      const { payload } = await jwtDecrypt(token, this.key, {
        issuer,
        audience,
        keyManagementAlgorithms: ['dir'],
        contentEncryptionAlgorithms: ['A256GCM'],
        requiredClaims: ['exp'],
      });
      const claims = claimsSchema.safeParse(payload);
      return claims.success
        ? { subscriberId: claims.data.sub, publicationId: claims.data.publicationId }
        : null;
    } catch {
      return null;
    }
  }
}
