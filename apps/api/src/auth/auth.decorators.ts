import {
  createParamDecorator,
  ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import type { Request } from 'express';
import type { AuthUser } from './token.service.js';

export const IS_PUBLIC = 'auth:isPublic';

/** Lets a route (or a whole controller) through without signing in. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** The signed-in user ({ id, sessionId }), set by AuthGuard. */
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthUser =>
    ctx.switchToHttp().getRequest<Request>().user!,
);

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}
