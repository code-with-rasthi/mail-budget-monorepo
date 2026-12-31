import type { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AutomationsService } from './automations.service.js';

function makeService(overrides: {
  findFirstOrThrow?: () => Promise<unknown>;
  queryRaw?: () => Promise<unknown>;
  stripeKey?: string;
}) {
  const prisma = {
    publicationMember: {
      findFirstOrThrow: overrides.findFirstOrThrow ?? vi.fn(),
    },
    stripeAccount: {
      findUnique: vi.fn().mockResolvedValue({ status: 'READY' }),
    },
    $queryRaw: overrides.queryRaw ?? vi.fn(),
  } as unknown as PrismaService;
  const config = {
    get: (key: string) => {
      if (key === 'STRIPE_SECRET_KEY') return overrides.stripeKey;
      return false;
    },
  } as unknown as ConfigService<Env, true>;
  return new AutomationsService(prisma, config, new Set());
}

describe('AutomationsService error handling and bounded tracked-link batching', () => {
  const admin = {
    publicationId: '01900000-0000-7000-8000-000000000001',
    userId: '01900000-0000-7000-8000-000000000002',
    role: 'ADMIN' as const,
  };

  it('returns paymentsAvailable=false only for missing owner (P2025) and propagates database errors', async () => {
    const missingOwner = makeService({
      stripeKey: 'sk_test_123',
      findFirstOrThrow: () =>
        Promise.reject(
          new Prisma.PrismaClientKnownRequestError('Not found', {
            code: 'P2025',
            clientVersion: '7.10.1',
          }),
        ),
    });
    const res = await missingOwner.catalog(admin);
    expect(res.capabilities.paymentsAvailable).toBe(false);

    const dbDown = makeService({
      stripeKey: 'sk_test_123',
      findFirstOrThrow: () => Promise.reject(new Error('db connection lost')),
    });
    await expect(dbDown.catalog(admin)).rejects.toThrow('db connection lost');
  });

  it('returns a continuation cursor when tracked-link batch cap is hit so later eligible rows are never lost', async () => {
    const h1 = '1'.repeat(64);
    const h2 = '2'.repeat(64);
    const h3 = '3'.repeat(64);
    const queryRaw = vi
      .fn()
      .mockResolvedValueOnce([
        { url: 'https://pub.test/x/../unsubscribe', urlHash: h1, clickCount: 1, lastClickedAt: null },
        { url: 'https://pub.test/has space', urlHash: h2, clickCount: 1, lastClickedAt: null },
      ])
      .mockResolvedValueOnce([
        { url: 'https://pub.test/unsubscribe/../guide', urlHash: h3, clickCount: 2, lastClickedAt: null },
      ]);

    const service = makeService({ queryRaw });
    const page1 = await service.trackedLinkOptions(
      admin.publicationId,
      { kind: 'tracked_links', limit: 1 },
      { maxBatches: 1, batchSize: 2 },
    );
    expect(page1.items).toEqual([]);
    expect(page1.nextCursor).toEqual(expect.any(String));

    const page2 = await service.trackedLinkOptions(
      admin.publicationId,
      { kind: 'tracked_links', limit: 1, cursor: page1.nextCursor! },
      { maxBatches: 1, batchSize: 2 },
    );
    expect(page2.items).toEqual([
      { url: 'https://pub.test/unsubscribe/../guide', clickCount: 2, lastClickedAt: null },
    ]);
    expect(page2.nextCursor).toBeNull();
  });
});
