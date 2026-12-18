import { z } from 'zod';
import { documentSchema } from '../documents/puck-document.js';
import { WEBSITE_SPEC } from '../documents/website-documents.js';
import { normalizePath } from './page-paths.js';

const version = z.number().int().positive();
const pageDoc = documentSchema(WEBSITE_SPEC);
const title = z.string().trim().min(1, 'Enter a page name').max(80);
const path = z.string().trim().max(200).transform(normalizePath);
const seo = {
  seoTitle: z.string().trim().max(200).nullable(),
  seoDescription: z.string().trim().max(500).nullable(),
};

export const applyTemplateSchema = z
  .object({
    templateId: z.uuid(),
    /** Required when the website already has pages: they are replaced (the live site stays until you publish). */
    replace: z.boolean().default(false),
  })
  .strict();

export const createPageSchema = z
  .object({
    title,
    path: path.optional(),
    data: pageDoc.optional(),
    copyFromPageId: z.uuid().optional(),
    ...seo,
  })
  .partial({ seoTitle: true, seoDescription: true })
  .strict()
  .refine((v) => !(v.data && v.copyFromPageId), {
    message: 'Send data or copyFromPageId, not both',
  });
export type CreatePageInput = z.infer<typeof createPageSchema>;

export const updatePageSchema = z
  .object({ version, title, path, data: pageDoc, ...seo })
  .partial()
  .required({ version: true })
  .strict();
export type UpdatePageInput = z.infer<typeof updatePageSchema>;

export const reorderPagesSchema = z
  .object({ pageIds: z.array(z.uuid()).min(1).max(200) })
  .strict();

export const updatePartSchema = z.object({ version, data: pageDoc }).strict();
export type UpdatePartInput = z.infer<typeof updatePartSchema>;

export const publishWebsiteSchema = z.object({ revision: version }).strict();

export const subscriberOnboardingSchema = z
  .object({ enabled: z.boolean() })
  .strict();

export const subscriberOnboardingTemplateSchema = z
  .object({ version, template: z.literal('split-image') })
  .strict();

export const PART_KINDS = {
  header: 'HEADER',
  footer: 'FOOTER',
  'article-layout': 'ARTICLE_LAYOUT',
} as const;
export type PartKey = keyof typeof PART_KINDS;
export const partParam = z.enum(
  Object.keys(PART_KINDS) as [PartKey, ...PartKey[]],
);
