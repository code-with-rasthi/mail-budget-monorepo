import { Injectable } from '@nestjs/common';
import { apiError } from '../common/errors.js';
import { nextFreeSlug, slugFrom } from '../common/slugs.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  CreateCategoryInput,
  UpdateCategoryInput,
} from './categories.schemas.js';

const SELECT = {
  id: true,
  name: true,
  slug: true,
  createdAt: true,
  updatedAt: true,
} as const;

const notFound = () =>
  apiError(404, 'category_not_found', 'Category not found');
const slugTaken = () => {
  const message = 'Another category already uses this URL';
  return apiError(409, 'slug_taken', message, [{ path: 'slug', message }]);
};
const isUnique = (err: unknown) => (err as { code?: string }).code === 'P2002';

@Injectable()
export class CategoriesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(publicationId: string) {
    const rows = await this.prisma.category.findMany({
      where: { publicationId },
      select: {
        ...SELECT,
        _count: { select: { posts: { where: { post: { deletedAt: null } } } } },
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    return {
      items: rows.map(({ _count, ...c }) => ({
        ...c,
        postCount: _count.posts,
      })),
    };
  }

  async create(publicationId: string, input: CreateCategoryInput) {
    const slug = input.slug ?? (await this.freeSlug(publicationId, input.name));
    try {
      return await this.prisma.category.create({
        data: { publicationId, name: input.name, slug },
        select: SELECT,
      });
    } catch (err) {
      throw isUnique(err) ? slugTaken() : err;
    }
  }

  async update(
    publicationId: string,
    categoryId: string,
    input: UpdateCategoryInput,
  ) {
    await this.find(publicationId, categoryId);
    try {
      return await this.prisma.category.update({
        where: { id: categoryId },
        data: input,
        select: SELECT,
      });
    } catch (err) {
      throw isUnique(err) ? slugTaken() : err;
    }
  }

  /** Refuses while posts still use it, so no post silently loses its category. */
  async remove(publicationId: string, categoryId: string) {
    await this.find(publicationId, categoryId);
    const used = await this.prisma.postCategory.count({
      where: { categoryId },
    });
    if (used) {
      throw apiError(
        409,
        'category_in_use',
        `${used} post(s) use this category. Remove it from them first.`,
      );
    }
    await this.prisma.category.delete({ where: { id: categoryId } });
  }

  private async find(publicationId: string, categoryId: string) {
    const found = await this.prisma.category.findFirst({
      where: { id: categoryId, publicationId },
      select: { id: true },
    });
    if (!found) throw notFound();
  }

  private async freeSlug(publicationId: string, name: string) {
    const base = slugFrom(name, 50, 'category');
    const taken = await this.prisma.category.findMany({
      where: { publicationId, slug: { startsWith: base } },
      select: { slug: true },
    });
    return nextFreeSlug(base, new Set(taken.map((c) => c.slug)));
  }
}
