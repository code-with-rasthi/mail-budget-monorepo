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
    /** The plan to come back to after Stripe. */
    planId: z.uuid().optional(),
  })
  .strict();
export type ConnectInput = z.infer<typeof connectSchema>;

export const MIN_PRICE_CENTS = 100;
/** Stripe's largest USD amount. */
const MAX_PRICE_CENTS = 99_999_999;

const cents = z
  .number()
  .int('Use whole cents')
  .min(0)
  .max(MAX_PRICE_CENTS, 'That price is too high')
  .nullable();

/** A draft may be unfinished; `planProblems` decides what can go live. */
const planFields = z
  .object({
    name: z.string().trim().max(80),
    monthlyCents: cents,
    yearlyCents: cents,
    currency: z.literal('USD'),
    benefits: z
      .array(z.string().trim().min(1).max(120))
      .max(20, 'Add up to 20 benefits')
      .refine((items) => new Set(items).size === items.length, 'Each benefit can be added once'),
    trialDays: z.union([z.literal(0), z.literal(7), z.literal(14)], 'Choose no free days, 7 or 14'),
  })
  .partial()
  .strict();

export const createPlanSchema = planFields;
export const updatePlanSchema = planFields.refine(
  (input) => Object.keys(input).length > 0,
  'Nothing to change',
);
export type PlanInput = z.infer<typeof planFields>;

/** What is still missing before readers could buy this plan. */
export function planProblems(plan: {
  name: string;
  monthlyCents: number | null;
  yearlyCents: number | null;
}) {
  const price = (path: string, value: number | null) =>
    (value ?? 0) >= MIN_PRICE_CENTS
      ? []
      : [{ path, message: 'The lowest price is $1.' }];
  return [
    ...(plan.name ? [] : [{ path: 'name', message: 'Enter a plan name.' }]),
    ...price('monthlyCents', plan.monthlyCents),
    ...price('yearlyCents', plan.yearlyCents),
  ];
}

export const checkoutStatusSchema = z.strictObject({ token: z.string().min(1).max(1024) });
export type CheckoutStatusInput = z.infer<typeof checkoutStatusSchema>;

/** Only a choice. The price and everything else come from the plan. */
export const checkoutSchema = checkoutStatusSchema.extend({
  planId: z.uuid(),
  period: z.enum(['MONTHLY', 'YEARLY']),
});
export type CheckoutInput = z.infer<typeof checkoutSchema>;

export const paymentHistorySchema = z.strictObject({
  status: z.enum(['PAID', 'PARTLY_REFUNDED', 'REFUNDED', 'TRYING_AGAIN', 'FAILED']).optional(),
  after: z.uuid().toLowerCase().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(5),
});
export type PaymentHistoryQuery = z.infer<typeof paymentHistorySchema>;
