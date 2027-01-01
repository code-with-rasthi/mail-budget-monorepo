import {
  createParamDecorator,
  ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import type { Request } from 'express';
import type { MemberRole } from '../generated/prisma/client.js';
import type { Permission } from './permissions.js';

export const PERMISSION_KEY = 'access:permission';

/**
 * Permission needed on a `/publications/:publicationId/...` route. Required on
 * every non-@Public route with `:publicationId`; PublicationAccessGuard refuses
 * routes without it.
 */
export const RequirePermission = (permission: Permission) =>
  SetMetadata(PERMISSION_KEY, permission);

/** The caller's active membership in the route's publication, set by PublicationAccessGuard. */
export interface Membership {
  publicationId: string;
  userId: string;
  role: MemberRole;
}

export const CurrentMembership = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): Membership => {
    const membership = ctx.switchToHttp().getRequest<Request>().membership;
    if (!membership)
      throw new Error(
        'CurrentMembership used on a route without :publicationId',
      );
    return membership;
  },
);

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      membership?: Membership;
    }
  }
}
