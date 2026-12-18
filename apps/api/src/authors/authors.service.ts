import { Injectable } from '@nestjs/common';
import type { Membership } from '../access/access.decorators.js';
import { hasPermission } from '../access/permissions.js';
import { AssetsService } from '../assets/assets.service.js';
import { apiError } from '../common/errors.js';
import type { AuthorStatus, Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  SELF_EDITABLE,
  type CreateAuthorInput,
  type UpdateAuthorInput,
} from './authors.schemas.js';

const AUTHOR_SELECT = {
  id: true,
  displayName: true,
  bio: true,
  avatarAssetId: true,
  avatar: { select: { storageKey: true, status: true, deletedAt: true } },
  userId: true,
  status: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.AuthorProfileSelect;

type AuthorRow = Prisma.AuthorProfileGetPayload<{
  select: typeof AUTHOR_SELECT;
}>;

/**
 * Editors and above can put any active profile on a post; a writer only
 * their own linked one. The web app uses `assignable` to build the picker.
 */
function assignable(actor: Membership, author: AuthorRow) {
  return (
    author.status === 'ACTIVE' &&
    (hasPermission(actor.role, 'authors.manage') ||
      author.userId === actor.userId)
  );
}

const view = (actor: Membership, assets: AssetsService) => (row: AuthorRow) => {
  const { avatar, ...author } = row;
  return {
    ...author,
    avatarUrl: avatar?.status === 'READY' && !avatar.deletedAt ? assets.urlFor(avatar.storageKey) : null,
    assignable: assignable(actor, row),
  };
};

const notFound = () => apiError(404, 'author_not_found', 'Author not found');

@Injectable()
export class AuthorsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly assets: AssetsService,
  ) {}

  async list(actor: Membership, status?: AuthorStatus) {
    const rows = await this.prisma.authorProfile.findMany({
      where: { publicationId: actor.publicationId, ...(status && { status }) },
      select: AUTHOR_SELECT,
      orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
    });
    return { items: rows.map(view(actor, this.assets)) };
  }

  async create(actor: Membership, input: CreateAuthorInput) {
    await this.checkReferences(actor.publicationId, input);
    try {
      const author = await this.prisma.authorProfile.create({
        data: {
          publicationId: actor.publicationId,
          displayName: input.displayName,
          bio: input.bio ?? null,
          avatarAssetId: input.avatarAssetId ?? null,
          userId: input.userId ?? null,
          createdById: actor.userId,
          updatedById: actor.userId,
        },
        select: AUTHOR_SELECT,
      });
      return view(actor, this.assets)(author);
    } catch (err) {
      throw this.mapUniqueError(err);
    }
  }

  async update(actor: Membership, authorId: string, input: UpdateAuthorInput) {
    const author = await this.prisma.authorProfile.findFirst({
      where: { id: authorId, publicationId: actor.publicationId },
      select: { userId: true },
    });
    if (!author) throw notFound();

    if (!hasPermission(actor.role, 'authors.manage')) {
      const ownProfile = author.userId === actor.userId;
      const onlySelfFields = Object.keys(input).every((k) =>
        SELF_EDITABLE.has(k as keyof UpdateAuthorInput),
      );
      if (!ownProfile || !onlySelfFields) {
        throw apiError(
          403,
          'forbidden',
          'Writers can only edit the name, bio and photo of their own profile',
        );
      }
    }
    await this.checkReferences(actor.publicationId, input);
    try {
      const updated = await this.prisma.authorProfile.update({
        where: { id: authorId },
        data: { ...input, updatedById: actor.userId },
        select: AUTHOR_SELECT,
      });
      return view(actor, this.assets)(updated);
    } catch (err) {
      throw this.mapUniqueError(err);
    }
  }

  private async checkReferences(
    publicationId: string,
    input: { avatarAssetId?: string | null; userId?: string | null },
  ) {
    if (input.avatarAssetId)
      await this.assets.assertUsable(
        publicationId,
        input.avatarAssetId,
        'avatarAssetId',
      );
    if (input.userId) {
      const member = await this.prisma.publicationMember.findUnique({
        where: {
          publicationId_userId: { publicationId, userId: input.userId },
        },
        select: { status: true },
      });
      if (member?.status !== 'ACTIVE') {
        const message =
          'Link the profile to an active member of this publication';
        throw apiError(400, 'invalid_member', message, [
          { path: 'userId', message },
        ]);
      }
    }
  }

  private mapUniqueError(err: unknown) {
    if ((err as { code?: string }).code === 'P2002') {
      const message = 'This member already has an author profile';
      return apiError(409, 'author_profile_exists', message, [
        { path: 'userId', message },
      ]);
    }
    return err;
  }
}
