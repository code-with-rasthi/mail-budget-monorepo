import { Injectable } from '@nestjs/common';
import { apiError } from '../common/errors.js';
import { PrismaService } from '../prisma/prisma.service.js';

/**
 * Upload endpoints come with the storage provider (signed upload URLs). Until
 * then this only guards references: an asset id must belong to the same
 * publication and be fully uploaded.
 */
@Injectable()
export class AssetsService {
  constructor(private readonly prisma: PrismaService) {}

  async assertUsable(
    publicationId: string,
    assetId: string,
    field: string,
  ): Promise<void> {
    const asset = await this.prisma.asset.findFirst({
      where: { id: assetId, publicationId, status: 'READY', deletedAt: null },
      select: { id: true },
    });
    if (!asset) {
      const message = 'Choose an uploaded file from this publication';
      throw apiError(400, 'invalid_asset', message, [{ path: field, message }]);
    }
  }
}
