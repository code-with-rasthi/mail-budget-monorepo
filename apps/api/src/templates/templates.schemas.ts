import { z } from 'zod';
import { documentSchema } from '../documents/puck-document.js';
import { BODY_SPEC, EMAIL_LAYOUT_SPEC } from '../documents/post-documents.js';
import { designName, designSchema } from './template-design.js';

const description = z.string().trim().max(300).nullable();

/** Start from a catalog or own template (copied), or from a full design. */
export const createTemplateSchema = z.union([
  z
    .object({
      fromTemplateId: z.uuid(),
      name: designName.optional(),
      description: description.optional(),
    })
    .strict(),
  z
    .object({
      name: designName,
      body: documentSchema(BODY_SPEC),
      email: documentSchema(EMAIL_LAYOUT_SPEC),
      description: description.optional(),
    })
    .strict(),
]);
export type CreateTemplateInput = z.infer<typeof createTemplateSchema>;

/** Autosave of the working draft, based on `revision`. */
export const templateDraftSchema = designSchema.extend({
  revision: z.number().int().positive(),
});
export type TemplateDraftInput = z.infer<typeof templateDraftSchema>;

export const revisionSchema = z
  .object({ revision: z.number().int().positive() })
  .strict();

export const updateTemplateSchema = z
  .object({ revision: z.number().int().positive(), description })
  .strict();

/** Publication templates are newsletter templates for now. */
export const templateKindQuerySchema = z.object({
  kind: z
    .enum(['email', 'EMAIL'])
    .default('email')
    .transform(() => 'EMAIL' as const),
});

/** The catalog has newsletter (email) and website templates. */
export const catalogKindQuerySchema = z.object({
  kind: z
    .enum(['email', 'EMAIL', 'website', 'WEB'])
    .default('email')
    .transform((k) =>
      k.toLowerCase() === 'email' ? ('EMAIL' as const) : ('WEB' as const),
    ),
});
