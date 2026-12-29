import type { Prisma } from '../generated/prisma/client.js';

type Db = Pick<Prisma.TransactionClient, '$executeRaw' | 'emailEventReading'>;

/** How long the events queue keeps a message (infra/lib/email-stack.ts). */
const QUEUE_KEEPS_MS = 4 * 86_400_000;
const RECENT_MS = 5 * 60_000;

/** The events queue was empty. If that took longer than it keeps messages, some may be lost. */
export async function noteQueueRead(db: Db, now: Date) {
  await db.$executeRaw`
    INSERT INTO email_event_reading AS r (id, empty_at, complete_since) VALUES (1, ${now}, ${now})
    ON CONFLICT (id) DO UPDATE
    SET empty_at = GREATEST(r.empty_at, EXCLUDED.empty_at),
        complete_since = CASE WHEN r.empty_at < ${new Date(now.getTime() - QUEUE_KEEPS_MS)} THEN EXCLUDED.empty_at ELSE r.complete_since END`;
}

/** Since when every event has been read. Null while the reader of the queue is behind, or down. */
export async function eventsCompleteSince(db: Db, now: Date): Promise<Date | null> {
  const reading = await db.emailEventReading.findUnique({ where: { id: 1 } });
  return reading && reading.emptyAt.getTime() >= now.getTime() - RECENT_MS ? reading.completeSince : null;
}
