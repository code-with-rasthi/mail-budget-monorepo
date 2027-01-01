import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { InMemoryMailTransport, MailTransport } from '@nestjs/mail';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import {
  NewsletterRenderer,
  RenderError,
  type RenderInput,
} from '../src/email/newsletter-renderer.js';
import { NewslettersService } from '../src/email/newsletters.service.js';
import { SendPacer } from '../src/email/send-pacer.js';
import { SEGMENT_LEASE_OFFSET_MS } from '../src/email/send-state.js';
import { SubscriberMailer } from '../src/email/subscriber-mailer.js';
import {
  Prisma,
  type MemberRole,
  type PostAudience,
  type SegmentType,
  type SubscriberStatus,
} from '../src/generated/prisma/client.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SegmentMembershipService } from '../src/segments/segment-membership.service.js';
import { setupApp } from '../src/setup.js';

const origin = process.env.WEB_ORIGIN ?? 'http://localhost:3000';
const suffix = 'camp-aud-' + Date.now().toString(36);
const PAID_RULE = {
  match: 'all',
  conditions: [{ field: 'tier', operator: 'is', value: 'PAID' }],
  groups: [],
};
const FREE_RULE = {
  match: 'all',
  conditions: [{ field: 'tier', operator: 'is', value: 'FREE' }],
  groups: [],
};
const BODY = {
  root: { props: {} },
  content: [
    {
      type: 'BodyText',
      props: { id: 'p1', name: 'Text', style: {}, html: '<p>Hello</p>' },
    },
  ],
};

const fakeRenderer = {
  render: (input: RenderInput) =>
    Promise.resolve({
      html: `<p>Hi {{first_name}}</p><p>${input.post.title}</p>${JSON.stringify(input.post.body).includes('locked-button') ? 'OPENING ONLY' : ''}<a href="{{unsubscribe_url}}">Unsubscribe</a>`,
      subject: input.post.emailSubject || input.post.title,
      preheader: '',
    }),
};

type TestUser = { id: string; cookie: string };

describe('Campaign audiences (e2e)', () => {
  let app: INestApplication<App>;
  let db: PrismaService;
  let mailbox: InMemoryMailTransport;
  let newsletters: NewslettersService;
  let subscriberMailer: SubscriberMailer;
  let membership: SegmentMembershipService;
  let owner: TestUser;
  let admin: TestUser;
  let member: TestUser; // EDITOR
  let contributor: TestUser; // WRITER
  const publications: string[] = [];

  const api = (user: TestUser) => ({
    get: (url: string) =>
      request(app.getHttpServer()).get(url).set('Cookie', user.cookie),
    post: (url: string, data?: unknown) =>
      request(app.getHttpServer())
        .post(url)
        .set('Cookie', user.cookie)
        .set('Origin', origin)
        .send(data as object),
    patch: (url: string, data?: unknown) =>
      request(app.getHttpServer())
        .patch(url)
        .set('Cookie', user.cookie)
        .set('Origin', origin)
        .send(data as object),
    delete: (url: string) =>
      request(app.getHttpServer())
        .delete(url)
        .set('Cookie', user.cookie)
        .set('Origin', origin),
  });

  async function signup(name: string): Promise<TestUser> {
    const res = await request(app.getHttpServer())
      .post('/v1/auth/signup')
      .send({
        email: `${name}@${suffix}.test`,
        password: 'test-password-only',
        name,
      })
      .expect(201);
    const cookies = res.headers['set-cookie'] as unknown as string[];
    return {
      id: res.body.id as string,
      cookie: cookies.find((c) => c.startsWith('mb_access='))!.split(';')[0],
    };
  }

  async function createPublication(
    extraMembers: { user: TestUser; role: MemberRole }[] = [],
  ) {
    const id = randomUUID();
    const slug = `pub-${id.slice(0, 12)}`;
    publications.push(id);
    await db.publication.create({
      data: {
        id,
        slug,
        name: 'Pub ' + id.slice(0, 8),
        members: {
          create: [
            { userId: owner.id, role: 'OWNER' },
            ...extraMembers.map(({ user, role }) => ({
              userId: user.id,
              role,
            })),
          ],
        },
        authorProfiles: {
          create: { userId: owner.id, displayName: 'Owner' },
        },
        emailSettings: {
          create: { fromName: 'News', mailingAddress: '1 Main St' },
        },
      },
    });
    return { id, base: `/v1/publications/${id}` };
  }

  async function createSegment(
    publicationId: string,
    {
      name = 'Seg ' + randomUUID().slice(0, 8),
      type = 'MANUAL',
      rules,
      systemKey,
      memberIds = [],
    }: {
      name?: string;
      type?: SegmentType;
      rules?: object;
      systemKey?: string;
      memberIds?: string[];
    } = {},
  ) {
    const seg = await db.segment.create({
      data: {
        publicationId,
        name,
        type,
        ...(type !== 'MANUAL' ? { rules: rules ?? PAID_RULE } : {}),
        ...(systemKey ? { systemKey } : {}),
      },
    });
    if (memberIds.length) {
      await db.segmentMember.createMany({
        data: memberIds.map((subscriberId) => ({
          publicationId,
          segmentId: seg.id,
          subscriberId,
        })),
      });
    }
    return seg;
  }

  async function createSubscriber(
    publicationId: string,
    data: Partial<Prisma.SubscriberCreateManyInput> & { email: string },
  ) {
    return db.subscriber.create({
      data: {
        id: randomUUID(),
        publicationId,
        ...data,
      },
    });
  }

  function sendRequest(
    user: TestUser,
    base: string,
    postId: string,
    fields: {
      audience?: PostAudience;
      scheduledAt?: string;
      timeZone?: string;
    } = {},
  ) {
    return api(user).post(`${base}/posts/${postId}/send`, {
      version: 1,
      audience: 'EVERYONE',
      ...fields,
    });
  }

  async function due(id: string) {
    await db.emailSend.update({
      where: { id },
      data: { scheduledAt: new Date(Date.now() - 1_000) },
    });
  }

  async function sendNow(
    base: string,
    postId: string,
    audience: PostAudience = 'EVERYONE',
  ) {
    const { body } = await sendRequest(owner, base, postId, {
      audience,
    }).expect(200);
    await due(body.id);
  }

  async function expireSegmentLease(sendId: string) {
    await db.emailSend.update({
      where: { id: sendId },
      data: {
        lockedUntil: new Date(Date.now() + SEGMENT_LEASE_OFFSET_MS - 1_000),
      },
    });
  }

  // PR #52's original claim, with its waiting marker and two-minute lease.
  function legacyClaim() {
    const WAITING = new Date('9999-01-01T00:00:00.000Z');
    const LEASE_MS = 2 * 60_000;
    return db.$queryRaw<{ id: string }[]>`
      UPDATE email_sends
      SET status = 'SENDING',
          locked_until = now() + ${`${LEASE_MS} milliseconds`}::interval,
          started_at = coalesce(started_at, now()),
          updated_at = now()
      WHERE id = (
        SELECT id FROM email_sends
        WHERE (status IN ('QUEUED', 'SENDING')
            AND (locked_until IS NULL OR locked_until < now()))
          OR (status = 'QUEUED' AND locked_until = ${WAITING} AND scheduled_at <= now())
        ORDER BY coalesce(scheduled_at, created_at)
        LIMIT 1
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id`;
  }

  async function expectLegacyRetryRefused(
    publicationId: string,
    sendId: string,
  ) {
    const where = { id: sendId };
    const readSend = () => db.emailSend.findUniqueOrThrow({ where });
    const readDeliveries = () =>
      db.emailDelivery.findMany({
        where: { sendId },
        orderBy: { subscriberId: 'asc' },
      });
    const readRecipients = () =>
      db.emailSendRecipient.findMany({
        where: { sendId },
        orderBy: { subscriberId: 'asc' },
      });
    const before = await Promise.all([
      readSend(),
      readDeliveries(),
      readRecipients(),
    ]);
    const [send] = before;
    expect(send.status).toBe('FAILED');
    // PR #52's original retry, which clears the lease before deleting failed claims.
    expect(
      await db.emailSend.findFirst({
        where: { ...where, publicationId },
        select: { id: true },
      }),
    ).toEqual(where);
    await expect(
      db.$transaction(async (tx) => {
        const { count } = await tx.emailSend.updateMany({
          where: { id: sendId, status: 'FAILED' },
          data: { status: 'QUEUED', lastError: null, lockedUntil: null },
        });
        if (!count) throw new Error('The send is not failed');
        await tx.emailDelivery.deleteMany({
          where: {
            sendId,
            messageId: null,
            sentAt: null,
            error: { not: null },
          },
        });
        await tx.emailSend.update({
          where: { id: sendId },
          data: {
            failedCount: await tx.emailDelivery.count({
              where: { sendId, error: { not: null } },
            }),
          },
          select: { id: true },
        });
      }),
    ).rejects.toThrow(/protected lease/);
    expect(
      await Promise.all([readSend(), readDeliveries(), readRecipients()]),
    ).toEqual(before);
  }

  async function interruptAfterPrepare(sendId: string) {
    vi.spyOn(app.get(SendPacer), 'turn').mockRejectedValueOnce(
      new Error('Worker stopped'),
    );
    expect(await newsletters.work()).toBe(false);
    const prepared = await db.emailSend.findUniqueOrThrow({
      where: { id: sendId },
    });
    expect(prepared.html).not.toBeNull();
    await expireSegmentLease(sendId);
  }

  async function drainSends() {
    while (await newsletters.work()) {
      // drain queue
    }
  }

  function sentTo(subject: string): string[] {
    return mailbox
      .filter({ subject })
      .map((m) => m.to[0].address)
      .sort((a, b) => a.localeCompare(b));
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(NewsletterRenderer)
      .useValue(fakeRenderer)
      .compile();
    app = setupApp(moduleRef.createNestApplication({ bodyParser: false }));
    await app.init();
    db = app.get(PrismaService);
    mailbox = app.get(MailTransport) as InMemoryMailTransport;
    newsletters = app.get(NewslettersService);
    subscriberMailer = app.get(SubscriberMailer);
    membership = app.get(SegmentMembershipService);
    [owner, admin, member, contributor] = await Promise.all([
      signup('owner'),
      signup('admin'),
      signup('member'),
      signup('contributor'),
    ]);
  });

  beforeEach(() => {
    vi.spyOn(app.get(SendPacer), 'turn').mockResolvedValue(undefined);
    vi.spyOn(app.get(ThrottlerStorage), 'increment').mockResolvedValue({
      totalHits: 1,
      timeToExpire: 60,
      isBlocked: false,
      timeToBlockExpire: 0,
    });
    mailbox.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    if (!app) return;
    if (publications.length) {
      await db.publication.deleteMany({ where: { id: { in: publications } } });
    }
    await db.user.deleteMany({
      where: { email: { endsWith: `@${suffix}.test` } },
    });
    await app.close();
  });

  describe('post fields, defaults, validation and version conflicts', () => {
    it('stores, returns and updates audience fields across create, get, list, update and conflict', async () => {
      const { id: pubId, base } = await createPublication();
      const segA = await createSegment(pubId, { name: 'Alpha' });
      const segB = await createSegment(pubId, { name: 'Beta' });

      // Defaults on create
      const def = await api(owner)
        .post(`${base}/posts`, { title: 'Default post', body: BODY })
        .expect(201);
      expect(def.body).toMatchObject({
        emailAudience: null,
        emailIncludeSegments: [],
        emailExcludeSegments: [],
      });

      // Create with explicit audience fields (uppercase UUIDs normalized, same id in both allowed)
      const created = await api(owner)
        .post(`${base}/posts`, {
          title: 'Targeted post',
          body: BODY,
          emailAudience: 'PAID',
          emailIncludeSegments: [segA.id.toUpperCase()],
          emailExcludeSegments: [segA.id.toUpperCase(), segB.id.toUpperCase()],
        })
        .expect(201);
      expect(created.body).toMatchObject({
        version: 1,
        emailAudience: 'PAID',
        emailIncludeSegments: [segA.id],
        emailExcludeSegments: [segA.id, segB.id],
      });

      // GET /posts/:id and GET /posts both return the fields
      const fetched = await api(owner)
        .get(`${base}/posts/${created.body.id}`)
        .expect(200);
      expect(fetched.body).toMatchObject({
        emailAudience: 'PAID',
        emailIncludeSegments: [segA.id],
        emailExcludeSegments: [segA.id, segB.id],
      });
      const listed = await api(owner).get(`${base}/posts`).expect(200);
      expect(listed.body.items).toContainEqual(
        expect.objectContaining({
          id: created.body.id,
          emailAudience: 'PAID',
          emailIncludeSegments: [segA.id],
          emailExcludeSegments: [segA.id, segB.id],
        }),
      );

      // Update increments version and supports clearing back to null / []
      const updated = await api(owner)
        .patch(`${base}/posts/${created.body.id}`, {
          version: 1,
          emailAudience: null,
          emailIncludeSegments: [segB.id.toUpperCase()],
          emailExcludeSegments: [],
        })
        .expect(200);
      expect(updated.body).toMatchObject({
        version: 2,
        emailAudience: null,
        emailIncludeSegments: [segB.id],
        emailExcludeSegments: [],
      });

      // Stale version conflict leaves audience unchanged and returns current audience
      const conflict = await api(owner)
        .patch(`${base}/posts/${created.body.id}`, {
          version: 1,
          emailAudience: 'FREE',
          emailIncludeSegments: [segA.id],
        })
        .expect(409);
      expect(conflict.body.code).toBe('version_conflict');
      expect(conflict.body.details.current).toMatchObject({
        version: 2,
        emailAudience: null,
        emailIncludeSegments: [segB.id],
        emailExcludeSegments: [],
      });
      const afterConflict = await api(owner)
        .get(`${base}/posts/${created.body.id}`)
        .expect(200);
      expect(afterConflict.body).toMatchObject({
        version: 2,
        emailAudience: null,
        emailIncludeSegments: [segB.id],
        emailExcludeSegments: [],
      });
    });

    it('refuses saves that introduce email targeting while a send guard is disabled', async () => {
      const { id: publicationId, base } = await createPublication();
      const segment = await createSegment(publicationId);
      const { body: ordinary } = await api(owner)
        .post(`${base}/posts`, { title: 'Ordinary draft' })
        .expect(201);
      const { body: targeted } = await api(owner)
        .post(`${base}/posts`, {
          title: 'Targeted draft',
          emailAudience: 'FREE',
        })
        .expect(201);

      await db.$executeRaw`ALTER TABLE email_sends DISABLE TRIGGER check_segment_send_lease`;
      try {
        for (const audience of [
          { emailAudience: 'PAID' },
          { emailIncludeSegments: [segment.id] },
          { emailExcludeSegments: [segment.id] },
        ]) {
          const created = await api(owner).post(`${base}/posts`, {
            title: 'Not saved',
            ...audience,
          });
          const updated = await api(owner).patch(
            `${base}/posts/${ordinary.id}`,
            { version: 1, ...audience },
          );
          for (const response of [created, updated]) {
            expect(response.status).toBe(503);
            expect(response.body.code).toBe('audience_unavailable');
          }
        }
        expect(await db.post.count({ where: { publicationId } })).toBe(2);
        expect(
          await db.post.findUniqueOrThrow({ where: { id: ordinary.id } }),
        ).toMatchObject({
          version: 1,
          emailAudience: null,
          emailIncludeSegments: [],
          emailExcludeSegments: [],
        });

        await api(owner)
          .post(`${base}/posts`, { title: 'Another ordinary draft' })
          .expect(201);
        await api(owner)
          .patch(`${base}/posts/${ordinary.id}`, {
            version: 1,
            title: 'Ordinary edit',
          })
          .expect(200);
        const { body: cleared } = await api(owner)
          .patch(`${base}/posts/${targeted.id}`, {
            version: 1,
            emailAudience: null,
            emailIncludeSegments: [],
            emailExcludeSegments: [],
          })
          .expect(200);
        expect(cleared.emailAudience).toBeNull();
      } finally {
        await db.$executeRaw`ALTER TABLE email_sends ENABLE TRIGGER check_segment_send_lease`;
      }

      await api(owner)
        .post(`${base}/posts`, {
          title: 'Allowed',
          emailIncludeSegments: [segment.id],
        })
        .expect(201);
      const { body: updated } = await api(owner)
        .patch(`${base}/posts/${ordinary.id}`, {
          version: 2,
          emailExcludeSegments: [segment.id],
        })
        .expect(200);
      expect(updated.emailExcludeSegments).toEqual([segment.id]);
    });

    it('rejects limits, repeats, unknown keys and bad ids on create, update and preview', async () => {
      const { id: pubId, base } = await createPublication();
      const seg = await createSegment(pubId, { name: 'Valid' });
      const post = await api(owner)
        .post(`${base}/posts`, { title: 'Check validation', body: BODY })
        .expect(201);
      const twentyOne = Array.from({ length: 21 }, () => randomUUID());

      for (const bad of [
        { emailIncludeSegments: twentyOne },
        { emailExcludeSegments: twentyOne },
        { emailIncludeSegments: [seg.id, seg.id.toUpperCase()] },
        { emailExcludeSegments: [seg.id, seg.id] },
        { emailIncludeSegments: ['not-a-uuid'] },
        { emailAudience: 'VIP' },
        { unknownKey: true },
      ]) {
        const c = await api(owner).post(`${base}/posts`, bad).expect(400);
        expect(c.body.code).toBe('validation_failed');
        const u = await api(owner)
          .patch(`${base}/posts/${post.body.id}`, { version: 1, ...bad })
          .expect(400);
        expect(u.body.code).toBe('validation_failed');
      }

      for (const badPreview of [
        { audience: 'EVERYONE', emailIncludeSegments: [] },
        { audience: null, emailIncludeSegments: [], emailExcludeSegments: [] },
        {
          audience: 'EVERYONE',
          emailIncludeSegments: twentyOne,
          emailExcludeSegments: [],
        },
        {
          audience: 'EVERYONE',
          emailIncludeSegments: [seg.id, seg.id.toUpperCase()],
          emailExcludeSegments: [],
        },
        {
          audience: 'EVERYONE',
          emailIncludeSegments: ['bad'],
          emailExcludeSegments: [],
        },
        {
          audience: 'EVERYONE',
          emailIncludeSegments: [],
          emailExcludeSegments: [],
          extra: true,
        },
      ]) {
        const res = await api(owner)
          .post(`${base}/posts/audience/preview`, badPreview)
          .expect(400);
        expect(res.body.code).toBe('validation_failed');
      }
    });

    it('rate limits POST /posts/audience/preview to 60 requests per minute per user', async () => {
      const { base } = await createPublication();
      const spy = vi.spyOn(app.get(ThrottlerStorage), 'increment');
      spy.mockResolvedValueOnce({
        totalHits: 1,
        timeToExpire: 60,
        isBlocked: false,
        timeToBlockExpire: 0,
      });
      await api(owner)
        .post(`${base}/posts/audience/preview`, {
          audience: 'EVERYONE',
          emailIncludeSegments: [],
          emailExcludeSegments: [],
        })
        .expect(200);
      expect(spy).toHaveBeenCalledWith(
        expect.any(String),
        60_000,
        60,
        expect.any(Number),
        expect.any(String),
      );

      spy.mockResolvedValueOnce({
        totalHits: 61,
        timeToExpire: 60,
        isBlocked: true,
        timeToBlockExpire: 60,
      });
      const limited = await api(owner)
        .post(`${base}/posts/audience/preview`, {
          audience: 'EVERYONE',
          emailIncludeSegments: [],
          emailExcludeSegments: [],
        })
        .expect(429);
      expect(limited.body.code).toBe('rate_limited');
    });

    it('uses separate rate-limit tracker keys per user from the same address and the same key for one user', async () => {
      const { base } = await createPublication([
        { user: member, role: 'EDITOR' },
      ]);
      const spy = vi.spyOn(app.get(ThrottlerStorage), 'increment');
      spy.mockClear();
      const body = {
        audience: 'EVERYONE',
        emailIncludeSegments: [],
        emailExcludeSegments: [],
      };

      await api(owner).post(`${base}/posts/audience/preview`, body).expect(200);
      await api(owner).post(`${base}/posts/audience/preview`, body).expect(200);
      await api(member)
        .post(`${base}/posts/audience/preview`, body)
        .expect(200);

      expect(spy).toHaveBeenCalledTimes(3);
      const [ownerKey1, ownerKey2, memberKey] = spy.mock.calls.map(
        (call) => call[0],
      );
      expect(ownerKey1).toBe(ownerKey2);
      expect(ownerKey1).not.toBe(memberKey);
    });
  });

  describe('roles and permissions', () => {
    it('enforces all four roles on audience routes and post audience fields while preserving contributor edits', async () => {
      const { id: pubId, base } = await createPublication([
        { user: admin, role: 'ADMIN' },
        { user: member, role: 'EDITOR' },
        { user: contributor, role: 'WRITER' },
      ]);
      const sub1 = await createSubscriber(pubId, { email: 'r1@roles.test' });
      const sub2 = await createSubscriber(pubId, {
        email: 'r2@roles.test',
        status: 'UNSUBSCRIBED',
      });
      const segZ = await createSegment(pubId, {
        name: 'Zebra',
        memberIds: [sub1.id, sub2.id],
      });
      const segA = await createSegment(pubId, {
        name: 'Alpha',
        memberIds: [sub1.id],
      });
      await createSegment(pubId, {
        name: 'System Preset',
        type: 'DYNAMIC',
        systemKey: 'paid',
        memberIds: [sub1.id],
      });

      // OWNER, ADMIN, MEMBER can read segments list and preview
      for (const user of [owner, admin, member]) {
        const list = await api(user)
          .get(`${base}/posts/audience/segments`)
          .expect(200);
        expect(list.headers['cache-control']).toBe('private, no-store');
        expect(list.body).toEqual([
          { id: segA.id, name: 'Alpha', members: 1 },
          { id: segZ.id, name: 'Zebra', members: 2 },
        ]);
        const preview = await api(user)
          .post(`${base}/posts/audience/preview`, {
            audience: 'EVERYONE',
            emailIncludeSegments: [segZ.id],
            emailExcludeSegments: [],
          })
          .expect(200);
        expect(preview.headers['cache-control']).toBe('private, no-store');
        expect(preview.body).toEqual({ count: 1 });
      }

      // CONTRIBUTOR is forbidden from both routes
      const cList = await api(contributor)
        .get(`${base}/posts/audience/segments`)
        .expect(403);
      expect(cList.body.code).toBe('forbidden');
      const cPrev = await api(contributor)
        .post(`${base}/posts/audience/preview`, {
          audience: 'EVERYONE',
          emailIncludeSegments: [],
          emailExcludeSegments: [],
        })
        .expect(403);
      expect(cPrev.body.code).toBe('forbidden');

      // OWNER, ADMIN, MEMBER can set audience fields on create and update
      for (const [idx, user] of [owner, admin, member].entries()) {
        const created = await api(user)
          .post(`${base}/posts`, {
            title: `Role post ${idx}`,
            emailAudience: 'FREE',
            emailIncludeSegments: [segA.id],
          })
          .expect(201);
        expect(created.body.emailAudience).toBe('FREE');
        const updated = await api(user)
          .patch(`${base}/posts/${created.body.id}`, {
            version: 1,
            emailExcludeSegments: [segZ.id],
          })
          .expect(200);
        expect(updated.body.emailExcludeSegments).toEqual([segZ.id]);
      }

      // CONTRIBUTOR cannot set any of the three fields on create (even null or [])
      const beforePosts = await db.post.count({
        where: { publicationId: pubId },
      });
      for (const payload of [
        { title: 'Blocked 1', emailAudience: 'PAID' },
        { title: 'Blocked 2', emailAudience: null },
        { title: 'Blocked 3', emailIncludeSegments: [segA.id] },
        { title: 'Blocked 4', emailIncludeSegments: [] },
        { title: 'Blocked 5', emailExcludeSegments: [segZ.id] },
        { title: 'Blocked 6', emailExcludeSegments: [] },
      ]) {
        const res = await api(contributor)
          .post(`${base}/posts`, payload)
          .expect(403);
        expect(res.body.code).toBe('forbidden');
      }
      expect(await db.post.count({ where: { publicationId: pubId } })).toBe(
        beforePosts,
      );

      // Member creates a draft with audience; contributor cannot change audience fields,
      // but contributor's normal edit succeeds and keeps the stored audience intact.
      const draft = await api(member)
        .post(`${base}/posts`, {
          title: 'Shared draft',
          emailAudience: 'PAID',
          emailIncludeSegments: [segA.id],
          emailExcludeSegments: [segZ.id],
        })
        .expect(201);

      for (const payload of [
        { version: 1, title: 'Nope', emailAudience: null },
        { version: 1, title: 'Nope', emailIncludeSegments: [] },
        { version: 1, title: 'Nope', emailExcludeSegments: [] },
      ]) {
        const res = await api(contributor)
          .patch(`${base}/posts/${draft.body.id}`, payload)
          .expect(403);
        expect(res.body.code).toBe('forbidden');
      }
      const unchanged = await api(member)
        .get(`${base}/posts/${draft.body.id}`)
        .expect(200);
      expect(unchanged.body).toMatchObject({
        version: 1,
        title: 'Shared draft',
        emailAudience: 'PAID',
        emailIncludeSegments: [segA.id],
        emailExcludeSegments: [segZ.id],
      });

      const edited = await api(contributor)
        .patch(`${base}/posts/${draft.body.id}`, {
          version: 1,
          title: 'Contributor title edit',
        })
        .expect(200);
      expect(edited.body).toMatchObject({
        version: 2,
        title: 'Contributor title edit',
        emailAudience: 'PAID',
        emailIncludeSegments: [segA.id],
        emailExcludeSegments: [segZ.id],
      });
    });
  });

  describe('publication isolation and preset refusal', () => {
    it('refuses another publication segments and system_key presets everywhere, and isolates readers', async () => {
      const pubA = await createPublication();
      const pubB = await createPublication();
      const subA = await createSubscriber(pubA.id, { email: 'a@iso.test' });
      const subB = await createSubscriber(pubB.id, { email: 'b@iso.test' });
      const segA = await createSegment(pubA.id, {
        name: 'Pub A Seg',
        memberIds: [subA.id],
      });
      const presetA = await createSegment(pubA.id, {
        name: 'Preset A',
        type: 'DYNAMIC',
        systemKey: 'engaged',
        memberIds: [subA.id],
      });
      const segB = await createSegment(pubB.id, {
        name: 'Pub B Seg',
        memberIds: [subB.id],
      });
      const draftA = await api(owner)
        .post(`${pubA.base}/posts`, { title: 'Iso draft', body: BODY })
        .expect(201);

      for (const badId of [segB.id, presetA.id, randomUUID()]) {
        // Include field error on create, update, preview
        const cInc = await api(owner)
          .post(`${pubA.base}/posts`, {
            title: 'Bad',
            emailIncludeSegments: [badId],
          })
          .expect(400);
        expect(cInc.body.code).toBe('invalid_segment');
        expect(cInc.body.fieldErrors).toEqual([
          expect.objectContaining({ path: 'emailIncludeSegments' }),
        ]);

        const uExc = await api(owner)
          .patch(`${pubA.base}/posts/${draftA.body.id}`, {
            version: 1,
            emailExcludeSegments: [badId],
          })
          .expect(400);
        expect(uExc.body.code).toBe('invalid_segment');
        expect(uExc.body.fieldErrors).toEqual([
          expect.objectContaining({ path: 'emailExcludeSegments' }),
        ]);

        const pBoth = await api(owner)
          .post(`${pubA.base}/posts/audience/preview`, {
            audience: 'EVERYONE',
            emailIncludeSegments: [badId],
            emailExcludeSegments: [badId],
          })
          .expect(400);
        expect(pBoth.body.code).toBe('invalid_segment');
        expect(
          pBoth.body.fieldErrors.map((e: { path: string }) => e.path),
        ).toEqual(['emailIncludeSegments', 'emailExcludeSegments']);
      }

      // Preview and Send in pubA never count or email pubB's subscriber
      const preview = await api(owner)
        .post(`${pubA.base}/posts/audience/preview`, {
          audience: 'EVERYONE',
          emailIncludeSegments: [segA.id],
          emailExcludeSegments: [],
        })
        .expect(200);
      expect(preview.body).toEqual({ count: 1 });

      const post = await api(owner)
        .post(`${pubA.base}/posts`, {
          title: 'Iso Subject',
          body: BODY,
          emailIncludeSegments: [segA.id],
        })
        .expect(201);
      await sendNow(pubA.base, post.body.id);
      await drainSends();
      expect(sentTo('Iso Subject')).toEqual(['a@iso.test']);
    });

    it('never emails another publication subscriber even if its id is in email_send_recipients', async () => {
      const pubA = await createPublication();
      const pubB = await createPublication();
      const subA = await createSubscriber(pubA.id, { email: 'a@wiso.test' });
      const subB = await createSubscriber(pubB.id, { email: 'b@wiso.test' });
      const segA = await createSegment(pubA.id, {
        name: 'Pub A Only',
        memberIds: [subA.id],
      });

      const post = await api(owner)
        .post(`${pubA.base}/posts`, {
          title: 'Worker Iso',
          body: BODY,
          emailIncludeSegments: [segA.id],
        })
        .expect(201);
      await sendNow(pubA.base, post.body.id);

      const send = await db.emailSend.findFirstOrThrow({
        where: { postId: post.body.id },
      });
      await interruptAfterPrepare(send.id);
      await db.emailSendRecipient.create({
        data: { sendId: send.id, subscriberId: subB.id },
      });

      await drainSends();

      expect(sentTo('Worker Iso')).toEqual(['a@wiso.test']);
      const finished = await db.emailSend.findUniqueOrThrow({
        where: { id: send.id },
      });
      expect(finished.sentCount).toBe(1);
    });
  });

  describe('preview accuracy and exact match with sent emails', () => {
    it('counts every combination accurately and emails the exact same count', async () => {
      const { id: pubId, base } = await createPublication();
      const sFree1 = await createSubscriber(pubId, {
        email: 'free1@prev.test',
        tier: 'FREE',
        status: 'ACTIVE',
      });
      await createSubscriber(pubId, {
        email: 'free2@prev.test',
        tier: 'FREE',
        status: 'ACTIVE',
      });
      const sPaid1 = await createSubscriber(pubId, {
        email: 'paid1@prev.test',
        tier: 'PAID',
        status: 'ACTIVE',
      });
      const sPaid2 = await createSubscriber(pubId, {
        email: 'paid2@prev.test',
        tier: 'PAID',
        status: 'ACTIVE',
      });
      const inactive: string[] = [];
      for (const status of [
        'UNSUBSCRIBED',
        'BOUNCED',
        'COMPLAINED',
        'SUPPRESSED',
      ] as SubscriberStatus[]) {
        const sub = await createSubscriber(pubId, {
          email: `${status.toLowerCase()}@prev.test`,
          tier: 'PAID',
          status,
        });
        inactive.push(sub.id);
      }

      // seg1: free1, paid1, all inactive
      // seg2: paid1 (overlap!), paid2
      // segExcl: paid1
      // segEmpty: empty
      const seg1 = await createSegment(pubId, {
        name: 'Seg 1',
        memberIds: [sFree1.id, sPaid1.id, ...inactive],
      });
      const seg2 = await createSegment(pubId, {
        name: 'Seg 2',
        memberIds: [sPaid1.id, sPaid2.id],
      });
      const segExcl = await createSegment(pubId, {
        name: 'Seg Excl',
        memberIds: [sPaid1.id],
      });
      const segEmpty = await createSegment(pubId, { name: 'Empty' });

      const preview = (
        audience: PostAudience,
        emailIncludeSegments: string[],
        emailExcludeSegments: string[],
      ) =>
        api(owner)
          .post(`${base}/posts/audience/preview`, {
            audience,
            emailIncludeSegments,
            emailExcludeSegments,
          })
          .expect(200);

      // Single include (excludes all 4 non-ACTIVE statuses)
      expect((await preview('EVERYONE', [seg1.id], [])).body).toEqual({
        count: 2,
      });
      // Overlapping includes counted once
      expect((await preview('EVERYONE', [seg1.id, seg2.id], [])).body).toEqual({
        count: 3,
      });
      // Same segment in both include and exclude: excluding wins
      expect((await preview('EVERYONE', [seg1.id], [seg1.id])).body).toEqual({
        count: 0,
      });
      // Empty segment = 0
      expect((await preview('EVERYONE', [segEmpty.id], [])).body).toEqual({
        count: 0,
      });

      // Verify preview count equals actually sent emails across several combinations
      const cases: {
        label: string;
        audience: PostAudience;
        inc: string[];
        exc: string[];
        expected: string[];
      }[] = [
        {
          label: 'overlap-minus-excl',
          audience: 'EVERYONE',
          inc: [seg1.id, seg2.id],
          exc: [segExcl.id],
          expected: ['free1@prev.test', 'paid2@prev.test'],
        },
        {
          label: 'exclude-only-free',
          audience: 'FREE',
          inc: [],
          exc: [seg1.id],
          expected: ['free2@prev.test'],
        },
        {
          label: 'paid-tier-include',
          audience: 'PAID',
          inc: [seg1.id, seg2.id],
          exc: [],
          expected: ['paid1@prev.test', 'paid2@prev.test'],
        },
        {
          label: 'empty-segment',
          audience: 'EVERYONE',
          inc: [segEmpty.id],
          exc: [],
          expected: [],
        },
      ];

      for (const tc of cases) {
        const prev = await preview(tc.audience, tc.inc, tc.exc);
        expect(prev.body.count, tc.label).toBe(tc.expected.length);

        const subject = `Combo ${tc.label}`;
        const post = await api(owner)
          .post(`${base}/posts`, {
            title: subject,
            emailSubject: subject,
            body: BODY,
            emailAudience: tc.audience,
            emailIncludeSegments: tc.inc,
            emailExcludeSegments: tc.exc,
          })
          .expect(201);
        if (!tc.expected.length) {
          const res = await sendRequest(owner, base, post.body.id, {
            audience: tc.audience,
          }).expect(409);
          expect(res.body.code).toBe('no_recipients');
          expect(
            await db.emailSend.count({ where: { postId: post.body.id } }),
          ).toBe(0);
          continue;
        }
        await sendNow(base, post.body.id, tc.audience);
        await drainSends();

        const delivered = sentTo(subject);
        expect(delivered, tc.label).toEqual(tc.expected);
        expect(delivered.length, tc.label).toBe(prev.body.count);

        const send = await db.emailSend.findFirstOrThrow({
          where: { postId: post.body.id },
        });
        expect(send).toMatchObject({
          status: 'SENT',
          audience: tc.audience,
          includeSegments: tc.inc,
          excludeSegments: tc.exc,
          recipientCount: tc.expected.length,
          sentCount: tc.expected.length,
        });
      }
    });
  });

  describe('Send and Publish without a segment audience', () => {
    it('handles no-segment sends as before, republishes without resending, and ignores audience when sendEmail is false', async () => {
      const { id: pubId, base } = await createPublication();
      const subFree = await createSubscriber(pubId, {
        email: 'free@rules.test',
        tier: 'FREE',
      });
      const subPaid = await createSubscriber(pubId, {
        email: 'paid@rules.test',
        tier: 'PAID',
      });
      const seg = await createSegment(pubId, {
        name: 'Only Free',
        memberIds: [subFree.id],
      });

      // Without segments, no email_send_recipients rows are created.
      const noSeg = await api(owner)
        .post(`${base}/posts`, {
          title: 'NoSeg Paid',
          body: BODY,
          emailAudience: 'PAID',
        })
        .expect(201);
      const mismatch = await sendRequest(owner, base, noSeg.body.id).expect(
        409,
      );
      expect(mismatch.body.code).toBe('audience_mismatch');
      expect(
        await db.emailSend.count({ where: { postId: noSeg.body.id } }),
      ).toBe(0);
      await sendNow(base, noSeg.body.id, 'PAID');
      const noSegSend = await db.emailSend.findFirstOrThrow({
        where: { postId: noSeg.body.id },
      });
      expect(
        await db.emailSendRecipient.count({ where: { sendId: noSegSend.id } }),
      ).toBe(0);
      // A paid subscriber joining before the worker runs is still picked up when no segments are used
      await createSubscriber(pubId, {
        email: 'late-paid@rules.test',
        tier: 'PAID',
      });
      await drainSends();
      expect(sentTo('NoSeg Paid')).toEqual([
        'late-paid@rules.test',
        'paid@rules.test',
      ]);

      // With no saved email audience, Send uses its requested audience.
      const inherited = await api(owner)
        .post(`${base}/posts`, {
          title: 'Inherited Paid',
          body: BODY,
          emailAudience: null,
        })
        .expect(201);
      await db.post.update({
        where: { id: inherited.body.id },
        data: { audience: 'FREE' },
      });
      await sendNow(base, inherited.body.id, 'PAID');
      await drainSends();
      expect(sentTo('Inherited Paid')).toEqual([
        'late-paid@rules.test',
        'paid@rules.test',
      ]);

      // Changing audience on an already-published post saves the change and republishing sends nothing
      const edited = await api(owner)
        .patch(`${base}/posts/${noSeg.body.id}`, {
          version: 1,
          emailAudience: 'FREE',
          emailIncludeSegments: [seg.id],
        })
        .expect(200);
      expect(edited.body).toMatchObject({
        emailAudience: 'FREE',
        emailIncludeSegments: [seg.id],
      });
      await api(owner)
        .post(`${base}/posts/${noSeg.body.id}/publish`, {
          version: edited.body.version,
          email: false,
        })
        .expect(200);
      expect(
        await db.emailSend.count({ where: { postId: noSeg.body.id } }),
      ).toBe(1);

      // sendEmail: false ignores the audience even if a chosen segment was deleted
      const webOnly = await api(owner)
        .post(`${base}/posts`, {
          title: 'Web only with segment',
          body: BODY,
          sendEmail: false,
          emailIncludeSegments: [seg.id],
        })
        .expect(201);
      await api(owner).delete(`${base}/segments/${seg.id}`).expect(204);
      await api(owner)
        .post(`${base}/posts/${webOnly.body.id}/publish`, { version: 1 })
        .expect(200);
      expect(
        await db.emailSend.count({ where: { postId: webOnly.body.id } }),
      ).toBe(0);
      expect(subPaid.id).toBeTruthy();
    });
  });

  describe('fixed recipient list once sending starts', () => {
    it('emails the snapshotted list even after segment membership, rules or deletion change, while skipping status changes and deletions', async () => {
      const { id: pubId, base } = await createPublication();
      const sKeep = await createSubscriber(pubId, {
        email: 'keep@fixed.test',
        tier: 'PAID',
      });
      const sRemovedFromSeg = await createSubscriber(pubId, {
        email: 'removed-from-seg@fixed.test',
        tier: 'PAID',
      });
      const sUnsub = await createSubscriber(pubId, {
        email: 'unsub@fixed.test',
        tier: 'PAID',
      });
      const sBounced = await createSubscriber(pubId, {
        email: 'bounced@fixed.test',
        tier: 'PAID',
      });
      const sDeleted = await createSubscriber(pubId, {
        email: 'deleted@fixed.test',
        tier: 'PAID',
      });
      const sExcluded = await createSubscriber(pubId, {
        email: 'excluded@fixed.test',
        tier: 'PAID',
      });

      const segInc = await createSegment(pubId, {
        name: 'Dynamic Paid',
        type: 'DYNAMIC',
        rules: PAID_RULE,
        memberIds: [
          sKeep.id,
          sRemovedFromSeg.id,
          sUnsub.id,
          sBounced.id,
          sDeleted.id,
          sExcluded.id,
        ],
      });
      const segExc = await createSegment(pubId, {
        name: 'Exclude Me',
        memberIds: [sExcluded.id],
      });

      const post = await api(owner)
        .post(`${base}/posts`, {
          title: 'Fixed Snapshot',
          body: BODY,
          emailIncludeSegments: [segInc.id],
          emailExcludeSegments: [segExc.id],
        })
        .expect(201);
      await sendNow(base, post.body.id);

      const send = await db.emailSend.findFirstOrThrow({
        where: { postId: post.body.id },
      });
      expect(send.recipientCount).toBe(5);
      expect(
        await db.emailSendRecipient.count({ where: { sendId: send.id } }),
      ).toBe(0);
      await interruptAfterPrepare(send.id);
      expect(
        await db.emailSendRecipient.count({ where: { sendId: send.id } }),
      ).toBe(5);

      // After preparing: add a member, remove another, change the rules and delete both segments.
      const sLate = await createSubscriber(pubId, {
        email: 'late@fixed.test',
        tier: 'FREE',
      });
      await db.segmentMember.delete({
        where: {
          publicationId_segmentId_subscriberId: {
            publicationId: pubId,
            segmentId: segInc.id,
            subscriberId: sRemovedFromSeg.id,
          },
        },
      });
      await db.segmentMember.create({
        data: {
          publicationId: pubId,
          segmentId: segInc.id,
          subscriberId: sLate.id,
        },
      });
      await api(owner)
        .patch(`${base}/segments/${segInc.id}`, {
          version: 1,
          rules: FREE_RULE,
        })
        .expect(200);
      await api(owner).delete(`${base}/segments/${segInc.id}`).expect(204);
      await api(owner).delete(`${base}/segments/${segExc.id}`).expect(204);

      // Meanwhile, readers unsubscribe, bounce or are deleted
      await db.subscriber.update({
        where: { id: sUnsub.id },
        data: { status: 'UNSUBSCRIBED', unsubscribedAt: new Date() },
      });
      await db.subscriber.update({
        where: { id: sBounced.id },
        data: { status: 'BOUNCED' },
      });
      await db.subscriber.delete({ where: { id: sDeleted.id } });

      await drainSends();

      expect(sentTo('Fixed Snapshot')).toEqual([
        'keep@fixed.test',
        'removed-from-seg@fixed.test',
      ]);
      // Recipient rows are cleaned up after SENT
      expect(
        await db.emailSendRecipient.count({ where: { sendId: send.id } }),
      ).toBe(0);
    });

    it('never emails someone twice if they are deleted and added again during the send', async () => {
      const { id: pubId, base } = await createPublication();
      const s1 = await createSubscriber(pubId, {
        email: 'rejoin@midsend.test',
      });
      const s2 = await createSubscriber(pubId, { email: 'other@midsend.test' });
      const seg = await createSegment(pubId, {
        name: 'Mid Send',
        memberIds: [s1.id, s2.id],
      });

      const post = await api(owner)
        .post(`${base}/posts`, {
          title: 'MidSend Once',
          body: BODY,
          emailIncludeSegments: [seg.id],
        })
        .expect(201);
      await sendNow(base, post.body.id);

      const originalSend = subscriberMailer.send.bind(subscriberMailer);
      let recreated = false;
      vi.spyOn(subscriberMailer, 'send').mockImplementation(
        async (mail, recipient) => {
          const messageId = await originalSend(mail, recipient);
          if (!recreated && recipient.email === 'rejoin@midsend.test') {
            recreated = true;
            await db.subscriber.delete({ where: { id: recipient.id } });
            await createSubscriber(pubId, { email: 'rejoin@midsend.test' });
          }
          return messageId;
        },
      );

      await drainSends();

      expect(recreated).toBe(true);
      expect(sentTo('MidSend Once')).toEqual([
        'other@midsend.test',
        'rejoin@midsend.test',
      ]);
    });

    it('emails segments only the opening of a paid post, except to paying readers', async () => {
      const { id: pubId, base } = await createPublication();
      const payer = await createSubscriber(pubId, { email: 'payer@paid-seg.test', tier: 'PAID' });
      const free = await createSubscriber(pubId, { email: 'free@paid-seg.test', tier: 'FREE' });
      const seg = await createSegment(pubId, { memberIds: [payer.id, free.id] });
      const post = await api(owner)
        .post(`${base}/posts`, { title: 'Paid Segment Send', body: BODY, emailIncludeSegments: [seg.id] })
        .expect(201);
      const { body: queued } = await sendRequest(owner, base, post.body.id).expect(200);
      const { postVersionId } = await db.emailSend.findUniqueOrThrow({ where: { id: queued.id } });
      await db.postVersion.update({ where: { id: postVersionId! }, data: { audience: 'PAID' } });
      await due(queued.id);
      await drainSends();
      expect(sentTo('Paid Segment Send')).toEqual(['free@paid-seg.test', 'payer@paid-seg.test']);
      const got = (to: string) => mailbox.filter({ to })[0].html;
      expect(got('payer@paid-seg.test')).not.toContain('OPENING ONLY');
      expect(got('free@paid-seg.test')).toContain('OPENING ONLY');
    });

    it('uses the queued segment IDs and their latest membership when a scheduled send starts', async () => {
      const { id: pubId, base } = await createPublication();
      const sKeep = await createSubscriber(pubId, {
        email: 'keep@live-seg.test',
        tier: 'PAID',
      });
      const sRemoved = await createSubscriber(pubId, {
        email: 'removed@live-seg.test',
        tier: 'PAID',
      });
      const sLate = await createSubscriber(pubId, {
        email: 'late@live-seg.test',
        tier: 'FREE',
      });
      const seg = await createSegment(pubId, {
        name: 'Living Segment',
        type: 'DYNAMIC',
        rules: PAID_RULE,
        memberIds: [sKeep.id, sRemoved.id],
      });

      const post = await api(owner)
        .post(`${base}/posts`, {
          title: 'Living Segment Send',
          body: BODY,
          emailIncludeSegments: [seg.id],
        })
        .expect(201);
      const { body: queued } = await sendRequest(owner, base, post.body.id, {
        scheduledAt: new Date(Date.now() + 86_400_000).toISOString(),
        timeZone: 'UTC',
      }).expect(200);
      expect(queued).toMatchObject({
        state: 'scheduled',
        recipientCount: 2,
        includeSegments: [seg.id],
      });
      expect(
        await db.emailSendRecipient.count({ where: { sendId: queued.id } }),
      ).toBe(0);
      const replacement = await createSegment(pubId, {
        memberIds: [sRemoved.id],
      });
      await api(owner)
        .patch(`${base}/posts/${post.body.id}`, {
          version: 1,
          emailIncludeSegments: [replacement.id],
        })
        .expect(200);

      // Mutate membership and rules without deleting the segment
      await db.segmentMember.delete({
        where: {
          publicationId_segmentId_subscriberId: {
            publicationId: pubId,
            segmentId: seg.id,
            subscriberId: sRemoved.id,
          },
        },
      });
      await db.segmentMember.create({
        data: {
          publicationId: pubId,
          segmentId: seg.id,
          subscriberId: sLate.id,
        },
      });
      await api(owner)
        .patch(`${base}/segments/${seg.id}`, {
          version: 1,
          rules: FREE_RULE,
        })
        .expect(200);

      // Segment still exists and now contains only sLate
      const overview = await api(owner)
        .get(`${base}/segments/${seg.id}`)
        .expect(200);
      expect(overview.body.segment._count.members).toBe(1);

      await due(queued.id);
      await drainSends();
      expect(sentTo('Living Segment Send')).toEqual(['late@live-seg.test']);
      expect(
        await db.emailSend.findUniqueOrThrow({ where: { id: queued.id } }),
      ).toMatchObject({
        status: 'SENT',
        recipientCount: 1,
        includeSegments: [seg.id],
      });
    });

    it('delivers across several batches with unsubscribed, deleted and already-delivered readers around batch boundaries', async () => {
      const { id: pubId, base } = await createPublication();
      const batchSize = 50;
      const edgeCounts = [batchSize, batchSize * 2];
      const deliveredAtCounts = [0, 25, 75, 110];
      const deliverableCount = 110;
      const totalSubs =
        deliverableCount + deliveredAtCounts.length + edgeCounts.length * 4;
      const subs = Array.from({ length: totalSubs }, (_, idx) => ({
        id: randomUUID(),
        publicationId: pubId,
        email: `batch-${String(idx).padStart(3, '0')}@multi.test`,
      }));
      await db.subscriber.createMany({ data: subs });
      const seg = await createSegment(pubId, {
        name: 'Multi Batch',
        memberIds: subs.map((s) => s.id),
      });

      const post = await api(owner)
        .post(`${base}/posts`, {
          title: 'Multi Batch Subject',
          body: BODY,
          emailIncludeSegments: [seg.id],
        })
        .expect(201);
      await sendNow(base, post.body.id);

      const send = await db.emailSend.findFirstOrThrow({
        where: { postId: post.body.id },
      });
      await interruptAfterPrepare(send.id);
      // Match PostgreSQL uuid ordering and place an unsubscribed and a deleted
      // reader directly before and directly after the 50th and 100th reader
      // who still has to be emailed.
      const ordered = [...subs].sort((a, b) =>
        a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
      );
      const unsubIds: string[] = [];
      const deleteIds: string[] = [];
      const deliveredIds: string[] = [];
      const toEmail: string[] = [];
      const insertDeliveredAt = new Set(deliveredAtCounts);
      const edges = new Set(edgeCounts);

      let i = 0;
      while (i < ordered.length) {
        if (insertDeliveredAt.delete(toEmail.length)) {
          deliveredIds.push(ordered[i++].id);
          continue;
        }
        if (edges.delete(toEmail.length + 1)) {
          unsubIds.push(ordered[i++].id);
          deleteIds.push(ordered[i++].id);
          toEmail.push(ordered[i++].email);
          unsubIds.push(ordered[i++].id);
          deleteIds.push(ordered[i++].id);
          continue;
        }
        toEmail.push(ordered[i++].email);
      }
      expect(edges.size).toBe(0);
      expect(insertDeliveredAt.size).toBe(0);
      expect(toEmail).toHaveLength(deliverableCount);

      await db.subscriber.updateMany({
        where: { id: { in: unsubIds } },
        data: { status: 'UNSUBSCRIBED', unsubscribedAt: new Date() },
      });
      await db.subscriber.deleteMany({
        where: { id: { in: deleteIds } },
      });
      await db.emailDelivery.createMany({
        data: deliveredIds.map((subscriberId) => ({
          sendId: send.id,
          subscriberId,
          messageId: `pre-${subscriberId}`,
          sentAt: new Date(),
        })),
      });

      const expected = [...toEmail].sort((a, b) => a.localeCompare(b));

      await drainSends();

      const actual = mailbox
        .filter({ subject: 'Multi Batch Subject' })
        .map((m) => m.to[0].address)
        .sort((a, b) => a.localeCompare(b));
      expect(actual).toEqual(expected);
      expect(
        await db.emailSendRecipient.count({ where: { sendId: send.id } }),
      ).toBe(0);
    });
  });

  describe('deleted segment before Send and concurrent delete race', () => {
    it('blocks Send with 400 cannot_publish when an included or excluded segment was deleted', async () => {
      const { id: pubId, base } = await createPublication();
      const sub = await createSubscriber(pubId, { email: 'sub@del.test' });
      const segInc = await createSegment(pubId, {
        name: 'Gone Inc',
        memberIds: [sub.id],
      });
      const segExc = await createSegment(pubId, {
        name: 'Gone Exc',
        memberIds: [sub.id],
      });

      // Deleted included segment
      const postInc = await api(owner)
        .post(`${base}/posts`, {
          title: 'Missing inc',
          body: BODY,
          emailIncludeSegments: [segInc.id],
        })
        .expect(201);
      await api(owner).delete(`${base}/segments/${segInc.id}`).expect(204);

      const resInc = await sendRequest(owner, base, postInc.body.id).expect(
        400,
      );
      expect(resInc.body.code).toBe('cannot_publish');
      expect(resInc.body.fieldErrors).toEqual([
        expect.objectContaining({ path: 'emailIncludeSegments' }),
      ]);
      const draftInc = await db.post.findUniqueOrThrow({
        where: { id: postInc.body.id },
      });
      expect(draftInc.status).toBe('DRAFT');
      expect(draftInc.publishedAt).toBeNull();
      expect(
        await db.emailSend.count({ where: { postId: postInc.body.id } }),
      ).toBe(0);

      // Deleted excluded segment
      const postExc = await api(owner)
        .post(`${base}/posts`, {
          title: 'Missing exc',
          body: BODY,
          emailExcludeSegments: [segExc.id],
        })
        .expect(201);
      await api(owner).delete(`${base}/segments/${segExc.id}`).expect(204);

      const resExc = await sendRequest(owner, base, postExc.body.id).expect(
        400,
      );
      expect(resExc.body.code).toBe('cannot_publish');
      expect(resExc.body.fieldErrors).toEqual([
        expect.objectContaining({ path: 'emailExcludeSegments' }),
      ]);
      const draftExc = await db.post.findUniqueOrThrow({
        where: { id: postExc.body.id },
      });
      expect(draftExc.status).toBe('DRAFT');
      expect(
        await db.emailSend.count({ where: { postId: postExc.body.id } }),
      ).toBe(0);
    });

    it('blocks Send when a concurrent segment delete wins the row lock', async () => {
      const { id: pubId, base } = await createPublication();
      const sub = await createSubscriber(pubId, { email: 'race@del.test' });
      const seg = await createSegment(pubId, {
        name: 'Racing Seg',
        memberIds: [sub.id],
      });
      const post = await api(owner)
        .post(`${base}/posts`, {
          title: 'Racing publish',
          body: BODY,
          emailIncludeSegments: [seg.id],
        })
        .expect(201);

      let pending: Promise<request.Response> | undefined;
      try {
        await db.$transaction(async (tx) => {
          const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`
            SELECT pg_backend_pid() AS pid FROM segments
            WHERE publication_id = ${pubId}::uuid AND id = ${seg.id}::uuid
            FOR UPDATE
          `;
          pending = sendRequest(owner, base, post.body.id).then((res) => res);
          await vi.waitFor(
            async () => {
              const [{ blocked }] = await db.$queryRaw<{ blocked: number }[]>`
                SELECT count(*)::int AS blocked FROM pg_stat_activity
                WHERE ${pid}::int = ANY(pg_blocking_pids(pid))
              `;
              expect(blocked).toBe(1);
            },
            { timeout: 2500, interval: 20 },
          );
          await tx.segment.delete({
            where: { publicationId: pubId, id: seg.id },
          });
        });

        const res = await pending!;
        expect(res.status).toBe(400);
        expect(res.body.code).toBe('cannot_publish');
        expect(res.body.fieldErrors).toEqual([
          expect.objectContaining({ path: 'emailIncludeSegments' }),
        ]);
        const row = await db.post.findUniqueOrThrow({
          where: { id: post.body.id },
        });
        expect(row.status).toBe('DRAFT');
        expect(
          await db.emailSend.count({ where: { postId: post.body.id } }),
        ).toBe(0);
      } finally {
        await pending?.catch(() => {});
      }
    });

    it('does not block Send while another transaction holds the segment through SegmentMembershipService.lock', async () => {
      const { id: pubId, base } = await createPublication();
      const sub = await createSubscriber(pubId, { email: 'nolock@pub.test' });
      const seg = await createSegment(pubId, {
        name: 'Calculating Seg',
        memberIds: [sub.id],
      });
      const post = await api(owner)
        .post(`${base}/posts`, {
          title: 'Non-blocking publish',
          body: BODY,
          emailIncludeSegments: [seg.id],
        })
        .expect(201);

      let publishPromise: Promise<request.Response> | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const outcome = await db.$transaction(async (tx) => {
          const locked = await membership.lock(tx, pubId, seg.id);
          expect(locked?.id).toBe(seg.id);
          publishPromise = sendRequest(owner, base, post.body.id).then(
            (res) => res,
          );
          return Promise.race([
            publishPromise.then((res) => ({ kind: 'done' as const, res })),
            new Promise<{ kind: 'blocked' }>((resolve) => {
              timer = setTimeout(() => resolve({ kind: 'blocked' }), 1500);
            }),
          ]);
        });
        if (outcome.kind === 'blocked') {
          throw new Error(
            'Send blocked while SegmentMembershipService.lock held the segment',
          );
        }
        expect(outcome.res.status).toBe(200);
        expect(outcome.res.body.status).toBe('QUEUED');
        await due(outcome.res.body.id);
        await drainSends();
      } finally {
        if (timer) clearTimeout(timer);
        await publishPromise?.catch(() => {});
      }
    });

    it('returns 503 publish_busy on contention and expired transaction without publishing or queueing a send', async () => {
      const { id: pubId, base } = await createPublication();
      const sub = await createSubscriber(pubId, { email: 'busy@pub.test' });
      const seg = await createSegment(pubId, {
        name: 'Busy Seg',
        memberIds: [sub.id],
      });
      const post = await api(owner)
        .post(`${base}/posts`, {
          title: 'Busy publish',
          body: BODY,
          emailIncludeSegments: [seg.id],
        })
        .expect(201);

      // Lock timeout (55P03) inside the transaction rolls back post update and returns 503 publish_busy
      vi.spyOn(newsletters, 'queue').mockRejectedValueOnce(
        Object.assign(new Error('canceling statement due to lock timeout'), {
          code: 'P2010',
          meta: { code: '55P03' },
        }),
      );
      const contendedRes = await sendRequest(owner, base, post.body.id).expect(
        503,
      );
      expect(contendedRes.body).toMatchObject({
        code: 'publish_busy',
        message:
          'Something else is changing this publication. Try again shortly.',
      });
      expect(
        (await db.post.findUniqueOrThrow({ where: { id: post.body.id } }))
          .status,
      ).toBe('DRAFT');
      expect(
        await db.emailSend.count({ where: { postId: post.body.id } }),
      ).toBe(0);

      // Expired transaction (P2028) returns 503 publish_busy and leaves post a draft
      vi.spyOn(db, '$transaction').mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError(
          'Transaction already closed: A query cannot be executed on an expired transaction.',
          { code: 'P2028', clientVersion: '7.0.0' },
        ),
      );
      const expiredRes = await api(owner)
        .post(`${base}/posts/${post.body.id}/publish`, {
          version: 1,
          email: false,
        })
        .expect(503);
      expect(expiredRes.body).toMatchObject({
        code: 'publish_busy',
        message:
          'Something else is changing this publication. Try again shortly.',
      });
      expect(
        (await db.post.findUniqueOrThrow({ where: { id: post.body.id } }))
          .status,
      ).toBe('DRAFT');
      expect(
        await db.emailSend.count({ where: { postId: post.body.id } }),
      ).toBe(0);
    });

    it.each(['publish', 'send'])(
      'rejects with 403 when a Member is demoted while %s waits on the publication lock',
      async (action) => {
        const { id: pubId, base } = await createPublication([
          { user: member, role: 'EDITOR' },
        ]);
        const sub = await createSubscriber(pubId, { email: 'demote@pub.test' });
        const seg = await createSegment(pubId, {
          name: 'Demote Seg',
          memberIds: [sub.id],
        });
        const post = await api(owner)
          .post(`${base}/posts`, {
            title: 'Demoted mid-wait',
            body: BODY,
            emailIncludeSegments: [seg.id],
          })
          .expect(201);

        let pending: Promise<request.Response> | undefined;
        try {
          await db.$transaction(async (tx) => {
            const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`
            SELECT pg_backend_pid() AS pid FROM publications
            WHERE id = ${pubId}::uuid
            FOR NO KEY UPDATE
          `;
            pending = (
              action === 'send'
                ? sendRequest(member, base, post.body.id)
                : api(member).post(`${base}/posts/${post.body.id}/publish`, {
                    version: 1,
                    email: false,
                  })
            ).then((res) => res);
            await vi.waitFor(
              async () => {
                const [{ blocked }] = await db.$queryRaw<{ blocked: number }[]>`
                SELECT count(*)::int AS blocked FROM pg_stat_activity
                WHERE ${pid}::int = ANY(pg_blocking_pids(pid))
              `;
                expect(blocked).toBe(1);
              },
              { timeout: 2500, interval: 20 },
            );
            await tx.publicationMember.update({
              where: {
                publicationId_userId: {
                  publicationId: pubId,
                  userId: member.id,
                },
              },
              data: { role: 'WRITER' },
            });
          });

          const res = await pending!;
          expect(res.status).toBe(403);
          expect(res.body.code).toBe('forbidden');
          const row = await db.post.findUniqueOrThrow({
            where: { id: post.body.id },
          });
          expect(row.status).toBe('DRAFT');
          expect(row.publishedAt).toBeNull();
          expect(
            await db.emailSend.count({ where: { postId: post.body.id } }),
          ).toBe(0);
        } finally {
          await pending?.catch(() => {});
        }
      },
    );
  });

  describe('scheduled segment sends', () => {
    const later = (days: number) =>
      new Date(Date.now() + days * 86_400_000).toISOString();

    async function target() {
      const { id, base } = await createPublication();
      const reader = await createSubscriber(id, {
        email: 'reader@scheduled.test',
      });
      const segment = await createSegment(id, { memberIds: [reader.id] });
      const { body: post } = await api(owner)
        .post(`${base}/posts`, {
          title: 'Scheduled audience',
          body: BODY,
          emailIncludeSegments: [segment.id],
        })
        .expect(201);
      return { id, base, reader, segment, postId: post.id as string };
    }

    it('keeps waiting sends away from the original Send worker and supports reschedule and cancel', async () => {
      const { base, segment, postId } = await target();
      const { body: send } = await sendRequest(owner, base, postId, {
        scheduledAt: later(1),
        timeZone: 'UTC',
      }).expect(200);
      const url = `${base}/email-sends/${send.id}`;
      const newTime = later(2);
      const { body: rescheduled } = await api(owner)
        .post(`${url}/reschedule`, {
          scheduledAt: newTime,
          timeZone: 'Asia/Karachi',
        })
        .expect(200);
      expect(rescheduled).toMatchObject({
        state: 'scheduled',
        scheduledAt: newTime,
        timeZone: 'Asia/Karachi',
        includeSegments: [segment.id],
        excludeSegments: [],
      });

      await due(send.id);
      expect(await legacyClaim()).toEqual([]);

      const { body: cancelled } = await api(owner)
        .post(`${url}/cancel`)
        .expect(200);
      expect(cancelled).toMatchObject({ state: 'cancelled' });
      expect(
        await db.post.findUniqueOrThrow({ where: { id: postId } }),
      ).toMatchObject({
        status: 'DRAFT',
        publishedAt: null,
        scheduledAt: null,
      });
      expect(
        await db.emailSendRecipient.count({ where: { sendId: send.id } }),
      ).toBe(0);
      expect(
        (await api(owner).get(`${base}/segments/${segment.id}`).expect(200))
          .body.segment.lastEmailedAt,
      ).toBeNull();
    });

    it('lets the old worker claim an ordinary send alongside segment sends in every state', async () => {
      const {
        id: publicationId,
        base,
        reader,
        segment,
        postId,
      } = await target();
      const { body: waiting } = await sendRequest(owner, base, postId).expect(
        200,
      );
      await due(waiting.id);
      for (const invalid of [
        null,
        new Date(),
        new Date('9999-01-01T00:00:00Z'),
      ]) {
        await expect(
          db.emailSend.update({
            where: { id: waiting.id },
            data: { lockedUntil: invalid },
          }),
        ).rejects.toThrow(/protected lease/);
      }

      const segments = {
        publicationId,
        includeSegments: [segment.id],
        audience: 'EVERYONE' as const,
      };
      const future = new Date(Date.now() + SEGMENT_LEASE_OFFSET_MS + 60_000);
      const expired = new Date(Date.now() + SEGMENT_LEASE_OFFSET_MS - 60_000);
      const fixtures = [
        { subject: 'Active lease', status: 'SENDING', lockedUntil: future },
        { subject: 'Expired lease', status: 'SENDING', lockedUntil: expired },
        { subject: 'Requeued', status: 'QUEUED', lockedUntil: expired },
        { subject: 'Failed', status: 'FAILED' },
        { subject: 'Canceled', status: 'CANCELED' },
        { subject: 'Sent', status: 'SENT' },
      ] as const;
      const sends = [];
      for (const fixture of fixtures) {
        const send = await db.emailSend.create({
          data: {
            ...segments,
            ...fixture,
            html: '<p>Ready</p>',
            fromAddress: '"News" <news@example.test>',
          },
        });
        sends.push(send);
      }
      await db.emailSendRecipient.createMany({
        data: sends
          .slice(0, 3)
          .map(({ id }) => ({ sendId: id, subscriberId: reader.id })),
      });

      const { body: ordinaryPost } = await api(owner)
        .post(`${base}/posts`, { title: 'Ordinary audience', body: BODY })
        .expect(201);
      const { body: ordinary } = await sendRequest(
        owner,
        base,
        ordinaryPost.id,
      ).expect(200);
      await due(ordinary.id);
      expect(await legacyClaim()).toEqual([{ id: ordinary.id }]);
      expect(await legacyClaim()).toEqual([]);

      await drainSends();
      expect(sentTo('Scheduled audience')).toEqual([reader.email]);
      expect(sentTo('Expired lease')).toEqual([reader.email]);
      expect(sentTo('Requeued')).toEqual([reader.email]);
      expect(sentTo('Active lease')).toEqual([]);
      expect(
        (await db.emailSend.findUniqueOrThrow({ where: { id: sends[0].id } }))
          .lockedUntil,
      ).toEqual(future);
      await expireSegmentLease(sends[0].id);
      expect(await legacyClaim()).toEqual([]);
      await drainSends();
      expect(sentTo('Active lease')).toEqual([reader.email]);
      await db.emailSend.update({
        where: { id: ordinary.id },
        data: { lockedUntil: new Date(0) },
      });
      await drainSends();
      expect(sentTo('Ordinary audience')).toEqual([reader.email]);
    });

    it('refuses the original Send window insert for a targeted post and its delivery insert for an outsider', async () => {
      const { id: publicationId, base, reader, postId } = await target();
      const outsider = await createSubscriber(publicationId, {
        email: 'outsider@guard.test',
      });

      for (const audienceOnly of [false, true]) {
        const id = audienceOnly
          ? ((
              await api(owner)
                .post(`${base}/posts`, {
                  title: 'Saved tier',
                  body: BODY,
                  emailAudience: 'PAID',
                })
                .expect(201)
            ).body.id as string)
          : postId;

        // The original Send window insert omits segment columns.
        await expect(
          db.emailSend.create({
            data: {
              publicationId,
              postId: id,
              postVersionId: randomUUID(),
              templateId: null,
              subject: 'Old Send',
              previewText: null,
              audience: 'EVERYONE',
              recipientCount: 2,
              status: 'QUEUED',
              scheduledAt: new Date(),
              lockedUntil: new Date('9999-01-01T00:00:00Z'),
              createdById: owner.id,
              sentById: owner.id,
              plan: { create: { timeZone: 'UTC' } },
            },
          }),
        ).rejects.toThrow(/audience saved on its post/);
        expect(await db.emailSend.count({ where: { postId: id } })).toBe(0);
      }

      const { body: send } = await sendRequest(owner, base, postId).expect(200);
      await due(send.id);
      await interruptAfterPrepare(send.id);
      await expect(db.$executeRaw`
        INSERT INTO email_deliveries (send_id, subscriber_id)
        SELECT ${send.id}::uuid, id FROM subscribers
        WHERE id = ${outsider.id}::uuid AND status = 'ACTIVE'
        ON CONFLICT DO NOTHING`).rejects.toThrow(/outside this email send/);
      expect(await db.emailDelivery.count({ where: { sendId: send.id } })).toBe(
        0,
      );
      expect(sentTo('Scheduled audience')).toEqual([]);
      await drainSends();
      expect(sentTo('Scheduled audience')).toEqual([reader.email]);
    });

    it('lets an already-delivered reader reach ON CONFLICT after the recipient list is cleaned', async () => {
      const { base, postId, reader } = await target();
      const { body: send } = await sendRequest(owner, base, postId).expect(200);
      await due(send.id);
      await drainSends();
      expect(
        await db.emailSendRecipient.count({ where: { sendId: send.id } }),
      ).toBe(0);
      expect(
        await db.$executeRaw`
        INSERT INTO email_deliveries (send_id, subscriber_id)
        SELECT ${send.id}::uuid, id FROM subscribers
        WHERE id = ${reader.id}::uuid AND status = 'ACTIVE'
        ON CONFLICT DO NOTHING`,
      ).toBe(0);
      expect(sentTo('Scheduled audience')).toEqual([reader.email]);
    });

    it('renews a segment lease with the offset once the renewal interval elapses', async () => {
      const { id: publicationId, base, postId, segment } = await target();
      const second = await createSubscriber(publicationId, {
        email: 'second@scheduled.test',
      });
      await db.segmentMember.create({
        data: { publicationId, segmentId: segment.id, subscriberId: second.id },
      });
      const { body: send } = await sendRequest(owner, base, postId).expect(200);
      await due(send.id);

      const start = Date.now();
      let time = start;
      const clock = vi.spyOn(Date, 'now').mockImplementation(() => time);
      const leases: number[] = [];
      vi.spyOn(app.get(SendPacer), 'turn').mockImplementation(async () => {
        const current = await db.emailSend.findUniqueOrThrow({
          where: { id: send.id },
        });
        leases.push(current.lockedUntil!.getTime());
        time = start + 31_000;
      });

      try {
        expect(await newsletters.work()).toBe(true);
        expect(leases).toEqual([
          start + 120_000 + SEGMENT_LEASE_OFFSET_MS,
          start + 151_000 + SEGMENT_LEASE_OFFSET_MS,
        ]);
        expect(sentTo('Scheduled audience')).toEqual([
          'reader@scheduled.test',
          second.email,
        ]);
      } finally {
        clock.mockRestore();
      }
    });

    it('refuses an old retry after preparation failed and lets the new retry start immediately', async () => {
      const { id, base, reader, postId } = await target();
      const { body: send } = await sendRequest(owner, base, postId).expect(200);
      await due(send.id);
      vi.spyOn(app.get(NewsletterRenderer), 'render').mockRejectedValueOnce(
        new RenderError('Renderer is down'),
      );
      expect(await newsletters.work()).toBe(true);
      await expectLegacyRetryRefused(id, send.id);
      expect(await db.emailDelivery.count({ where: { sendId: send.id } })).toBe(
        0,
      );
      expect(
        await db.emailSendRecipient.count({ where: { sendId: send.id } }),
      ).toBe(0);

      const { body: retry } = await api(owner)
        .post(`${base}/email-sends/${send.id}/retry`)
        .expect(200);
      expect(retry).toMatchObject({
        status: 'QUEUED',
        state: 'sending',
        undoMs: 0,
      });
      await api(owner)
        .post(`${base}/email-sends/${send.id}/cancel`)
        .expect(409);
      await api(owner)
        .post(`${base}/email-sends/${send.id}/reschedule`, {
          scheduledAt: later(1),
          timeZone: 'UTC',
        })
        .expect(409);
      expect(await legacyClaim()).toEqual([]);
      await drainSends();
      expect(sentTo('Scheduled audience')).toEqual([reader.email]);
    });

    it('releases the post when a segment disappears before the scheduled time', async () => {
      const { base, segment, reader, postId } = await target();
      const { body: send } = await sendRequest(owner, base, postId, {
        scheduledAt: later(1),
        timeZone: 'UTC',
      }).expect(200);
      await api(owner).delete(`${base}/segments/${segment.id}`).expect(204);
      await due(send.id);
      await drainSends();

      const { body: failed } = await api(owner)
        .get(`${base}/email-sends/${send.id}`)
        .expect(200);
      expect(failed).toMatchObject({
        status: 'FAILED',
        canStartOver: true,
        fromAddress: null,
        sentCount: 0,
        lastError: expect.stringContaining('chosen segment was deleted'),
      });
      expect(
        await db.emailSendRecipient.count({ where: { sendId: send.id } }),
      ).toBe(0);
      expect(
        await db.post.findUniqueOrThrow({ where: { id: postId } }),
      ).toMatchObject({
        status: 'DRAFT',
        publishedAt: null,
        publishedVersionId: null,
        scheduledAt: null,
      });
      expect(sentTo('Scheduled audience')).toEqual([]);

      const changed = await api(owner)
        .patch(`${base}/posts/${postId}`, {
          version: 1,
          emailIncludeSegments: [],
        })
        .expect(200);
      const { body: replacement } = await api(owner)
        .post(`${base}/posts/${postId}/send`, {
          version: changed.body.version,
          audience: 'EVERYONE',
        })
        .expect(200);
      await due(replacement.id);
      await drainSends();
      expect(sentTo('Scheduled audience')).toEqual([reader.email]);
    });

    it('publishes with zero recipients when a segment empties after queueing', async () => {
      const { id, base, segment, postId } = await target();
      const { body: send } = await sendRequest(owner, base, postId, {
        scheduledAt: later(1),
        timeZone: 'UTC',
      }).expect(200);
      expect(
        (await api(owner).get(`${base}/segments/${segment.id}`).expect(200))
          .body.segment.lastEmailedAt,
      ).toBeNull();
      await db.segmentMember.deleteMany({
        where: { publicationId: id, segmentId: segment.id },
      });
      await due(send.id);
      await drainSends();

      expect(
        await db.post.findUniqueOrThrow({ where: { id: postId } }),
      ).toMatchObject({ status: 'PUBLISHED' });
      expect(
        await db.emailSend.findUniqueOrThrow({ where: { id: send.id } }),
      ).toMatchObject({
        status: 'SENT',
        recipientCount: 0,
        sentCount: 0,
      });
      expect(sentTo('Scheduled audience')).toEqual([]);
    });

    it('rolls the recipient list and publication back together if preparation is interrupted', async () => {
      const { base, reader, postId } = await target();
      const { body: send } = await sendRequest(owner, base, postId).expect(200);
      await due(send.id);

      const transaction = db.$transaction.bind(db);
      let reachedCommit = false;
      vi.spyOn(db, '$transaction').mockImplementationOnce((async (
        prepare: (tx: Prisma.TransactionClient) => Promise<unknown>,
      ) =>
        transaction(async (tx) => {
          await prepare(tx);
          const rows = await tx.emailSendRecipient.findMany({
            where: { sendId: send.id },
          });
          const post = await tx.post.findUniqueOrThrow({
            where: { id: postId },
          });
          reachedCommit = rows.length === 1 && post.status === 'PUBLISHED';
          throw new Error('Worker interrupted before commit');
        })) as unknown as typeof transaction);
      expect(await newsletters.work()).toBe(false);
      expect(reachedCommit).toBe(true);
      expect(
        await db.emailSendRecipient.count({ where: { sendId: send.id } }),
      ).toBe(0);
      expect(
        await db.post.findUniqueOrThrow({ where: { id: postId } }),
      ).toMatchObject({
        status: 'SCHEDULED',
        publishedAt: null,
        publishedVersionId: null,
      });
      expect(
        await db.emailSend.findUniqueOrThrow({ where: { id: send.id } }),
      ).toMatchObject({
        html: null,
        fromAddress: null,
        status: 'SENDING',
      });
      expect(sentTo('Scheduled audience')).toEqual([]);

      expect(await legacyClaim()).toEqual([]);
      await expireSegmentLease(send.id);
      expect(await legacyClaim()).toEqual([]);
      await drainSends();
      expect(sentTo('Scheduled audience')).toEqual([reader.email]);
      expect(
        await db.emailSend.findUniqueOrThrow({ where: { id: send.id } }),
      ).toMatchObject({
        status: 'SENT',
        recipientCount: 1,
      });
    });
  });

  describe('failed send retry after segment deletion and recipient row cleanup', () => {
    it('keeps recipient rows on FAILED, retries remaining readers after segment deletion, and cleans up on SENT', async () => {
      const { id: pubId, base } = await createPublication();
      const subs = [];
      for (let i = 0; i < 23; i++) {
        subs.push(
          await createSubscriber(pubId, {
            email: `retry-${String(i).padStart(2, '0')}@fail.test`,
          }),
        );
      }
      // Also create an outsider who must never receive the email
      await createSubscriber(pubId, { email: 'outsider@fail.test' });

      const seg = await createSegment(pubId, {
        name: 'Retry Seg',
        memberIds: subs.map((s) => s.id),
      });
      const post = await api(owner)
        .post(`${base}/posts`, {
          title: 'Retry Subject',
          body: BODY,
          emailIncludeSegments: [seg.id],
        })
        .expect(201);
      await sendNow(base, post.body.id);

      const send = await db.emailSend.findFirstOrThrow({
        where: { postId: post.body.id },
      });

      // Deliver first 2 readers, then fail 20 in a row to trigger FAILURE_STREAK -> FAILED
      const originalSend = subscriberMailer.send.bind(subscriberMailer);
      let calls = 0;
      const mailerSpy = vi
        .spyOn(subscriberMailer, 'send')
        .mockImplementation((mail, recipient) => {
          calls++;
          if (calls <= 2) return originalSend(mail, recipient);
          return Promise.reject(new Error('SES down'));
        });

      await drainSends();

      const failedSend = await db.emailSend.findUniqueOrThrow({
        where: { id: send.id },
      });
      expect(failedSend.status).toBe('FAILED');
      expect(failedSend.sentCount).toBe(2);
      expect(failedSend.failedCount).toBe(20);
      // Recipient rows are kept while FAILED
      expect(
        await db.emailSendRecipient.count({ where: { sendId: send.id } }),
      ).toBe(23);

      const firstBatchEmails = sentTo('Retry Subject');
      expect(firstBatchEmails).toHaveLength(2);

      await expectLegacyRetryRefused(pubId, send.id);

      // Delete the segment, then retry
      await api(owner).delete(`${base}/segments/${seg.id}`).expect(204);
      mailerSpy.mockRestore();
      mailbox.clear();

      await api(owner).post(`${base}/email-sends/${send.id}/retry`).expect(200);
      expect(await legacyClaim()).toEqual([]);
      await drainSends();

      const retriedEmails = sentTo('Retry Subject');
      expect(retriedEmails).toHaveLength(21);
      // None of the first 2 readers received it a second time, and outsider never did
      for (const already of firstBatchEmails) {
        expect(retriedEmails).not.toContain(already);
      }
      expect(retriedEmails).not.toContain('outsider@fail.test');
      expect(
        [...firstBatchEmails, ...retriedEmails].sort((a, b) =>
          a.localeCompare(b),
        ),
      ).toEqual(subs.map((s) => s.email).sort((a, b) => a.localeCompare(b)));

      const finished = await db.emailSend.findUniqueOrThrow({
        where: { id: send.id },
      });
      expect(finished.status).toBe('SENT');
      expect(finished.sentCount).toBe(23);
      // Recipient rows are removed after SENT
      expect(
        await db.emailSendRecipient.count({ where: { sendId: send.id } }),
      ).toBe(0);
    });

    async function dueRaceSend(subject: string, segmented = true) {
      const { id: publicationId, base } = await createPublication();
      const readers = Array.from({ length: 21 }, (_, i) => ({
        id: randomUUID(),
        publicationId,
        email: `reader-${i}@send-race.test`,
      })).sort((a, b) => a.id.localeCompare(b.id));
      await db.subscriber.createMany({ data: readers });
      const target = segmented
        ? {
            emailIncludeSegments: [
              (
                await createSegment(publicationId, {
                  memberIds: readers.map((reader) => reader.id),
                })
              ).id,
            ],
          }
        : {};
      const { body: post } = await api(owner)
        .post(`${base}/posts`, {
          title: subject,
          body: BODY,
          ...target,
        })
        .expect(201);
      const { body: send } = await sendRequest(owner, base, post.id).expect(
        200,
      );
      await due(send.id);
      return { base, publicationId, readers, sendId: send.id as string };
    }

    it.each([true, false])(
      'preserves the last worker’s results when retry overlaps finishing (segments: %s)',
      async (segmented) => {
        const subject = 'Retry overlap';
        const { base, readers, sendId } = await dueRaceSend(subject, segmented);
        const twentiethSending = Promise.withResolvers<void>();
        const failTwentieth = Promise.withResolvers<void>();
        const olderFinishing = Promise.withResolvers<void>();
        const finishOlder = Promise.withResolvers<void>();
        const firstRetrySending = Promise.withResolvers<void>();
        const finishRetry = Promise.withResolvers<void>();
        let retrying = false;
        const originalSend = subscriberMailer.send.bind(subscriberMailer);
        vi.spyOn(subscriberMailer, 'send').mockImplementation(
          async (mail, reader) => {
            if (reader.id === readers[20].id) return originalSend(mail, reader);
            if (retrying) {
              firstRetrySending.resolve();
              await finishRetry.promise;
              return originalSend(mail, reader);
            }
            if (reader.id === readers[19].id) {
              twentiethSending.resolve();
              await failTwentieth.promise;
            }
            throw new Error('Reader rejected');
          },
        );
        // The older worker has already read its empty last batch when retry
        // clears the rejected claims and a new worker starts claiming them.
        const queryRaw = db.$queryRaw.bind(db);
        let blockedFinish = false;
        vi.spyOn(db, '$queryRaw').mockImplementation((async (
          query: TemplateStringsArray | Prisma.Sql,
          ...values: unknown[]
        ) => {
          if (
            !blockedFinish &&
            Array.isArray(query) &&
            query.join('').includes('WITH finished AS')
          ) {
            blockedFinish = true;
            olderFinishing.resolve();
            await finishOlder.promise;
          }
          return queryRaw(query, ...values);
        }) as typeof queryRaw);
        const failing = newsletters.work();
        let older: Promise<boolean> | undefined;
        let retry: Promise<boolean> | undefined;
        try {
          await twentiethSending.promise;
          if (segmented) {
            await expireSegmentLease(sendId);
          } else {
            await db.emailSend.update({
              where: { id: sendId },
              data: { lockedUntil: new Date(Date.now() - 1_000) },
            });
          }
          older = newsletters.work();
          await olderFinishing.promise;

          failTwentieth.resolve();
          expect(await failing).toBe(true);
          expect(
            await db.emailSend.findUniqueOrThrow({ where: { id: sendId } }),
          ).toMatchObject({
            status: 'FAILED',
            failedCount: 20,
          });
          await api(owner)
            .post(`${base}/email-sends/${sendId}/retry`)
            .expect(200);
          retrying = true;
          retry = newsletters.work();
          await firstRetrySending.promise;

          finishOlder.resolve();
          expect(await older).toBe(true);
          const intermediate = await db.emailSend.findUniqueOrThrow({
            where: { id: sendId },
          });
          if (segmented) {
            expect(intermediate.status).toBe('SENDING');
            expect(
              await db.emailSendRecipient.count({ where: { sendId } }),
            ).toBe(21);
          } else {
            expect(intermediate).toMatchObject({
              status: 'SENT',
              recipientCount: 2,
            });
          }

          finishRetry.resolve();
          expect(await retry).toBe(true);
          expect(sentTo(subject)).toEqual(
            readers
              .map((reader) => reader.email)
              .sort((a, b) => a.localeCompare(b)),
          );
          expect(
            await db.emailSend.findUniqueOrThrow({ where: { id: sendId } }),
          ).toMatchObject({
            status: 'SENT',
            sentCount: 21,
            recipientCount: 21,
            failedCount: 0,
          });
          expect(await db.emailSendRecipient.count({ where: { sendId } })).toBe(
            0,
          );
        } finally {
          failTwentieth.resolve();
          finishOlder.resolve();
          finishRetry.resolve();
          await Promise.allSettled([failing, older, retry]);
        }
      },
      10_000,
    );

    it('does not finish from a stale recipient snapshot if retry takes the lease mid-statement', async () => {
      const subject = 'Retry after statement snapshot';
      const { base, readers, sendId } = await dueRaceSend(subject);
      await interruptAfterPrepare(sendId);
      await db.emailDelivery.createMany({
        data: readers.map((reader) => ({
          sendId,
          subscriberId: reader.id,
          error: 'Refused',
        })),
      });

      // Pause the statement after PostgreSQL takes its snapshot, before it can lock the send.
      await db.$executeRaw`
        CREATE FUNCTION pause_campaign_finish() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
          IF current_query() LIKE '%WITH finished AS%' THEN
            PERFORM pg_advisory_xact_lock(704288, 2041);
          END IF;
          RETURN NULL;
        END;
        $$`;
      await db.$executeRaw`
        CREATE TRIGGER pause_campaign_finish BEFORE UPDATE ON email_sends
        FOR EACH STATEMENT EXECUTE FUNCTION pause_campaign_finish()`;

      const lockReady = Promise.withResolvers<number>();
      const unlock = Promise.withResolvers<void>();
      const retryAtPacer = Promise.withResolvers<void>();
      const letRetrySend = Promise.withResolvers<void>();
      const lock = db.$transaction(
        async (tx) => {
          const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`
          SELECT pg_backend_pid() AS pid FROM pg_advisory_xact_lock(704288, 2041)
        `;
          lockReady.resolve(pid);
          await unlock.promise;
        },
        { timeout: 12_000 },
      );
      let older: Promise<boolean> | undefined;
      let retry: Promise<boolean> | undefined;
      try {
        const pid = await lockReady.promise;
        older = newsletters.work();
        await vi.waitFor(async () => {
          const [{ count }] = await db.$queryRaw<{ count: number }[]>`
            SELECT count(*)::int AS count FROM pg_stat_activity
            WHERE ${pid}::int = ANY(pg_blocking_pids(pid))
          `;
          expect(count).toBe(1);
        });

        await db.emailSend.update({
          where: { id: sendId },
          data: {
            status: 'FAILED',
            lockedUntil: null,
            failedCount: readers.length,
          },
        });
        await api(owner)
          .post(`${base}/email-sends/${sendId}/retry`)
          .expect(200);
        vi.spyOn(app.get(SendPacer), 'turn').mockImplementationOnce(
          async () => {
            retryAtPacer.resolve();
            await letRetrySend.promise;
          },
        );
        retry = newsletters.work();
        await retryAtPacer.promise;

        unlock.resolve();
        expect(await older).toBe(true);
        expect(
          await db.emailSend.findUniqueOrThrow({ where: { id: sendId } }),
        ).toMatchObject({
          status: 'SENDING',
          sentCount: 0,
        });
        letRetrySend.resolve();
        expect(await retry).toBe(true);
        expect(sentTo(subject)).toEqual(
          readers
            .map((reader) => reader.email)
            .sort((a, b) => a.localeCompare(b)),
        );
        expect(
          await db.emailSend.findUniqueOrThrow({ where: { id: sendId } }),
        ).toMatchObject({
          status: 'SENT',
          sentCount: 21,
          recipientCount: 21,
        });
      } finally {
        unlock.resolve();
        letRetrySend.resolve();
        await Promise.allSettled([lock, older, retry]);
        await db.$executeRaw`DROP TRIGGER pause_campaign_finish ON email_sends`;
        await db.$executeRaw`DROP FUNCTION pause_campaign_finish()`;
      }
    }, 15_000);

    it('keeps rejected readers when the twentieth in-flight reader is bulk deleted', async () => {
      const subject = 'Bulk delete overlap';
      const { base, publicationId, readers, sendId } =
        await dueRaceSend(subject);
      const deleted = readers[19];
      const deleteSegment = await createSegment(publicationId, {
        memberIds: [deleted.id],
      });
      const twentiethSending = Promise.withResolvers<void>();
      const failTwentieth = Promise.withResolvers<void>();
      const originalSend = subscriberMailer.send.bind(subscriberMailer);
      const mailer = vi
        .spyOn(subscriberMailer, 'send')
        .mockImplementation(async (mail, reader) => {
          if (reader.id === readers[20].id) return originalSend(mail, reader);
          if (reader.id === deleted.id) {
            twentiethSending.resolve();
            await failTwentieth.promise;
          }
          throw new Error('Reader rejected');
        });
      const workerA = newsletters.work();
      try {
        await twentiethSending.promise;
        await api(owner)
          .post(`${base}/segments/${deleteSegment.id}/bulk`, {
            action: 'delete',
            confirmed: true,
          })
          .expect(200);
        expect(
          await db.emailDelivery.count({
            where: { sendId, subscriberId: deleted.id },
          }),
        ).toBe(0);

        await expireSegmentLease(sendId);
        expect(await newsletters.work()).toBe(true);
        expect(
          await db.emailSend.findUniqueOrThrow({ where: { id: sendId } }),
        ).toMatchObject({
          status: 'SENT',
          sentCount: 1,
        });
        const retained = await db.emailSendRecipient.findMany({
          where: { sendId },
          select: { subscriberId: true },
          orderBy: { subscriberId: 'asc' },
        });
        expect(retained.map((row) => row.subscriberId)).toEqual(
          readers.slice(0, 19).map((reader) => reader.id),
        );

        failTwentieth.resolve();
        expect(await workerA).toBe(true);
        expect(
          await db.emailSend.findUniqueOrThrow({ where: { id: sendId } }),
        ).toMatchObject({
          status: 'FAILED',
          failedCount: 20,
        });

        mailer.mockRestore();
        await api(owner)
          .post(`${base}/email-sends/${sendId}/retry`)
          .expect(200);
        await drainSends();
        expect(sentTo(subject)).toEqual(
          readers
            .filter((reader) => reader.id !== deleted.id)
            .map((reader) => reader.email)
            .sort((a, b) => a.localeCompare(b)),
        );
        expect(
          await db.emailSend.findUniqueOrThrow({ where: { id: sendId } }),
        ).toMatchObject({
          status: 'SENT',
          sentCount: 20,
          recipientCount: 20,
        });
      } finally {
        failTwentieth.resolve();
        await Promise.allSettled([workerA]);
      }
    }, 10_000);

    it('keeps the recipient list when the last reader finishes after the twentieth rejection is stored', async () => {
      const { id: publicationId, base } = await createPublication();
      const subscribers = Array.from({ length: 21 }, (_, i) => ({
        id: randomUUID(),
        publicationId,
        email: `atomic-${i}@rejection.test`,
      })).sort((a, b) => a.id.localeCompare(b.id));
      await db.subscriber.createMany({ data: subscribers });
      const segment = await createSegment(publicationId, {
        memberIds: subscribers.map((subscriber) => subscriber.id),
      });
      const { body: post } = await api(owner)
        .post(`${base}/posts`, {
          title: 'Atomic failure',
          body: BODY,
          emailIncludeSegments: [segment.id],
        })
        .expect(201);
      const { body: send } = await sendRequest(owner, base, post.id).expect(
        200,
      );
      await due(send.id);

      const rejecting = Promise.withResolvers<void>();
      const reject = Promise.withResolvers<void>();
      const lastSending = Promise.withResolvers<void>();
      const lastFinish = Promise.withResolvers<void>();
      const stored = Promise.withResolvers<void>();
      const allowWorkerA = Promise.withResolvers<void>();
      const originalSend = subscriberMailer.send.bind(subscriberMailer);
      const mailer = vi
        .spyOn(subscriberMailer, 'send')
        .mockImplementation(async (mail, reader) => {
          if (reader.id === subscribers[20].id) {
            lastSending.resolve();
            await lastFinish.promise;
            return originalSend(mail, reader);
          }
          if (reader.id === subscribers[19].id) {
            rejecting.resolve();
            await reject.promise;
            throw new Error('Twentieth rejection');
          }
          throw new Error('Rejected');
        });
      const execute = db.$executeRaw.bind(db);
      const statements = vi
        .spyOn(db, '$executeRaw')
        .mockImplementation((async (query: Prisma.Sql, ...values: unknown[]) => {
          const count = await execute(query, ...values);
          if (values.includes('Twentieth rejection')) {
            stored.resolve();
            await allowWorkerA.promise;
          }
          return count;
        }) as unknown as typeof execute);
      const workerA = newsletters.work();
      let workerB: Promise<boolean> | undefined;
      try {
        await rejecting.promise;
        await expireSegmentLease(send.id);
        workerB = newsletters.work();
        await lastSending.promise;
        reject.resolve();
        await stored.promise;

        // B completes while A is paused immediately after the result statement.
        lastFinish.resolve();
        expect(await workerB).toBe(true);
        expect(
          await db.emailSend.findUniqueOrThrow({ where: { id: send.id } }),
        ).toMatchObject({
          status: 'FAILED',
          failedCount: 20,
          sentCount: 1,
          lockedUntil: null,
          lastError: expect.stringContaining('Twentieth rejection'),
        });
        expect(
          await db.emailSendRecipient.count({ where: { sendId: send.id } }),
        ).toBe(21);
        expect(sentTo('Atomic failure')).toEqual([subscribers[20].email]);

        allowWorkerA.resolve();
        await workerA;
        statements.mockRestore();
        mailer.mockRestore();
        mailbox.clear();
        await api(owner)
          .post(`${base}/email-sends/${send.id}/retry`)
          .expect(200);
        await drainSends();
        expect(sentTo('Atomic failure')).toEqual(
          subscribers
            .slice(0, 20)
            .map((s) => s.email)
            .sort((a, b) => a.localeCompare(b)),
        );
        expect(
          await db.emailSend.findUniqueOrThrow({ where: { id: send.id } }),
        ).toMatchObject({
          status: 'SENT',
          sentCount: 21,
          failedCount: 0,
        });
      } finally {
        reject.resolve();
        lastFinish.resolve();
        allowWorkerA.resolve();
        await Promise.allSettled([workerA, workerB]);
      }
    }, 10_000);

    it('keeps recipient rows when worker B finishes while worker A holds an unfinished claim, so retry after A fails reaches everyone', async () => {
      const { id: pubId, base } = await createPublication();
      const subs = Array.from({ length: 25 }, (_, i) => ({
        id: randomUUID(),
        publicationId: pubId,
        email: `overlap-${String(i).padStart(2, '0')}@workers.test`,
      }));
      await db.subscriber.createMany({ data: subs });
      const seg = await createSegment(pubId, {
        name: 'Overlap Seg',
        memberIds: subs.map((s) => s.id),
      });

      const post = await api(owner)
        .post(`${base}/posts`, {
          title: 'Overlap Subject',
          body: BODY,
          emailIncludeSegments: [seg.id],
        })
        .expect(201);
      await sendNow(base, post.body.id);
      const send = await db.emailSend.findFirstOrThrow({
        where: { postId: post.body.id },
      });

      const originalSend = subscriberMailer.send.bind(subscriberMailer);
      let calls = 0;
      let notifyBlocked!: () => void;
      const blocked = new Promise<void>((resolve) => {
        notifyBlocked = resolve;
      });
      let releaseGate!: () => void;
      const gate = new Promise<void>((resolve) => {
        releaseGate = resolve;
      });

      const mailerSpy = vi
        .spyOn(subscriberMailer, 'send')
        .mockImplementation(async (mail, recipient) => {
          calls++;
          if (calls === 1 || calls > 21) return originalSend(mail, recipient);
          if (calls === 21) {
            notifyBlocked();
            await gate;
          }
          throw new Error('SES down after stall');
        });

      let workerA: Promise<boolean> | undefined;
      try {
        workerA = newsletters.work();
        await blocked;

        // Let B finish the remaining readers while A's twentieth failure is in flight.
        await expireSegmentLease(send.id);
        expect(await newsletters.work()).toBe(true);

        const afterB = await db.emailSend.findUniqueOrThrow({
          where: { id: send.id },
        });
        expect(afterB.status).toBe('SENT');
        // Keep the unfinished claim and the nineteen earlier rejections.
        expect(
          await db.emailSendRecipient.count({ where: { sendId: send.id } }),
        ).toBe(20);

        // A reaches twenty consecutive failures and marks the send FAILED.
        releaseGate();
        await workerA;

        const afterA = await db.emailSend.findUniqueOrThrow({
          where: { id: send.id },
        });
        expect(afterA.status).toBe('FAILED');
        expect(
          await db.emailSendRecipient.count({ where: { sendId: send.id } }),
        ).toBe(20);

        const alreadySent = sentTo('Overlap Subject');
        expect(alreadySent).toHaveLength(5);

        // Retry reaches every remaining reader exactly once and removes the list
        mailerSpy.mockRestore();
        mailbox.clear();
        await api(owner)
          .post(`${base}/email-sends/${send.id}/retry`)
          .expect(200);
        await drainSends();

        const retried = mailbox
          .filter({ subject: 'Overlap Subject' })
          .map((m) => m.to[0].address)
          .sort((a, b) => a.localeCompare(b));
        expect(retried).toHaveLength(20);
        for (const email of alreadySent) expect(retried).not.toContain(email);
        expect(
          [...alreadySent, ...retried].sort((a, b) => a.localeCompare(b)),
        ).toEqual(subs.map((s) => s.email).sort((a, b) => a.localeCompare(b)));

        const finished = await db.emailSend.findUniqueOrThrow({
          where: { id: send.id },
        });
        expect(finished.status).toBe('SENT');
        expect(
          await db.emailSendRecipient.count({ where: { sendId: send.id } }),
        ).toBe(0);
      } finally {
        releaseGate();
        await workerA?.catch(() => {});
      }
    });
  });

  describe('lastEmailedAt on GET /segments and GET /segments/:id', () => {
    it('tracks latest startedAt of sends including the segment with sentCount > 0', async () => {
      const pubA = await createPublication();
      const pubB = await createPublication();
      const subA = await createSubscriber(pubA.id, { email: 'a@last.test' });
      const seg1 = await createSegment(pubA.id, {
        name: 'Seg One',
        memberIds: [subA.id],
      });
      const seg2 = await createSegment(pubA.id, {
        name: 'Seg Two',
        memberIds: [subA.id],
      });
      const segEmpty = await createSegment(pubA.id, { name: 'Seg Empty' });

      const listA = () => api(owner).get(`${pubA.base}/segments`).expect(200);
      const getA = (id: string) =>
        api(owner).get(`${pubA.base}/segments/${id}`).expect(200);

      // Initially null
      expect((await getA(seg1.id)).body.segment.lastEmailedAt).toBeNull();

      const t1 = new Date('2026-01-10T10:00:00.000Z');
      const t2 = new Date('2026-01-12T10:00:00.000Z');
      const t3 = new Date('2026-01-15T10:00:00.000Z');
      const t4 = new Date('2026-01-20T10:00:00.000Z');

      // Send to everyone: does not count
      await db.emailSend.create({
        data: {
          publicationId: pubA.id,
          subject: 'Everyone',
          audience: 'EVERYONE',
          includeSegments: [],
          excludeSegments: [],
          status: 'SENT',
          sentCount: 1,
          startedAt: t4,
        },
      });
      // Send that only excludes seg1: does not count
      await db.emailSend.create({
        data: {
          publicationId: pubA.id,
          subject: 'Excl only',
          audience: 'EVERYONE',
          includeSegments: [],
          excludeSegments: [seg1.id],
          status: 'SENT',
          sentCount: 1,
          startedAt: t4,
        },
      });
      // Failed send including seg1 with sentCount = 0: does not count
      await db.emailSend.create({
        data: {
          publicationId: pubA.id,
          subject: 'Failed 0',
          audience: 'EVERYONE',
          includeSegments: [seg1.id],
          excludeSegments: [],
          status: 'FAILED',
          sentCount: 0,
          startedAt: t4,
        },
      });
      // Send to empty segment with sentCount = 0: does not count
      await db.emailSend.create({
        data: {
          publicationId: pubA.id,
          subject: 'Empty 0',
          audience: 'EVERYONE',
          includeSegments: [segEmpty.id],
          excludeSegments: [],
          status: 'SENT',
          sentCount: 0,
          startedAt: t4,
        },
      });
      // Another publication's send referencing seg1.id: does not count
      await db.emailSend.create({
        data: {
          publicationId: pubB.id,
          subject: 'Other pub',
          audience: 'EVERYONE',
          includeSegments: [seg1.id],
          excludeSegments: [],
          status: 'SENT',
          sentCount: 5,
          startedAt: t4,
        },
      });

      for (const seg of [seg1, seg2, segEmpty]) {
        expect((await getA(seg.id)).body.segment.lastEmailedAt).toBeNull();
      }

      // Send at t1 including both seg1 and seg2 with sentCount > 0
      await db.emailSend.create({
        data: {
          publicationId: pubA.id,
          subject: 'Both',
          audience: 'EVERYONE',
          includeSegments: [seg1.id, seg2.id],
          excludeSegments: [],
          status: 'SENT',
          sentCount: 1,
          startedAt: t1,
        },
      });
      // Later failed send at t2 including seg1 with sentCount = 1: counts!
      await db.emailSend.create({
        data: {
          publicationId: pubA.id,
          subject: 'Partial fail',
          audience: 'EVERYONE',
          includeSegments: [seg1.id],
          excludeSegments: [],
          status: 'FAILED',
          sentCount: 1,
          startedAt: t2,
        },
      });
      // Even later send at t3 including seg2, excluding seg1: advances seg2 only
      await db.emailSend.create({
        data: {
          publicationId: pubA.id,
          subject: 'Seg2 only',
          audience: 'EVERYONE',
          includeSegments: [seg2.id],
          excludeSegments: [seg1.id],
          status: 'SENT',
          sentCount: 1,
          startedAt: t3,
        },
      });

      // Check GET /segments list
      const listed = (await listA()).body as {
        id: string;
        lastEmailedAt: string | null;
      }[];
      const byId = new Map(listed.map((s) => [s.id, s.lastEmailedAt]));
      expect(byId.get(seg1.id)).toBe(t2.toISOString());
      expect(byId.get(seg2.id)).toBe(t3.toISOString());
      expect(byId.get(segEmpty.id)).toBeNull();

      // Check GET /segments/:id
      expect((await getA(seg1.id)).body.segment.lastEmailedAt).toBe(
        t2.toISOString(),
      );
      expect((await getA(seg2.id)).body.segment.lastEmailedAt).toBe(
        t3.toISOString(),
      );
      expect((await getA(segEmpty.id)).body.segment.lastEmailedAt).toBeNull();

      // Duplicated segment starts at null
      const dup = await api(owner)
        .post(`${pubA.base}/segments/${seg1.id}/duplicate`)
        .expect(201);
      expect((await getA(dup.body.id)).body.segment.lastEmailedAt).toBeNull();
      const listedAfterDup = (await listA()).body as {
        id: string;
        lastEmailedAt: string | null;
      }[];
      expect(
        listedAfterDup.find((s) => s.id === dup.body.id)?.lastEmailedAt,
      ).toBeNull();

      // Send and deliver to the duplicated segment.
      const livePost = await api(owner)
        .post(`${pubA.base}/posts`, {
          title: 'Live lastEmailedAt',
          emailSubject: 'Live LastEmailed',
          body: BODY,
          emailIncludeSegments: [dup.body.id],
        })
        .expect(201);
      await sendNow(pubA.base, livePost.body.id);
      await drainSends();
      const liveSend = await db.emailSend.findFirstOrThrow({
        where: { postId: livePost.body.id },
      });
      expect(liveSend.startedAt).not.toBeNull();
      expect((await getA(dup.body.id)).body.segment.lastEmailedAt).toBe(
        liveSend.startedAt!.toISOString(),
      );
    });
  });
});
