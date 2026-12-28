import { z } from 'zod';
import { email } from '../auth/auth.schemas.js';

export const requestLinkSchema = z.strictObject({
  email,
  /** The page to come back to. Anything but a path on the website becomes the home page. */
  returnTo: z.string().max(2000).optional(),
  /** The sign-in paywall signs new addresses up. The sign-in form never does. */
  subscribe: z.boolean().default(false),
});
export type RequestLinkInput = z.infer<typeof requestLinkSchema>;

export const confirmLinkSchema = z.strictObject({ token: z.string().min(1).max(200) });

/** The `plan.id` that the account page got, so a reader changes the plan they are looking at. */
export const planSchema = z.strictObject({ planId: z.uuid() });
export type PlanInput = z.infer<typeof planSchema>;
