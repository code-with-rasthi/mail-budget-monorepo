import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { encodeCursor } from '../src/common/pagination.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';

describe('Subscriber list (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let cookie: string;
  const publicationId = randomUUID();
  const otherId = randomUUID();
  const email = `paging-${randomUUID()}@example.test`;
  const ids = Array.from(
    { length: 6 },
    (_, i) => `00000000-0000-4000-8000-00000000000${i + 1}`,
  );
  const sorted = [ids[0], ids[4], ids[3], ids[2], ids[1]];
  const itemIds = (items: { id: string }[]) => items.map(({ id }) => id);
  const list = (params: Record<string, string | number> = {}) =>
    request(app.getHttpServer())
      .get(`/v1/publications/${publicationId}/subscribers`)
      .set('Cookie', cookie)
      .query(params);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = setupApp(moduleRef.createNestApplication());
    await app.init();
    prisma = app.get(PrismaService);
    const signup = await request(app.getHttpServer())
      .post('/v1/auth/signup')
      .send({ email, password: 'test-password-only' })
      .expect(201);
    cookie = (signup.headers['set-cookie'] as unknown as string[])
      .find((value) => value.startsWith('mb_access='))!
      .split(';')[0];
    for (const id of [publicationId, otherId]) {
      await prisma.publication.create({
        data: {
          id,
          name: 'Subscriber Paging Test',
          slug: id,
          members: { create: { userId: signup.body.id, role: 'OWNER' } },
        },
      });
    }
    await prisma.subscriber.createMany({
      data: ids.map((id, i) => ({
        id,
        publicationId: i === 5 ? otherId : publicationId,
        email: `fake-reader-${i}@example.test`,
        name: i === 1 ? 'Fake 100%' : i === 2 ? 'Fake 100X' : 'Fake 100%',
        tier: i === 3 ? 'FREE' : 'PAID',
        subscribedAt: new Date(i === 0 ? '2026-01-02' : '2026-01-01'),
      })),
    });
  });

  afterAll(async () => {
    if (!app) return;
    await prisma.publication.deleteMany({
      where: { id: { in: [publicationId, otherId] } },
    });
    await prisma.user.deleteMany({ where: { email } });
    await app.close();
  });

  it('returns each subscriber exactly once, including timestamp ties', async () => {
    const first = (await list({ limit: 2 }).expect(200)).body;
    expect(first.nextCursor).toEqual(expect.any(String));
    const second = (
      await list({ limit: 2, cursor: first.nextCursor }).expect(200)
    ).body;
    expect(second.nextCursor).toEqual(expect.any(String));
    const last = (
      await list({ limit: 2, cursor: second.nextCursor }).expect(200)
    ).body;
    expect(last.nextCursor).toBeNull();
    expect(itemIds([...first.items, ...second.items, ...last.items])).toEqual(
      sorted,
    );
  });

  it('keeps literal search and tier filters on cursor pages', async () => {
    const params = { limit: 1, tier: 'PAID', q: '100%' };
    const first = (await list(params).expect(200)).body;
    expect(first.total).toBe(3);
    const second = (
      await list({ ...params, cursor: first.nextCursor }).expect(200)
    ).body;
    const last = (
      await list({ ...params, cursor: second.nextCursor }).expect(200)
    ).body;
    expect(itemIds(second.items)).toEqual([ids[4]]);
    expect(itemIds(last.items)).toEqual([ids[1]]);
    expect(last.nextCursor).toBeNull();
  });

  it.each([
    '',
    'not-a-cursor',
    encodeCursor({ subscribedAt: 'yesterday', id: ids[0] }),
    encodeCursor({
      subscribedAt: '2026-01-01T00:00:00.000Z',
      id: 'not-a-uuid',
    }),
  ])('rejects a bad cursor with 400 (%s)', async (cursor) => {
    await list({ cursor })
      .expect(400)
      .expect(({ body }) => {
        expect(body.code).toBe('invalid_cursor');
      });
  });

  it('keeps offset paging and its total for existing clients', async () => {
    const { body } = await list({ limit: 2, offset: 2 }).expect(200);
    expect(body.total).toBe(5);
    expect(itemIds(body.items)).toEqual(sorted.slice(2, 4));
  });

  it('only counts cursor pages when asked and lets offset clients opt out', async () => {
    const count = vi.spyOn(prisma.subscriber, 'count');
    try {
      const first = (
        await list({ limit: 2, includeTotal: 'false' }).expect(200)
      ).body;
      expect(first).not.toHaveProperty('total');
      const second = (await list({ cursor: first.nextCursor }).expect(200))
        .body;
      expect(second).not.toHaveProperty('total');
      expect(count).not.toHaveBeenCalled();
      const last = (
        await list({ cursor: first.nextCursor, includeTotal: 'true' }).expect(
          200,
        )
      ).body;
      expect(last.total).toBe(5);
      expect(count).toHaveBeenCalledOnce();
    } finally {
      count.mockRestore();
    }
  });
});
