import type { ConfigService } from '@nestjs/config';
import { apiError } from '../common/errors.js';
import type { Env } from '../config/env.js';
import { segmentBusy } from './segment-errors.js';
import type { SegmentMembershipService } from './segment-membership.service.js';
import {
  errorCode,
  retryAt,
  SegmentRefreshService,
} from './segment-refresh.service.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const now = Date.parse('2026-12-23T12:00:00Z');
const claim = {
  id: 'segment',
  publicationId: 'publication',
  type: 'DYNAMIC' as const,
  rules: {},
  version: 1,
  calculatedAt: new Date(now - DAY),
  recalculateAfter: new Date(now),
  updatedAt: new Date(now - DAY),
};

describe('Segment refresh scheduling', () => {
  it('retries after 5 minutes, then waits longer each time, up to a day', () => {
    const delay = (
      state: Partial<Parameters<typeof retryAt>[0]>,
      error: unknown = new Error(),
    ) => (retryAt({ ...claim, ...state }, error, now).getTime() - now) / MINUTE;
    expect(delay({})).toBe(5);
    // Due an hour ago or less, then 3 hours, then a week.
    const since = (hours: number) => ({
      calculatedAt: new Date(now - DAY - hours * 60 * MINUTE),
      recalculateAfter: new Date(now - 1),
    });
    expect(delay(since(0.1))).toBe(60);
    expect(delay(since(3))).toBe(3 * 60);
    expect(delay(since(24 * 7))).toBe(24 * 60);
    // A segment that has never succeeded counts from its last edit.
    const never = { calculatedAt: null, recalculateAfter: null };
    expect(delay(never)).toBe(5);
    const again = { calculatedAt: null, updatedAt: new Date(now - DAY / 12) };
    expect(delay(again)).toBe(2 * 60);
    expect(delay({}, apiError(400, 'invalid_segment_reference', ''))).toBe(
      24 * 60,
    );
    expect(delay({}, apiError(504, 'segment_timeout', ''))).toBe(5);
  });

  it('logs codes and never database messages', () => {
    const message = 'Key (email)=(reader@example.test)';
    expect(
      errorCode(Object.assign(new Error(message), { code: 'P2010' })),
    ).toBe('P2010');
    expect(errorCode(new TypeError(message))).toBe('TypeError');
    expect(errorCode(apiError(504, 'segment_timeout', message))).toBe(
      'segment_timeout',
    );
    expect(errorCode(null)).toBe('unknown');
  });

  const service = (membership: object, env = 'production') =>
    new SegmentRefreshService(
      membership as SegmentMembershipService,
      { get: () => env } as unknown as ConfigService<Env, true>,
    );

  it('skips automatic ticks in tests and overlapping passes elsewhere', async () => {
    let finish!: (value: []) => void;
    const read = vi.fn(() => new Promise<[]>((resolve) => (finish = resolve)));
    await service({ read }, 'test').tick();
    expect(read).not.toHaveBeenCalled();
    const worker = service({ read });
    const first = worker.tick();
    await worker.tick();
    expect(read).toHaveBeenCalledTimes(1);
    finish([]);
    await first;
    const next = worker.tick();
    expect(read).toHaveBeenCalledTimes(2);
    finish([]);
    await next;
  });

  it('moves on from a publication that is busy with requests', async () => {
    const due = ['a', 'b'].map((publicationId) => ({
      id: 'segment-' + publicationId,
      publicationId,
    }));
    const read = vi
      .fn()
      .mockResolvedValue([])
      .mockResolvedValueOnce([due[0]])
      .mockResolvedValueOnce([due[1]]);
    const calculationSlot = vi
      .fn()
      .mockRejectedValueOnce(segmentBusy())
      .mockResolvedValueOnce('refreshed');
    expect(await service({ read, calculationSlot }).run()).toEqual({
      refreshed: 1,
      failed: 0,
    });
    expect(calculationSlot.mock.calls.map(([key]) => key as string)).toEqual([
      'a',
      'b',
    ]);
    // Anything else ends the pass.
    read.mockResolvedValueOnce([due[0]]);
    calculationSlot.mockRejectedValueOnce(new Error('lost connection'));
    await expect(service({ read, calculationSlot }).run()).rejects.toThrow(
      'lost connection',
    );
  });
});
