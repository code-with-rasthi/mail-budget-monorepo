import { apiError } from '../common/errors.js';
import type { EmailSendStatus } from '../generated/prisma/client.js';

/** How long "Send now" can still be stopped. The worker doesn't start before it is over. */
export const UNDO_MS = 20_000;

/**
 * `lockedUntil` of a send that waits for its `scheduledAt`. The worker takes it by that
 * time; a version of the worker that doesn't know about waiting sends leaves it alone.
 */
export const WAITING = new Date('9999-01-01T00:00:00.000Z');
// The Send window's first worker ignores this value and cannot claim a waiting segment send.
export const WAITING_FOR_SEGMENTS = new Date('9999-01-02T00:00:00.000Z');
// Shift active and expired segment leases about 1,000 years ahead so old workers
// never see them expire. Decode with the same offset before deciding a lease is due.
export const SEGMENT_LEASE_OFFSET_MS = 365_250 * 86_400_000;

/** What people see. A send in its undo time already counts as sending. */
export type SendState =
  'scheduled' | 'sending' | 'sent' | 'failed' | 'cancelled';

export const isWaiting = (send: {
  status: EmailSendStatus;
  lockedUntil: Date | null;
}) =>
  send.status === 'QUEUED' &&
  (send.lockedUntil?.getTime() === WAITING.getTime() ||
    send.lockedUntil?.getTime() === WAITING_FOR_SEGMENTS.getTime());

export function sendState(
  send: { status: EmailSendStatus; lockedUntil: Date | null },
  /** The writer chose a time, rather than "now". */
  timed: boolean,
): SendState {
  switch (send.status) {
    case 'SENT':
      return 'sent';
    case 'FAILED':
      return 'failed';
    case 'CANCELED':
      return 'cancelled';
    default:
      return timed && isWaiting(send) ? 'scheduled' : 'sending';
  }
}

export const alreadySent = () =>
  apiError(
    409,
    'already_sent',
    'This post was already scheduled or emailed. A post can be emailed once.',
  );
