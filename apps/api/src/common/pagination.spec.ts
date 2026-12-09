import { decodeCursor, encodeCursor, toPage } from './pagination.js';

describe('pagination', () => {
  it('round-trips a cursor', () => {
    const key = { createdAt: '2026-01-01T00:00:00.000Z', userId: 'u1' };
    expect(decodeCursor(encodeCursor(key), ['createdAt', 'userId'])).toEqual(
      key,
    );
  });

  it('rejects a tampered cursor', () => {
    expect(() => decodeCursor('not-a-cursor', ['id'])).toThrow(
      /Invalid page cursor/,
    );
    expect(() => decodeCursor(encodeCursor({ other: 'x' }), ['id'])).toThrow();
  });

  it('trims the extra row and returns a next cursor only when there is more', () => {
    const rows = [{ id: '1' }, { id: '2' }, { id: '3' }];
    const page = toPage(
      rows,
      2,
      (r) => ({ id: r.id }),
      (r) => r.id,
    );
    expect(page.items).toEqual(['1', '2']);
    expect(decodeCursor(page.nextCursor!, ['id'])).toEqual({ id: '2' });
    expect(
      toPage(
        rows,
        3,
        (r) => ({ id: r.id }),
        (r) => r.id,
      ).nextCursor,
    ).toBeNull();
  });
});
