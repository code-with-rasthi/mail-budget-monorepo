import { z } from 'zod';
import { pageQuerySchema } from '../common/pagination.js';
import { stepIdSchema } from './workflow.schemas.js';

const id = z.uuid().toLowerCase();
const revision = z.number().int().positive();

export const listReadersSchema = pageQuerySchema
  .extend({
    search: z
      .string()
      .trim()
      .max(254)
      .refine((value) => !value.includes('\0') && value.isWellFormed(), 'Remove unsupported characters')
      .optional(),
  })
  .strict();
export type ListReadersQuery = z.infer<typeof listReadersSchema>;

/** One reader, or everyone who is in a segment. */
export const previewReadersSchema = z
  .strictObject({ subscriberId: id.optional(), segmentId: id.optional() })
  .refine(({ subscriberId, segmentId }) => !subscriberId !== !segmentId, 'Choose one reader or one segment');
export type PreviewReadersInput = z.infer<typeof previewReadersSchema>;

export const addReadersSchema = z.strictObject({ expectedRevision: revision, selectionId: id });
export type AddReadersInput = z.infer<typeof addReadersSchema>;

/** `expectedStepId` is the email that should go out now. */
export const sendNextSchema = z.strictObject({ expectedEnrollmentRevision: revision, expectedStepId: stepIdSchema });
export type SendNextInput = z.infer<typeof sendNextSchema>;
