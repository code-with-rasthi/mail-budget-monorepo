import { z } from 'zod';
import { pageQuerySchema } from '../common/pagination.js';

/** Image types accepted for upload, and the Cloudinary formats they arrive as. */
export const IMAGE_TYPES = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
} as const;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export const createUploadSchema = z
  .object({
    filename: z.string().trim().min(1).max(255),
    mimeType: z.enum(Object.keys(IMAGE_TYPES) as [keyof typeof IMAGE_TYPES], {
      error: 'Upload a PNG, JPG, WebP or GIF image',
    }),
    sizeBytes: z
      .number()
      .int()
      .positive()
      .max(MAX_IMAGE_BYTES, 'Images can be up to 5 MB'),
  })
  .strict();
export type CreateUploadInput = z.infer<typeof createUploadSchema>;

export const imagePageQuerySchema = pageQuerySchema.extend({
  search: z.string().trim().max(255).optional(),
});
export type ImagePageQuery = z.infer<typeof imagePageQuerySchema>;
