import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { Membership } from '../src/access/access.decorators.js';
import { AppModule } from '../src/app.module.js';
import type { Prisma, SegmentType } from '../src/generated/prisma/client.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { initializeStaticSegments } from '../src/segments/initialize-static.js';
import { SegmentMembershipService } from '../src/segments/segment-membership.service.js';
import { SegmentRefreshService } from '../src/segments/segment-refresh.service.js';
import { SegmentRulesService } from '../src/segments/segment-rules.service.js';
import { SegmentsService } from '../src/segments/segments.service.js';
import { setupApp } from '../src/setup.js';

const origin = process.env.WEB_ORIGIN ?? 'http://localhost:3000';
const DAY = 86_400_000;
const all = (...conditions: object[]) => ({
  match: 'all',
  conditions,
  groups: [],
});
const paid = all({ field: 'tier', operator: 'is', value: 'PAID' });
const free = all({ field: 'tier', operator: 'is', value: 'FREE' });

describe('Segment membership', () => {
  let app: INestApplication<App>;
  let db: PrismaService;
  let membership: SegmentMembershipService;
  let worker: SegmentRefreshService;
  let cookie: string;
  let userId: string;
  let publicationId: string;
  let actor: Membership;
  let path: string;
  let ada: string;
  let ben: string;
  let cy: string;
  const publications: string[] = [];
  const email = randomUUID() + '@example.test';

  const api = (method: 'get' | 'patch' | 'post' | 'delete', url: string) =>
    request(app.getHttpServer())[method](url).set('Cookie', cookie).set('Origin', origin);
  const create = async (
    name: string,
    type: SegmentType = 'DYNAMIC',
    rules?: object,
  ) =>
    (
      await api('post', path)
        .send({
          name,
          type,
          ...(type !== 'MANUAL' && { rules: rules ?? paid }),
        })
        .expect(201)
    ).body;
  const recalculate = (id: string) =>
    api('post', path + '/' + id + '/recalculate');
  const members = async (segmentId: string) =>
    (
      await db.segmentMember.findMany({
        where: { segmentId },
        orderBy: { subscriberId: 'asc' },
      })
    ).map((row) => row.subscriberId);
  const history = async (segmentId: string) =>
    (
      await db.segmentMembershipChange.findMany({
        where: { segmentId },
        orderBy: { id: 'asc' },
      })
    ).map((row) => [row.type, row.subscriberId]);
  const tier = (id: string, value: 'PAID' | 'FREE') =>
    db.subscriber.update({ where: { id }, data: { tier: value } });
  const segmentRow = (id: string) =>
    db.segment.findUniqueOrThrow({ where: { id } });
  // Moves a segment's last calculation into the past, so it is due without waiting.
  const makeDue = async (id: string) => {
    const calculatedAt = new Date(Date.now() - DAY - 1000);
    await db.segment.update({
      where: { id },
      data: {
        calculatedAt,
        recalculateAfter: new Date(calculatedAt.getTime() + DAY),
      },
    });
    return calculatedAt;
  };
  async function publication(role: 'OWNER' | 'WRITER' = 'OWNER') {
    const id = randomUUID();
    publications.push(id);
    await db.publication.create({
      data: {
        id,
        slug: id,
        name: 'Test',
        members: { create: { userId, role } },
      },
    });
    return id;
  }
  /** The same services on their own connection pool, like another API replica. */
  async function replica() {
    const prisma = new PrismaService(app.get(ConfigService));
    const rules = new SegmentRulesService(prisma);
    const own = new SegmentMembershipService(prisma, rules);
    return {
      prisma,
      membership: own,
      segments: new SegmentsService(own, rules),
      worker: new SegmentRefreshService(own, app.get(ConfigService)),
    };
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = setupApp(moduleRef.createNestApplication({ bodyParser: false }));
    await app.init();
    db = app.get(PrismaService);
    membership = app.get(SegmentMembershipService);
    worker = app.get(SegmentRefreshService);
    const signup = await request(app.getHttpServer())
      .post('/v1/auth/signup')
      .send({ email, password: 'test-password-only' })
      .expect(201);
    userId = signup.body.id;
    cookie = (signup.headers['set-cookie'] as unknown as string[])
      .find((item) => item.startsWith('mb_access='))!
      .split(';')[0];
  });

  beforeEach(async () => {
    vi.spyOn(app.get(ThrottlerStorage), 'increment').mockResolvedValue({
      totalHits: 1,
      timeToExpire: 60,
      isBlocked: false,
      timeToBlockExpire: 0,
    });
    publicationId = await publication();
    actor = { publicationId, userId, role: 'OWNER' };
    path = '/v1/publications/' + publicationId + '/segments';
    [ada, ben, cy] = [randomUUID(), randomUUID(), randomUUID()].sort();
    await db.subscriber.createMany({
      data: [
        { id: ada, publicationId, email: 'ada@example.test', tier: 'PAID' },
        { id: ben, publicationId, email: 'ben@example.test', tier: 'PAID' },
        { id: cy, publicationId, email: 'cy@example.test', tier: 'FREE' },
      ],
    });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await db.publication.deleteMany({
      where: { id: { in: publications.splice(0) } },
    });
  });

  afterAll(async () => {
    if (!db) return;
    await db.user.deleteMany({ where: { email } });
    await app.close();
  });

  it('refreshes dynamic, freezes static and leaves manual membership alone', async () => {
    const dynamic = await create('Dynamic');
    const frozen = await create('Static', 'STATIC');
    const manual = await create('Manual', 'MANUAL');
    await db.segmentMember.create({
      data: { publicationId, segmentId: manual.id, subscriberId: cy },
    });
    expect(dynamic).toMatchObject({ version: 1, _count: { members: 2 } });
    expect(
      Date.parse(dynamic.recalculateAfter) - Date.parse(dynamic.calculatedAt),
    ).toBe(DAY);
    expect(frozen).toMatchObject({
      calculatedAt: expect.any(String),
      recalculateAfter: null,
      _count: { members: 2 },
    });
    expect(manual).toMatchObject({
      calculatedAt: null,
      recalculateAfter: null,
    });
    expect(await history(dynamic.id)).toEqual([
      ['JOINED', ada],
      ['JOINED', ben],
    ]);
    const key = { publicationId, segmentId: dynamic.id, subscriberId: ada };
    const joinedAt = async () =>
      (
        await db.segmentMember.findUniqueOrThrow({
          where: { publicationId_segmentId_subscriberId: key },
        })
      ).joinedAt.toISOString();
    expect(await joinedAt()).toBe(dynamic.calculatedAt);

    await tier(ben, 'FREE');
    await tier(cy, 'PAID');
    const response = await recalculate(dynamic.id).expect(200);
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(Object.keys(response.body).sort()).toEqual(
      Object.keys(dynamic).sort(),
    );
    // A refresh is not an edit: an open editor's version stays valid.
    expect(response.body).toMatchObject({ version: 1, _count: { members: 2 } });
    expect(await members(dynamic.id)).toEqual([ada, cy]);
    const changes = await history(dynamic.id);
    expect(changes).toHaveLength(4);
    expect(changes.slice(2)).toEqual(
      expect.arrayContaining([
        ['LEFT', ben],
        ['JOINED', cy],
      ]),
    );
    expect(await joinedAt()).toBe(dynamic.calculatedAt);
    await recalculate(dynamic.id).expect(200);
    expect(await history(dynamic.id)).toEqual(changes);

    for (const [id, expected] of [
      [frozen.id, [ada, ben]],
      [manual.id, [cy]],
    ]) {
      const error = await recalculate(id).expect(400);
      expect(error.body.code).toBe('invalid_segment_type');
      expect(await members(id)).toEqual(expected);
    }
    const { body: list } = await api('get', path).expect(200);
    for (const segment of list) {
      const { body } = await api('get', path + '/' + segment.id).expect(200);
      expect(body.segment).toEqual(segment);
      expect(body.active).toBe(segment._count.members);
    }
  });

  it('converts between types and applies a rule change as a diff', async () => {
    const { id } = await create('Convert');
    const patch = async (version: number, body: object) =>
      (
        await api('patch', path + '/' + id)
          .send({ version, ...body })
          .expect(200)
      ).body;
    await tier(ben, 'FREE');
    // Switching to static takes a new snapshot and stops the schedule.
    expect(await patch(1, { type: 'STATIC' })).toMatchObject({
      version: 2,
      recalculateAfter: null,
      _count: { members: 1 },
    });
    await tier(cy, 'PAID');
    expect(await patch(2, { type: 'DYNAMIC' })).toMatchObject({
      recalculateAfter: expect.any(String),
      _count: { members: 2 },
    });
    expect(await members(id)).toEqual([ada, cy]);
    expect(await patch(3, { rules: free })).toMatchObject({
      _count: { members: 1 },
    });
    expect(await members(id)).toEqual([ben]);
    expect(await history(id)).toHaveLength(7);
    // A valid empty result removes everyone.
    const nobody = all({ field: 'email', operator: 'is', value: 'x@y.z' });
    expect(await patch(4, { rules: nobody })).toMatchObject({
      calculatedAt: expect.any(String),
      _count: { members: 0 },
    });
    expect((await history(id)).at(-1)).toEqual(['LEFT', ben]);
  });

  it('keeps membership and timestamps on a rename that resubmits the rules', async () => {
    const post = await db.post.create({
      data: {
        publicationId,
        slug: 'news',
        title: 'News',
        body: {},
        emailSends: {
          create: {
            publicationId,
            subject: 'News',
            audience: 'EVERYONE',
            status: 'SENT',
            trackOpens: true,
            deliveries: { create: { subscriberId: ada, sentAt: new Date() } },
          },
        },
      },
    });
    const rules = {
      ...paid,
      match: 'any',
      groups: [
        {
          match: 'all',
          conditions: [{ field: 'postOpened', operator: 'is', value: post.id }],
        },
      ],
    };
    const segment = await create('Rename', 'DYNAMIC', rules);
    await tier(ben, 'FREE');
    await db.post.update({
      where: { id: post.id },
      data: { deletedAt: new Date() },
    });
    const url = path + '/' + segment.id;
    const renamed = await api('patch', url)
      .send({ version: 1, name: 'Renamed', description: 'New', rules })
      .expect(200);
    expect(renamed.body).toEqual({
      ...segment,
      name: 'Renamed',
      description: 'New',
      version: 2,
    });
    expect(await members(segment.id)).toEqual([ada, ben]);
    // The post is gone, so a calculation fails and keeps the last good membership.
    const failed = await recalculate(segment.id).expect(400);
    expect(failed.body.code).toBe('invalid_segment_reference');
    const before = await makeDue(segment.id);
    expect(await worker.run()).toMatchObject({ failed: 1 });
    const row = await segmentRow(segment.id);
    expect(row.calculatedAt).toEqual(before);
    expect(row.recalculateAfter!.getTime()).toBeGreaterThan(
      Date.now() + DAY - 60_000,
    );
    expect(await members(segment.id)).toEqual([ada, ben]);
  });

  it('keeps a frozen list when the same rules come back in another order', async () => {
    const example = { field: 'email', operator: 'contains', value: 'example' };
    const [isPaid] = paid.conditions;
    const frozen = await create('Frozen', 'STATIC', all(isPaid, example));
    await tier(ben, 'FREE');
    const url = path + '/' + frozen.id;
    const reordered = all(example, isPaid);
    const saved = await api('patch', url)
      .send({ version: 1, name: 'Renamed', rules: reordered })
      .expect(200);
    // The new order is stored, so the editor shows what was saved.
    expect(saved.body).toEqual({
      ...frozen,
      name: 'Renamed',
      version: 2,
      rules: reordered,
    });
    expect(await members(frozen.id)).toEqual([ada, ben]);
    expect(await history(frozen.id)).toHaveLength(2);
    // The same conditions with another match are a different rule.
    await api('patch', url)
      .send({ version: 2, rules: { ...reordered, match: 'any' } })
      .expect(200);
    expect(await members(frozen.id)).toEqual([ada, ben, cy]);
  });

  it.each(['soft', 'hard'])(
    'keeps the last good membership when a post is %s deleted during a calculation',
    async (kind) => {
      const post = await db.post.create({
        data: {
          publicationId,
          slug: 'news',
          title: 'News',
          body: {},
          emailSends: {
            create: {
              publicationId,
              subject: 'News',
              audience: 'EVERYONE',
              status: 'SENT',
              trackOpens: true,
              deliveries: {
                create: {
                  subscriberId: ada,
                  sentAt: new Date(),
                  deliveredAt: new Date(),
                },
              },
            },
          },
        },
      });
      const { id } = await create(
        'Not opened',
        'DYNAMIC',
        all({ field: 'postOpened', operator: 'isNot', value: post.id }),
      );
      expect(await members(id)).toEqual([ada]);
      const before = await segmentRow(id);
      const rules = app.get(SegmentRulesService);
      const validate = rules.validateReferences.bind(rules);
      vi.spyOn(rules, 'validateReferences').mockImplementationOnce(
        async (...args) => {
          await validate(...args);
          if (kind === 'hard') await db.post.delete({ where: { id: post.id } });
          else
            await db.post.update({
              where: { id: post.id },
              data: { deletedAt: new Date() },
            });
        },
      );
      const failed = await recalculate(id).expect(400);
      expect(failed.body.code).toBe('invalid_segment_reference');
      expect(await members(id)).toEqual([ada]);
      expect(await history(id)).toEqual([['JOINED', ada]]);
      expect(await segmentRow(id)).toEqual(before);
    },
  );

  it('fails safely on a removed field choice and on unreadable stored rules', async () => {
    const field = await db.subscriberCustomField.create({
      data: {
        publicationId,
        key: 'plan',
        label: 'Plan',
        type: 'MULTI_SELECT',
        options: [{ id: 'gold', label: 'Gold' }],
      },
    });
    const segment = await create('Field', 'DYNAMIC', {
      match: 'none',
      conditions: [
        {
          field: 'customField',
          operator: 'has',
          reference: field.id,
          value: 'gold',
        },
      ],
      groups: [],
    });
    expect(segment._count.members).toBe(3);
    await db.subscriberCustomField.delete({ where: { id: field.id } });
    expect((await recalculate(segment.id).expect(400)).body.code).toBe(
      'invalid_segment_reference',
    );
    await db.segment.update({
      where: { id: segment.id },
      data: { rules: all({ field: 'unknown' }) },
    });
    expect((await recalculate(segment.id).expect(400)).body.code).toBe(
      'invalid_segment_rules',
    );
    expect(await members(segment.id)).toEqual([ada, ben, cy]);
    expect((await segmentRow(segment.id)).calculatedAt?.toISOString()).toBe(
      segment.calculatedAt,
    );
    await api('patch', path + '/' + segment.id)
      .send({ version: 1, rules: paid })
      .expect(200);
    expect(await members(segment.id)).toEqual([ada, ben]);
  });

  it('persists exactly the previewed matches, across pages, statuses and unknown tracking', async () => {
    const sentAt = new Date(Date.now() - DAY);
    const extra = Array.from({ length: 150 }, (_, index) => ({
      id: randomUUID(),
      publicationId,
      email: `reader${index}@example.test`,
      status: (['ACTIVE', 'UNSUBSCRIBED', 'BOUNCED'] as const)[index % 3],
    }));
    await db.subscriber.createMany({ data: extra });
    // Half were measured with no opens. Opens for the other half are unknown.
    for (const [offset, trackOpens] of [
      [0, true],
      [75, false],
    ] as const) {
      const { id: sendId } = await db.emailSend.create({
        data: {
          publicationId,
          subject: 'Hello',
          audience: 'EVERYONE',
          status: 'SENT',
          trackOpens,
        },
      });
      const readers = extra.slice(offset, offset + 75).map((row) => row.id);
      await db.emailDelivery.createMany({
        data: readers.map((subscriberId) => ({ sendId, subscriberId, sentAt })),
      });
      await db.emailEvent.createMany({
        data: readers.map((subscriberId) => ({
          sendId,
          subscriberId,
          type: 'DELIVERED',
          occurredAt: sentAt,
        })),
      });
    }
    const cases = [
      ['Everyone', all({ field: 'email', operator: 'present' }), 153],
      ['No opens', all({ field: 'opens', operator: 'eq', value: 0 }), 75],
      [
        'Mixed',
        {
          match: 'any',
          conditions: paid.conditions,
          groups: [
            {
              match: 'all',
              conditions: [
                { field: 'opens', operator: 'eq', value: 0 },
                { field: 'status', operator: 'is', value: 'UNSUBSCRIBED' },
              ],
            },
          ],
        },
        27,
      ],
    ] as const;
    const stored = async () => [
      await db.segment.count({ where: { publicationId } }),
      await db.segmentMember.count({ where: { publicationId } }),
      await db.segmentMembershipChange.count({ where: { publicationId } }),
    ];
    for (const [name, rules, count] of cases) {
      const before = await stored();
      const ids: string[] = [];
      let after: string | null = null;
      do {
        const { body }: request.Response = await api('post', path + '/preview')
          .query({ limit: 100, ...(after ? { after } : {}) })
          .send(rules)
          .expect(200);
        expect(body.matches).toBe(count);
        ids.push(...body.sample.map((row: { id: string }) => row.id));
        after = body.next;
      } while (after);
      // Preview alone writes nothing.
      expect(await stored()).toEqual(before);
      const segment = await create(name, 'DYNAMIC', rules);
      expect(segment._count.members).toBe(count);
      expect(await members(segment.id)).toEqual(ids);
    }
    const { body } = await api('get', path)
      .query({ q: 'Everyone' })
      .expect(200);
    const overview = await api('get', path + '/' + body[0].id).expect(200);
    expect(overview.body).toMatchObject({ active: 53, unsubscribed: 50 });
  });

  it('checks access and never touches another publication', async () => {
    const segment = await create('Scoped');
    const other = await publication();
    const contributor = await publication('WRITER');
    const outsider = await db.subscriber.create({
      data: { publicationId: other, email: 'other@example.test', tier: 'PAID' },
    });
    const url = (id: string, segmentId = segment.id) =>
      `/v1/publications/${id}/segments/${segmentId}/recalculate`;
    await request(app.getHttpServer()).post(url(publicationId)).expect(401);
    await api('post', url(contributor)).expect(403);
    await api('post', url(publicationId, 'invalid')).expect(400);
    for (const target of [
      url(other),
      url(randomUUID()),
      url(publicationId, randomUUID()),
    ])
      await api('post', target).expect(404);
    const preset = await db.segment.create({
      data: {
        publicationId,
        systemKey: 'paid',
        name: 'Preset',
        type: 'DYNAMIC',
        rules: paid,
      },
    });
    const missing = await recalculate(preset.id).expect(404);
    expect(missing.body.code).toBe('segment_not_found');
    await worker.run();
    expect((await segmentRow(preset.id)).calculatedAt).toBeNull();
    expect(
      await db.segmentMember.count({ where: { subscriberId: outsider.id } }),
    ).toBe(0);
  });

  it('limits how often one user can create, edit and recalculate', async () => {
    const { id } = await create('Limited');
    const statuses = async (count: number, send: () => request.Test) => {
      const seen: number[] = [];
      for (let index = 0; index < count; index++)
        seen.push((await send()).status);
      return seen;
    };
    vi.restoreAllMocks(); // Count for real from here.
    // Invalid bodies count too. The limit is checked first.
    const created = await statuses(31, () => api('post', path).send({}));
    expect(created.slice(-2)).toEqual([400, 429]);
    const edited = await statuses(31, () =>
      api('patch', path + '/' + id).send({}),
    );
    expect(edited.slice(-2)).toEqual([400, 429]);
    const refreshed = await statuses(21, () => recalculate(id));
    expect(refreshed.slice(-2)).toEqual([200, 429]);
  });

  it('keeps a copy independent and deletes a segment with its history', async () => {
    const segment = await create('Source');
    const { body: copy } = await api(
      'post',
      path + '/' + segment.id + '/duplicate',
    ).expect(201);
    expect(copy).toMatchObject({
      calculatedAt: segment.calculatedAt,
      recalculateAfter: segment.recalculateAfter,
      _count: { members: 2 },
    });
    expect(await history(copy.id)).toEqual([]);
    await tier(ben, 'FREE');
    await recalculate(copy.id).expect(200);
    expect(await history(copy.id)).toEqual([['LEFT', ben]]);
    expect(await members(segment.id)).toEqual([ada, ben]);
    await api('delete', path + '/' + segment.id).expect(204);
    expect(await history(segment.id)).toEqual([]);
    expect(await db.subscriber.count({ where: { publicationId } })).toBe(3);
  });

  it('rolls back the edit, membership, history and timestamps when a write fails', async () => {
    const segment = await create('Atomic');
    const name = 'fail_' + randomUUID().replaceAll('-', '');
    // History is written last, after the membership rows.
    await db.$executeRawUnsafe(
      `CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
        IF NEW.publication_id = '${publicationId}' THEN RAISE EXCEPTION 'secret detail'; END IF;
        RETURN NEW; END $$`,
    );
    await db.$executeRawUnsafe(
      `CREATE TRIGGER ${name} BEFORE INSERT ON segment_membership_changes FOR EACH ROW EXECUTE FUNCTION ${name}()`,
    );
    const before = await makeDue(segment.id);
    try {
      const failed = await api('patch', path + '/' + segment.id)
        .send({ version: 1, name: 'Changed', rules: free })
        .expect(500);
      expect(failed.body).toEqual({
        code: 'internal_error',
        message: 'Something went wrong',
      });
      await api('post', path).send({ name: 'New', rules: paid }).expect(500);
      await tier(ben, 'FREE');
      expect(await worker.run()).toMatchObject({ failed: 1 });
    } finally {
      await db.$executeRawUnsafe(`DROP FUNCTION ${name}() CASCADE`);
    }
    expect(await db.segment.count({ where: { publicationId } })).toBe(1);
    const row = await segmentRow(segment.id);
    expect(row).toMatchObject({
      name: 'Atomic',
      version: 1,
      rules: paid,
      calculatedAt: before,
    });
    expect(await members(segment.id)).toEqual([ada, ben]);
    expect(await history(segment.id)).toHaveLength(2);
    // The worker retries in five minutes, not on its next pass, then recovers.
    const wait = row.recalculateAfter!.getTime() - Date.now();
    expect(wait).toBeGreaterThan(4 * 60_000);
    expect(wait).toBeLessThanOrEqual(5 * 60_000);
    expect(await worker.run()).toEqual({ refreshed: 0, failed: 0 });
    await db.segment.update({
      where: { id: segment.id },
      data: { recalculateAfter: new Date(Date.now() - 1) },
    });
    expect(await worker.run()).toEqual({ refreshed: 1, failed: 0 });
    expect(await members(segment.id)).toEqual([ada]);
  });

  it('refreshes due and uncalculated dynamic segments and leaves the rest', async () => {
    const due = await create('Due');
    const future = await create('Future');
    const frozen = await create('Frozen', 'STATIC');
    const legacy = await db.segment.create({
      data: { publicationId, name: 'Legacy', type: 'DYNAMIC', rules: paid },
    });
    const closed = await publication();
    const hidden = await db.segment.create({
      data: {
        publicationId: closed,
        name: 'Closed',
        type: 'DYNAMIC',
        rules: paid,
      },
    });
    await db.publication.update({
      where: { id: closed },
      data: { deletedAt: new Date() },
    });
    await makeDue(due.id);
    await tier(ben, 'FREE');
    expect(await worker.run()).toEqual({ refreshed: 2, failed: 0 });
    expect(await members(due.id)).toEqual([ada]);
    expect(await members(legacy.id)).toEqual([ada]);
    for (const { id } of [future, frozen])
      expect(await members(id)).toEqual([ada, ben]);
    for (const { id } of [due, legacy]) {
      const row = await segmentRow(id);
      expect(row.version).toBe(1);
      expect(row.recalculateAfter!.getTime()).toBe(
        row.calculatedAt!.getTime() + DAY,
      );
    }
    expect((await segmentRow(hidden.id)).calculatedAt).toBeNull();
    expect(await worker.run()).toEqual({ refreshed: 0, failed: 0 });
  });

  it('initializes only empty, never calculated static segments and only on request', async () => {
    const data = { publicationId, type: 'STATIC' as const, rules: paid };
    const empty = await db.segment.create({ data: { ...data, name: 'Empty' } });
    const filled = await db.segment.create({
      data: {
        ...data,
        name: 'Filled',
        members: { create: { subscriberId: cy } },
      },
    });
    const lines: string[] = [];
    const run = (apply: boolean) =>
      initializeStaticSegments(db, membership, apply, (l) => lines.push(l));
    expect(await run(false)).toEqual({ found: 1, failed: 0 });
    expect(await members(empty.id)).toEqual([]);
    expect(await run(true)).toEqual({ found: 1, failed: 0 });
    expect(lines).toEqual([
      `${empty.id} would be initialized`,
      `${empty.id} initialized with 2 members`,
    ]);
    expect(await members(empty.id)).toEqual([ada, ben]);
    expect(await segmentRow(empty.id)).toMatchObject({
      calculatedAt: expect.any(Date),
      recalculateAfter: null,
    });
    expect(await members(filled.id)).toEqual([cy]);
    expect(await run(true)).toEqual({ found: 0, failed: 0 });
  });

  describe('with independent connections', () => {
    let one: Awaited<ReturnType<typeof replica>>;
    let two: Awaited<ReturnType<typeof replica>>;
    beforeAll(async () => {
      one = await replica();
      two = await replica();
    });
    afterAll(async () => {
      await one?.prisma.$disconnect();
      await two?.prisma.$disconnect();
    });

    it('shares due segments between two workers without repeating any', async () => {
      const ids: string[] = [];
      for (let index = 0; index < 12; index++)
        ids.push((await create('Segment ' + index)).id);
      await tier(ben, 'FREE');
      await tier(cy, 'PAID');
      for (const id of ids) await makeDue(id);
      const results = await Promise.all([one.worker.run(), two.worker.run()]);
      expect(results.map((result) => result.failed)).toEqual([0, 0]);
      expect(results[0].refreshed + results[1].refreshed).toBe(12);
      for (const id of ids) {
        expect(await members(id)).toEqual([ada, cy]);
        expect(await history(id)).toHaveLength(4);
      }
    });

    it('serializes a refresh, a worker and a versioned edit', async () => {
      for (let round = 0; round < 5; round++) {
        const { id } = await create('Race ' + round);
        await makeDue(id);
        const edit = { version: 1, rules: free as Prisma.JsonObject };
        const results = await Promise.allSettled([
          one.worker.run(),
          two.segments.recalculate(actor, id),
          one.segments.update(actor, id, edit as never),
          two.segments.update(actor, id, {
            ...edit,
            name: 'Lost ' + round,
          } as never),
        ]);
        expect(results.slice(0, 2).map((r) => r.status)).toEqual([
          'fulfilled',
          'fulfilled',
        ]);
        // One of the two edits wins. The other is stale, not busy.
        const [lost, ...rest] = results.filter((r) => r.status === 'rejected');
        expect(rest).toEqual([]);
        expect(lost.reason).toMatchObject({
          response: { code: 'version_conflict' },
        });
        expect(await segmentRow(id)).toMatchObject({ version: 2, rules: free });
        expect(await members(id)).toEqual([cy]);
        const changes = await history(id);
        expect(changes).toHaveLength(5);
        expect(new Set(changes.map(String)).size).toBe(5);
      }
    });

    it('skips a segment being edited and reports a busy refresh', async () => {
      const segment = await create('Held');
      const before = await makeDue(segment.id);
      await one.prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM segments WHERE id = ${segment.id}::uuid FOR UPDATE`;
          expect(await worker.run()).toEqual({ refreshed: 0, failed: 0 });
          const busy = await recalculate(segment.id).expect(503);
          expect(busy.body.code).toBe('segment_busy');
          const stale = await api('patch', path + '/' + segment.id)
            .send({ version: 1, name: 'Waiting' })
            .expect(503);
          expect(stale.body.code).toBe('segment_busy');
          const removed = await api('delete', path + '/' + segment.id).expect(
            503,
          );
          expect(removed.body.code).toBe('segment_busy');
        },
        { timeout: 15_000 },
      );
      expect((await segmentRow(segment.id)).calculatedAt).toEqual(before);
      await recalculate(segment.id).expect(200);
      await api('delete', path + '/' + segment.id).expect(204);
    }, 20_000);

    /** Resolves once `count` other connections running `query` wait for `holder`. */
    async function blocked(
      holder: Prisma.TransactionClient,
      query: string,
      count = 1,
    ) {
      const [{ pid }] = await holder.$queryRaw<
        { pid: number }[]
      >`SELECT pg_backend_pid() AS pid`;
      // Less than the lock timeout, after which nothing would be waiting.
      const deadline = Date.now() + 2500;
      while (Date.now() < deadline) {
        const [{ waiting }] = await one.prisma.$queryRaw<{ waiting: number }[]>`
          SELECT count(*)::int AS waiting FROM pg_stat_activity
          WHERE datname = current_database() AND ${pid}::int = ANY(pg_blocking_pids(pid))
            AND query LIKE ${'%' + query + '%'}`;
        if (waiting >= count) return;
        await pause(10);
      }
      throw new Error(`Nothing waited for the lock with: ${query}`);
    }
    const pause = (ms: number) =>
      new Promise((resolve) => setTimeout(resolve, ms));
    const lockSegment = (tx: Prisma.TransactionClient, id: string) =>
      tx.$queryRaw`SELECT id FROM segments WHERE id = ${id}::uuid FOR UPDATE`;

    it('lets the rest of the publication work while a segment is being created', async () => {
      const [template] = (await api('get', '/v1/templates?kind=email')).body
        .items;
      const root = '/v1/publications/' + publicationId;
      await one.prisma.$transaction(
        async (tx) => {
          await tx.segment.create({
            data: { publicationId, name: 'Open', type: 'STATIC', rules: paid },
          });
          const started = Date.now();
          // These lock the publication. The unknown post and member are read after it.
          await api('post', `${root}/posts/${randomUUID()}/publish`)
            .send({ version: 1 })
            .expect(404);
          await api('patch', `${root}/members/${randomUUID()}`)
            .send({ role: 'EDITOR' })
            .expect(404);
          await api('post', `${root}/templates`)
            .send({ fromTemplateId: template.id })
            .expect(201);
          await request(app.getHttpServer())
            .put(`${root}/website/subscriber-onboarding`)
            .set('Cookie', cookie)
            .send({ enabled: true })
            .expect(200);
          expect(Date.now() - started).toBeLessThan(4000);
        },
        { timeout: 15_000 },
      );
    }, 20_000);

    it('keeps imports and publishing in turn', async () => {
      const imports = '/v1/publications/' + publicationId + '/imports';
      let imported!: Promise<request.Response>;
      await one.prisma.$transaction(async (tx) => {
        // The lock a publish takes.
        await tx.$queryRaw`SELECT id FROM publications WHERE id = ${publicationId}::uuid FOR NO KEY UPDATE`;
        imported = api('post', imports)
          .send({ source: { library: { version: 1, records: [] } } })
          .then((response) => response);
        await blocked(tx, 'FOR NO KEY UPDATE');
      });
      expect((await imported).status).toBeLessThan(300);
    });

    it('renames an idle segment while another one is waiting to calculate', async () => {
      const slow = await create('Slow');
      const idle = await create('Idle');
      let refresh!: Promise<request.Response>;
      await one.prisma.$transaction(async (tx) => {
        await lockSegment(tx, slow.id);
        refresh = recalculate(slow.id).then((response) => response);
        await blocked(tx, 'FROM segments');
        const started = Date.now();
        await api('patch', path + '/' + idle.id)
          .send({ version: 1, name: 'Renamed', type: 'DYNAMIC', rules: paid })
          .expect(200);
        expect(Date.now() - started).toBeLessThan(1000);
      });
      expect((await refresh).status).toBe(200);
    });

    it('rechecks access after waiting for the lock', async () => {
      const segment = await create('Access');
      let edit!: Promise<request.Response>;
      await one.prisma.$transaction(async (tx) => {
        await lockSegment(tx, segment.id);
        edit = api('patch', path + '/' + segment.id)
          .send({ version: 1, rules: free })
          .then((response) => response);
        await blocked(tx, 'FROM segments');
        await db.publicationMember.update({
          where: { publicationId_userId: { publicationId, userId } },
          data: { role: 'WRITER' },
        });
      });
      expect((await edit).body.code).toBe('forbidden');
      expect(await segmentRow(segment.id)).toMatchObject({
        version: 1,
        rules: paid,
      });
      for (const action of [
        () =>
          two.segments.create(actor, {
            name: 'No',
            description: '',
            type: 'MANUAL',
          }),
        () => two.segments.recalculate(actor, segment.id),
        () => two.segments.duplicate(actor, segment.id),
        () => two.segments.remove(actor, segment.id),
      ])
        await expect(action()).rejects.toMatchObject({ status: 403 });
    });

    it('rechecks access after waiting for a name', async () => {
      const source = await create('Source');
      const role = (value: 'OWNER' | 'WRITER') =>
        db.publicationMember.update({
          where: { publicationId_userId: { publicationId, userId } },
          data: { role: value },
        });
      const manual = {
        name: 'Taken',
        description: '',
        type: 'MANUAL',
      } as const;
      const rename = { version: 1, name: 'Taken' };
      for (const [statement, action] of [
        ['INSERT INTO', () => two.segments.create(actor, manual)],
        ['INSERT INTO', () => two.segments.duplicate(actor, source.id)],
        ['UPDATE', () => two.segments.update(actor, source.id, rename)],
      ] as const) {
        let result!: Promise<unknown>;
        const undo = new Error('undo');
        await one.prisma
          .$transaction(async (tx) => {
            await tx.segment.createMany({
              data: ['Taken', 'Copy of Source'].map((name) => ({
                publicationId,
                name,
                type: 'MANUAL',
              })),
            });
            result = action();
            result.catch(() => undefined);
            await blocked(tx, statement);
            await role('WRITER');
            // Rolling back frees the names, so the waiting write goes through.
            throw undo;
          })
          .catch((error: unknown) => {
            if (error !== undo) throw error;
          });
        await expect(result).rejects.toMatchObject({
          response: { code: 'forbidden' },
        });
        await role('OWNER');
      }
      expect(await db.segment.count({ where: { publicationId } })).toBe(1);
      expect(await segmentRow(source.id)).toMatchObject({
        name: 'Source',
        version: 1,
      });
    }, 15_000);

    it('leaves connections for the rest of the API while the segments table is locked', async () => {
      const segment = await create('Locked');
      const other = await publication();
      const url = path + '/' + segment.id;
      const elsewhere = '/v1/publications/' + other + '/segments';
      const calls: Promise<request.Response>[] = [];
      const send = (call: request.Test) =>
        calls.push(call.then((response) => response));
      await one.prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`LOCK TABLE segments IN ACCESS EXCLUSIVE MODE`;
          const edit = { version: 1, name: 'Renamed' };
          for (let index = 0; index < 5; index++) {
            send(api('patch', url).send(edit));
            send(api('get', index % 2 ? path : url));
            send(api('get', elsewhere));
            send(api('post', url + '/recalculate'));
            send(api('post', path).send({ name: 'N' + index, type: 'MANUAL' }));
          }
          // Two reads, one calculation and one change.
          await blocked(tx, 'segments', 4);
          await pause(200);
          const [{ waiting }] = await two.prisma.$queryRaw<
            { waiting: number }[]
          >`
            SELECT count(*)::int AS waiting FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'`;
          expect(waiting).toBe(4);
          const started = Date.now();
          await api('get', '/v1/publications/' + publicationId).expect(200);
          expect(Date.now() - started).toBeLessThan(500);
        },
        { timeout: 10_000 },
      );
      for (const { status } of await Promise.all(calls))
        expect([200, 201, 409, 503]).toContain(status);
    }, 20_000);

    it('gives a publication one calculation at a time, however it is asked', async () => {
      const segment = await create('Case');
      const other = await create('Other');
      await makeDue(other.id);
      const upper = path.replace(publicationId, publicationId.toUpperCase());
      const calculate = membership.calculate.bind(membership);
      let running = 0;
      let most = 0;
      vi.spyOn(membership, 'calculate').mockImplementation(async (...args) => {
        most = Math.max(most, ++running);
        await pause(100);
        return calculate(...args).finally(() => running--);
      });
      const [pass, ...responses] = await Promise.all([
        worker.run(),
        ...[path, upper].map((base) =>
          api('post', `${base}/${segment.id}/recalculate`).then((r) => r),
        ),
      ]);
      expect(pass).toEqual({ refreshed: 1, failed: 0 });
      expect(responses.map((response) => response.status)).toEqual([200, 200]);
      expect(most).toBe(1);
    });

    it('copies a segment while one of its subscribers is being deleted', async () => {
      const segment = await create('Source');
      let copy!: Promise<request.Response>;
      await one.prisma.$transaction(async (tx) => {
        await tx.subscriber.delete({ where: { id: ben } });
        copy = api('post', `${path}/${segment.id}/duplicate`).then((r) => r);
        await blocked(tx, 'INSERT INTO segment_members');
      });
      const { status, body } = await copy;
      expect(status).toBe(201);
      expect(body._count.members).toBe(1);
      expect(await members(body.id)).toEqual([ada]);
    });

    it('tells a slow statement from a full connection pool', async () => {
      await expect(
        two.membership.transaction(
          (tx) => tx.$queryRaw`SELECT 1 FROM pg_sleep(2)`,
          100,
        ),
      ).rejects.toMatchObject({ response: { code: 'segment_timeout' } });
      const holders = Array.from(
        { length: 10 },
        () => two.prisma.$queryRaw`SELECT 1 FROM pg_sleep(3)`,
      ).map((query) => query.then(() => undefined));
      await expect(
        two.membership.transaction((tx) => tx.segment.count()),
      ).rejects.toMatchObject({ response: { code: 'segment_busy' } });
      await Promise.all(holders);
    }, 10_000);

    it('does not let a failed worker override a newer success', async () => {
      const segment = await create('Newer');
      await makeDue(segment.id);
      let refreshed!: { recalculateAfter: Date | null };
      // The worker looks (1), fails (2), then someone refreshes before it saves the retry (3).
      const rules = app.get(SegmentRulesService);
      vi.spyOn(rules, 'validateReferences').mockRejectedValueOnce(
        new Error('lost connection'),
      );
      const logger = (
        worker as unknown as { logger: { warn: (text: string) => void } }
      ).logger;
      const original = membership.transaction.bind(membership);
      let calls = 0;
      vi.spyOn(logger, 'warn').mockReturnValue();
      vi.spyOn(membership, 'transaction').mockImplementation(
        async (work, ms) => {
          if (++calls === 3)
            refreshed = await two.segments.recalculate(actor, segment.id);
          return original(work, ms);
        },
      );
      expect(await worker.run()).toEqual({ refreshed: 0, failed: 1 });
      expect((await segmentRow(segment.id)).recalculateAfter).toEqual(
        refreshed.recalculateAfter,
      );
    });

    it('skips a subscriber deleted during the calculation', async () => {
      const segment = await create('Deletion');
      await tier(cy, 'PAID');
      await tier(ben, 'FREE');
      let refresh!: Promise<unknown>;
      await one.prisma.$transaction(async (tx) => {
        // One would join and the other would leave.
        await tx.subscriber.deleteMany({ where: { id: { in: [ben, cy] } } });
        refresh = two.segments.recalculate(actor, segment.id);
        refresh.catch(() => undefined);
        // Wait until the calculation is blocked on the deleted rows.
        await blocked(tx, 'matching AS MATERIALIZED');
      });
      expect(await refresh).toMatchObject({ _count: { members: 1 } });
      expect(await members(segment.id)).toEqual([ada]);
      expect(await history(segment.id)).toEqual([['JOINED', ada]]);
    });
  });
});
