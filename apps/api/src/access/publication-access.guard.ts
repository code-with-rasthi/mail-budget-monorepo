import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { IS_PUBLIC } from '../auth/auth.decorators.js';
import { apiError } from '../common/errors.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PERMISSION_KEY } from './access.decorators.js';
import { hasPermission, type Permission } from './permissions.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function publicationNotFound() {
  return apiError(404, 'publication_not_found', 'Publication not found');
}

/**
 * Global guard (runs after AuthGuard). Any route with a `:publicationId` param
 * requires an ACTIVE membership in a live publication; otherwise it answers
 * 404, so nobody can tell whether a publication they can't see exists. Then
 * it checks the route's @RequirePermission (default: 'publication.read').
 */
@Injectable()
export class PublicationAccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    const permission = this.reflector.getAllAndOverride<Permission | undefined>(
      PERMISSION_KEY,
      targets,
    );
    const req = ctx.switchToHttp().getRequest<Request>();
    const raw: unknown = req.params?.publicationId;
    const publicationId = typeof raw === 'string' ? raw : undefined;

    if (!publicationId) {
      if (permission)
        throw new Error(
          '@RequirePermission needs a :publicationId route param',
        );
      return true;
    }
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets))
      return true;
    if (!req.user || !UUID.test(publicationId)) throw publicationNotFound();

    const member = await this.prisma.publicationMember.findUnique({
      where: { publicationId_userId: { publicationId, userId: req.user.id } },
      select: {
        role: true,
        status: true,
        publication: { select: { deletedAt: true } },
      },
    });
    if (!member || member.status !== 'ACTIVE' || member.publication.deletedAt)
      throw publicationNotFound();

    if (!hasPermission(member.role, permission ?? 'publication.read')) {
      throw apiError(
        403,
        'forbidden',
        'Your role in this publication does not allow this',
      );
    }
    req.membership = { publicationId, userId: req.user.id, role: member.role };
    return true;
  }
}
