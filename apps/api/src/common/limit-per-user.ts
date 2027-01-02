import { applyDecorators, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';

/** At most `limit` requests a minute for each member. Only for routes of a publication. */
export const LimitPerUser = (limit: number) =>
  applyDecorators(
    UseGuards(ThrottlerGuard),
    Throttle({
      default: {
        limit,
        ttl: 60_000,
        getTracker: (req) => req.membership.userId,
      },
    }),
  );
