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
  type RenderInput,
} from '../src/email/newsletter-renderer.js';
import { NewslettersService } from '../src/email/newsletters.service.js';
import { SendPacer } from '../src/email/send-pacer.js';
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
      html: `<p>Hi {{first_name}}</p><p>${input.post.title}</p><a href="{{unsubscribe_url}}">Unsubscribe</a>`,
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
    app = setupApp(moduleRef.createNestApplication());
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

      // Preview and publish in pubA never count or email pubB's subscriber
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
          title: 'Iso send',
          emailSubject: 'Iso Subject',
          body: BODY,
          emailIncludeSegments: [segA.id],
        })
        .expect(201);
      await api(owner)
        .post(`${pubA.base}/posts/${post.body.id}/publish`, { version: 1 })
        .expect(200);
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
          title: 'Worker isolation',
          emailSubject: 'Worker Iso',
          body: BODY,
          emailIncludeSegments: [segA.id],
        })
        .expect(201);
      await api(owner)
        .post(`${pubA.base}/posts/${post.body.id}/publish`, { version: 1 })
        .expect(200);

      const send = await db.emailSend.findFirstOrThrow({
        where: { postId: post.body.id },
      });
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
        await api(owner)
          .post(`${base}/posts/${post.body.id}/publish`, { version: 1 })
          .expect(200);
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

  describe('publishing rules: no segments, republish, sendEmail false', () => {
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

      // Without segments, no email_send_recipients rows are created and emailAudience overrides audience
      const noSeg = await api(owner)
        .post(`${base}/posts`, {
          title: 'Paid only no segments',
          emailSubject: 'NoSeg Paid',
          body: BODY,
          emailAudience: 'PAID',
        })
        .expect(201);
      await api(owner)
        .post(`${base}/posts/${noSeg.body.id}/publish`, { version: 1 })
        .expect(200);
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

      // emailAudience: null falls back to post.audience
      const inherited = await api(owner)
        .post(`${base}/posts`, {
          title: 'Inherited audience',
          emailSubject: 'Inherited Paid',
          body: BODY,
          emailAudience: null,
        })
        .expect(201);
      await db.post.update({
        where: { id: inherited.body.id },
        data: { audience: 'PAID' },
      });
      await api(owner)
        .post(`${base}/posts/${inherited.body.id}/publish`, { version: 1 })
        .expect(200);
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

  describe('fixed recipient list after publish', () => {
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
          title: 'Fixed snapshot post',
          emailSubject: 'Fixed Snapshot',
          body: BODY,
          emailIncludeSegments: [segInc.id],
          emailExcludeSegments: [segExc.id],
        })
        .expect(201);
      await api(owner)
        .post(`${base}/posts/${post.body.id}/publish`, { version: 1 })
        .expect(200);

      const send = await db.emailSend.findFirstOrThrow({
        where: { postId: post.body.id },
      });
      expect(send.recipientCount).toBe(5);
      expect(
        await db.emailSendRecipient.count({ where: { sendId: send.id } }),
      ).toBe(5);

      // Before worker runs: add new member, remove sRemovedFromSeg, edit rules, then delete both segments!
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
          title: 'Mid-send delete/readd',
          emailSubject: 'MidSend Once',
          body: BODY,
          emailIncludeSegments: [seg.id],
        })
        .expect(201);
      await api(owner)
        .post(`${base}/posts/${post.body.id}/publish`, { version: 1 })
        .expect(200);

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

    it('emails the original list when the segment still exists after adding/removing members and changing rules', async () => {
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
          title: 'Existing segment snapshot',
          emailSubject: 'Living Segment Send',
          body: BODY,
          emailIncludeSegments: [seg.id],
        })
        .expect(201);
      await api(owner)
        .post(`${base}/posts/${post.body.id}/publish`, { version: 1 })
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

      await drainSends();

      expect(sentTo('Living Segment Send')).toEqual([
        'keep@live-seg.test',
        'removed@live-seg.test',
      ]);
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
          title: 'Multi batch send',
          emailSubject: 'Multi Batch Subject',
          body: BODY,
          emailIncludeSegments: [seg.id],
        })
        .expect(201);
      await api(owner)
        .post(`${base}/posts/${post.body.id}/publish`, { version: 1 })
        .expect(200);

      const send = await db.emailSend.findFirstOrThrow({
        where: { postId: post.body.id },
      });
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

  describe('deleted segment before publish and concurrent delete race', () => {
    it('blocks publish with 400 cannot_publish when an included or excluded segment was deleted', async () => {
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

      const resInc = await api(owner)
        .post(`${base}/posts/${postInc.body.id}/publish`, { version: 1 })
        .expect(400);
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

      const resExc = await api(owner)
        .post(`${base}/posts/${postExc.body.id}/publish`, { version: 1 })
        .expect(400);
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

    it('blocks publish when a concurrent segment delete wins the row lock', async () => {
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
          pending = api(owner)
            .post(`${base}/posts/${post.body.id}/publish`, { version: 1 })
            .then((res) => res);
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

    it('does not block publish while another transaction holds the segment through SegmentMembershipService.lock', async () => {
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
          publishPromise = api(owner)
            .post(`${base}/posts/${post.body.id}/publish`, { version: 1 })
            .then((res) => res);
          return Promise.race([
            publishPromise.then((res) => ({ kind: 'done' as const, res })),
            new Promise<{ kind: 'blocked' }>((resolve) => {
              timer = setTimeout(() => resolve({ kind: 'blocked' }), 1500);
            }),
          ]);
        });
        if (outcome.kind === 'blocked') {
          throw new Error(
            'Publish blocked while SegmentMembershipService.lock held the segment',
          );
        }
        expect(outcome.res.status).toBe(200);
        expect(outcome.res.body.status).toBe('PUBLISHED');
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
      vi.spyOn(newsletters, 'queueForPublish').mockRejectedValueOnce(
        Object.assign(new Error('canceling statement due to lock timeout'), {
          code: 'P2010',
          meta: { code: '55P03' },
        }),
      );
      const contendedRes = await api(owner)
        .post(`${base}/posts/${post.body.id}/publish`, { version: 1 })
        .expect(503);
      expect(contendedRes.body).toMatchObject({
        code: 'publish_busy',
        message:
          'Something else is changing this publication, so your post was not published. Try again shortly.',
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
        .post(`${base}/posts/${post.body.id}/publish`, { version: 1 })
        .expect(503);
      expect(expiredRes.body).toMatchObject({
        code: 'publish_busy',
        message:
          'Something else is changing this publication, so your post was not published. Try again shortly.',
      });
      expect(
        (await db.post.findUniqueOrThrow({ where: { id: post.body.id } }))
          .status,
      ).toBe('DRAFT');
      expect(
        await db.emailSend.count({ where: { postId: post.body.id } }),
      ).toBe(0);
    });

    it('rejects with 403 when a Member is demoted while their publish waits on the publication lock', async () => {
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
          pending = api(member)
            .post(`${base}/posts/${post.body.id}/publish`, { version: 1 })
            .then((res) => res);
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
              publicationId_userId: { publicationId: pubId, userId: member.id },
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
          title: 'Retryable send',
          emailSubject: 'Retry Subject',
          body: BODY,
          emailIncludeSegments: [seg.id],
        })
        .expect(201);
      await api(owner)
        .post(`${base}/posts/${post.body.id}/publish`, { version: 1 })
        .expect(200);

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

      // Delete the segment, then retry
      await api(owner).delete(`${base}/segments/${seg.id}`).expect(204);
      mailerSpy.mockRestore();
      mailbox.clear();

      await api(owner).post(`${base}/email-sends/${send.id}/retry`).expect(200);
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
          title: 'Overlap send',
          emailSubject: 'Overlap Subject',
          body: BODY,
          emailIncludeSegments: [seg.id],
        })
        .expect(201);
      await api(owner)
        .post(`${base}/posts/${post.body.id}/publish`, { version: 1 })
        .expect(200);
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
          if (calls === 1) return originalSend(mail, recipient);
          if (calls === 2) {
            notifyBlocked();
            await gate;
          }
          throw new Error('SES down after stall');
        });

      let workerA: Promise<boolean> | undefined;
      try {
        workerA = newsletters.work();
        await blocked;

        // Expire the lease and let worker B take over while A still holds unfinished claims
        await db.emailSend.update({
          where: { id: send.id },
          data: { lockedUntil: new Date(Date.now() - 1000) },
        });
        expect(await newsletters.work()).toBe(true);

        const afterB = await db.emailSend.findUniqueOrThrow({
          where: { id: send.id },
        });
        expect(afterB.status).toBe('SENT');
        // Fixed recipient list must still be intact because A has unfinished claims
        expect(
          await db.emailSendRecipient.count({ where: { sendId: send.id } }),
        ).toBe(25);

        // Release worker A so it fails 20 times in a row and marks the send FAILED
        releaseGate();
        await workerA;

        const afterA = await db.emailSend.findUniqueOrThrow({
          where: { id: send.id },
        });
        expect(afterA.status).toBe('FAILED');
        expect(
          await db.emailSendRecipient.count({ where: { sendId: send.id } }),
        ).toBe(25);

        const alreadySent = sentTo('Overlap Subject');
        expect(alreadySent).toHaveLength(1);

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
        expect(retried).toHaveLength(24);
        expect(retried).not.toContain(alreadySent[0]);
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

      // End-to-end publish + worker sets lastEmailedAt on the duplicated segment
      const livePost = await api(owner)
        .post(`${pubA.base}/posts`, {
          title: 'Live lastEmailedAt',
          emailSubject: 'Live LastEmailed',
          body: BODY,
          emailIncludeSegments: [dup.body.id],
        })
        .expect(201);
      await api(owner)
        .post(`${pubA.base}/posts/${livePost.body.id}/publish`, { version: 1 })
        .expect(200);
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
