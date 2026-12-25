import type { Prisma } from '../generated/prisma/client.js';
import {
  memberActivityQuery,
  type MemberActivity,
} from './segment-analytics-query.js';

export const READER_SELECT = {
  id: true,
  name: true,
  email: true,
  status: true,
  tier: true,
  source: true,
  subscribedAt: true,
  tags: { select: { tag: { select: { name: true } } } },
} as const;

type Reader = Prisma.SubscriberGetPayload<{ select: typeof READER_SELECT }>;

/** One page of readers as the segment tables show them, in the given order. */
export async function withActivity(
  tx: Prisma.TransactionClient,
  publicationId: string,
  readers: Reader[],
) {
  const ids = readers.map(({ id }) => id);
  const activity = ids.length
    ? await tx.$queryRaw<({ id: string } & MemberActivity)[]>(
        memberActivityQuery(publicationId, ids, new Date()),
      )
    : [];
  const byId = new Map(activity.map((row) => [row.id, row]));
  return readers.map(({ tags, ...reader }) => ({
    ...reader,
    tags: [...new Set(tags.map(({ tag }) => tag.name.trim()))].sort(),
    ...byId.get(reader.id)!,
  }));
}
