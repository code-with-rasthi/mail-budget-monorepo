import { z } from 'zod';
import { pageQuerySchema } from '../common/pagination.js';
import { URL_SLUG } from '../common/slugs.js';
import { isSafeUrl } from '../documents/safe-url.js';
import { scheduleFields } from '../email/email.schemas.js';
import { documentSchema } from '../documents/puck-document.js';
import { BODY_SPEC, EMAIL_LAYOUT_SPEC } from '../documents/post-documents.js';
import { PostAudience } from '../generated/prisma/enums.js';

const uniqueIds = (max: number, what: string) =>
  z
    .array(z.uuid())
    .max(max, `A post can have at most ${max} ${what}`)
    .refine(
      (ids) => new Set(ids).size === ids.length,
      `Each of the ${what} can appear only once`,
    );

const segmentIds = z
  .array(z.uuid().toLowerCase())
  .max(20, 'Choose at most 20 segments')
  .refine(
    (ids) => new Set(ids).size === ids.length,
    'Each segment can appear only once',
  );

/** Everything a client can set on a post draft. Mirrors the editor's ArticleDocument. */
const fields = {
  title: z.string().trim().max(200),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .min(1)
    .max(100)
    .regex(URL_SLUG, 'Use lowercase letters, numbers and hyphens'),
  excerpt: z.string().trim().max(1000),
  coverAssetId: z.uuid().nullable(),
  /** A bundled or external image, used until covers are uploaded as assets. */
  coverUrl: z
    .string()
    .trim()
    .max(2048)
    .refine(
      (v) => isSafeUrl(v, { image: true }),
      'Use an http(s) or site-relative image URL',
    )
    .nullable(),
  body: documentSchema(BODY_SPEC),
  bodySchemaVersion: z.literal(1),
  // Accepted from older clients. The email layout owns explicit overrides.
  emailSubject: z.string().max(200),
  emailPreheader: z.string().max(1000),
  emailLayout: documentSchema(EMAIL_LAYOUT_SPEC).nullable(),
  emailTemplateId: z.uuid().nullable(),
  featured: z.boolean(),
  readingMinutes: z.number().int().min(1).max(600).nullable(),
  seoTitle: z.string().trim().max(200).nullable(),
  seoDescription: z.string().trim().max(500).nullable(),
  sendEmail: z.boolean(),
  publishOnWeb: z.boolean(),
  /**
   * Who can read it on the website: EVERYONE is Free, FREE needs a sign-in, PAID needs a paid
   * plan. `emailAudience` is something else: who gets the email.
   */
  audience: z.enum(PostAudience),
  emailAudience: z.enum(PostAudience).nullable(),
  emailIncludeSegments: segmentIds,
  emailExcludeSegments: segmentIds,
  authorIds: uniqueIds(10, 'authors'),
  categoryIds: uniqueIds(5, 'categories'),
};

export const audiencePreviewSchema = z.strictObject({
  audience: z.enum(PostAudience),
  emailIncludeSegments: segmentIds,
  emailExcludeSegments: segmentIds,
});
export type AudiencePreviewInput = z.infer<typeof audiencePreviewSchema>;

export const createPostSchema = z.object(fields).partial().strict();
export type CreatePostInput = z.infer<typeof createPostSchema>;

/** `version` is the draft version this edit is based on; a stale one gets 409 version_conflict. */
export const updatePostSchema = z
  .object({ version: z.number().int().positive(), ...fields })
  .partial()
  .required({ version: true })
  .strict();
export type UpdatePostInput = z.infer<typeof updatePostSchema>;

/**
 * Publish exactly the draft version the editor is looking at. `email: false` says the
 * caller knows that publishing doesn't email the post.
 */
export const publishPostSchema = z
  .object({
    version: z.number().int().positive(),
    email: z.literal(false).optional(),
  })
  .strict();
export type PublishPostInput = z.infer<typeof publishPostSchema>;

export const sendPostSchema = z
  .object({
    version: z.number().int().positive(),
    audience: z.enum(['EVERYONE', 'FREE', 'PAID']),
    ...scheduleFields,
  })
  .partial({ scheduledAt: true, timeZone: true })
  .strict()
  .refine((v) => !v.scheduledAt === !v.timeZone, {
    path: ['timeZone'],
    message: 'Choose a time and its time zone',
  });
export type SendPostInput = z.infer<typeof sendPostSchema>;

export const listPostsQuerySchema = pageQuerySchema.extend({
  status: z.enum(['DRAFT', 'SCHEDULED', 'PUBLISHED', 'ARCHIVED']).optional(),
  categoryId: z.uuid().optional(),
  authorId: z.uuid().optional(),
  q: z.string().trim().max(100).optional(),
  inReview: z.stringbool().optional(),
  mine: z.stringbool().optional(),
});
export type ListPostsQuery = z.infer<typeof listPostsQuerySchema>;
