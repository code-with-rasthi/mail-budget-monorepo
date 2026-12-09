import { z } from 'zod';
import { URL_SLUG } from '../common/slugs.js';

const name = z.string().trim().min(1, 'Name is required').max(50);
const slug = z
  .string()
  .trim()
  .toLowerCase()
  .max(60)
  .regex(URL_SLUG, 'Use lowercase letters, numbers and hyphens');

export const createCategorySchema = z
  .object({ name, slug: slug.optional() })
  .strict();
export type CreateCategoryInput = z.infer<typeof createCategorySchema>;

export const updateCategorySchema = z.object({ name, slug }).partial().strict();
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;
