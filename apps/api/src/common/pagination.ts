import { z } from 'zod';
import { apiError } from './errors.js';

/** Prisma's contains maps to ILIKE. Treat search input as literal text. */
export const literalContains = (text: string) => ({
  contains: text.replace(/[\\%_]/g, '\\$&'),
  mode: 'insensitive' as const,
});

/** `?limit=50&cursor=…` on list endpoints. Responses are `{ items, nextCursor }`; null means the end. */
export const pageQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().max(500).optional(),
});
export type PageQuery = z.infer<typeof pageQuerySchema>;

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

/** Cursors are opaque to clients: base64url JSON of the last row's sort key. */
export function encodeCursor(key: Record<string, string>): string {
  return Buffer.from(JSON.stringify(key)).toString('base64url');
}

export function decodeCursor<K extends string>(
  cursor: string,
  keys: readonly K[],
): Record<K, string> {
  try {
    const value = JSON.parse(
      Buffer.from(cursor, 'base64url').toString(),
    ) as Record<string, unknown>;
    if (keys.every((k) => typeof value[k] === 'string'))
      return value as Record<K, string>;
  } catch {
    // fall through
  }
  throw apiError(400, 'invalid_cursor', 'Invalid page cursor');
}

/** Fetch `limit + 1` rows, then call this to trim and build the next cursor. */
export function toPage<Row, Item>(
  rows: Row[],
  limit: number,
  cursorOf: (row: Row) => Record<string, string>,
  map: (row: Row) => Item,
): Page<Item> {
  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  return {
    items: pageRows.map(map),
    nextCursor: hasMore
      ? encodeCursor(cursorOf(pageRows[pageRows.length - 1]))
      : null,
  };
}
