import type { PrismaService } from '../prisma/prisma.service.js';
import { SegmentMembershipService } from './segment-membership.service.js';
import type { SegmentRulesService } from './segment-rules.service.js';

describe('Segment connection limits', () => {
  it('uses at most two connections to calculate, two to read and one for other changes', async () => {
    let active = 0;
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const hold = async () => {
      active++;
      await held;
    };
    const service = new SegmentMembershipService(
      { $transaction: hold } as unknown as PrismaService,
      {} as SegmentRulesService,
    );
    const work = () => Promise.resolve();
    const pending: Promise<void>[] = [];
    const start = async (...more: Promise<void>[]) => {
      pending.push(...more);
      await new Promise(setImmediate);
      return active;
    };
    const each = <T>(run: (id: string) => T) => ['a', 'b', 'c'].map(run);
    // The worker's calculation takes its publication's turn.
    expect(
      await start(
        service.calculationSlot('a', hold),
        service.calculation('a', work),
      ),
    ).toBe(1);
    expect(await start(...each((id) => service.calculation(id, work)))).toBe(2);
    expect(await start(...each((id) => service.change(id, work)))).toBe(3);
    expect(await start(service.read('a', work), service.read('a', work))).toBe(
      4,
    );
    expect(await start(...each((id) => service.read(id, work)))).toBe(5);
    release();
    await Promise.all(pending);
    expect(active).toBe(pending.length);
  });

  it('keeps one publication from filling the queue', async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const service = new SegmentMembershipService(
      { $transaction: () => held } as unknown as PrismaService,
      {} as SegmentRulesService,
    );
    const work = () => Promise.resolve();
    // One runs and three wait.
    const pending = Array.from({ length: 4 }, () =>
      service.calculation('a', work),
    );
    await expect(service.calculation('a', work)).rejects.toMatchObject({
      status: 503,
      response: { code: 'segment_busy' },
    });
    pending.push(service.calculation('b', work));
    release();
    await Promise.all(pending);
  });
});
