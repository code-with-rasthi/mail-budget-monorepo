import { z } from 'zod';
import { CLOUDINARY_URL_PATTERN } from '../assets/cloudinary.js';

// Empty strings in .env count as "not set", so a provider can be left blank to disable it.
const optional = z.preprocess(
  (v) => (v === '' ? undefined : v),
  z.string().optional(),
);

// Every environment variable the API reads. The app refuses to start if one is missing or invalid.
export const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  WEB_ORIGIN: z.url().default('http://localhost:3000'),
  // Public URL of this API; OAuth callback URLs are built from it.
  API_URL: z.url().default('http://localhost:4000'),
  // Root domain of public sites: a publication with slug "jane" is served at jane.<SITE_DOMAIN>.
  // Outside production, <slug>.localhost works too.
  SITE_DOMAIN: z
    .string()
    .trim()
    .toLowerCase()
    .regex(
      /^[a-z0-9.-]+$/,
      'SITE_DOMAIN must be a bare domain such as mailbudget.app',
    )
    .default('mailbudget.app'),
  DATABASE_URL: z
    .string()
    .regex(
      /^postgres(ql)?:\/\//,
      'DATABASE_URL must be a postgres:// connection string',
    ),

  // Signs access tokens (HS256). Generate with: openssl rand -base64 48
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),

  // Operators can pause uploads, confirmations, and exports without changing memberships.
  SUBSCRIBER_TRANSFERS_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),

  // Google sign-in is enabled only when both its id and secret are set.
  GOOGLE_CLIENT_ID: optional,
  GOOGLE_CLIENT_SECRET: optional,

  // Writers' own website domains via Cloudflare for SaaS. The token needs only
  // "SSL and Certificates: Edit" on the zone. Without both, domains are
  // simulated outside production and unavailable in production.
  CLOUDFLARE_API_TOKEN: optional,
  CLOUDFLARE_ZONE_ID: optional,
  // Hostname writers point their CNAME at; defaults to sites.<SITE_DOMAIN>.
  CUSTOM_DOMAIN_TARGET: optional,

  // Email through Amazon SES. With SES_CONFIGURATION_SET set, emails go to SES (credentials
  // come from the task role); without it they're only logged outside production and
  // unavailable in production.
  AWS_REGION: optional,
  SES_CONFIGURATION_SET: optional,
  // Newsletters of publications without a verified domain of their own are sent from
  // <slug>@<this>. Defaults to news.<SITE_DOMAIN>, kept apart from sign-in email.
  NEWSLETTER_FROM_DOMAIN: optional,
  // SES delivery, bounce, complaint, open and click events (SNS -> SQS). Unset: not read.
  EMAIL_EVENTS_QUEUE_URL: optional,
  // The web app renders newsletters (same renderer as the editor's preview). The token
  // keeps that internal route private; the web app must have the same RENDER_TOKEN.
  RENDER_URL: z.url().default('http://localhost:3000/internal/render-email'),
  RENDER_TOKEN: optional,

  // Subscriber payments (Stripe Connect). Without the key, payments are off and the
  // dashboard hides Paid Plans. Only test keys until readers can check out, cancel
  // and get refunds: a live key must not reach unfinished code.
  STRIPE_SECRET_KEY: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z
      .string()
      .regex(
        /^(sk|rk)_test_/,
        'STRIPE_SECRET_KEY must be a Stripe test key (sk_test_…) for now',
      )
      .optional(),
  ),
  // Publinn's share of each reader payment, in percent. 0: Stripe is not asked to take any.
  READER_PAYMENT_FEE_PERCENT: z.coerce.number().min(0).max(100).multipleOf(0.01).default(0),
  // Signing secret of the webhook endpoint at <API_URL>/v1/stripe/webhook.
  STRIPE_WEBHOOK_SECRET: optional,
  // Signing secret of a second webhook endpoint, <API_URL>/v1/stripe/publinn-webhook, for what
  // owners pay Publinn. Without it (or the key), nobody can buy a Publinn plan.
  STRIPE_PUBLINN_WEBHOOK_SECRET: optional,

  // Automations operator switches (all default off until rollout is verified).
  AUTOMATIONS_ADMISSION_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  AUTOMATIONS_DISPATCH_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  AUTOMATIONS_FORM_CONFIRMATION_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  // Base URL of the public confirmation page linked from form verification notices.
  // Empty means not configured (open dependency until the web page exists).
  AUTOMATIONS_FORM_CONFIRMATION_URL: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z
      .url()
      .refine(
        (value) => /^https?:\/\//i.test(value),
        'AUTOMATIONS_FORM_CONFIRMATION_URL must be an http(s) URL',
      )
      .optional(),
  ),

  // Publinn's own plans (src/publinn-plans/plans.ts). Off: no limits, and the plan screen is hidden.
  PUBLINN_PLANS_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  // Where owners ask for a plan without a fixed price. Without it, the button is hidden.
  PUBLINN_CONTACT_EMAIL: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.email().optional(),
  ),

  // Media storage, from the Cloudinary console: cloudinary://<api_key>:<api_secret>@<cloud_name>.
  // Uploads are turned off while it is unset.
  CLOUDINARY_URL: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z
      .string()
      .regex(
        CLOUDINARY_URL_PATTERN,
        'CLOUDINARY_URL must look like cloudinary://<api_key>:<api_secret>@<cloud_name>',
      )
      .optional(),
  ),
});

export type Env = z.infer<typeof envSchema>;

export function validateEnv(config: Record<string, unknown>): Env {
  const result = envSchema.safeParse(config);
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment variables:\n${issues}`);
  }
  return result.data;
}
