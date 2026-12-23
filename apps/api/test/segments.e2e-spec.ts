import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';

const rules = {
  match: 'all',
  conditions: [{ field: 'tier', operator: 'is', value: 'PAID' }],
  groups: [
    {
      match: 'any',
      conditions: [
        { field: 'clicks', operator: 'gte', value: 3, windowDays: 30 },
      ],
    },
  ],
};

describe('Segment management', () => {
  let app: INestApplication<App>;
  let db: PrismaService;
  let cookie: string;
  const publicationId = randomUUID();
  const otherId = randomUUID();
  const editorId = randomUUID();
  const email = publicationId + '@example.test';
  const base = (id: string) => '/v1/publications/' + id + '/segments';
  const path = base(publicationId);
  const api = (method: 'get' | 'patch' | 'post' | 'delete', url: string) =>
    request(app.getHttpServer())[method](url).set('Cookie', cookie);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = setupApp(moduleRef.createNestApplication());
    await app.init();
    db = app.get(PrismaService);
    const signup = await request(app.getHttpServer())
      .post('/v1/auth/signup')
      .send({ email, password: 'test-password-only' })
      .expect(201);
    const cookies = signup.headers['set-cookie'] as unknown as string[];
    cookie = cookies
      .find((item) => item.startsWith('mb_access='))!
      .split(';')[0];
    for (const id of [publicationId, otherId, editorId]) {
      await db.publication.create({
        data: {
          id,
          slug: id,
          name: 'Test',
          members: {
            create: {
              userId: signup.body.id,
              role:
                id === editorId ? 'EDITOR' : id === otherId ? 'ADMIN' : 'OWNER',
            },
          },
        },
      });
    }
  });

  afterAll(async () => {
    if (!db) return;
    try {
      await db.publication.deleteMany({
        where: { id: { in: [publicationId, otherId, editorId] } },
      });
      await db.user.deleteMany({ where: { email } });
    } finally {
      await app.close();
    }
  });

  it('requires subscriber management permission and scopes every operation to its publication', async () => {
    await request(app.getHttpServer()).get(path).expect(401);
    await api('get', base(editorId)).expect(403);
    await api('post', base(editorId))
      .send({ name: 'Denied', rules })
      .expect(403);
    await api('get', base(randomUUID())).expect(404);

    const body = { name: 'Private', type: 'MANUAL' };
    const { body: segment } = await api('post', base(otherId))
      .send(body)
      .expect(201);
    expect(
      (await api('get', path).query({ q: 'Private' }).expect(200)).body,
    ).toEqual([]);
    const url = path + '/' + segment.id;
    await api('get', url).expect(404);
    await api('patch', url).send({ version: 1, name: 'Cross' }).expect(404);
    await api('post', url + '/duplicate').expect(404);
    await api('delete', url).expect(404);
    await api('post', path).send(body).expect(201);
  });

  it('searches names and descriptions literally and rejects conflicting names', async () => {
    const { body: segment } = await api('post', path)
      .send({ name: '  Readers  ', description: 'Top 10%', rules })
      .expect(201);
    expect(segment).toEqual({
      id: expect.any(String),
      name: 'Readers',
      description: 'Top 10%',
      type: 'DYNAMIC',
      rules,
      version: 1,
      calculatedAt: null,
      recalculateAfter: null,
      _count: { members: 0 },
    });
    await api('post', path).send({ name: 'Other', type: 'MANUAL' }).expect(201);
    for (const q of ['rEadErs', 'top 10', '%']) {
      expect((await api('get', path).query({ q }).expect(200)).body).toEqual([
        segment,
      ]);
    }
    const taken = await api('post', path)
      .send({ name: ' readers ', rules })
      .expect(409);
    expect(taken.body.code).toBe('segment_name_taken');
    await api('patch', path + '/' + segment.id)
      .send({ name: 'OTHER', version: 1 })
      .expect(409);
  });

  it('checks versions and invalidates calculations only on a definition change', async () => {
    const calculatedAt = new Date();
    const { id } = await db.segment.create({
      data: {
        publicationId,
        name: 'Original',
        rules,
        type: 'DYNAMIC',
        calculatedAt,
        recalculateAfter: calculatedAt,
      },
    });
    const url = path + '/' + id;
    await api('patch', url).send({ name: 'No version' }).expect(400);
    const edit = await api('patch', url)
      .send({ name: 'Edited', version: 1, rules })
      .expect(200);
    expect(edit.body).toMatchObject({
      version: 2,
      calculatedAt: calculatedAt.toISOString(),
    });
    const stale = await api('patch', url)
      .send({ name: 'Stale', version: 1 })
      .expect(409);
    expect(stale.body.code).toBe('version_conflict');
    const updated = await api('patch', url)
      .send({ version: 2, type: 'STATIC' })
      .expect(200);
    expect(updated.body).toMatchObject({
      version: 3,
      type: 'STATIC',
      name: 'Edited',
      rules,
      calculatedAt: null,
      recalculateAfter: null,
    });
    await api('patch', url).send({ version: 3, type: 'MANUAL' }).expect(400);
  });

  it('copies members independently and deletes only the original segment', async () => {
    const { body: segment } = await api('post', path)
      .send({ name: 'VIP', type: 'MANUAL' })
      .expect(201);
    expect(segment.rules).toBeNull();
    const url = path + '/' + segment.id;
    await api('patch', url).send({ version: 1, rules }).expect(400);
    for (const status of ['ACTIVE', 'UNSUBSCRIBED', 'SUPPRESSED'] as const) {
      const subscriber = await db.subscriber.create({
        data: { publicationId, status, email: status + '@example.test' },
      });
      await db.segmentMember.create({
        data: {
          publicationId,
          segmentId: segment.id,
          subscriberId: subscriber.id,
        },
      });
    }
    const overview = await api('get', url).expect(200);
    expect(overview.body).toMatchObject({
      active: 1,
      unsubscribed: 1,
      segment: { _count: { members: 3 } },
      openRate: null,
      clickRate: null,
      clickToOpenRate: null,
    });
    const copy = await api('post', url + '/duplicate').expect(201);
    expect(copy.body).toMatchObject({
      name: 'Copy of VIP',
      version: 1,
      type: 'MANUAL',
      rules: null,
      _count: { members: 3 },
    });
    const next = await api('post', url + '/duplicate').expect(201);
    expect(next.body.name).toBe('Copy of VIP (2)');
    await api('delete', url).expect(204);
    await api('get', url).expect(404);
    expect(await db.subscriber.count({ where: { publicationId } })).toBe(3);
    const saved = await api('get', path + '/' + copy.body.id).expect(200);
    expect(saved.body.segment).toEqual(copy.body);
  });

  it('allows an editable copy of a protected preset', async () => {
    const { id } = await db.segment.create({
      data: {
        publicationId,
        systemKey: 'paid',
        name: 'Preset',
        rules,
        type: 'DYNAMIC',
      },
    });
    const url = path + '/' + id;
    await api('patch', url).send({ version: 1, name: 'Changed' }).expect(404);
    await api('delete', url).expect(404);
    const copy = await api('post', url + '/duplicate').expect(201);
    expect(copy.body.rules).toEqual(rules);
    await api('patch', path + '/' + copy.body.id)
      .send({ version: 1, name: 'My preset' })
      .expect(200);
  });
});
