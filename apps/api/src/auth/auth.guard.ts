import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { PrismaService } from '../prisma/prisma.service.js';
import { IS_PUBLIC } from './auth.decorators.js';
import { ACCESS_COOKIE } from './cookies.js';
import { TokenService } from './token.service.js';

/**
 * Global guard: every route needs a valid access token unless it is marked
 * @Public(). The token comes from the mb_access cookie (browser) or an
 * `Authorization: Bearer` header (scripts, other clients).
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (
      this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
        ctx.getHandler(),
        ctx.getClass(),
      ])
    )
      return true;

    const req = ctx.switchToHttp().getRequest<Request>();
    const token =
      bearer(req) ?? (req.cookies?.[ACCESS_COOKIE] as string | undefined);
    const user = token ? await this.tokens.verifyAccessToken(token) : null;
    if (!user) throw new UnauthorizedException();

    const session = await this.prisma.session.findFirst({
      where: {
        id: user.sessionId,
        userId: user.id,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      select: { id: true },
    });
    if (!session) throw new UnauthorizedException();

    req.user = user;
    return true;
  }
}

function bearer(req: Request): string | undefined {
  const [scheme, value] = req.headers.authorization?.split(' ') ?? [];
  return scheme?.toLowerCase() === 'bearer' && value ? value : undefined;
}
