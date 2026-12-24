import { Injectable } from '@nestjs/common';
import type { Membership } from '../access/access.decorators.js';
import { apiError } from '../common/errors.js';
import { lockPublication } from '../members/members.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { SavedEmailSectionInput } from './templates.schemas.js';

const MAX_SAVED_SECTIONS = 50;
const sectionFields = { id: true, name: true, includeContent: true, section: true, createdAt: true } as const;

@Injectable()
export class SavedEmailSectionsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(publicationId: string) {
    return { items: await this.prisma.emailSectionTemplate.findMany({
      where: { publicationId },
      select: sectionFields,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    }) };
  }

  async create({ publicationId, userId }: Membership, input: SavedEmailSectionInput) {
    return this.prisma.$transaction(async (tx) => {
      await lockPublication(tx, publicationId);
      const existing = await tx.emailSectionTemplate.findUnique({ where: { id: input.id } });
      if (existing) {
        if (existing.publicationId !== publicationId) throw apiError(409, 'section_conflict', 'Try saving the section again');
        const { id, name, includeContent, section, createdAt } = existing;
        return { id, name, includeContent, section, createdAt };
      }
      const count = await tx.emailSectionTemplate.count({ where: { publicationId } });
      if (count >= MAX_SAVED_SECTIONS) {
        throw apiError(409, 'section_limit', `A publication can have up to ${MAX_SAVED_SECTIONS} saved sections`);
      }
      return tx.emailSectionTemplate.create({
        data: { ...input, publicationId, createdById: userId },
        select: sectionFields,
      });
    });
  }
}
