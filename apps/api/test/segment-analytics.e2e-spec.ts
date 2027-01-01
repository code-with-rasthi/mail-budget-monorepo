import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { PrismaPg } from '@prisma/adapter-pg';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { EmailEventsService } from '../src/email/email-events.service.js';
import {
  PrismaClient,
  type MemberRole,
  type Prisma,
  type SegmentType,
} from '../src/generated/prisma/client.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SegmentMembershipService } from '../src/segments/segment-membership.service.js';
import { SegmentRulesService } from '../src/segments/segment-rules.service.js';
import { SegmentsService } from '../src/segments/segments.service.js';
import { setupApp } from '../src/setup.js';

const origin = process.env.WEB_ORIGIN ?? 'http://localhost:3000';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const everyone = {
  match: 'all',
  conditions: [{ field: 'email', operator: 'present' }],
  groups: [],
};
const paid = {
  match: 'all',
  conditions: [{ field: 'tier', operator: 'is', value: 'PAID' }],
  groups: [],
};

describe('Segment members and analytics', () => {
  let app: INestApplication<App>;
  let db: PrismaService;
  let events: EmailEventsService;
  let membership: SegmentMembershipService;
  let cookie: string;
  let userId: string;
  let publicationId: string;
  let path: string;
  const publications: string[] = [];
  const email = randomUUID() + '@example.test';
  const now = new Date();
  const ago = (ms: number) => new Date(now.getTime() - ms);

  const api = (method: 'get' | 'post' | 'patch', url: string) =>
    request(app.getHttpServer())[method](url).set('Cookie', cookie).set('Origin', origin);
  const get = async (url: string, query = {}) =>
    (await api('get', url).query(query).expect(200)).body;

  async function publication(role: MemberRole = 'OWNER') {
    const id = randomUUID();
    publications.push(id);
    await db.publication.create({
      data: {
        id,
        slug: id,
        name: 'Test',
        members: { create: { userId, role } },
        emailSettings: { create: { fromName: 'News' } },
      },
    });
    return id;
  }
  /** Readers with ascending IDs, so the array order is the page order. */
  async function readers(
    rows: Partial<Prisma.SubscriberCreateManyInput>[],
    publication = publicationId,
  ) {
    const ids = rows.map(() => randomUUID()).sort();
    await db.subscriber.createMany({
      data: rows.map((row, index) => ({
        id: ids[index],
        publicationId: publication,
        email: `reader${index}@example.test`,
        ...row,
      })),
    });
    return ids;
  }
  /** Stored directly: assigning readers to a manual segment is a later phase. */
  async function segment(
    subscriberIds: string[],
    publication = publicationId,
    data: {
      type?: SegmentType;
      rules?: object;
      systemKey?: string;
      createdAt?: Date;
    } = {},
  ) {
    const { id } = await db.segment.create({
      data: {
        publicationId: publication,
        name: randomUUID(),
        type: 'MANUAL',
        ...data,
      },
    });
    await db.segmentMember.createMany({
      data: subscriberIds.map((subscriberId) => ({
        publicationId: publication,
        segmentId: id,
        subscriberId,
      })),
    });
    return id;
  }
  /** A real send, with provider events going through the ingestion service. */
  async function newsletter(
    to: string[],
    {
      opens = true,
      clicks = true,
      sentAt = ago(10 * DAY),
      reached = true,
      publication = publicationId,
    }: {
      opens?: boolean | null;
      clicks?: boolean | null;
      sentAt?: Date | null;
      reached?: boolean;
      publication?: string;
    } = {},
  ) {
    const messages = new Map(to.map((id) => [id, randomUUID()]));
    const { id } = await db.emailSend.create({
      data: {
        publicationId: publication,
        subject: 'Issue',
        audience: 'EVERYONE',
        status: 'SENT',
        trackOpens: opens,
        trackClicks: clicks,
        deliveries: {
          create: to.map((subscriberId) => ({
            subscriberId,
            sentAt,
            messageId: messages.get(subscriberId),
          })),
        },
      },
    });
    const record = (reader: string, event: object) =>
      events.record({ mail: { messageId: messages.get(reader) }, ...event });
    const send = {
      id,
      delivered: (reader: string, at = ago(10 * DAY)) =>
        record(reader, {
          eventType: 'Delivery',
          delivery: { timestamp: at.toISOString() },
        }),
      open: (reader: string, at = ago(9 * DAY)) =>
        record(reader, {
          eventType: 'Open',
          open: { timestamp: at.toISOString() },
        }),
      click: (reader: string, link = 'story', at = ago(9 * DAY)) =>
        record(reader, {
          eventType: 'Click',
          click: {
            link: 'https://example.test/' + link,
            timestamp: at.toISOString(),
          },
        }),
      bounce: (reader: string) =>
        record(reader, {
          eventType: 'Bounce',
          bounce: { bounceType: 'Permanent' },
        }),
    };
    if (reached) for (const reader of to) await send.delivered(reader);
    return send;
  }
  const settings = (data: { trackOpens?: boolean; trackClicks?: boolean }) =>
    db.emailSettings.update({ where: { publicationId }, data });

  type Item = {
    id: string;
    opens: number | null;
    openSample: number;
    clicks: number | null;
    lastActive: string | null;
  };
  const rates = async (id: string) => {
    const overview = await get(path + '/' + id);
    const listed = (await get(path)).find(
      (item: { id: string }) => item.id === id,
    );
    // The two screens never disagree.
    expect(listed).toEqual(overview.segment);
    expect(listed.openRate).toBe(overview.openRate);
    return [overview.openRate, overview.clickRate, overview.clickToOpenRate];
  };
  /** Each reader as [opens, openSample, clicks, lastActive]. */
  const activity = async (id: string) =>
    (await get(path + '/' + id + '/members')).items.map((item: Item) => [
      item.opens,
      item.openSample,
      item.clicks,
      item.lastActive,
    ]);
  const pages = async (id: string, query = {}) => {
    const result: string[][] = [];
    let after: string | null = null;
    do {
      const body: { items: Item[]; next: string | null } = await get(
        path + '/' + id + '/members',
        { q: '', ...query, ...(after && { after }) },
      );
      result.push(body.items.map((item) => item.id));
      if (body.next) expect(body.next).toBe(body.items.at(-1)!.id);
      after = body.next;
    } while (after);
    return result;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = setupApp(moduleRef.createNestApplication({ bodyParser: false }));
    await app.init();
    db = app.get(PrismaService);
    events = app.get(EmailEventsService);
    membership = app.get(SegmentMembershipService);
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
    path = '/v1/publications/' + publicationId + '/segments';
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

  it('measures the reference segment once per reader and newsletter', async () => {
    const subscribedAt = new Date('2026-10-01T12:00:00.000Z');
    const [ada, ben, cy] = await readers([
      {
        name: 'Ada',
        email: 'ada@example.test',
        tier: 'PAID',
        subscribedAt,
        metadata: { private: 'note' },
      },
      { name: 'Ben', status: 'UNSUBSCRIBED' },
      { status: 'SUPPRESSED' },
    ]);
    for (const name of ['VIP', ' Engineering ']) {
      await db.tag.create({
        data: {
          publicationId,
          name,
          subscribers: { create: { subscriberId: ada } },
        },
      });
    }
    const id = await segment([ada, ben, cy]);
    const alone = await segment([ada]);
    const empty = await segment([]);

    // The same address elsewhere is a different reader.
    const other = await publication();
    const [twin] = await readers([{ email: 'ada@example.test' }], other);
    const elsewhere = await newsletter([twin], { publication: other });
    await elsewhere.open(twin, ago(HOUR));
    await elsewhere.click(twin, 'story', ago(HOUR));

    const a = await newsletter([ada, ben]);
    const b = await newsletter([ada]);
    await newsletter([ada]);
    await a.open(ada, ago(9 * DAY));
    await a.open(ada, ago(8 * DAY));
    await b.open(ada, ago(7 * DAY));
    await a.click(ada, 'one', ago(9 * DAY));
    await a.click(ada, 'two', ago(6 * DAY));
    await a.click(ben, 'one', ago(5 * DAY));

    const url = path + '/' + id;
    const overview = await get(url);
    expect(overview).toEqual({
      segment: {
        id,
        name: expect.any(String),
        description: '',
        type: 'MANUAL',
        rules: null,
        version: 1,
        calculatedAt: null,
        recalculateAfter: null,
        _count: { members: 3 },
        openRate: 50,
        monthlyChange: null,
        lastEmailedAt: null,
      },
      active: 1,
      unsubscribed: 1,
      openRate: 50,
      clickRate: 50,
      clickToOpenRate: 50,
      allReaders: { openRate: 50, clickRate: 50 },
    });
    // IDs work in either case.
    const upper = path + '/' + id.toUpperCase();
    expect(await get(upper)).toEqual(overview);
    const { items, next } = await get(url + '/members', { q: '' });
    expect(await get(upper + '/members')).toEqual({ items, next });
    // Unsaved rules for the same readers show the same columns and rates.
    const unsaved = await api('post', path + '/preview?detail=full')
      .send(everyone)
      .expect(200);
    expect(unsaved.body).toMatchObject({
      sample: items,
      openRate: 50,
      clickRate: 50,
      allReaders: { openRate: 50, clickRate: 50 },
    });
    expect(next).toBeNull();
    expect(items[0]).toEqual({
      id: ada,
      name: 'Ada',
      email: 'ada@example.test',
      status: 'ACTIVE',
      tier: 'PAID',
      source: 'WEBSITE',
      subscribedAt: subscribedAt.toISOString(),
      tags: ['Engineering', 'VIP'],
      clicks: 1,
      opens: 2,
      openSample: 3,
      // The second link, not the first click the projection stores.
      lastActive: ago(6 * DAY).toISOString(),
    });
    expect(items[1]).toMatchObject({
      status: 'UNSUBSCRIBED',
      tags: [],
      clicks: 1,
      opens: 0,
      openSample: 1,
      lastActive: ago(5 * DAY).toISOString(),
    });
    expect(items[2]).toMatchObject({
      name: null,
      status: 'SUPPRESSED',
      clicks: null,
      opens: null,
      openSample: 0,
      lastActive: null,
    });

    const preview = await api('post', path + '/preview')
      .send(everyone)
      .expect(200);
    expect(preview.body.sample).toEqual(
      items.map(({ id, name, email, clicks }: Record<string, unknown>) => ({
        id,
        name,
        email,
        clicks,
      })),
    );

    await b.open(ada, ago(2 * DAY));
    expect((await activity(id))[0]).toEqual([
      2,
      3,
      1,
      ago(2 * DAY).toISOString(),
    ]);
    expect(await rates(id)).toEqual([50, 50, 50]);
    // Ada is in both segments and counts once in each.
    const [open, click, both] = await rates(alone);
    expect(open).toBeCloseTo(200 / 3, 8);
    expect(click).toBeCloseTo(100 / 3, 8);
    expect(both).toBe(50);
    expect(await rates(empty)).toEqual([null, null, null]);
  });

  it('checks access, validates input and keeps protected presets out of the list', async () => {
    const [reader] = await readers([{ email: 'secret@example.test' }]);
    const id = await segment([reader]);
    const url = path + '/' + id;
    const at = (publication: string, suffix = '/' + id) =>
      '/v1/publications/' + publication + '/segments' + suffix;
    const fails = async (
      status: number,
      target: string,
      query: string | object = {},
    ) => {
      const response = await api('get', target).query(query).expect(status);
      expect(JSON.stringify(response.body)).not.toContain('secret@');
      return response.body.code;
    };
    for (const target of [path, url, url + '/members']) {
      await request(app.getHttpServer()).get(target).expect(401);
      const { headers } = await api('get', target).expect(200);
      expect(headers['cache-control']).toBe('private, no-store');
    }
    const denied = await publication('WRITER');
    await fails(403, at(denied, ''));
    await fails(403, at(denied));
    await fails(403, at(denied, '/' + id + '/members'));
    expect(await get(at(await publication('EDITOR'), ''))).toEqual([]);
    const admin = await publication('ADMIN');
    expect(await get(at(admin, ''))).toEqual([]);
    for (const target of [at(admin), path + '/' + randomUUID()]) {
      expect(await fails(404, target)).toBe('segment_not_found');
      expect(await fails(404, target + '/members')).toBe('segment_not_found');
    }
    const own = await segment(await readers([{}], admin), admin);
    expect((await get(at(admin, '/' + own))).active).toBe(1);
    expect((await get(at(admin, '/' + own + '/members'))).items).toHaveLength(
      1,
    );
    await fails(404, at(randomUUID(), '/' + id + '/members'));
    await fails(400, path + '/invalid');
    await fails(400, path + '/invalid/members');
    for (const query of [
      { after: 'invalid' },
      { after: '' },
      { q: 'x'.repeat(255) },
      { q: 'a\0b' },
      { limit: 10 },
      'q=a&q=b',
    ])
      await fails(400, url + '/members', query);
    await get(url + '/members', { q: 'x'.repeat(254) });

    // Same as the overview: readable by ID, never listed.
    const preset = await segment([reader], publicationId, {
      type: 'DYNAMIC',
      rules: everyone,
      systemKey: 'everyone',
    });
    expect((await get(path)).map((item: Item) => item.id)).toEqual([id]);
    await get(path + '/' + preset);
    expect(await pages(preset)).toEqual([[reader]]);
  });

  it('pages through every member once, in ID order', async () => {
    const all = await readers(Array.from({ length: 101 }, () => ({})));
    const outsider = randomUUID();
    const foreign = await publication();
    await db.subscriber.create({
      data: {
        id: outsider,
        publicationId: foreign,
        email: 'outsider@example.test',
      },
    });
    for (const count of [0, 50, 51, 101]) {
      const ids = all.slice(0, count);
      const result = await pages(await segment(ids));
      expect(result.map((page) => page.length)).toEqual(
        { 0: [0], 50: [50], 51: [50, 1], 101: [50, 50, 1] }[count],
      );
      expect(result.flat()).toEqual(ids);
    }
    const id = await segment(all);
    const url = path + '/' + id + '/members';
    // Any valid cursor is only a position, even one from another publication.
    const beyond = await get(url, { after: outsider });
    expect(beyond.items.map((item: Item) => item.id)).toEqual(
      all.filter((key) => key > outsider).slice(0, 50),
    );
    const { next } = await get(url);
    expect(next).toBe(all[49]);
    await db.subscriber.delete({ where: { id: next } });
    const second = await get(url, { after: next.toUpperCase() });
    expect(second.items.map((item: Item) => item.id)).toEqual(
      all.slice(50, 100),
    );
    // The filter holds on every page: only every other reader matches.
    await db.subscriber.updateMany({
      where: { id: { in: all.filter((_, index) => index % 2) } },
      data: { name: 'Match' },
    });
    const more = await readers(
      Array.from({ length: 20 }, (_, index) => ({
        email: `more${index}@example.test`,
        name: index % 2 ? 'Match' : 'Other',
      })),
    );
    const mixed = [...all.filter((key) => key !== next), ...more].sort();
    const matching = (
      await db.subscriber.findMany({
        where: { publicationId, name: 'Match' },
        select: { id: true },
        orderBy: { id: 'asc' },
      })
    ).map((row) => row.id);
    const found = await pages(await segment(mixed), { q: 'match' });
    expect(found.map((page) => page.length)).toEqual([
      50,
      matching.length - 50,
    ]);
    expect(found.flat()).toEqual(matching);
  });

  it('searches names and addresses as literal text', async () => {
    const names = ['Ada 100%', 'a_b', 'back\\slash', "O'Brien", null, 'Zoë'];
    const all = await readers(
      names.map((name, index) => ({
        name,
        email: index === 4 ? 'under_score@example.test' : `r${index}@x.test`,
      })),
    );
    const id = await segment(all);
    // In the publication, but not in the segment.
    await db.subscriber.create({
      data: { publicationId, name: 'Ada', email: 'ada@example.test' },
    });
    for (const [q, expected] of [
      ['', [0, 1, 2, 3, 4, 5]],
      ['   ', [0, 1, 2, 3, 4, 5]],
      ['  aDA ', [0]],
      ['%', [0]],
      ['_', [1, 4]],
      ['\\', [2]],
      ["o'b", [3]],
      ['UNDER_', [4]],
      ['x.TEST', [0, 1, 2, 3, 5]],
      ['ZOË', [5]],
      ["' OR 1=1 --", []],
    ] as const) {
      expect([q, await pages(id, { q })]).toEqual([
        q,
        [expected.map((index) => all[index])],
      ]);
    }
  });

  it('measures opens and clicks separately and never turns a gap into a zero', async () => {
    // One reader per case, all in one segment.
    const names = [
      'measured zero',
      'opens off',
      'unknown settings',
      'failed',
      'bounced',
      'accepted only',
      'unknown but active',
    ];
    const all = await readers(names.map((name) => ({ name })));
    const [zero, opensOff, unknown, failed, bounced, accepted, active] = all;
    const id = await segment(all);
    const only = new Map<string, string>();
    for (const reader of all) only.set(reader, await segment([reader]));

    await newsletter([zero]);
    const quiet = await newsletter([opensOff], { opens: false });
    await quiet.open(opensOff);
    await quiet.click(opensOff);
    await newsletter([unknown], { opens: null, clicks: null });
    await newsletter([failed], { sentAt: null, reached: false });
    await (await newsletter([bounced], { reached: false })).bounce(bounced);
    await newsletter([accepted], { reached: false });
    const old = await newsletter([active], { opens: null, clicks: null });
    await old.open(active, ago(4 * DAY));
    await old.click(active, 'story', ago(3 * DAY));

    const nothing = [null, 0, null, null];
    expect(await activity(id)).toEqual([
      [0, 1, 0, null],
      [null, 0, 1, ago(9 * DAY).toISOString()],
      nothing,
      nothing,
      nothing,
      nothing,
      // Confirmed activity shows, but has no reliable sample to divide by.
      [null, 0, 1, ago(3 * DAY).toISOString()],
    ]);
    // Opens: 0 of 1. Clicks: 1 of 2. Nobody was measured opening.
    expect(await rates(id)).toEqual([0, 50, null]);
    expect(await rates(only.get(zero)!)).toEqual([0, 0, null]);
    expect(await rates(only.get(opensOff)!)).toEqual([null, 100, null]);
    for (const reader of [unknown, failed, bounced, accepted, active])
      expect(await rates(only.get(reader)!)).toEqual([null, null, null]);
  });

  it('leaves out only the reader and the metric that a gap affects', async () => {
    const [ada, ben] = await readers([{}, {}]);
    const id = await segment([ada, ben]);
    // Ada's first newsletter was out when open tracking was interrupted.
    const before = await newsletter([ada]);
    await before.open(ada, ago(9 * DAY));
    await before.click(ada, 'story', ago(9 * DAY));
    await settings({ trackOpens: false });
    await settings({ trackOpens: true });
    const after = await newsletter([ada, ben]);
    await after.open(ada, ago(8 * DAY));
    await after.open(ben, ago(8 * DAY));
    const fresh = await newsletter([ben]);
    await fresh.click(ben, 'story', ago(7 * DAY));

    expect(await activity(id)).toEqual([
      [null, 0, 1, ago(8 * DAY).toISOString()],
      [1, 2, 1, ago(7 * DAY).toISOString()],
    ]);
    // Opens: Ben's 1 of 2. Clicks: 2 of 4. Both: Ben's 0 of 1.
    expect(await rates(id)).toEqual([50, 50, 0]);

    // The other way round, every send so far loses its click sample too.
    await settings({ trackClicks: false });
    await settings({ trackClicks: true });
    expect(await rates(id)).toEqual([50, null, null]);
    expect((await activity(id))[1].slice(0, 3)).toEqual([1, 2, 1]);
  });

  it('keeps a reliable click sample next to a reader with a click gap', async () => {
    const [ada, ben] = await readers([{}, {}]);
    const id = await segment([ada, ben]);
    const before = await newsletter([ada]);
    await before.click(ada, 'story', ago(9 * DAY));
    await settings({ trackClicks: false });
    await settings({ trackClicks: true });
    const after = await newsletter([ada, ben]);
    await after.open(ada, ago(8 * DAY));
    await after.click(ada, 'story', ago(8 * DAY));
    await after.open(ben, ago(7 * DAY));
    const fresh = await newsletter([ben]);
    await fresh.open(ben, ago(6 * DAY));
    await fresh.click(ben, 'story', ago(6 * DAY));

    expect(await activity(id)).toEqual([
      [1, 2, 2, ago(8 * DAY).toISOString()],
      [2, 2, 1, ago(6 * DAY).toISOString()],
    ]);
    // Opens: 3 of 4. Clicks, and clicks after an open: only Ben's 1 of 2.
    expect(await rates(id)).toEqual([75, 50, 50]);
  });

  it('counts repeated and late events once and ignores future and unsubscribe activity', async () => {
    const [ada, ben] = await readers([{}, {}]);
    const id = await segment([ada, ben]);
    const send = await newsletter([ada, ben]);
    const rest = await newsletter([ada]);
    const future = new Date(Date.now() + DAY);
    // Not sent yet at the cutoff.
    await (await newsletter([ada], { sentAt: future })).open(ada, ago(DAY));

    await send.click(ada, 'story', ago(3 * DAY));
    await send.click(ada, 'story', ago(2 * DAY)); // Same link: not stored again.
    await send.open(ada, ago(5 * DAY));
    await send.open(ada, ago(8 * DAY));
    await send.open(ada, ago(5 * DAY));
    await send.click(ben, 'unsubscribe?token=x', ago(DAY));
    expect(await activity(id)).toEqual([
      [1, 2, 1, ago(3 * DAY).toISOString()],
      [0, 1, 0, null],
    ]);
    const expected = await rates(id);
    expect(expected[0]).toBeCloseTo(100 / 3, 8);
    expect(expected[1]).toBeCloseTo(100 / 3, 8);
    expect(expected[2]).toBe(100);

    // Rows ingestion would refuse today, but older ones may look like this.
    const click = (sendId: string, subscriberId: string, url: string | null) =>
      db.emailEvent.create({
        data: {
          sendId,
          subscriberId,
          url,
          type: 'CLICKED',
          occurredAt: ago(DAY),
        },
      });
    for (const url of [
      null,
      'mailto:news@example.test',
      'https://example.test/unsubscribe',
      'https://example.test/v1/public/unsubscribe/x',
    ]) {
      await click(send.id, ada, url);
      await click(send.id, ben, url);
    }
    // Click tracking was off for this one.
    const untracked = await newsletter([ada], { opens: false, clicks: false });
    await click(untracked.id, ada, 'https://example.test/story');
    await db.emailEvent.createMany({
      data: [
        {
          sendId: send.id,
          subscriberId: ada,
          type: 'CLICKED',
          url: 'https://example.test/later',
          occurredAt: future,
        },
        {
          sendId: rest.id,
          subscriberId: ada,
          type: 'OPENED',
          occurredAt: future,
        },
      ],
    });
    expect(await activity(id)).toEqual([
      [1, 2, 1, ago(3 * DAY).toISOString()],
      [0, 1, 0, null],
    ]);
    expect(await rates(id)).toEqual(expected);
  });

  it('shows current details of the stored members until the next refresh', async () => {
    const [ada, ben] = await readers([{ tier: 'PAID' }, { tier: 'FREE' }]);
    const create = async (type: SegmentType) =>
      (
        await api('post', path)
          .send({ name: type, type, rules: paid })
          .expect(201)
      ).body.id as string;
    const frozen = await create('STATIC');
    const dynamic = await create('DYNAMIC');
    const manual = await segment([ben]);
    await db.subscriber.update({
      where: { id: ada },
      data: { tier: 'FREE', name: 'Renamed', status: 'BOUNCED' },
    });
    await db.subscriber.update({ where: { id: ben }, data: { tier: 'PAID' } });
    const send = await newsletter([ada, ben]);
    await send.open(ada);

    const stored = async () => ({
      segments: await db.segment.findMany({
        where: { publicationId },
        orderBy: { id: 'asc' },
      }),
      members: await db.segmentMember.findMany({
        where: { publicationId },
        orderBy: [{ segmentId: 'asc' }, { subscriberId: 'asc' }],
      }),
      history: await db.segmentMembershipChange.findMany({
        where: { publicationId },
        orderBy: { id: 'asc' },
      }),
      subscribers: await db.subscriber.findMany({
        where: { publicationId },
        orderBy: { id: 'asc' },
      }),
    });
    const before = await stored();
    await get(path);
    for (const id of [frozen, dynamic]) {
      const { items } = await get(path + '/' + id + '/members');
      expect(items).toEqual([
        expect.objectContaining({
          id: ada,
          tier: 'FREE',
          name: 'Renamed',
          status: 'BOUNCED',
        }),
      ]);
      expect(await get(path + '/' + id)).toMatchObject({
        segment: { _count: { members: 1 } },
        active: 0,
        unsubscribed: 0,
      });
    }
    expect(await pages(manual)).toEqual([[ben]]);
    // Reading changes nothing.
    expect(await stored()).toEqual(before);

    // A refresh committed halfway through a read stays invisible to it.
    const read = membership.read.bind(membership);
    const url = path + '/' + dynamic;
    for (const [target, expected] of [
      [
        url + '/members',
        {
          items: [expect.objectContaining({ id: ada, opens: 1, clicks: 0 })],
          next: null,
        },
      ],
      [url, expect.objectContaining({ active: 0, openRate: 100 })],
      [
        path,
        expect.arrayContaining([
          expect.objectContaining({ id: dynamic, openRate: 100 }),
        ]),
      ],
    ] as const) {
      await db.segmentMember.deleteMany({ where: { segmentId: dynamic } });
      await db.segmentMember.create({
        data: { publicationId, segmentId: dynamic, subscriberId: ada },
      });
      const spy = vi
        .spyOn(membership, 'read')
        .mockImplementationOnce((key, work) =>
          read(key, async (tx) => {
            await api('post', url + '/recalculate').expect(200);
            await send.click(ada);
            return work(tx);
          }),
        );
      expect(await get(target)).toEqual(expected);
      expect(spy).toHaveBeenCalledOnce();
      spy.mockRestore();
      expect(await pages(dynamic)).toEqual([[ben]]);
      expect(await rates(dynamic)).toEqual([0, 0, null]);
    }
    expect(await pages(frozen)).toEqual([[ada]]);
  });

  it('measures net membership change in the current UTC month', async () => {
    const at = new Date();
    const monthStart = new Date(
      Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1),
    );
    const beforeMonth = new Date(monthStart.getTime() - 1);
    const future = new Date(at.getTime() + DAY);
    const [ada, ben, cy, dan] = await readers([{}, {}, {}, {}]);
    const other = await publication();
    const [outsider] = await readers([{}], other);

    const growing = await segment([ada, ben], publicationId, {
      type: 'DYNAMIC',
      rules: everyone,
      createdAt: beforeMonth,
    });
    const shrinking = await segment([ada], publicationId, {
      type: 'DYNAMIC',
      rules: everyone,
      createdAt: beforeMonth,
    });
    const canceled = await segment([ada], publicationId, {
      type: 'DYNAMIC',
      rules: everyone,
      createdAt: beforeMonth,
    });
    const quiet = await segment([ada], publicationId, {
      type: 'DYNAMIC',
      rules: everyone,
      createdAt: beforeMonth,
    });
    const manual = await segment([ada], publicationId, {
      type: 'MANUAL',
      createdAt: beforeMonth,
    });
    const frozen = await segment([ada], publicationId, {
      type: 'STATIC',
      rules: everyone,
      createdAt: beforeMonth,
    });
    const brandNew = await segment([ada], publicationId, {
      type: 'DYNAMIC',
      rules: everyone,
      createdAt: monthStart,
    });
    const foreign = await segment([outsider], other, {
      type: 'DYNAMIC',
      rules: everyone,
      createdAt: beforeMonth,
    });

    await db.segmentMembershipChange.createMany({
      data: [
        // Before UTC month start: ignored.
        {
          publicationId,
          segmentId: growing,
          subscriberId: ada,
          type: 'JOINED',
          occurredAt: beforeMonth,
        },
        {
          publicationId,
          segmentId: growing,
          subscriberId: ben,
          type: 'JOINED',
          occurredAt: beforeMonth,
        },
        // Exactly at UTC month start: counts.
        {
          publicationId,
          segmentId: growing,
          subscriberId: ada,
          type: 'JOINED',
          occurredAt: monthStart,
        },
        // Within this month: +2 joined, -1 left -> net +2 with the boundary join.
        {
          publicationId,
          segmentId: growing,
          subscriberId: ben,
          type: 'JOINED',
          occurredAt: at,
        },
        {
          publicationId,
          segmentId: growing,
          subscriberId: cy,
          type: 'JOINED',
          occurredAt: at,
        },
        {
          publicationId,
          segmentId: growing,
          subscriberId: dan,
          type: 'LEFT',
          occurredAt: at,
        },
        // After request cutoff: ignored.
        {
          publicationId,
          segmentId: growing,
          subscriberId: dan,
          type: 'JOINED',
          occurredAt: future,
        },
        // Negative net change: 1 joined, 3 left -> -2.
        {
          publicationId,
          segmentId: shrinking,
          subscriberId: ada,
          type: 'JOINED',
          occurredAt: at,
        },
        {
          publicationId,
          segmentId: shrinking,
          subscriberId: ben,
          type: 'LEFT',
          occurredAt: at,
        },
        {
          publicationId,
          segmentId: shrinking,
          subscriberId: cy,
          type: 'LEFT',
          occurredAt: at,
        },
        {
          publicationId,
          segmentId: shrinking,
          subscriberId: dan,
          type: 'LEFT',
          occurredAt: at,
        },
        // Cancels out to 0.
        {
          publicationId,
          segmentId: canceled,
          subscriberId: ada,
          type: 'JOINED',
          occurredAt: monthStart,
        },
        {
          publicationId,
          segmentId: canceled,
          subscriberId: ben,
          type: 'LEFT',
          occurredAt: at,
        },
        // Only prior-month history -> 0 this month.
        {
          publicationId,
          segmentId: quiet,
          subscriberId: ada,
          type: 'JOINED',
          occurredAt: beforeMonth,
        },
        // Manual segment created before this month: +2 joined, -1 left -> +1.
        {
          publicationId,
          segmentId: manual,
          subscriberId: ada,
          type: 'JOINED',
          occurredAt: monthStart,
        },
        {
          publicationId,
          segmentId: manual,
          subscriberId: ben,
          type: 'JOINED',
          occurredAt: at,
        },
        {
          publicationId,
          segmentId: manual,
          subscriberId: cy,
          type: 'LEFT',
          occurredAt: at,
        },
        // Static and newly created segments stay null even with rows.
        {
          publicationId,
          segmentId: frozen,
          subscriberId: ada,
          type: 'JOINED',
          occurredAt: at,
        },
        {
          publicationId,
          segmentId: brandNew,
          subscriberId: ada,
          type: 'JOINED',
          occurredAt: at,
        },
        // Another publication's changes never leak in.
        {
          publicationId: other,
          segmentId: foreign,
          subscriberId: outsider,
          type: 'JOINED',
          occurredAt: at,
        },
      ],
    });

    const listed = (await get(path)) as ({
      id: string;
      monthlyChange: number | null;
    } & Record<string, unknown>)[];
    const byId = new Map(listed.map((item) => [item.id, item]));
    const expected: [string, number | null][] = [
      [growing, 2],
      [shrinking, -2],
      [canceled, 0],
      [quiet, 0],
      [manual, 1],
      [frozen, null],
      [brandNew, null],
    ];
    for (const [id, change] of expected) {
      const item = byId.get(id)!;
      expect(item).not.toHaveProperty('createdAt');
      expect(item.monthlyChange).toBe(change);
      const overview = await get(path + '/' + id);
      expect(overview.segment).toEqual(item);
      expect(overview.segment).not.toHaveProperty('createdAt');
    }

    // Recalculating an older dynamic segment shows up in monthlyChange.
    const [free, paidOne, paidTwo] = await readers([
      { email: 'free@example.test', tier: 'FREE' },
      { email: 'paid1@example.test', tier: 'PAID' },
      { email: 'paid2@example.test', tier: 'PAID' },
    ]);
    const tracked = await segment([free], publicationId, {
      type: 'DYNAMIC',
      rules: paid,
      createdAt: beforeMonth,
    });
    expect((await get(path + '/' + tracked)).segment.monthlyChange).toBe(0);
    await api('post', path + '/' + tracked + '/recalculate').expect(200);
    // free leaves (-1), paidOne and paidTwo join (+2) -> net +1.
    const afterGain = await get(path + '/' + tracked);
    expect(afterGain.segment.monthlyChange).toBe(1);
    expect(
      (await get(path)).find((item: { id: string }) => item.id === tracked),
    ).toEqual(afterGain.segment);

    await db.subscriber.updateMany({
      where: { id: { in: [paidOne, paidTwo] } },
      data: { tier: 'FREE' },
    });
    await api('post', path + '/' + tracked + '/recalculate').expect(200);
    // Two more leave -> net 1 - 2 = -1.
    expect((await get(path + '/' + tracked)).segment.monthlyChange).toBe(-1);

    // A copy was created this month, so it starts as null ("Just made").
    const { body: copy } = await api(
      'post',
      path + '/' + tracked + '/duplicate',
    ).expect(201);
    expect((await get(path + '/' + copy.id)).segment.monthlyChange).toBeNull();
  });

  it('measures publication-wide allReaders open and click rates from send counters', async () => {
    const [ada, ben, cy, dan] = await readers([{}, {}, {}, {}]);
    const onlyAda = await segment([ada]);

    // No delivered sends yet -> null.
    const neverDelivered = await newsletter([ben, cy], { reached: false });
    expect((await get(path + '/' + onlyAda)).allReaders).toEqual({
      openRate: null,
      clickRate: null,
    });

    // Another publication's sends never leak in.
    const other = await publication();
    const [outsider] = await readers([{}], other);
    const foreign = await newsletter([outsider], { publication: other });
    await foreign.open(outsider);
    await foreign.click(outsider);

    // Interrupted opens and clicks (excluded from both after both toggles).
    const interruptedBoth = await newsletter([ben, cy]);
    await interruptedBoth.open(ben);
    await interruptedBoth.open(cy);
    await interruptedBoth.click(ben);
    await interruptedBoth.click(cy);
    await settings({ trackOpens: false });
    await settings({ trackOpens: true });

    // Interrupted clicks only: counts toward opens (1/1), excluded from clicks.
    const interruptedClicks = await newsletter([cy]);
    await interruptedClicks.open(cy);
    await interruptedClicks.click(cy);
    await settings({ trackClicks: false });
    await settings({ trackClicks: true });

    // Unknown tracking: excluded from both even with events recorded.
    const unknown = await newsletter([ben, cy], { opens: null, clicks: null });
    await unknown.open(ben);
    await unknown.click(ben);

    // Tracking off for both: excluded from both.
    await newsletter([ben, cy], { opens: false, clicks: false });

    // Complete tracking for both: 3 delivered, 2 opens (ada, ben), 1 click (ada).
    const both = await newsletter([ada, ben, cy]);
    await both.open(ada);
    await both.open(ben);
    await both.click(ada);

    // Opens tracked, clicks off: 2 delivered, 1 open (ada).
    const opensOnly = await newsletter([ada, ben], { clicks: false });
    await opensOnly.open(ada);

    // Opens off, clicks tracked: 4 delivered, 2 clicks (ada, dan).
    const clicksOnly = await newsletter([ada, ben, cy, dan], { opens: false });
    await clicksOnly.click(ada);
    await clicksOnly.click(dan);

    expect(
      await db.emailSend.findUnique({
        where: { id: neverDelivered.id },
        select: { deliveredCount: true },
      }),
    ).toEqual({ deliveredCount: 0 });

    const overview = await get(path + '/' + onlyAda);
    // Ada opened 2/2 and clicked 2/2 -> segment rates are 100, distinct from allReaders.
    expect(overview.openRate).toBe(100);
    expect(overview.clickRate).toBe(100);
    // Open-tracked sends: interruptedClicks (1/1) + neverDelivered (0/0) + both (2/3) + opensOnly (1/2) = 4/6.
    expect(overview.allReaders.openRate).toBeCloseTo(200 / 3, 8);
    // Click-tracked sends: neverDelivered (0/0) + both (1/3) + clicksOnly (2/4) = 3/7.
    expect(overview.allReaders.clickRate).toBeCloseTo(300 / 7, 8);

    // An open or click without a delivery event stays null when nothing was delivered,
    // and caps at 100 once deliveries exist but are outnumbered by opens/clicks.
    const cappedPub = await publication();
    const cappedPath = '/v1/publications/' + cappedPub + '/segments';
    const [r1, r2] = await readers([{}, {}], cappedPub);
    const cappedSeg = await segment([r1], cappedPub);
    const partial = await newsletter([r1, r2], {
      publication: cappedPub,
      reached: false,
    });
    await partial.open(r1);
    await partial.click(r1);
    expect((await get(cappedPath + '/' + cappedSeg)).allReaders).toEqual({
      openRate: null,
      clickRate: null,
    });

    await partial.delivered(r1);
    await partial.open(r2);
    await partial.click(r2);
    expect((await get(cappedPath + '/' + cappedSeg)).allReaders).toEqual({
      openRate: 100,
      clickRate: 100,
    });

    const quietPub = await publication();
    const [quietReader] = await readers([{}], quietPub);
    const quietSeg = await segment([quietReader], quietPub);
    await newsletter([quietReader], { publication: quietPub });
    expect(
      (await get('/v1/publications/' + quietPub + '/segments/' + quietSeg))
        .allReaders,
    ).toEqual({ openRate: 0, clickRate: 0 });
  });

  it('uses the same number of queries for any number of segments or readers', async () => {
    const at = new Date();
    const beforeMonth = new Date(
      Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1) - 1,
    );
    const all = await readers(Array.from({ length: 50 }, () => ({})));
    const send = await newsletter(all.slice(0, 10));
    for (const reader of all.slice(0, 5)) await send.open(reader);
    const small = await segment(all.slice(0, 1), publicationId, {
      createdAt: beforeMonth,
    });
    await db.segmentMembershipChange.create({
      data: {
        publicationId,
        segmentId: small,
        subscriberId: all[0],
        type: 'JOINED',
        occurredAt: at,
      },
    });

    const config = app.get(ConfigService);
    const prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: config.get('DATABASE_URL') }),
      log: [{ emit: 'event', level: 'query' }],
    });
    let queries = 0;
    prisma.$on('query', () => queries++);
    const logged = prisma as unknown as PrismaService;
    const rules = new SegmentRulesService(logged);
    const service = new SegmentsService(
      new SegmentMembershipService(logged, rules),
      rules,
    );
    const counted = async <T>(work: () => Promise<T>) => {
      queries = 0;
      const result = await work();
      return { result, queries };
    };
    try {
      const one = await counted(() => service.list(publicationId));
      const smallOverview = await counted(() =>
        service.overview(publicationId, small),
      );
      const first = await counted(() =>
        service.members(publicationId, small, {}),
      );
      expect(one.queries).toBeGreaterThan(0);
      expect(smallOverview.queries).toBeGreaterThan(0);
      expect(smallOverview.result.segment.monthlyChange).toBe(1);
      const large = await segment(all, publicationId, {
        createdAt: beforeMonth,
      });
      // Overlapping halves of the readers who were measured.
      const overlapping = [];
      for (let index = 0; index < 10; index++)
        overlapping.push(
          await segment(all.slice(index, index + 5), publicationId, {
            createdAt: beforeMonth,
          }),
        );

      const many = await counted(() => service.list(publicationId));
      expect(many.queries).toBe(one.queries);
      const openRates = new Map(
        many.result.map((item) => [item.id, item.openRate]),
      );
      const monthlyChanges = new Map(
        many.result.map((item) => [item.id, item.monthlyChange]),
      );
      expect(monthlyChanges.get(small)).toBe(1);
      expect(monthlyChanges.get(large)).toBe(0);
      expect(openRates.get(large)).toBe(50);
      expect(overlapping.map((id) => openRates.get(id))).toEqual([
        100, 80, 60, 40, 20, 0, 0, 0, 0, 0,
      ]);
      const largeOverview = await counted(() =>
        service.overview(publicationId, large),
      );
      expect(largeOverview.queries).toBe(smallOverview.queries);
      expect(largeOverview.result.segment.monthlyChange).toBe(0);
      const page = await counted(() =>
        service.members(publicationId, large, {}),
      );
      expect(page.result.items).toHaveLength(50);
      // The tag lookup is skipped when no reader on the page has any.
      expect(page.queries).toBe(first.queries);
    } finally {
      await prisma.$disconnect();
    }
  });
});
