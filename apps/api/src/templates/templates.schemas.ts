import { z } from 'zod';
import { documentIssues, documentSchema } from '../documents/puck-document.js';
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

export const savedEmailSectionSchema = z.object({
  id: z.uuid(),
  name: designName,
  includeContent: z.boolean(),
  section: z.object({
    type: z.literal('EmailSection'),
    props: z.record(z.string(), z.json()),
  }).strict(),
}).strict().superRefine(({ section }, ctx) => {
  if (Buffer.byteLength(JSON.stringify(section)) > 200_000) {
    ctx.addIssue({ code: 'custom', path: ['section'], message: 'This section is too large to save' });
    return;
  }
  for (const issue of documentIssues({ root: { props: {} }, content: [section] }, EMAIL_LAYOUT_SPEC)) {
    ctx.addIssue({ code: 'custom', path: ['section', ...issue.path.slice(2)], message: issue.message });
  }
});

export type SavedEmailSectionInput = z.infer<typeof savedEmailSectionSchema>;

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
