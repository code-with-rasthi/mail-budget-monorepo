import { z } from 'zod';

/** Where Stripe lets a business open an account itself (https://stripe.com/global). */
export const STRIPE_COUNTRIES = [
  'AE', 'AT', 'AU', 'BE', 'BG', 'BR', 'CA', 'CH', 'CY', 'CZ', 'DE', 'DK',
  'EE', 'ES', 'FI', 'FR', 'GB', 'GI', 'GR', 'HK', 'HR', 'HU', 'IE', 'IT',
  'JP', 'LI', 'LT', 'LU', 'LV', 'MT', 'MX', 'MY', 'NL', 'NO', 'NZ', 'PL',
  'PT', 'RO', 'SE', 'SG', 'SI', 'SK', 'TH', 'US',
] as const;

export const connectSchema = z
  .object({
    /** Needed the first time only; Stripe can't change it later. */
    country: z.enum(STRIPE_COUNTRIES, 'Choose a country from the list').optional(),
  })
  .strict();
export type ConnectInput = z.infer<typeof connectSchema>;
