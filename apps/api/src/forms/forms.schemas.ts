import { z } from 'zod';

export const updateFormSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    acceptingSubmissions: z.boolean(),
  })
  .partial()
  .strict();

/** A visitor's answers keyed by field id; checked against the live definition in the service. */
export const submitFormSchema = z
  .object({
    values: z.record(
      z.string().max(100),
      z.union([
        z.string().max(20_000),
        z.boolean(),
        z.null(),
        z.array(z.string().max(100)).max(30),
      ]),
    ),
  })
  .strict()
  .refine((v) => Object.keys(v.values).length <= 60, {
    message: 'Too many fields',
  });

export const idempotencyKeySchema = z
  .string()
  .trim()
  .min(8)
  .max(200)
  .optional();
