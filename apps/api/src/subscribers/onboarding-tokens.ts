import { createHmac } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EncryptJWT, jwtDecrypt } from 'jose';
import { z } from 'zod';
import type { Env } from '../config/env.js';

const audience = 'mail-budget:subscriber-onboarding';
const issuer = 'mail-budget-api';
const claimsSchema = z.object({
  sub: z.uuid(),
  publicationId: z.uuid(),
  pageId: z.uuid(),
});

@Injectable()
export class OnboardingTokens {
  private readonly key: Uint8Array;

  constructor(config: ConfigService<Env, true>) {
    this.key = createHmac('sha256', config.get('JWT_SECRET', { infer: true }))
      .update(audience)
      .digest();
  }

  issue({
    subscriberId,
    publicationId,
    pageId,
  }: {
    subscriberId: string;
    publicationId: string;
    pageId: string;
  }) {
    return new EncryptJWT({ publicationId, pageId })
      .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
      .setIssuer(issuer)
      .setAudience(audience)
      .setSubject(subscriberId)
      .setExpirationTime('30m')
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
      return claims.success ? claims.data : null;
    } catch {
      return null;
    }
  }
}
