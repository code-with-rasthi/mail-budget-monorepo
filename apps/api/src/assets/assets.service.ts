import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { apiError } from '../common/errors.js';
import { decodeCursor, toPage } from '../common/pagination.js';
import type { Env } from '../config/env.js';
import type { Membership } from '../access/access.decorators.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  deliveryUrl,
  parseCloudinaryUrl,
  signParams,
  type CloudinaryConfig,
} from './cloudinary.js';
import {
  IMAGE_TYPES,
  MAX_IMAGE_BYTES,
  type CreateUploadInput,
  type ImagePageQuery,
} from './assets.schemas.js';

const ASSET_SELECT = {
  id: true,
  storageKey: true,
  originalFilename: true,
  mimeType: true,
  sizeBytes: true,
  width: true,
  height: true,
  status: true,
  createdAt: true,
} as const;

/** What Cloudinary's Admin API reports about an uploaded image (only the fields used here). */
interface CloudinaryResource {
  bytes: number;
  format: string;
  width?: number;
  height?: number;
  resource_type: string;
}

/**
 * Media lives in Cloudinary. The browser uploads straight to Cloudinary with
 * a short-lived signature from `createUpload`, then `complete` checks the
 * stored file with Cloudinary before the asset can be used anywhere.
 */
@Injectable()
export class AssetsService {
  private readonly logger = new Logger(AssetsService.name);
  private readonly cloudinary: CloudinaryConfig | null;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService<Env, true>,
  ) {
    this.cloudinary = parseCloudinaryUrl(
      config.get('CLOUDINARY_URL', { infer: true }),
    );
  }

  /** Public URL of a stored image, or null when storage isn't configured. */
  urlFor(storageKey: string): string | null {
    return this.cloudinary
      ? deliveryUrl(this.cloudinary.cloudName, storageKey)
      : null;
  }

  async listImages(publicationId: string, page: ImagePageQuery) {
    const after = page.cursor ? decodeCursor(page.cursor, ['createdAt', 'id'] as const) : null;
    const createdAt = after && new Date(after.createdAt);
    if (after && (!createdAt || !Number.isFinite(createdAt.getTime()) || !z.uuid().safeParse(after.id).success))
      throw apiError(400, 'invalid_cursor', 'Invalid page cursor');
    const readyImages = {
      publicationId,
      deletedAt: null,
      status: 'READY' as const,
      mimeType: { in: Object.keys(IMAGE_TYPES) },
    };
    const [rows, usage] = await Promise.all([
      this.prisma.asset.findMany({
        where: {
          ...readyImages,
          ...(page.search && {
            originalFilename: { contains: page.search.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' },
          }),
          ...(after && createdAt && {
            OR: [{ createdAt: { lt: createdAt } }, { createdAt, id: { lt: after.id } }],
          }),
        },
        select: ASSET_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: page.limit + 1,
      }),
      page.cursor ? undefined : this.prisma.asset.aggregate({
        where: readyImages,
        _sum: { sizeBytes: true },
      }),
    ]);
    return {
      ...toPage(rows, page.limit, (row) => ({ createdAt: row.createdAt.toISOString(), id: row.id }),
        (row) => this.view(row)),
      ...(usage && { usedBytes: usage._sum.sizeBytes ?? 0 }),
    };
  }

  /** Step 1: record a pending asset and sign a direct upload to Cloudinary for it. */
  async createUpload(m: Membership, input: CreateUploadInput) {
    const cloud = this.requireCloudinary();
    const id = randomUUID();
    const storageKey = `mail-budget/${m.publicationId}/${id}`;
    await this.prisma.asset.create({
      data: {
        id,
        publicationId: m.publicationId,
        uploadedById: m.userId,
        storageKey,
        originalFilename: input.filename,
        mimeType: input.mimeType,
        sizeBytes: input.sizeBytes,
      },
    });
    // Everything signed here must be sent unchanged with the file.
    const params = {
      allowed_formats: Object.values(IMAGE_TYPES).join(','),
      overwrite: 'false',
      public_id: storageKey,
      timestamp: Math.floor(Date.now() / 1000),
    };
    return {
      assetId: id,
      uploadUrl: `https://api.cloudinary.com/v1_1/${cloud.cloudName}/image/upload`,
      fields: {
        ...params,
        api_key: cloud.apiKey,
        signature: signParams(params, cloud.apiSecret),
      },
    };
  }

  /** Step 2: confirm the file really is in Cloudinary and fits the rules, then mark it ready. */
  async complete(m: Membership, assetId: string) {
    const cloud = this.requireCloudinary();
    const asset = await this.prisma.asset.findFirst({
      where: { id: assetId, publicationId: m.publicationId, deletedAt: null },
      select: ASSET_SELECT,
    });
    if (!asset) throw apiError(404, 'not_found', 'Upload not found');
    if (asset.status === 'READY') return this.view(asset);

    const resource = await this.fetchResource(cloud, asset.storageKey);
    if (!resource)
      throw apiError(
        400,
        'upload_missing',
        'The file has not finished uploading. Please try again.',
      );
    const allowed = Object.values(IMAGE_TYPES) as string[];
    const format = resource.format === 'jpeg' ? 'jpg' : resource.format;
    if (
      resource.resource_type !== 'image' ||
      !allowed.includes(format) ||
      resource.bytes > MAX_IMAGE_BYTES
    ) {
      await this.prisma.asset.update({
        where: { id: asset.id },
        data: { status: 'FAILED' },
      });
      await this.destroy(cloud, asset.storageKey);
      throw apiError(
        400,
        'invalid_upload',
        'Upload a PNG, JPG, WebP or GIF image up to 5 MB.',
      );
    }
    const mimeType =
      (Object.keys(IMAGE_TYPES) as (keyof typeof IMAGE_TYPES)[]).find(
        (type) => IMAGE_TYPES[type] === format,
      ) ?? asset.mimeType;
    const ready = await this.prisma.asset.update({
      where: { id: asset.id },
      data: {
        status: 'READY',
        mimeType,
        sizeBytes: resource.bytes,
        width: resource.width ?? null,
        height: resource.height ?? null,
      },
      select: ASSET_SELECT,
    });
    return this.view(ready);
  }

  /** Guards references: an asset id must belong to the same publication and be fully uploaded. */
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

  private view(asset: {
    id: string;
    storageKey: string;
    originalFilename: string | null;
    mimeType: string;
    sizeBytes: number;
    width: number | null;
    height: number | null;
    status: string;
    createdAt: Date;
  }) {
    const { storageKey, ...rest } = asset;
    return { ...rest, url: this.urlFor(storageKey) };
  }

  private requireCloudinary(): CloudinaryConfig {
    if (!this.cloudinary)
      throw apiError(
        503,
        'uploads_unavailable',
        'File uploads are not configured on this server.',
      );
    return this.cloudinary;
  }

  private async fetchResource(
    cloud: CloudinaryConfig,
    publicId: string,
  ): Promise<CloudinaryResource | null> {
    const res = await fetch(
      `https://api.cloudinary.com/v1_1/${cloud.cloudName}/resources/image/upload/${publicId}`,
      {
        headers: {
          Authorization:
            'Basic ' +
            Buffer.from(`${cloud.apiKey}:${cloud.apiSecret}`).toString(
              'base64',
            ),
        },
      },
    );
    if (res.status === 404) return null;
    if (!res.ok) {
      this.logger.error(`Cloudinary lookup failed with ${res.status}`);
      throw apiError(
        502,
        'storage_unavailable',
        'We could not check the upload. Please try again.',
      );
    }
    return (await res.json()) as CloudinaryResource;
  }

  /** Best effort: a rejected file shouldn't stay in storage, but failing to delete it isn't the user's problem. */
  private async destroy(cloud: CloudinaryConfig, publicId: string) {
    const params = {
      public_id: publicId,
      timestamp: Math.floor(Date.now() / 1000),
    };
    const body = new URLSearchParams({
      ...Object.fromEntries(
        Object.entries(params).map(([k, v]) => [k, String(v)]),
      ),
      api_key: cloud.apiKey,
      signature: signParams(params, cloud.apiSecret),
    });
    try {
      await fetch(
        `https://api.cloudinary.com/v1_1/${cloud.cloudName}/image/destroy`,
        { method: 'POST', body },
      );
    } catch (err) {
      this.logger.warn(
        `Could not delete rejected upload: ${(err as Error).message}`,
      );
    }
  }
}
