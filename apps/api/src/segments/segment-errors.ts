import { apiError } from '../common/errors.js';

// Prisma reports a PostgreSQL error directly, in the raw-query metadata or in
// the pg adapter's cause, depending on the call.
function hasCode(error: unknown, codes: string[]): boolean {
  if (!error || typeof error !== 'object') return false;
  const { code, originalCode, meta, cause, driverAdapterError } =
    error as Record<string, unknown>;
  return (
    codes.includes(code as string) ||
    codes.includes(originalCode as string) ||
    [meta, cause, driverAdapterError].some((inner) => hasCode(inner, codes))
  );
}

/** Every connection was in use, so the work never started. */
export function poolExhausted(error: unknown): boolean {
  if (hasCode(error, ['P2024'])) return true;
  // Prisma uses P2028 for this and for a transaction that ran too long.
  return (
    hasCode(error, ['P2028']) &&
    error instanceof Error &&
    error.message.includes('Unable to start a transaction')
  );
}

/** A statement or a transaction ran out of time. */
export const timedOut = (error: unknown) => hasCode(error, ['57014', 'P2028']);

/** Another transaction holds the rows: lock timeout, deadlock or serialization. */
export const contended = (error: unknown) =>
  hasCode(error, ['55P03', '40P01', '40001', 'P2034']);

/** Only the name index means a taken name. Other unique violations are bugs. */
export function nameTaken(error: unknown): boolean {
  const { code, meta } = (error ?? {}) as {
    code?: string;
    meta?: {
      driverAdapterError?: { cause?: { constraint?: { index?: string } } };
    };
  };
  return (
    code === 'P2002' &&
    meta?.driverAdapterError?.cause?.constraint?.index ===
      'segments_publication_name_key'
  );
}

export const segmentBusy = () =>
  apiError(
    503,
    'segment_busy',
    'The segment is being updated. Try again shortly.',
  );

/** Replaces expected database failures with safe, retryable API errors. */
export function calculationError(error: unknown): unknown {
  if (poolExhausted(error) || contended(error)) return segmentBusy();
  if (timedOut(error))
    return apiError(
      504,
      'segment_timeout',
      'The segment took too long. Try again, or use a narrower rule or a shorter time window.',
    );
  return error;
}
