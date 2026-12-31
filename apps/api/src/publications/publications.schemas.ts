import { z } from 'zod';
import { designSchema, saveProblems } from '../templates/template-design.js';
import { SLUG_PATTERN } from './slug.js';

const isTimeZone = (tz: string) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

const fields = {
  name: z.string().trim().min(1, 'Name is required').max(100),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(
      SLUG_PATTERN,
      'Use 3–40 lowercase letters, numbers and single hyphens',
    ),
  description: z.string().trim().max(500).nullable(),
  brandColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, 'Use a hex color like #2F5BEA'),
  category: z.string().trim().max(50).nullable(),
  language: z
    .string()
    .regex(/^[a-z]{2,3}(-[A-Z]{2})?$/, 'Use a language code like en or pt-BR'),
  timezone: z.string().refine(isTimeZone, 'Unknown time zone'),
};

export const createPublicationSchema = z.object({
  name: fields.name,
  slug: fields.slug.optional(), // generated from the name when left out
  description: fields.description.optional(),
  brandColor: fields.brandColor.optional(),
  category: fields.category.optional(),
  language: fields.language.optional(),
  timezone: fields.timezone.optional(),
  onboardingCompleted: z.literal(true).optional(),
});
export type CreatePublicationInput = z.infer<typeof createPublicationSchema>;

export const updatePublicationSchema = z
  .object({
    name: fields.name,
    slug: fields.slug,
    description: fields.description,
    brandColor: fields.brandColor,
    category: fields.category,
    language: fields.language,
    timezone: fields.timezone,
    logoAssetId: z.uuid().nullable(),
    onboardingStep: z.number().int().min(1).max(20),
    onboardingCompleted: z.literal(true),
  })
  .partial()
  .strict();
export type UpdatePublicationInput = z.infer<typeof updatePublicationSchema>;

export const updateEmailSettingsSchema = z.strictObject({
  fromName: z.string().trim().min(1).max(100).refine((value) => !/[\r\n\u0000]/.test(value)),
  replyToEmail: z.string().trim().max(254).pipe(z.email()).nullable(),
  defaultTemplateId: z.uuid().nullable(),
  trackOpens: z.boolean(),
  trackClicks: z.boolean(),
  showReadOnline: z.boolean(),
  paywallPreview: z.boolean(),
}).partial();
export type UpdateEmailSettings = z.infer<typeof updateEmailSettingsSchema>;

const addressLine = (max: number) => z.string().trim().min(1, 'Enter an address value')
  .max(max).refine((value) => !/[\r\n\u0000]/.test(value), 'Enter a single-line value');

const mailingAddressSchema = z.strictObject({
  street: addressLine(160),
  city: addressLine(80),
  region: addressLine(80),
  postalCode: addressLine(32),
  country: addressLine(80),
});
export type MailingAddress = z.infer<typeof mailingAddressSchema>;

export const mailingAddressUpdateSchema = z.strictObject({
  address: mailingAddressSchema.nullable(),
});
export type MailingAddressUpdate = z.infer<typeof mailingAddressUpdateSchema>;

/** The email settings column stores each address part on its own line. */
export function mailingAddressView(stored?: string | null) {
  const lines = stored?.trim().split(/\r?\n/) ?? [];
  const [street, city, region, postalCode, country] = lines;
  const parsed = mailingAddressSchema.safeParse({ street, city, region, postalCode, country });
  const address = lines.length === 5 && parsed.success ? parsed.data : null;
  return {
    mailingAddress: address
      ? [address.street, `${address.city}, ${address.region} ${address.postalCode}`, address.country].join('\n')
      : stored?.trim() || null,
    mailingAddressFields: address,
  };
}

const welcomeSubject = z.string().trim().max(200).refine(
  (subject) => !/[\r\n\u0000]/.test(subject),
  'Enter a single-line subject',
);

export const welcomeEmailSchema = z
  .strictObject({
    enabled: z.boolean(),
    subject: welcomeSubject,
    body: z
      .string()
      .trim()
      .max(10_000)
      .refine((body) => !body.includes('\0'), 'Enter a valid message'),
    revision: z.number().int().min(0).optional(),
  })
  .refine(({ enabled, subject }) => !enabled || !!subject, {
    path: ['subject'],
    message: 'Enter a subject before enabling the welcome email',
  })
  .refine(({ enabled, body }) => !enabled || !!body, {
    path: ['body'],
    message: 'Enter a message before enabling the welcome email',
  });

export type WelcomeEmailInput = z.infer<typeof welcomeEmailSchema>;

export const updateWelcomeDesignSchema = z.strictObject({
  revision: z.number().int().min(0),
  design: designSchema.extend({
    starter: z.enum(['blank', 'logoipsum', 'editorial']),
  }),
}).superRefine(({ design }, ctx) => {
  const subject = welcomeSubject.safeParse(design.email.root.props.subject ?? '');
  if (!subject.success) {
    ctx.addIssue({
      code: 'custom',
      path: ['design', 'email', 'root', 'props', 'subject'],
      message: subject.error.issues[0].message,
    });
  }
  for (const { path, message } of saveProblems(design))
    ctx.addIssue({ code: 'custom', path: ['design', ...path.split('.')], message });
});

export type UpdateWelcomeDesign = z.infer<typeof updateWelcomeDesignSchema>;
export const welcomeEnabledSchema = z.strictObject({
  enabled: z.boolean(),
  revision: z.number().int().min(0).optional(),
});
export type WelcomeEnabledInput = z.infer<typeof welcomeEnabledSchema>;

export const slugQuerySchema = z.object({
  slug: z.string().trim().toLowerCase().max(100),
});
