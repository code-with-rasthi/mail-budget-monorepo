import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import {
  CurrentMembership,
  RequirePermission,
  type Membership,
} from '../access/access.decorators.js';
import { LimitPerUser } from '../common/limit-per-user.js';
import { AssetsService } from './assets.service.js';
import {
  createUploadSchema,
  imagePageQuerySchema,
  type CreateUploadInput,
  type ImagePageQuery,
} from './assets.schemas.js';

/**
 * Two-step upload: ask for a signed upload, send the file to the returned
 * Cloudinary URL with the returned fields, then complete it here.
 */
@Controller('publications/:publicationId/assets')
export class AssetsController {
  constructor(private readonly assets: AssetsService) {}

  @Get()
  @RequirePermission('assets.upload')
  listImages(
    @CurrentMembership() m: Membership,
    @Query({ schema: imagePageQuerySchema }) page: ImagePageQuery,
  ) {
    return this.assets.listImages(m.publicationId, page);
  }

  @Post('uploads')
  @RequirePermission('assets.upload')
  @LimitPerUser(60)
  createUpload(
    @CurrentMembership() m: Membership,
    @Body({ schema: createUploadSchema }) body: CreateUploadInput,
  ) {
    return this.assets.createUpload(m, body);
  }

  @Post(':assetId/complete')
  @RequirePermission('assets.upload')
  @LimitPerUser(60)
  @HttpCode(200)
  complete(
    @CurrentMembership() m: Membership,
    @Param('assetId', { schema: z.uuid() }) assetId: string,
  ) {
    return this.assets.complete(m, assetId);
  }
}
