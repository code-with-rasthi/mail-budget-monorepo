import { z } from 'zod';
import { apiError } from '../common/errors.js';

const expectedRevision = z.number().int().positive();

export const turnOffAutomationSchema = z.strictObject({
  expectedRevision,
  mode: z.enum(['FINISH', 'STOP']),
});
export type TurnOffAutomationInput = z.infer<typeof turnOffAutomationSchema>;

export const undoAutomationSchema = z.strictObject({
  expectedRevision,
  token: z.string().trim().min(1, 'Undo token is required').max(200),
});
export type UndoAutomationInput = z.infer<typeof undoAutomationSchema>;

const IF_MATCH_RE = /^(?:(?:W\/)?"([1-9]\d{0,9})"|([1-9]\d{0,9}))$/;

/**
 * Parses a positive integer revision from an HTTP If-Match header.
 * Accepts `"12"`, `W/"12"`, or `12`; rejects `*`, mismatched quotes, multiple tags, or missing/invalid values.
 */
export function parseIfMatchRevision(header: string | undefined): number {
  const trimmed = header?.trim() ?? '';
  const match = IF_MATCH_RE.exec(trimmed);
  if (!match)
    throw apiError(
      400,
      'validation_failed',
      'Send the current revision in the If-Match header',
      [{ path: 'if-match', message: 'Use a positive integer revision such as "12"' }],
    );
  const revision = Number(match[1] ?? match[2]);
  if (!Number.isSafeInteger(revision) || revision < 1)
    throw apiError(
      400,
      'validation_failed',
      'Send a valid positive revision in the If-Match header',
      [{ path: 'if-match', message: 'Use a positive integer revision such as "12"' }],
    );
  return revision;
}
