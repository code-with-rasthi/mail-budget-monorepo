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
