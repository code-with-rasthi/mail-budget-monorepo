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
    // A field people can't see on the website. Only simple bots fill it in.
    trap: z.string().max(20_000).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v.values).length <= 60, {
    message: 'Too many fields',
  });

export const addReceiverSchema = z.strictObject({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(254)
    .pipe(z.email('Enter a valid email address')),
});

export const updateReceiversSchema = z.strictObject({ enabled: z.boolean() });

/** The secret from an emailed link. */
export const receiverLinkSchema = z.strictObject({
  token: z.string().min(20).max(200),
});

export const idempotencyKeySchema = z
  .string()
  .trim()
  .min(8)
  .max(200)
  .optional();
