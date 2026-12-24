import { z } from 'zod';

/** Checked in full by checkHostname; this only bounds the input. */
export const addDomainSchema = z
  .object({ hostname: z.string().trim().min(1).max(253) })
  .strict();
