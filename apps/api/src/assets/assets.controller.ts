import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import {
  CurrentMembership,
  RequirePermission,
  type Membership,
} from '../access/access.decorators.js';
import { AssetsService } from './assets.service.js';
import {
  createUploadSchema,
  type CreateUploadInput,
} from './assets.schemas.js';

/**
 * Two-step upload: ask for a signed upload, send the file to the returned
 * Cloudinary URL with the returned fields, then complete it here.
 */
@Controller('publications/:publicationId/assets')
export class AssetsController {
  constructor(private readonly assets: AssetsService) {}

  @Post('uploads')
  @RequirePermission('assets.upload')
  createUpload(
    @CurrentMembership() m: Membership,
    @Body({ schema: createUploadSchema }) body: CreateUploadInput,
  ) {
    return this.assets.createUpload(m, body);
  }

  @Post(':assetId/complete')
  @RequirePermission('assets.upload')
  @HttpCode(200)
  complete(
    @CurrentMembership() m: Membership,
    @Param('assetId', { schema: z.uuid() }) assetId: string,
  ) {
    return this.assets.complete(m, assetId);
  }
}
