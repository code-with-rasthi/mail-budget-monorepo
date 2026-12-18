import { createHmac } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { jwtVerify, SignJWT } from 'jose';
import { z } from 'zod';
import type { Env } from '../config/env.js';

const audience = 'mail-budget:unsubscribe';
const issuer = 'mail-budget-api';
const claimsSchema = z.object({
  sub: z.uuid(),
  publicationId: z.uuid(),
  subscribed: z.number().int().positive(),
});

type Subscription = { subscriberId: string; publicationId: string; subscribedAt: Date };

@Injectable()
export class UnsubscribeTokens {
  private readonly key: Uint8Array;

  constructor(config: ConfigService<Env, true>) {
    // Unsubscribe links and authentication tokens use separate signing keys.
    this.key = createHmac('sha256', config.get('JWT_SECRET', { infer: true }))
      .update(audience)
      .digest();
  }

  sign({ subscriberId, publicationId, subscribedAt }: Subscription) {
    return new SignJWT({ publicationId, subscribed: subscribedAt.getTime() })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer(issuer)
      .setAudience(audience)
      .setSubject(subscriberId)
      .sign(this.key);
  }

  async verify(token: string): Promise<Subscription | null> {
    try {
      const { payload } = await jwtVerify(token, this.key, {
        issuer,
        audience,
        algorithms: ['HS256'],
      });
      const claims = claimsSchema.safeParse(payload);
      if (!claims.success) return null;
      const { sub, publicationId, subscribed } = claims.data;
      const subscribedAt = new Date(subscribed);
      return Number.isFinite(subscribedAt.getTime())
        ? { subscriberId: sub, publicationId, subscribedAt }
        : null;
    } catch {
      return null;
    }
  }
}
