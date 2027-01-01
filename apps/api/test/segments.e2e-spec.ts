import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SegmentRulesService } from '../src/segments/segment-rules.service.js';
import { segmentRulesSchema } from '../src/segments/segments.schemas.js';
import { setupApp } from '../src/setup.js';

const origin = process.env.WEB_ORIGIN ?? 'http://localhost:3000';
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
  const contributorId = randomUUID();
  const email = publicationId + '@example.test';
  const base = (id: string) => '/v1/publications/' + id + '/segments';
  const path = base(publicationId);
  const api = (method: 'get' | 'patch' | 'post' | 'delete', url: string) =>
    request(app.getHttpServer())[method](url).set('Cookie', cookie).set('Origin', origin);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = setupApp(moduleRef.createNestApplication({ bodyParser: false }));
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
    for (const id of [publicationId, otherId, contributorId]) {
      await db.publication.create({
        data: {
          id,
          slug: id,
          name: 'Test',
          members: {
            create: {
              userId: signup.body.id,
              role:
                id === contributorId
                  ? 'WRITER'
                  : id === otherId
                    ? 'EDITOR'
                    : 'OWNER',
            },
          },
        },
      });
    }
  });

  beforeEach(() => {
    // Limits are per user, and one user runs every test here.
    vi.spyOn(app.get(ThrottlerStorage), 'increment').mockResolvedValue({
      totalHits: 1,
      timeToExpire: 60,
      isBlocked: false,
      timeToBlockExpire: 0,
    });
  });

  afterAll(async () => {
    if (!db) return;
    try {
      await db.publication.deleteMany({
        where: { id: { in: [publicationId, otherId, contributorId] } },
      });
      await db.user.deleteMany({ where: { email } });
    } finally {
      await app.close();
    }
  });

  it('requires subscriber management permission and scopes every operation to its publication', async () => {
    await request(app.getHttpServer()).get(path).expect(401);
    await api('get', base(contributorId)).expect(403);
    await api('post', base(contributorId))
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
      calculatedAt: expect.any(String),
      recalculateAfter: expect.any(String),
      _count: { members: 0 },
    });
    await api('post', path).send({ name: 'Other', type: 'MANUAL' }).expect(201);
    for (const q of ['rEadErs', 'top 10', '%']) {
      expect((await api('get', path).query({ q }).expect(200)).body).toEqual([
        {
          ...segment,
          openRate: null,
          monthlyChange: null,
          lastEmailedAt: null,
        },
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

  it('checks versions and recalculates only on a definition change', async () => {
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
      recalculateAfter: calculatedAt.toISOString(),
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
      calculatedAt: expect.any(String),
      recalculateAfter: null,
    });
    expect(Date.parse(updated.body.calculatedAt)).toBeGreaterThanOrEqual(
      calculatedAt.getTime(),
    );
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
      segment: { _count: { members: 3 }, monthlyChange: null },
      openRate: null,
      clickRate: null,
      clickToOpenRate: null,
      allReaders: { openRate: null, clickRate: null },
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
    expect(saved.body.segment).toEqual({
      ...copy.body,
      openRate: null,
      monthlyChange: null,
      lastEmailedAt: null,
    });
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
  it('returns an empty preview before the first subscriber joins', async () => {
    const id = randomUUID();
    await db.publication.create({
      data: {
        id,
        slug: id,
        name: 'Empty',
        members: { create: { user: { connect: { email } }, role: 'OWNER' } },
      },
    });
    try {
      const result = await api('post', base(id) + '/preview')
        .send(rules)
        .expect(200);
      expect(result.body).toEqual({
        matches: 0,
        total: 0,
        measured: 0,
        sample: [],
        next: null,
      });
    } finally {
      await db.publication.delete({ where: { id } });
    }
  });

  describe('Live rule previews', () => {
    const pub = otherId;
    const url = base(pub) + '/preview';
    const readers = [
      randomUUID(),
      randomUUID(),
      randomUUID(),
      randomUUID(),
    ].sort();
    const [engaged, quiet, newcomer, bounced] = readers;
    const fieldId = randomUUID();
    const postId = randomUUID();
    const choice = { id: 'music', label: 'Music', archived: true };
    const custom = {
      field: 'customField',
      operator: 'has',
      reference: fieldId,
      value: choice.id,
    };
    const all = (...conditions: object[]) => ({
      match: 'all',
      conditions,
      groups: [],
    });
    const preview = (body: object, query = {}) =>
      api('post', url).query(query).send(body).expect(200);
    const ids = async (body: object) =>
      (await preview(body)).body.sample.map((row: { id: string }) => row.id);
    const ago = (days: number) => new Date(Date.now() - days * 86400000);

    beforeAll(async () => {
      await db.subscriberCustomField.create({
        data: {
          id: fieldId,
          publicationId: pub,
          key: 'interests',
          label: 'Interests',
          type: 'MULTI_SELECT',
          options: [choice],
        },
      });
      await db.subscriber.createMany({
        data: [
          {
            id: engaged,
            publicationId: pub,
            email: 'one@example.test',
            name: "Sam O'Neil",
            countryCode: 'CA',
            city: 'Toronto',
            region: 'Ontario',
            tier: 'PAID',
            source: 'IMPORT',
            acquisitionChannel: 'Referral',
            metadata: { customFields: { [fieldId]: ['music'] } },
            subscribedAt: new Date('2021-01-01T23:59:00Z'),
          },
          {
            id: quiet,
            publicationId: pub,
            email: 'two@example.test',
            countryCode: 'US',
            acquisitionChannel: '  ',
            status: 'UNSUBSCRIBED',
          },
          { id: newcomer, publicationId: pub, email: 'three@example.test' },
          {
            id: bounced,
            publicationId: pub,
            email: 'four@example.test',
            status: 'BOUNCED',
          },
          { publicationId, email: 'another@example.test', countryCode: 'CA' },
        ],
      });
      const tag = await db.tag.create({
        data: { publicationId: pub, name: ' VIP ' },
      });
      await db.subscriberTag.create({
        data: { publicationId: pub, subscriberId: engaged, tagId: tag.id },
      });
      await db.post.create({
        data: {
          id: postId,
          publicationId: pub,
          title: 'News',
          slug: 'news',
          body: {},
        },
      });
      for (const days of [1, 2, 3, 4, 5, 40]) {
        const sentAt = ago(days);
        const { id: sendId } = await db.emailSend.create({
          data: {
            publicationId: pub,
            postId: days === 1 ? postId : null,
            subject: 'Hello',
            trackOpens: true,
            trackClicks: true,
            audience: 'EVERYONE',
            status: 'SENT',
          },
        });
        const recipients = days === 1 ? [engaged, quiet, bounced] : [engaged];
        await db.emailDelivery.createMany({
          data: recipients.map((subscriberId) => ({
            sendId,
            subscriberId,
            sentAt,
          })),
        });
        const row = { sendId, subscriberId: engaged, occurredAt: sentAt };
        // The most recent open and click arrived before the delivery event.
        if (days !== 1)
          await db.emailEvent.create({ data: { ...row, type: 'DELIVERED' } });
        if (days !== 5)
          await db.emailEvent.create({ data: { ...row, type: 'OPENED' } });
        if (days === 1)
          await db.emailEvent.createMany({
            data: [
              { ...row, type: 'OPENED' },
              { ...row, type: 'CLICKED', url: 'https://example.test/one' },
              { ...row, type: 'CLICKED', url: 'https://example.test/two' },
              { ...row, type: 'DELIVERED', subscriberId: quiet },
              {
                ...row,
                type: 'CLICKED',
                subscriberId: quiet,
                url: 'https://example.test/unsubscribe?token=abc',
              },
              { ...row, type: 'BOUNCED', subscriberId: bounced },
            ],
          });
      }
    });

    it('returns scoped choices and matches grouped profile, tag, date and custom field rules', async () => {
      const options = await api('get', base(pub) + '/options').expect(200);
      expect(options.headers['cache-control']).toBe('private, no-store');
      expect(options.body).toEqual({
        tags: ['VIP'],
        countries: [
          { country: 'CA', count: 1 },
          { country: 'US', count: 1 },
        ],
        fields: [{ id: fieldId, label: 'Interests', options: [choice] }],
        posts: [{ id: postId, title: 'News' }],
      });
      const query = all(
        { field: 'source', operator: 'is', value: 'IMPORT' },
        { field: 'country', operator: 'oneOf', value: ['Canada', 'US'] },
        { field: 'acquisition', operator: 'is', value: 'referral' },
        { field: 'name', operator: 'contains', value: "o'neil" },
        { field: 'region', operator: 'isNot', value: 'Texas' },
        { field: 'subscribedAt', operator: 'on', value: '2021-01-01' },
        { field: 'tag', operator: 'has', value: 'vip' },
        custom,
      );
      expect(
        await ids({
          ...query,
          groups: [
            {
              match: 'any',
              conditions: [
                { field: 'city', operator: 'is', value: 'Toronto' },
                { field: 'status', operator: 'is', value: 'UNSUBSCRIBED' },
              ],
            },
          ],
        }),
      ).toEqual([engaged]);
      expect(
        await ids(
          all(
            { field: 'customField', operator: 'missing', reference: fieldId },
            { field: 'tag', operator: 'lacks', value: 'vip' },
          ),
        ),
      ).toEqual([quiet, newcomer, bounced]);
    });

    it('uses stable cursor pages with the same publication totals and no membership writes', async () => {
      const query = all({
        field: 'email',
        operator: 'contains',
        value: '@example.test',
      });
      const first = await preview(query, { limit: 2 });
      expect(first.headers['x-ratelimit-limit']).toBe('60');
      expect(first.headers['cache-control']).toBe('private, no-store');
      expect(first.body).toEqual({
        total: 4,
        measured: 4, // Every reader is evaluable for this profile-only rule.
        matches: 4,
        next: quiet,
        sample: [
          {
            id: engaged,
            name: "Sam O'Neil",
            email: 'one@example.test',
            clicks: 1,
          },
          { id: quiet, name: null, email: 'two@example.test', clicks: 0 },
        ],
      });
      const last = await preview(query, { after: first.body.next, limit: 2 });
      expect(last.body).toMatchObject({
        total: 4,
        matches: 4,
        next: null,
        sample: [
          { id: newcomer, clicks: null },
          { id: bounced, clicks: null },
        ],
      });
      expect((await preview(query, { after: bounced })).body).toMatchObject({
        matches: 4,
        sample: [],
        next: null,
      });
      expect(
        await db.segmentMember.count({ where: { publicationId: pub } }),
      ).toBe(0);
    });

    it.each([
      { field: 'opens', operator: 'eq', value: 5 },
      { field: 'opensLastFive', operator: 'eq', value: 4 },
      { field: 'clicks', operator: 'eq', value: 1 },
      { field: 'delivered', operator: 'eq', value: 5, windowDays: 7 },
      { field: 'openRate', operator: 'eq', value: 80, windowDays: 7 },
      { field: 'clickRate', operator: 'eq', value: 20, windowDays: 7 },
      { field: 'clickToOpenRate', operator: 'eq', value: 25, windowDays: 7 },
      { field: 'lastOpened', operator: 'withinDays', value: 3 },
      { field: 'postOpened', operator: 'is', value: postId },
      { field: 'postClicked', operator: 'is', value: postId },
      { field: 'acquisition', operator: 'present' },
      { field: 'tag', operator: 'present' },
      { field: 'subscribedAt', operator: 'before', value: '2021-01-02' },
    ])('matches $field $operator independently', async (condition) => {
      expect(await ids(all(condition))).toEqual([engaged]);
    });

    it('keeps raw event counts at zero and missing tracked samples unknown', async () => {
      expect(
        await ids(
          all({ field: 'bounces', operator: 'gt', value: 0, windowDays: 7 }),
        ),
      ).toEqual([bounced]);
      expect(
        await ids(all({ field: 'bounces', operator: 'eq', value: 0 })),
      ).toEqual([engaged, quiet, newcomer]);
      expect(
        await ids(all({ field: 'delivered', operator: 'eq', value: 0 })),
      ).toEqual([newcomer, bounced]);
      expect(
        await ids(all({ field: 'complaints', operator: 'eq', value: 0 })),
      ).toEqual(readers);
      expect(
        await ids(
          all({ field: 'delivered', operator: 'lt', value: 2, windowDays: 7 }),
        ),
      ).toEqual([quiet, newcomer, bounced]);
      expect(
        await ids(all({ field: 'opensLastFive', operator: 'lte', value: 1 })),
      ).toEqual([]);
      expect(
        await ids({
          ...all({ field: 'lastOpened', operator: 'withinDays', value: 30 }),
          match: 'none',
        }),
      ).toEqual([quiet]);
      expect(
        await ids(all({ field: 'acquisition', operator: 'missing' })),
      ).toEqual([quiet, newcomer, bounced]);
    });

    it('adds the member columns and rates to a preview only when asked', async () => {
      const query = all({ field: 'tier', operator: 'is', value: 'PAID' });
      const full = (await preview(query, { detail: 'full' })).body;
      expect(full).toEqual({
        total: 4,
        measured: 4,
        matches: 1,
        next: null,
        sample: [
          {
            id: engaged,
            name: "Sam O'Neil",
            email: 'one@example.test',
            status: 'ACTIVE',
            tier: 'PAID',
            source: 'IMPORT',
            subscribedAt: '2021-01-01T23:59:00.000Z',
            tags: ['VIP'],
            opens: 5,
            openSample: 6,
            clicks: 1,
            lastActive: expect.any(String),
          },
        ],
        openRate: expect.closeTo((5 / 6) * 100, 5),
        clickRate: expect.closeTo((1 / 6) * 100, 5),
        // Counted as events arrive, and these fixtures were stored directly.
        allReaders: { openRate: null, clickRate: null },
      });
      const page = (await preview(query, { detail: 'readers' })).body;
      expect(page.sample).toEqual(full.sample);
      expect(page).not.toHaveProperty('openRate');
      expect(page).not.toHaveProperty('allReaders');
      expect(
        (
          await preview(
            all({ field: 'name', operator: 'is', value: 'Nobody' }),
            { detail: 'full' },
          )
        ).body,
      ).toMatchObject({
        matches: 0,
        sample: [],
        openRate: null,
        clickRate: null,
      });
      await api('post', url + '?detail=everything')
        .send(query)
        .expect(400);
      // A saved segment of the same readers reports the same numbers.
      const { body: saved } = await api('post', base(pub))
        .send({ name: 'Paid readers', rules: query })
        .expect(201);
      try {
        const segment = base(pub) + '/' + saved.id;
        expect((await api('get', segment).expect(200)).body).toMatchObject({
          openRate: full.openRate,
          clickRate: full.clickRate,
          allReaders: full.allReaders,
        });
        expect(
          (await api('get', segment + '/members').expect(200)).body.items,
        ).toEqual(full.sample);
      } finally {
        await db.segment.delete({ where: { id: saved.id } });
      }
    });

    it('preserves unknowns under negation and distinguishes zero opens from missing data', async () => {
      expect(
        await ids(all({ field: 'opens', operator: 'eq', value: 0 })),
      ).toEqual([quiet]);
      expect(
        await ids({
          ...all({ field: 'opens', operator: 'gt', value: 0 }),
          match: 'none',
        }),
      ).toEqual([quiet]);
      expect(
        await ids(
          all({ field: 'postClicked', operator: 'isNot', value: postId }),
        ),
      ).toEqual([quiet]);
      expect(
        await ids(all({ field: 'openRate', operator: 'missing' })),
      ).toEqual([newcomer, bounced]);
      expect(
        await ids({
          ...all(
            { field: 'opens', operator: 'gt', value: 0 },
            { field: 'status', operator: 'is', value: 'BOUNCED' },
          ),
          match: 'any',
        }),
      ).toEqual([engaged, bounced]);
    });

    it('counts readers with an empty detail as not matching it', async () => {
      const none = (...conditions: object[]) => ({
        ...all(...conditions),
        match: 'none',
      });
      const is = (field: string, value: string) => ({
        field,
        operator: 'is',
        value,
      });
      const inCanada = is('country', 'CA');
      const others = [quiet, newcomer, bounced];
      const nested = (
        match: string,
        inner: string,
        ...conditions: object[]
      ) => ({
        match,
        conditions: [],
        groups: [{ match: inner, conditions }],
      });
      // The reported case: only readers who are paid or in the country are left out.
      expect(await ids(none(is('tier', 'PAID'), is('country', 'US')))).toEqual([
        newcomer,
        bounced,
      ]);
      expect(
        await ids(none({ ...inCanada, operator: 'oneOf', value: ['CA'] })),
      ).toEqual(others);
      expect(await ids(all({ ...inCanada, operator: 'isNot' }))).toEqual(
        others,
      );
      for (const [field, value] of [
        ['name', "Sam O'Neil"],
        ['city', 'Toronto'],
        ['region', 'Ontario'],
        ['acquisition', 'Referral'],
      ]) {
        expect(await ids(all({ field, operator: 'isNot', value }))).toEqual(
          others,
        );
        expect(
          await ids(all({ field, operator: 'doesNotContain', value })),
        ).toEqual(others);
        expect(await ids(none({ field, operator: 'contains', value }))).toEqual(
          others,
        );
        // Not matching a negative rule brings back only the readers who have it.
        expect(await ids(none({ field, operator: 'isNot', value }))).toEqual([
          engaged,
        ]);
      }
      expect(
        await ids(nested('none', 'all', inCanada, is('city', 'Toronto'))),
      ).toEqual(others);
      expect(
        await ids(nested('none', 'any', inCanada, is('city', 'Paris'))),
      ).toEqual(others);
      expect(
        await ids(
          nested(
            'any',
            'any',
            { ...inCanada, operator: 'isNot' },
            is('city', 'Paris'),
          ),
        ),
      ).toEqual(others);
      // Unknown engagement is still left out, whatever the profile says.
      expect(
        await ids(
          none(is('country', 'US'), {
            field: 'opens',
            operator: 'gt',
            value: 0,
          }),
        ),
      ).toEqual([]);
    });

    it('saves the same readers with empty details that the preview showed', async () => {
      const body = {
        match: 'none',
        conditions: [
          { field: 'tier', operator: 'is', value: 'PAID' },
          { field: 'country', operator: 'is', value: 'US' },
        ],
        groups: [],
      };
      const { body: saved } = await api('post', base(pub))
        .send({ name: 'Free and elsewhere', rules: body })
        .expect(201);
      try {
        const members = await api(
          'get',
          base(pub) + '/' + saved.id + '/members',
        ).expect(200);
        expect(members.body.items.map((row: { id: string }) => row.id)).toEqual(
          [newcomer, bounced],
        );
      } finally {
        await db.segment.delete({ where: { id: saved.id } });
      }
    });

    it('rejects unauthorized, malformed and out-of-publication rules on preview and save', async () => {
      await api('post', base(contributorId) + '/preview')
        .send(rules)
        .expect(403);
      await api('get', base(contributorId) + '/options').expect(403);
      await api('post', url + '?limit=101')
        .send(rules)
        .expect(400);
      await api('post', url + '?after=invalid')
        .send(rules)
        .expect(400);
      await api('post', url)
        .send(all({ ...custom, value: 'invalid' }))
        .expect(400);
      for (const condition of [
        custom,
        { field: 'postOpened', operator: 'is', value: postId },
      ]) {
        const invalid = {
          match: 'all',
          conditions: [],
          groups: [{ match: 'any', conditions: [condition] }],
        };
        await api('post', path + '/preview')
          .send(invalid)
          .expect(400);
        await api('post', path)
          .send({ name: 'Foreign', rules: invalid })
          .expect(400);
      }
    });

    it('rejects year zero and unemailed or deleted posts before saving', async () => {
      const post = await db.post.create({
        data: { publicationId: pub, slug: 'draft', title: 'Draft', body: {} },
      });
      const saved = await api('post', base(pub))
        .send({ name: 'Existing segment', rules })
        .expect(201);
      const invalid = all({
        field: 'postOpened',
        operator: 'is',
        value: post.id,
      });
      for (const input of [
        invalid,
        all({ field: 'subscribedAt', operator: 'on', value: '0000-01-01' }),
      ]) {
        await api('post', url).send(input).expect(400);
        await api('post', base(pub))
          .send({ name: 'Invalid', rules: input })
          .expect(400);
        await api('patch', base(pub) + '/' + saved.body.id)
          .send({ version: 1, rules: input })
          .expect(400);
      }
      await db.post.update({
        where: { id: post.id },
        data: {
          deletedAt: new Date(),
          emailSends: {
            create: {
              publicationId: pub,
              subject: 'Deleted',
              audience: 'EVERYONE',
              status: 'SENT',
            },
          },
        },
      });
      await api('post', url).send(invalid).expect(400);
      await api('patch', base(pub) + '/' + saved.body.id)
        .send({ version: 1, name: 'Renamed' })
        .expect(200);
    });

    it('keeps distinct clicks, tracked zeroes, late events, and unmeasured attempts separate', async () => {
      const service = app.get(SegmentRulesService);
      const check = async (condition: object) => {
        const result = await service.preview(
          pub,
          segmentRulesSchema.parse(all(condition)),
          { limit: 10 },
        );
        return result.sample.map((row) => row.id);
      };
      const send = await db.emailSend.create({
        data: {
          publicationId: pub,
          subject: 'Older send',
          audience: 'EVERYONE',
          status: 'SENT',
          trackOpens: true,
          trackClicks: true,
        },
      });
      try {
        const sentAt = ago(40);
        const sendId = send.id;
        await db.emailDelivery.createMany({
          data: readers.map((subscriberId) => ({
            subscriberId,
            sentAt,
            sendId,
          })),
        });
        const row = { sendId, subscriberId: newcomer, occurredAt: ago(1) };
        await db.emailEvent.createMany({
          data: [
            {
              ...row,
              type: 'CLICKED',
              url: 'https://example.test/blog/unsubscribe-guide',
            },
            { ...row, type: 'COMPLAINED' },
            {
              ...row,
              subscriberId: bounced,
              type: 'CLICKED',
              url: 'https://example.test/v1/public/unsubscribe/one-click?token=a',
            },
            { ...row, subscriberId: bounced, type: 'UNSUBSCRIBED' },
            { ...row, subscriberId: quiet, type: 'OPENED', occurredAt: sentAt },
          ],
        });
        expect(
          await check({ field: 'clickRate', operator: 'eq', value: 100 }),
        ).toEqual([newcomer]);
        expect(
          await check({ field: 'clickToOpenRate', operator: 'missing' }),
        ).toEqual([newcomer, bounced]);
        expect(
          await check({
            field: 'lastOpened',
            operator: 'outsideDays',
            value: 30,
          }),
        ).toEqual([quiet]);
        expect(
          await check({ field: 'complaints', operator: 'gt', value: 0 }),
        ).toEqual([newcomer]);
        expect(
          await check({
            field: 'complaints',
            operator: 'gt',
            value: 0,
            windowDays: 7,
          }),
        ).toEqual([]);
        expect(
          await check({ field: 'delivered', operator: 'eq', value: 0 }),
        ).toEqual([bounced]);
        await db.emailSend.update({
          where: { id: sendId },
          data: { trackOpens: false },
        });
        const opens = await service.preview(
          pub,
          segmentRulesSchema.parse(
            all({ field: 'openRate', operator: 'present' }),
          ),
          { limit: 5 },
        );
        const clicks = await service.preview(
          pub,
          segmentRulesSchema.parse(
            all({ field: 'clickRate', operator: 'present' }),
          ),
          { limit: 5 },
        );
        expect(opens.measured).toBe(2);
        expect(clicks.measured).toBe(3);
        expect(await check({ field: 'openRate', operator: 'missing' })).toEqual(
          [newcomer, bounced],
        );
        expect(
          await check({ field: 'clickRate', operator: 'eq', value: 100 }),
        ).toEqual([newcomer]);
      } finally {
        await db.emailSend.delete({ where: { id: send.id } });
      }
    });

    it('uses metric coverage for complaints, bounces, CTOR and last-five previews', async () => {
      for (const [field, expected] of [
        ['bounces', 3],
        ['clickToOpenRate', 1],
        ['opensLastFive', 1],
      ] as const) {
        const result = await preview(all({ field, operator: 'gte', value: 1 }));
        expect(result.body.measured).toBe(expected);
      }
      const mixed = await preview(
        all(
          { field: 'clicks', operator: 'gte', value: 1, windowDays: 7 },
          { field: 'openRate', operator: 'gt', value: 0, windowDays: 30 },
        ),
      );
      expect(mixed.body.measured).toBe(2);
    });

    it('normalizes UUID references and requires an accepted recipient for post options and rules', async () => {
      const mixed = all(
        { ...custom, reference: fieldId.toUpperCase() },
        { field: 'postOpened', operator: 'is', value: postId },
        { field: 'postClicked', operator: 'is', value: postId.toUpperCase() },
      );
      expect(await ids(mixed)).toEqual([engaged]);
      const saved = await api('post', base(pub))
        .send({ name: 'Canonical IDs', rules: mixed })
        .expect(201);
      expect(saved.body.rules.conditions[0].reference).toBe(fieldId);
      const post = await db.post.create({
        data: {
          publicationId: pub,
          title: 'Pending',
          slug: 'pending',
          body: {},
        },
      });
      const send = await db.emailSend.create({
        data: {
          publicationId: pub,
          postId: post.id,
          subject: 'Pending',
          audience: 'EVERYONE',
        },
      });
      const query = all({
        field: 'postOpened',
        operator: 'is',
        value: post.id,
      });
      const options = async () =>
        (await api('get', base(pub) + '/options').expect(200)).body.posts;
      const option = expect.objectContaining({ id: post.id });
      for (const status of ['QUEUED', 'CANCELED', 'FAILED'] as const) {
        await db.emailSend.update({ where: { id: send.id }, data: { status } });
        expect(await options()).not.toContainEqual(option);
        await api('post', url).send(query).expect(400);
      }
      await api('post', base(pub))
        .send({ name: 'Pending', rules: query })
        .expect(400);
      await db.emailDelivery.create({
        data: { sendId: send.id, subscriberId: engaged, sentAt: ago(1) },
      });
      expect(await options()).toContainEqual(option);
      await preview(query);
    });

    it('keeps a tracking interruption unknown even after re-enabling tracking', async () => {
      await db.emailSettings.create({
        data: {
          publicationId: pub,
          fromName: 'Test',
          trackOpens: false,
          trackClicks: false,
        },
      });
      const send = await db.emailSend.create({
        data: {
          publicationId: pub,
          subject: 'Untracked',
          audience: 'EVERYONE',
          status: 'SENT',
          trackOpens: false,
          trackClicks: false,
        },
      });
      try {
        const row = { sendId: send.id, subscriberId: newcomer };
        await db.emailDelivery.create({ data: { ...row, sentAt: ago(2) } });
        await db.emailEvent.create({ data: { ...row, type: 'DELIVERED' } });
        const neverOpened = all({ field: 'opens', operator: 'eq', value: 0 });
        expect(await ids(neverOpened)).toEqual([]);
        await db.emailSettings.update({
          where: { publicationId: pub },
          data: { trackOpens: true, trackClicks: true },
        });
        expect(await ids(neverOpened)).toEqual([]);
        const page = await preview(
          all({ field: 'openRate', operator: 'missing' }),
        );
        expect(page.body.measured).toBe(0);
        expect(page.body.sample).toContainEqual(
          expect.objectContaining({ id: newcomer, clicks: null }),
        );
      } finally {
        await db.emailSend.delete({ where: { id: send.id } });
        await db.emailSettings.delete({ where: { publicationId: pub } });
      }
    });
  });
});
