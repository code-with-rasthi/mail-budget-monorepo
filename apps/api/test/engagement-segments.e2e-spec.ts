import { type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';
import { EngagementEventsService } from '../src/subscribers/engagement-events.service.js';

const suffix = 'engagement-test-' + Date.now().toString(36);
const origin = process.env.WEB_ORIGIN ?? 'http://localhost:3000';
const testEmail = (i: number) =>
  'test-reader-' + String(i).padStart(3, '0') + '@fixture.example.test';
const definition = {
  days: 30,
  match: 'all',
  rules: [{ metric: 'verifiedClicks', operator: 'gte', value: 2 }],
};

describe('Engagement segmentation', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let owner: { id: string; cookie: string };
  let editor: { id: string; cookie: string };
  let publicationId: string;
  let otherId: string;
  let path: string;
  let savedId: string;
  const base = (id: string) =>
    '/v1/publications/' + id + '/engagement-segments';
  const post = (
    url: string,
    body: object,
    cookie = owner.cookie,
    from = origin,
  ) =>
    request(app.getHttpServer())
      .post(url)
      .set('Cookie', cookie)
      .set('Origin', from)
      .send(body);
  const get = (url: string, cookie = owner.cookie) =>
    request(app.getHttpServer()).get(url).set('Cookie', cookie);

  async function signup(label: string) {
    const result = await request(app.getHttpServer())
      .post('/v1/auth/signup')
      .send({
        email: label + '@' + suffix + '.test',
        password: 'synthetic-password-only',
      })
      .expect(201);
    const cookies = result.headers['set-cookie'] as unknown as string[];
    return {
      id: result.body.id as string,
      cookie: cookies
        .find((item) => item.startsWith('mb_access='))!
        .split(';')[0],
    };
  }

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = setupApp(module.createNestApplication());
    await app.init();
    prisma = app.get(PrismaService);
    [owner, editor] = await Promise.all([signup('owner'), signup('editor')]);
    const [one, two] = await Promise.all(
      ['main', 'other'].map((label) =>
        post('/v1/publications', { name: suffix + '-' + label }).expect(201),
      ),
    );
    publicationId = one.body.id;
    otherId = two.body.id;
    path = base(publicationId);
    await prisma.publicationMember.create({
      data: { publicationId, userId: editor.id, role: 'EDITOR' },
    });
    await prisma.subscriber.createMany({
      data: [
        ...Array.from({ length: 100 }, (_, i) => ({
          publicationId,
          email: testEmail(i + 1),
        })),
        { publicationId, email: 'outside-fixture@example.com' },
        { publicationId: otherId, email: testEmail(5) },
      ],
    });
  });

  afterAll(async () => {
    if (!app) return;
    await prisma.publication.deleteMany({
      where: { id: { in: [publicationId, otherId].filter(Boolean) } },
    });
    await prisma.user.deleteMany({
      where: { email: { endsWith: '@' + suffix + '.test' } },
    });
    await app.close();
  });

  it('limits simulation to permitted dashboard users and active test addresses', async () => {
    expect((await get(path).expect(200)).body.hasTestActivity).toBe(false);
    await post(path + '/simulate', {}, editor.cookie).expect(403);
    await post(
      path + '/simulate',
      {},
      owner.cookie,
      'https://untrusted.example.test',
    ).expect(403);
    const first = await post(path + '/simulate', {}).expect(200);
    expect(first.body).toMatchObject({ subscribers: 100, deliveries: 600 });
    expect((await get(path).expect(200)).body.hasTestActivity).toBe(true);
    const retry = await post(path + '/simulate', {}).expect(200);
    expect(retry.body).toEqual({ subscribers: 100, deliveries: 0, events: 0 });
    expect(
      await prisma.engagementDelivery.count({
        where: { publicationId: otherId },
      }),
    ).toBe(0);
    expect(
      await prisma.subscriber.count({
        where: { publicationId, status: { not: 'ACTIVE' } },
      }),
    ).toBe(0);
  });

  it('counts distinct deliveries and keeps simulated data out of live rules', async () => {
    const preview = await post(path + '/preview', {
      source: 'SIMULATED',
      definition,
    }).expect(200);
    expect(preview.headers['cache-control']).toContain('no-store');
    expect(preview.body).toMatchObject({
      matched: 20,
      eligible: 20,
      exportable: 20,
    });
    expect(preview.body.items[0]).toMatchObject({
      sends: 6,
      delivered: 6,
      opens: 6,
      openRate: 100,
      clicks: 6,
      verifiedClicks: 6,
      verifiedCtor: 100,
    });
    const live = await post(path + '/preview', {
      source: 'LIVE',
      definition,
    }).expect(200);
    expect(live.body.matched).toBe(0);
    const delayed = await post(path + '/preview', {
      source: 'SIMULATED',
      definition: {
        ...definition,
        rules: [{ metric: 'deferrals', operator: 'gte', value: 2 }],
      },
    }).expect(200);
    expect(delayed.body.matched).toBe(20);
    expect(delayed.body.items[0]).toMatchObject({
      deferrals: 3,
      currentlyDeferred: 1,
      delivered: 5,
    });
    const invalid = await post(path + '/preview', {
      source: 'SIMULATED',
      definition: {
        ...definition,
        rules: [{ metric: 'openRate', operator: 'gte', value: 101 }],
      },
    }).expect(400);
    expect(invalid.body.code).toBe('validation_failed');
  });

  it('scopes saved rules and exports and rechecks unsubscribes', async () => {
    const input = {
      name: 'Verified test clickers',
      source: 'SIMULATED',
      definition,
    };
    const saved = await post(path, input).expect(201);
    savedId = saved.body.id;
    await get(base(otherId) + '/' + savedId + '/members').expect(404);
    await get(path + '/' + savedId + '/members', editor.cookie).expect(403);
    await prisma.subscriber.update({
      where: { publicationId_email: { publicationId, email: testEmail(5) } },
      data: { status: 'UNSUBSCRIBED' },
    });
    const refreshed = await get(path + '/' + savedId + '/members').expect(200);
    expect(refreshed.body).toMatchObject({ matched: 20, eligible: 19 });
    const csv = await post(path + '/' + savedId + '/export', {
      version: 1,
    }).expect(200);
    expect(csv.body.count).toBe(19);
    expect(csv.body.csv).not.toContain(testEmail(5));
    await post(path + '/' + savedId + '/edit', {
      ...input,
      name: 'Updated',
      version: 1,
    }).expect(200);
    await post(path + '/' + savedId + '/export', { version: 1 }).expect(409);
  });

  it('keeps production simulation disabled and archives only the rules', async () => {
    const env = app.get(ConfigService);
    const oldEnvironment = env.get<string>('NODE_ENV');
    env.set('NODE_ENV', 'production');
    try {
      await post(base(otherId) + '/simulate', {}).expect(403);
      await get(path + '/' + savedId + '/members').expect(403);
      expect((await get(path).expect(200)).body.items).toEqual([]);
    } finally {
      env.set('NODE_ENV', oldEnvironment);
    }
    await post(path + '/' + savedId + '/archive', { version: 2 }).expect(204);
    await get(path + '/' + savedId + '/members').expect(404);
    expect(
      await prisma.engagementDelivery.count({ where: { publicationId } }),
    ).toBe(600);
  });

  it('accepts normalized live input only through the internal contract', async () => {
    const service = app.get(EngagementEventsService);
    const subscriber = await prisma.subscriber.findUniqueOrThrow({
      where: {
        publicationId_email: { publicationId: otherId, email: testEmail(5) },
      },
    });
    const reference = 'provider-test/' + suffix;
    const id = await service.recordLiveDelivery({
      publicationId: otherId,
      subscriberId: subscriber.id,
      campaignKey: 'live-test',
      providerReference: reference,
      sentAt: new Date(Date.now() - 60_000),
      openTracking: true,
      clickTracking: true,
    });
    const event = {
      kind: 'DELIVERED' as const,
      providerReference: reference,
      eventKey: 'event-1',
      occurredAt: new Date(),
    };
    expect(await service.recordLiveEvent(event)).toBe(true);
    expect(await service.recordLiveEvent(event)).toBe(true);
    expect(
      await prisma.engagementDeliveryEvent.count({ where: { deliveryId: id } }),
    ).toBe(1);
    const live = await post(base(otherId) + '/preview', {
      source: 'LIVE',
      definition: {
        ...definition,
        rules: [{ metric: 'delivered', operator: 'gte', value: 1 }],
      },
    }).expect(200);
    expect(live.body.matched).toBe(1);
    expect(live.body.items[0].verifiedClicks).toBeNull();
  });
});
