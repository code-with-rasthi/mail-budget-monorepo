import { z } from 'zod';
import { testRecipientsSchema } from '../email/email.schemas.js';

export const testAutomationSchema = testRecipientsSchema.extend({
  expectedRevision: z.number().int().positive(),
  timing: z.enum(['NOW', 'REAL_WAITS']),
});
export type TestAutomationInput = z.infer<typeof testAutomationSchema>;
