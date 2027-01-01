import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { IS_PUBLIC } from '../auth/auth.decorators.js';
import { apiError } from '../common/errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PERMISSION_KEY, type Membership } from './access.decorators.js';
import { hasPermission, type Permission } from './permissions.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function publicationNotFound() {
  return apiError(404, 'publication_not_found', 'Publication not found');
}

/** The user's active membership, if it allows `permission`. Throws 404 or 403 otherwise. */
export async function requireMembership(
  db: Pick<Prisma.TransactionClient, 'publicationMember'>,
  publicationId: string,
  userId: string,
  permission: Permission,
): Promise<Membership> {
  const member = await db.publicationMember.findUnique({
    where: { publicationId_userId: { publicationId, userId } },
    select: {
      publicationId: true,
      role: true,
      status: true,
      publication: { select: { deletedAt: true } },
    },
  });
  if (!member || member.status !== 'ACTIVE' || member.publication.deletedAt)
    throw publicationNotFound();
  if (!hasPermission(member.role, permission)) {
    throw apiError(
      403,
      'forbidden',
      'Your role in this publication does not allow this',
    );
  }
  // The database's spelling: a URL may have it in upper case.
  return { publicationId: member.publicationId, userId, role: member.role };
}

/**
 * Global guard (runs after AuthGuard). Any non-@Public route with a
 * `:publicationId` param must declare @RequirePermission (missing metadata
 * fails closed), and requires an ACTIVE membership in a live publication with
 * that permission; otherwise non-members get 404 so nobody can tell whether a
 * publication they can't see exists.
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

    if (raw === undefined) {
      if (permission)
        throw new Error(
          '@RequirePermission needs a :publicationId route param',
        );
      return true;
    }
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets))
      return true;
    if (!permission)
      throw new Error(
        `Route ${ctx.getClass().name}.${ctx.getHandler().name} has :publicationId without @RequirePermission`,
      );
    if (!req.user || typeof raw !== 'string' || !UUID.test(raw))
      throw publicationNotFound();

    req.membership = await requireMembership(
      this.prisma,
      raw,
      req.user.id,
      permission,
    );
    return true;
  }
}
