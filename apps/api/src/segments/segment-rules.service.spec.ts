import type { PrismaService } from '../prisma/prisma.service.js';
import { PreviewSlots } from './preview-slots.js';
import { SegmentRulesService } from './segment-rules.service.js';
import type { SegmentRules } from './segments.schemas.js';

const rules: SegmentRules = {
  match: 'all',
  conditions: [{ field: 'tier', operator: 'is', value: 'PAID' }],
  groups: [],
};
const preview = (service: SegmentRulesService) =>
  service.preview('123e4567-e89b-42d3-a456-426614174000', rules, { limit: 5 });

describe('Preview resource bounds', () => {
  it('sets a local timeout and translates PostgreSQL cancellations into a retryable error', async () => {
    const tx = {
      $executeRaw: vi.fn(),
      $queryRaw: vi.fn().mockRejectedValue({
        code: 'P2010',
        meta: { driverAdapterError: { cause: { originalCode: '57014' } } },
      }),
    };
    const prisma = {
      $transaction: (run: (client: typeof tx) => Promise<unknown>) => run(tx),
    };
    const service = new SegmentRulesService(prisma as unknown as PrismaService);
    await expect(preview(service)).rejects.toMatchObject({
      status: 504,
      response: { code: 'preview_timeout' },
    });
    expect(tx.$executeRaw.mock.calls.map(([sql]) => sql[0])).toEqual([
      'SET TRANSACTION READ ONLY',
      "SET LOCAL statement_timeout = '5s'",
    ]);
  });

  it('queues a chooser burst, admits other publications and releases slots after errors', async () => {
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    const prisma = {
      $transaction: vi.fn(async () => {
        await waiting;
        throw new Error('failed query');
      }),
    };
    const service = new SegmentRulesService(prisma as unknown as PrismaService);
    const pending = Array.from({ length: 6 }, () => preview(service));
    const other = service.preview('another-publication', rules, { limit: 5 });
    await Promise.resolve();
    expect(prisma.$transaction).toHaveBeenCalledTimes(3);
    release();
    await Promise.allSettled([...pending, other]);
    expect(prisma.$transaction).toHaveBeenCalledTimes(7);
    await expect(preview(service)).rejects.toThrow('failed query');
  });
  it('limits global concurrency and removes aborted requests from the queue', async () => {
    const slots = new PreviewSlots(6, 2);
    for (const pub of ['a', 'a', 'b', 'b', 'c', 'c']) await slots.acquire(pub);
    const controller = new AbortController();
    const queued = slots.acquire('d', controller.signal);
    controller.abort();
    await expect(queued).rejects.toMatchObject({ status: 503 });
    const next = slots.acquire('e');
    slots.release('a');
    await next;
    for (const pub of ['a', 'b', 'b', 'c', 'c', 'e']) slots.release(pub);
  });

  it('reports a full connection pool as busy, not as a slow rule', async () => {
    const error = Object.assign(
      new Error(
        'Transaction API error: Unable to start a transaction in the given time.',
      ),
      { code: 'P2028' },
    );
    const prisma = { $transaction: vi.fn().mockRejectedValue(error) };
    const service = new SegmentRulesService(prisma as unknown as PrismaService);
    await expect(preview(service)).rejects.toMatchObject({
      status: 503,
      response: { code: 'preview_busy' },
    });
  });
});
