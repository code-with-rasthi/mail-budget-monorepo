import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { InMemoryMailTransport, MailTransport } from '@nestjs/mail';
import { PrismaPg } from '@prisma/adapter-pg';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { EmailEventsService } from '../src/email/email-events.service.js';
import {
  NewsletterRenderer,
  type RenderInput,
} from '../src/email/newsletter-renderer.js';
import { NewslettersService } from '../src/email/newsletters.service.js';
import { SubscriberMailer } from '../src/email/subscriber-mailer.js';
import { WelcomeEmailsService } from '../src/email/welcome-emails.service.js';
import {
  Prisma,
  PrismaClient,
  type MemberRole,
  type SegmentType,
  type SubscriberStatus,
} from '../src/generated/prisma/client.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { runBulkAction } from '../src/segments/segment-bulk-actions.js';
import { setupApp } from '../src/setup.js';
import { emailHashSql } from '../src/subscribers/do-not-send.js';

const origin = process.env.WEB_ORIGIN ?? 'http://localhost:3000';
const suffix = 'segment-bulk-' + Date.now().toString(36);
const PAID_RULE = {
  match: 'all',
  conditions: [{ field: 'tier', operator: 'is', value: 'PAID' }],
  groups: [],
};

const fakeRenderer = {
  render: (input: RenderInput) =>
    Promise.resolve({
      html: `<p>Hi {{first_name}}</p><p>${input.post.title}</p><a href="{{unsubscribe_url}}">Unsubscribe</a>`,
      subject: input.post.emailSubject || input.post.title,
      preheader: '',
    }),
  renderWelcome: () =>
    Promise.resolve({
      html: '<p>Welcome {{first_name}}</p>',
      subject: 'Welcome!',
    }),
};

type TestUser = { id: string; cookie: string };

const upload = (csv: string, overrides: Record<string, unknown> = {}) => ({
  csv,
  format: 'generic',
  mode: 'audience',
  mapping: { email: 0 },
  ...overrides,
});

describe('Segment bulk actions (e2e)', () => {
  let app: INestApplication<App>;
  let db: PrismaService;
  let mailbox: InMemoryMailTransport;
  let newsletters: NewslettersService;
  let subscriberMailer: SubscriberMailer;
  let events: EmailEventsService;
  let welcomes: WelcomeEmailsService;
  let owner: TestUser;
  let admin: TestUser;
  let member: TestUser; // EDITOR
  let contributor: TestUser; // WRITER
  const publications: string[] = [];

  const bulkUrl = (pubId: string, segId: string) =>
    `/v1/publications/${pubId}/segments/${segId}/bulk`;
  const transfersBase = (pubId: string) =>
    `/v1/publications/${pubId}/subscriber-transfers`;

  const post = (user: TestUser, url: string, body: unknown) =>
    request(app.getHttpServer())
      .post(url)
      .set('Cookie', user.cookie)
      .set('Origin', origin)
      .send(body as object);

  async function signup(name: string): Promise<TestUser> {
    const res = await request(app.getHttpServer())
      .post('/v1/auth/signup')
      .send({
        email: `${name}@${suffix}.test`,
        password: 'test-password-only',
      })
      .expect(201);
    const cookies = res.headers['set-cookie'] as unknown as string[];
    return {
      id: res.body.id as string,
      cookie: cookies
        .find((cookie) => cookie.startsWith('mb_access='))!
        .split(';')[0],
    };
  }

  async function createPublication(
    members: { user: TestUser; role: MemberRole }[] = [],
    {
      welcomeEmailEnabled = false,
      publishedSite = false,
      onboarding = false,
    } = {},
  ) {
    const id = randomUUID();
    const slug = `pub-${id.slice(0, 12)}`;
    publications.push(id);
    await db.publication.create({
      data: {
        id,
        slug,
        name: 'Test ' + id.slice(0, 8),
        members: {
          create: [
            { userId: owner.id, role: 'OWNER' },
            ...members.map(({ user, role }) => ({ userId: user.id, role })),
          ],
        },
        emailSettings: {
          create: {
            fromName: 'News',
            mailingAddress: '1 Main St',
            welcomeEmailEnabled,
            welcomeEmailSubject: 'Welcome',
            welcomeEmailBody: 'Hello',
          },
        },
      },
    });
    if (publishedSite) {
      const website = await db.website.create({ data: { publicationId: id } });
      const page = await db.websitePage.create({
        data: {
          websiteId: website.id,
          type: 'PAGE',
          path: '/welcome',
          title: 'Welcome',
          draft: {},
          schemaVersion: 1,
        },
      });
      const version = await db.websiteVersion.create({
        data: {
          websiteId: website.id,
          number: 1,
          sourceRevision: 1,
          snapshot: { pages: [{ id: page.id, path: '/welcome' }] },
        },
      });
      await db.website.update({
        where: { id: website.id },
        data: {
          publishedVersionId: version.id,
          publishedAt: new Date(),
          ...(onboarding
            ? {
                subscriberOnboardingEnabled: true,
                subscriberOnboardingPageId: page.id,
              }
            : {}),
        },
      });
    }
    return { id, slug };
  }

  async function createSegment(
    publicationId: string,
    {
      type = 'MANUAL',
      rules,
      systemKey,
      memberIds = [],
    }: {
      type?: SegmentType;
      rules?: object;
      systemKey?: string;
      memberIds?: string[];
    } = {},
  ) {
    const seg = await db.segment.create({
      data: {
        publicationId,
        name: 'Seg ' + randomUUID().slice(0, 8),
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

  async function lookupDoNotSend(publicationId: string, email: string) {
    const pub = Prisma.sql`${publicationId}::uuid`;
    const [row] = await db.$queryRaw<
      { reason: SubscriberStatus; emailHash: Buffer }[]
    >`
      SELECT reason::text AS reason, email_hash AS "emailHash"
      FROM do_not_send
      WHERE publication_id = ${pub}
        AND email_hash = ${emailHashSql(pub, Prisma.sql`${email}`)}
    `;
    return row ?? null;
  }

  async function findDoNotSendRows(publicationId: string) {
    return db.doNotSend.findMany({ where: { publicationId } });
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
    events = app.get(EmailEventsService);
    welcomes = app.get(WelcomeEmailsService);
    owner = await signup('owner');
    admin = await signup('admin');
    member = await signup('member');
    contributor = await signup('contributor');
  });

  beforeEach(() => {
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
    if (publications.length)
      await db.publication.deleteMany({ where: { id: { in: publications } } });
    await db.user.deleteMany({
      where: { email: { endsWith: `@${suffix}.test` } },
    });
    await app.close();
  });

  describe('all three segment types, stored members, and isolation', () => {
    it.each(['DYNAMIC', 'STATIC', 'MANUAL'] as const)(
      'runs tag, untag, unsubscribe and delete on a %s segment without touching outsiders or recalculating rules',
      async (type) => {
        const { id: pubId } = await createPublication();
        // Inside: FREE active (doesn't match PAID_RULE!) + PAID active + UNSUBSCRIBED
        // Outside: PAID active (matches PAID_RULE, but not stored in segment_members!)
        const inFree = await createSubscriber(pubId, {
          email: `in-free-${type}@t.test`,
          tier: 'FREE',
          status: 'ACTIVE',
        });
        const inPaid = await createSubscriber(pubId, {
          email: `in-paid-${type}@t.test`,
          tier: 'PAID',
          status: 'ACTIVE',
        });
        const inUnsub = await createSubscriber(pubId, {
          email: `in-unsub-${type}@t.test`,
          tier: 'FREE',
          status: 'UNSUBSCRIBED',
          unsubscribedAt: new Date('2025-01-01T00:00:00Z'),
        });
        const outside = await createSubscriber(pubId, {
          email: `outside-${type}@t.test`,
          tier: 'PAID',
          status: 'ACTIVE',
        });
        const seg = await createSegment(pubId, {
          type,
          memberIds: [inFree.id, inPaid.id, inUnsub.id],
        });

        // Tag all stored members (regardless of status, without recalculating rules).
        const tagged = await post(owner, bulkUrl(pubId, seg.id), {
          action: 'tag',
          tag: '  Launch VIP  ',
        }).expect(200);
        expect(tagged.headers['cache-control']).toBe('private, no-store');
        expect(tagged.body).toEqual({ count: 3 });

        const tagRow = await db.tag.findFirst({
          where: { publicationId: pubId },
        });
        expect(tagRow?.name).toBe('Launch VIP');
        const outsideTags = await db.subscriberTag.count({
          where: { publicationId: pubId, subscriberId: outside.id },
        });
        expect(outsideTags).toBe(0);

        // Untag all stored members.
        const untagged = await post(owner, bulkUrl(pubId, seg.id), {
          action: 'untag',
          tag: 'launch vip',
        }).expect(200);
        expect(untagged.body).toEqual({ count: 3 });
        expect(await db.tag.count({ where: { publicationId: pubId } })).toBe(1);

        // Unsubscribe only ACTIVE stored members (inFree + inPaid = 2).
        const unsub = await post(owner, bulkUrl(pubId, seg.id), {
          action: 'unsubscribe',
          confirmed: true,
        }).expect(200);
        expect(unsub.body).toEqual({ count: 2 });
        expect(
          (await db.subscriber.findUniqueOrThrow({ where: { id: outside.id } }))
            .status,
        ).toBe('ACTIVE');

        // Delete all 3 stored members; outside stays intact.
        const deleted = await post(owner, bulkUrl(pubId, seg.id), {
          action: 'delete',
          confirmed: true,
        }).expect(200);
        expect(deleted.body).toEqual({ count: 3 });
        expect(
          await db.subscriber.findMany({
            where: { publicationId: pubId },
            select: { id: true },
          }),
        ).toEqual([{ id: outside.id }]);
      },
    );
  });

  describe('tag and untag behavior', () => {
    it('matches tags ignoring case and outer spaces, counts only changes, and keeps tags on untag', async () => {
      const { id: pubId } = await createPublication();
      const s1 = await createSubscriber(pubId, { email: 'a@tag.test' });
      const s2 = await createSubscriber(pubId, { email: 'b@tag.test' });
      const existingTag = await db.tag.create({
        data: { publicationId: pubId, name: 'Early Bird' },
      });
      await db.subscriberTag.create({
        data: {
          publicationId: pubId,
          subscriberId: s1.id,
          tagId: existingTag.id,
        },
      });
      const seg = await createSegment(pubId, { memberIds: [s1.id, s2.id] });

      // Matches existingTag ignoring case and outer spaces; s1 already has it, so count is 1.
      const res1 = await post(owner, bulkUrl(pubId, seg.id), {
        action: 'tag',
        tag: '  EARLY bird  ',
      }).expect(200);
      expect(res1.body).toEqual({ count: 1 });
      const tags = await db.tag.findMany({ where: { publicationId: pubId } });
      expect(tags).toHaveLength(1);
      expect(tags[0].name).toBe('Early Bird');

      // Repeating tag gives count 0.
      const res2 = await post(owner, bulkUrl(pubId, seg.id), {
        action: 'tag',
        tag: 'early bird',
      }).expect(200);
      expect(res2.body).toEqual({ count: 0 });

      // Unknown tag on untag returns 0 and does not create the tag.
      const resUnknown = await post(owner, bulkUrl(pubId, seg.id), {
        action: 'untag',
        tag: 'Never Existed',
      }).expect(200);
      expect(resUnknown.body).toEqual({ count: 0 });
      expect(await db.tag.count({ where: { publicationId: pubId } })).toBe(1);

      // Untag removes from both members and keeps the tag row itself.
      const resUntag = await post(owner, bulkUrl(pubId, seg.id), {
        action: 'untag',
        tag: '  early BIRD ',
      }).expect(200);
      expect(resUntag.body).toEqual({ count: 2 });
      expect(
        await db.subscriberTag.count({ where: { publicationId: pubId } }),
      ).toBe(0);
      expect(await db.tag.count({ where: { publicationId: pubId } })).toBe(1);
    });

    it('creates one tag when two simultaneous requests race on the same new tag', async () => {
      const { id: pubId } = await createPublication();
      const s1 = await createSubscriber(pubId, { email: 'r1@race.test' });
      const s2 = await createSubscriber(pubId, { email: 'r2@race.test' });
      const seg1 = await createSegment(pubId, { memberIds: [s1.id] });
      const seg2 = await createSegment(pubId, { memberIds: [s2.id] });

      // Exercise true concurrent DB transactions racing on INSERT INTO tags ON CONFLICT.
      const [c1, c2] = await Promise.all([
        db.$transaction((tx) =>
          runBulkAction(tx, pubId, seg1.id, { action: 'tag', tag: 'RaceTag' }),
        ),
        db.$transaction((tx) =>
          runBulkAction(tx, pubId, seg2.id, { action: 'tag', tag: 'racetag' }),
        ),
      ]);
      expect([c1, c2]).toEqual([1, 1]);
      expect(await db.tag.count({ where: { publicationId: pubId } })).toBe(1);
      expect(
        await db.subscriberTag.count({ where: { publicationId: pubId } }),
      ).toBe(2);

      // Also verify two simultaneous HTTP requests on a fresh tag both succeed.
      const [h1, h2] = await Promise.all([
        post(owner, bulkUrl(pubId, seg1.id), {
          action: 'tag',
          tag: 'HttpRace',
        }),
        post(owner, bulkUrl(pubId, seg2.id), {
          action: 'tag',
          tag: 'httprace',
        }),
      ]);
      expect(h1.status).toBe(200);
      expect(h2.status).toBe(200);
      expect(h1.body).toEqual({ count: 1 });
      expect(h2.body).toEqual({ count: 1 });
      expect(await db.tag.count({ where: { publicationId: pubId } })).toBe(2);
    });
  });

  describe('unsubscribe behavior', () => {
    it('unsubscribes only ACTIVE members, sets timestamps, leaves others untouched, and repeats as 0', async () => {
      const { id: pubId } = await createPublication();
      const oldDate = new Date('2025-02-03T04:05:06.000Z');
      const active = await createSubscriber(pubId, {
        email: 'active@unsub.test',
        status: 'ACTIVE',
      });
      const alreadyUnsub = await createSubscriber(pubId, {
        email: 'unsub@unsub.test',
        status: 'UNSUBSCRIBED',
        unsubscribedAt: oldDate,
      });
      const bounced = await createSubscriber(pubId, {
        email: 'bounced@unsub.test',
        status: 'BOUNCED',
      });
      const complained = await createSubscriber(pubId, {
        email: 'complained@unsub.test',
        status: 'COMPLAINED',
      });
      const suppressed = await createSubscriber(pubId, {
        email: 'suppressed@unsub.test',
        status: 'SUPPRESSED',
      });
      const outsider = await createSubscriber(pubId, {
        email: 'outsider@unsub.test',
        status: 'ACTIVE',
      });
      const seg = await createSegment(pubId, {
        memberIds: [
          active.id,
          alreadyUnsub.id,
          bounced.id,
          complained.id,
          suppressed.id,
        ],
      });

      const before = new Date();
      const res = await post(owner, bulkUrl(pubId, seg.id), {
        action: 'unsubscribe',
        confirmed: true,
      }).expect(200);
      expect(res.body).toEqual({ count: 1 });

      const updatedActive = await db.subscriber.findUniqueOrThrow({
        where: { id: active.id },
      });
      expect(updatedActive.status).toBe('UNSUBSCRIBED');
      expect(updatedActive.unsubscribedAt).not.toBeNull();
      expect(updatedActive.unsubscribedAt!.getTime()).toBeGreaterThanOrEqual(
        before.getTime() - 1000,
      );
      expect(updatedActive.updatedAt.getTime()).toBeGreaterThanOrEqual(
        active.updatedAt.getTime(),
      );

      const unchangedUnsub = await db.subscriber.findUniqueOrThrow({
        where: { id: alreadyUnsub.id },
      });
      expect(unchangedUnsub.unsubscribedAt?.toISOString()).toBe(
        oldDate.toISOString(),
      );
      for (const [id, status] of [
        [bounced.id, 'BOUNCED'],
        [complained.id, 'COMPLAINED'],
        [suppressed.id, 'SUPPRESSED'],
        [outsider.id, 'ACTIVE'],
      ] as const) {
        const row = await db.subscriber.findUniqueOrThrow({ where: { id } });
        expect(row.status).toBe(status);
      }

      // Repeating gives 0.
      const repeat = await post(owner, bulkUrl(pubId, seg.id), {
        action: 'unsubscribe',
        confirmed: true,
      }).expect(200);
      expect(repeat.body).toEqual({ count: 0 });
    });
  });

  describe('delete removes every dependent record and preserves shared resources', () => {
    it('deletes dependent records across all tables while keeping email_sends counters, segment, tags and outsiders', async () => {
      const { id: pubId } = await createPublication();
      const victim = await createSubscriber(pubId, {
        email: 'victim@del.test',
        status: 'ACTIVE',
      });
      const survivor = await createSubscriber(pubId, {
        email: 'survivor@del.test',
        status: 'ACTIVE',
      });
      const targetSeg = await createSegment(pubId, { memberIds: [victim.id] });
      const otherSeg = await createSegment(pubId, {
        memberIds: [victim.id, survivor.id],
      });
      const tag = await db.tag.create({
        data: { publicationId: pubId, name: 'KeepMe' },
      });
      await db.subscriberTag.createMany({
        data: [
          { publicationId: pubId, subscriberId: victim.id, tagId: tag.id },
          { publicationId: pubId, subscriberId: survivor.id, tagId: tag.id },
        ],
      });
      await db.segmentMembershipChange.createMany({
        data: [
          {
            publicationId: pubId,
            segmentId: targetSeg.id,
            subscriberId: victim.id,
            type: 'JOINED',
          },
          {
            publicationId: pubId,
            segmentId: otherSeg.id,
            subscriberId: survivor.id,
            type: 'JOINED',
          },
        ],
      });
      const send = await db.emailSend.create({
        data: {
          publicationId: pubId,
          subject: 'Issue 1',
          audience: 'EVERYONE',
          status: 'SENT',
          recipientCount: 2,
          sentCount: 2,
          deliveredCount: 2,
          openCount: 1,
        },
      });
      await db.emailDelivery.createMany({
        data: [
          {
            sendId: send.id,
            subscriberId: victim.id,
            messageId: `msg-v-${randomUUID()}`,
            sentAt: new Date(),
          },
          {
            sendId: send.id,
            subscriberId: survivor.id,
            messageId: `msg-s-${randomUUID()}`,
            sentAt: new Date(),
          },
        ],
      });
      await db.emailEvent.createMany({
        data: [
          { sendId: send.id, subscriberId: victim.id, type: 'DELIVERED' },
          { sendId: send.id, subscriberId: victim.id, type: 'OPENED' },
          { sendId: send.id, subscriberId: survivor.id, type: 'DELIVERED' },
        ],
      });
      await db.welcomeEmail.createMany({
        data: [
          { subscriberId: victim.id, publicationId: pubId, status: 'SENT' },
          { subscriberId: survivor.id, publicationId: pubId, status: 'SENT' },
        ],
      });
      const engVictimId = randomUUID();
      const engSurvivorId = randomUUID();
      await db.$executeRaw`
        INSERT INTO engagement_deliveries
          (id, publication_id, subscriber_id, source, campaign_key, sent_at, open_tracking, click_tracking)
        VALUES
          (${engVictimId}::uuid, ${pubId}::uuid, ${victim.id}::uuid, 'LIVE', 'c1', now(), true, true),
          (${engSurvivorId}::uuid, ${pubId}::uuid, ${survivor.id}::uuid, 'LIVE', 'c1', now(), true, true)
      `;
      await db.$executeRaw`
        INSERT INTO engagement_delivery_events (delivery_id, event_key, kind, occurred_at)
        VALUES
          (${engVictimId}::uuid, 'ev1', 'OPENED', now()),
          (${engSurvivorId}::uuid, 'ev1', 'OPENED', now())
      `;

      const res = await post(owner, bulkUrl(pubId, targetSeg.id), {
        action: 'delete',
        confirmed: true,
      }).expect(200);
      expect(res.body).toEqual({ count: 1 });

      // Victim and all dependent records are gone.
      expect(
        await db.subscriber.findUnique({ where: { id: victim.id } }),
      ).toBeNull();
      expect(
        await db.segmentMember.count({
          where: { publicationId: pubId, subscriberId: victim.id },
        }),
      ).toBe(0);
      expect(
        await db.segmentMembershipChange.count({
          where: { publicationId: pubId, subscriberId: victim.id },
        }),
      ).toBe(0);
      expect(
        await db.subscriberTag.count({
          where: { publicationId: pubId, subscriberId: victim.id },
        }),
      ).toBe(0);
      expect(
        await db.emailDelivery.count({ where: { subscriberId: victim.id } }),
      ).toBe(0);
      expect(
        await db.emailEvent.count({ where: { subscriberId: victim.id } }),
      ).toBe(0);
      expect(
        await db.welcomeEmail.count({ where: { subscriberId: victim.id } }),
      ).toBe(0);
      const [engLeft] = await db.$queryRaw<{ c: number }[]>`
        SELECT count(*)::int AS c FROM engagement_deliveries WHERE subscriber_id = ${victim.id}::uuid
      `;
      expect(engLeft.c).toBe(0);
      const [engEvLeft] = await db.$queryRaw<{ c: number }[]>`
        SELECT count(*)::int AS c FROM engagement_delivery_events WHERE delivery_id = ${engVictimId}::uuid
      `;
      expect(engEvLeft.c).toBe(0);

      // Shared resources and survivor remain intact.
      expect(
        await db.segment.findUnique({ where: { id: targetSeg.id } }),
      ).not.toBeNull();
      expect(await db.tag.findUnique({ where: { id: tag.id } })).not.toBeNull();
      const sendAfter = await db.emailSend.findUniqueOrThrow({
        where: { id: send.id },
      });
      expect(sendAfter.recipientCount).toBe(2);
      expect(sendAfter.sentCount).toBe(2);
      expect(sendAfter.deliveredCount).toBe(2);
      expect(sendAfter.openCount).toBe(1);

      expect(
        await db.subscriber.findUnique({ where: { id: survivor.id } }),
      ).not.toBeNull();
      expect(
        await db.segmentMember.count({
          where: { publicationId: pubId, segmentId: otherSeg.id },
        }),
      ).toBe(1);
      expect(
        await db.emailDelivery.count({ where: { subscriberId: survivor.id } }),
      ).toBe(1);
      expect(
        await db.emailEvent.count({ where: { subscriberId: survivor.id } }),
      ).toBe(1);
      expect(
        await db.welcomeEmail.count({ where: { subscriberId: survivor.id } }),
      ).toBe(1);
      const [engSurv] = await db.$queryRaw<{ c: number }[]>`
        SELECT count(*)::int AS c FROM engagement_delivery_events WHERE delivery_id = ${engSurvivorId}::uuid
      `;
      expect(engSurv.c).toBe(1);
    });
    it('keeps delivery_signals working for other readers after a bulk delete, also on the same connection', async () => {
      const { id: pubId } = await createPublication();
      const victim = await createSubscriber(pubId, {
        email: 'sig-victim@del.test',
      });
      const survivor = await createSubscriber(pubId, {
        email: 'sig-survivor@del.test',
      });
      const seg = await createSegment(pubId, { memberIds: [victim.id] });
      const send = await db.emailSend.create({
        data: {
          publicationId: pubId,
          subject: 'Signals',
          audience: 'EVERYONE',
          status: 'SENT',
        },
      });
      await db.emailDelivery.createMany({
        data: [
          {
            sendId: send.id,
            subscriberId: victim.id,
            messageId: `sig-v-${randomUUID()}`,
            sentAt: new Date(),
          },
          {
            sendId: send.id,
            subscriberId: survivor.id,
            messageId: `sig-s-${randomUUID()}`,
            sentAt: new Date(),
          },
        ],
      });
      await db.emailEvent.create({
        data: { sendId: send.id, subscriberId: victim.id, type: 'DELIVERED' },
      });

      const singleConn = new PrismaClient({
        adapter: new PrismaPg({
          connectionString: process.env.DATABASE_URL!,
          max: 1,
        }),
      });
      try {
        const t1 = new Date('2026-01-01T10:00:00.000Z');
        const t2 = new Date('2026-01-01T12:00:00.000Z');
        const key = {
          sendId_subscriberId: { sendId: send.id, subscriberId: survivor.id },
        };

        const deletePid = await singleConn.$transaction(async (tx) => {
          const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`
            SELECT pg_backend_pid() AS pid
          `;
          await runBulkAction(tx, pubId, seg.id, {
            action: 'delete',
            confirmed: true,
          });
          const [{ flag }] = await tx.$queryRaw<{ flag: string | null }[]>`
            SELECT current_setting('app.skip_delivery_signals', true) AS flag
          `;
          expect(flag).toBe('on');
          // While still in the bulk-delete transaction, the trigger is skipped.
          const skipped = await tx.emailEvent.create({
            data: {
              sendId: send.id,
              subscriberId: survivor.id,
              type: 'OPENED',
              occurredAt: t1,
              lastOpenedAt: t1,
            },
          });
          expect(
            await tx.emailDelivery.findUniqueOrThrow({
              where: key,
              select: { openedAt: true },
            }),
          ).toEqual({ openedAt: null });
          await tx.emailEvent.delete({ where: { id: skipped.id } });
          return pid;
        });

        // Confirm the next statements reuse the exact same backend connection
        // and the transaction-local flag is no longer 'on'.
        const [{ pid: afterPid, flag: afterFlag }] = await singleConn.$queryRaw<
          { pid: number; flag: string | null }[]
        >`
          SELECT
            pg_backend_pid() AS pid,
            current_setting('app.skip_delivery_signals', true) AS flag
        `;
        expect(afterPid).toBe(deletePid);
        expect(afterFlag).not.toBe('on');

        // Insert updates delivery signals.
        const created = await singleConn.emailEvent.create({
          data: {
            sendId: send.id,
            subscriberId: survivor.id,
            type: 'OPENED',
            occurredAt: t1,
            lastOpenedAt: t1,
          },
        });
        expect(
          await singleConn.emailDelivery.findUniqueOrThrow({
            where: key,
            select: { openedAt: true, lastOpenedAt: true },
          }),
        ).toEqual({ openedAt: t1, lastOpenedAt: t1 });

        // Update refreshes delivery signals.
        await singleConn.emailEvent.update({
          where: { id: created.id },
          data: { lastOpenedAt: t2 },
        });
        expect(
          await singleConn.emailDelivery.findUniqueOrThrow({
            where: key,
            select: { openedAt: true, lastOpenedAt: true },
          }),
        ).toEqual({ openedAt: t1, lastOpenedAt: t2 });

        // Delete clears delivery signals.
        await singleConn.emailEvent.delete({ where: { id: created.id } });
        expect(
          await singleConn.emailDelivery.findUniqueOrThrow({
            where: key,
            select: { openedAt: true, lastOpenedAt: true },
          }),
        ).toEqual({ openedAt: null, lastOpenedAt: null });
      } finally {
        await singleConn.$disconnect();
      }
    });
  });

  describe('roles, scoping, validation, and rollback', () => {
    it('enforces all four roles for all four actions', async () => {
      const { id: pubId } = await createPublication([
        { user: admin, role: 'ADMIN' },
        { user: member, role: 'EDITOR' },
        { user: contributor, role: 'WRITER' },
      ]);
      const seg = await createSegment(pubId);
      const cases: [TestUser, object, number][] = [
        [owner, { action: 'tag', tag: 'a' }, 200],
        [admin, { action: 'tag', tag: 'a' }, 200],
        [member, { action: 'tag', tag: 'a' }, 200],
        [contributor, { action: 'tag', tag: 'a' }, 403],

        [owner, { action: 'untag', tag: 'a' }, 200],
        [admin, { action: 'untag', tag: 'a' }, 200],
        [member, { action: 'untag', tag: 'a' }, 200],
        [contributor, { action: 'untag', tag: 'a' }, 403],

        [owner, { action: 'unsubscribe', confirmed: true }, 200],
        [admin, { action: 'unsubscribe', confirmed: true }, 200],
        [member, { action: 'unsubscribe', confirmed: true }, 403],
        [contributor, { action: 'unsubscribe', confirmed: true }, 403],

        [owner, { action: 'delete', confirmed: true }, 200],
        [admin, { action: 'delete', confirmed: true }, 200],
        [member, { action: 'delete', confirmed: true }, 403],
        [contributor, { action: 'delete', confirmed: true }, 403],
      ];

      for (const [user, body, expectedStatus] of cases) {
        const res = await post(user, bulkUrl(pubId, seg.id), body);
        expect(res.status).toBe(expectedStatus);
        if (expectedStatus === 403) expect(res.body.code).toBe('forbidden');
      }
    });

    it('rejects missing, foreign and system_key segments, and isolates publications sharing an address', async () => {
      const { id: pubA } = await createPublication();
      const { id: pubB } = await createPublication();
      const sharedEmail = 'shared@iso.test';
      const subA = await createSubscriber(pubA, { email: sharedEmail });
      const subB = await createSubscriber(pubB, { email: sharedEmail });
      const segA = await createSegment(pubA, { memberIds: [subA.id] });
      const segB = await createSegment(pubB, { memberIds: [subB.id] });
      const systemSeg = await createSegment(pubA, {
        type: 'DYNAMIC',
        systemKey: 'sys_paid',
        memberIds: [subA.id],
      });

      const missing = await post(owner, bulkUrl(pubA, randomUUID()), {
        action: 'tag',
        tag: 'x',
      }).expect(404);
      expect(missing.body.code).toBe('segment_not_found');

      const foreign = await post(owner, bulkUrl(pubA, segB.id), {
        action: 'delete',
        confirmed: true,
      }).expect(404);
      expect(foreign.body.code).toBe('segment_not_found');

      const preset = await post(owner, bulkUrl(pubA, systemSeg.id), {
        action: 'tag',
        tag: 'x',
      }).expect(404);
      expect(preset.body.code).toBe('segment_not_found');

      // Delete in pubA does not affect pubB's subscriber with the same address.
      await post(owner, bulkUrl(pubA, segA.id), {
        action: 'delete',
        confirmed: true,
      }).expect(200);
      expect(
        await db.subscriber.findUnique({ where: { id: subA.id } }),
      ).toBeNull();
      expect(
        await db.subscriber.findUnique({ where: { id: subB.id } }),
      ).not.toBeNull();
    });

    it('rejects a bulk action if the caller loses their role while waiting for the lock', async () => {
      const { id: pubId } = await createPublication([
        { user: admin, role: 'ADMIN' },
      ]);
      const sub = await createSubscriber(pubId, { email: 'wait@role.test' });
      const seg = await createSegment(pubId, { memberIds: [sub.id] });

      let pending: Promise<request.Response> | undefined;
      try {
        await db.$transaction(async (tx) => {
          const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`
            SELECT pg_backend_pid() AS pid FROM publications
            WHERE id = ${pubId}::uuid FOR NO KEY UPDATE
          `;
          pending = post(admin, bulkUrl(pubId, seg.id), {
            action: 'delete',
            confirmed: true,
          }).then((res) => res);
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
              publicationId_userId: { publicationId: pubId, userId: admin.id },
            },
            data: { role: 'EDITOR' },
          });
        });

        const res = await pending!;
        expect(res.status).toBe(403);
        expect(res.body.code).toBe('forbidden');
        expect(
          await db.subscriber.findUnique({ where: { id: sub.id } }),
        ).not.toBeNull();
      } finally {
        await pending?.catch(() => {});
      }
    });

    it('rejects a bulk unsubscribe if the caller is demoted while waiting', async () => {
      const { id: pubId } = await createPublication([
        { user: admin, role: 'ADMIN' },
      ]);
      const sub = await createSubscriber(pubId, {
        email: 'wait-unsub@role.test',
        status: 'ACTIVE',
      });
      const seg = await createSegment(pubId, { memberIds: [sub.id] });

      let pending: Promise<request.Response> | undefined;
      try {
        await db.$transaction(async (tx) => {
          const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`
            SELECT pg_backend_pid() AS pid FROM publications
            WHERE id = ${pubId}::uuid FOR NO KEY UPDATE
          `;
          pending = post(admin, bulkUrl(pubId, seg.id), {
            action: 'unsubscribe',
            confirmed: true,
          }).then((res) => res);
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
              publicationId_userId: { publicationId: pubId, userId: admin.id },
            },
            data: { role: 'EDITOR' },
          });
        });

        const res = await pending!;
        expect(res.status).toBe(403);
        expect(res.body.code).toBe('forbidden');
        expect(
          (await db.subscriber.findUniqueOrThrow({ where: { id: sub.id } }))
            .status,
        ).toBe('ACTIVE');
      } finally {
        await pending?.catch(() => {});
      }
    });

    it('rejects every invalid body with 400 validation_failed', async () => {
      const { id: pubId } = await createPublication();
      const seg = await createSegment(pubId);
      const invalidBodies = [
        {},
        { action: 'unknown' },
        { action: 'tag' },
        { action: 'tag', tag: '' },
        { action: 'tag', tag: '   ' },
        { action: 'tag', tag: 'a'.repeat(81) },
        { action: 'tag', tag: 'bad\0tag' },
        { action: 'tag', tag: 'ok', confirmed: true },
        { action: 'tag', tag: 'ok', extra: 1 },
        { action: 'untag' },
        { action: 'untag', tag: '   ' },
        { action: 'untag', tag: 'ok', extra: 1 },
        { action: 'unsubscribe' },
        { action: 'unsubscribe', confirmed: false },
        { action: 'unsubscribe', confirmed: 'true' },
        { action: 'unsubscribe', confirmed: true, tag: 'x' },
        { action: 'unsubscribe', confirmed: true, extra: 1 },
        { action: 'delete' },
        { action: 'delete', confirmed: false },
        { action: 'delete', tag: 'x' },
        { action: 'delete', confirmed: true, tag: 'x' },
        { action: 'delete', confirmed: true, extra: 1 },
      ];

      for (const body of invalidBodies) {
        const res = await post(owner, bulkUrl(pubId, seg.id), body);
        expect(res.status, JSON.stringify(body)).toBe(400);
        expect(res.body.code).toBe('validation_failed');
      }
    });

    it('rolls everything back when a failure happens midway through delete', async () => {
      const { id: pubId } = await createPublication();
      const sub = await createSubscriber(pubId, {
        email: 'rollback@fail.test',
        status: 'BOUNCED',
      });
      const seg = await createSegment(pubId, { memberIds: [sub.id] });
      const send = await db.emailSend.create({
        data: {
          publicationId: pubId,
          subject: 'Rollback test',
          audience: 'EVERYONE',
          status: 'SENT',
        },
      });
      await db.emailDelivery.create({
        data: { sendId: send.id, subscriberId: sub.id, sentAt: new Date() },
      });
      await db.emailEvent.create({
        data: { sendId: send.id, subscriberId: sub.id, type: 'DELIVERED' },
      });
      const preview = await post(
        owner,
        `${transfersBase(pubId)}/preview`,
        upload('email\nfresh@fail.test'),
      ).expect(200);

      // Install a trigger that fails right at the final DELETE FROM subscribers step.
      const triggerName = `fail_delete_${suffix.replace(/-/g, '_')}`;
      const fnName = `${triggerName}_fn`;
      await db.$executeRawUnsafe(`
        CREATE OR REPLACE FUNCTION ${fnName}() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF OLD.id = '${sub.id}'::uuid THEN
            RAISE EXCEPTION 'simulated mid-transaction failure';
          END IF;
          RETURN OLD;
        END $$;
      `);
      await db.$executeRawUnsafe(`
        CREATE TRIGGER ${triggerName}
        BEFORE DELETE ON subscribers
        FOR EACH ROW EXECUTE FUNCTION ${fnName}();
      `);
      try {
        const res = await post(owner, bulkUrl(pubId, seg.id), {
          action: 'delete',
          confirmed: true,
        });
        expect(res.status).toBe(500);
      } finally {
        await db.$executeRawUnsafe(
          `DROP TRIGGER IF EXISTS ${triggerName} ON subscribers`,
        );
        await db.$executeRawUnsafe(`DROP FUNCTION IF EXISTS ${fnName}()`);
      }

      // Nothing was changed: subscriber, deliveries, events, open preview and do_not_send are all intact.
      expect(
        await db.subscriber.findUnique({ where: { id: sub.id } }),
      ).not.toBeNull();
      expect(
        await db.emailDelivery.count({ where: { subscriberId: sub.id } }),
      ).toBe(1);
      expect(
        await db.emailEvent.count({ where: { subscriberId: sub.id } }),
      ).toBe(1);
      expect(
        await db.subscriberTransfer.findUnique({
          where: { id: preview.body.id as string },
        }),
      ).not.toBeNull();
      expect(await findDoNotSendRows(pubId)).toHaveLength(0);
    });
  });

  describe('open import previews cancelled on delete', () => {
    it('cancels publication-wide and segment previews (including new->signed up->deleted) while keeping completed receipts', async () => {
      const { id: pubId, slug } = await createPublication([], {
        publishedSite: true,
      });
      const existing = await createSubscriber(pubId, {
        email: 'existing@prev.test',
      });
      const targetSeg = await createSegment(pubId, {
        memberIds: [existing.id],
      });
      const manualSeg = await createSegment(pubId, { type: 'MANUAL' });

      // Completed receipt to verify it stays after delete.
      const doneBody = upload('email\ncompleted@prev.test');
      const donePreview = await post(
        owner,
        `${transfersBase(pubId)}/preview`,
        doneBody,
      ).expect(200);
      await post(
        owner,
        `${transfersBase(pubId)}/${donePreview.body.id}/commit`,
        { ...doneBody, confirmed: true },
      ).expect(200);

      // Open publication-wide preview with an address that is NEW at preview time.
      const pubBody = upload('email\nnew-then-deleted@prev.test');
      const pubPreview = await post(
        owner,
        `${transfersBase(pubId)}/preview`,
        pubBody,
      ).expect(200);
      expect(pubPreview.body.ready).toBe(1);

      // Open segment preview too.
      const segBody = upload('email\nseg-import@prev.test', {
        segmentId: manualSeg.id,
      });
      const segPreview = await post(
        owner,
        `${transfersBase(pubId)}/preview`,
        segBody,
      ).expect(200);
      expect(segPreview.body.ready).toBe(1);

      // The address signs up, joins the segment, and gets deleted.
      await request(app.getHttpServer())
        .post(`/v1/public/sites/${slug}/subscribe`)
        .send({ email: 'new-then-deleted@prev.test' })
        .expect(204);
      const signedUp = await db.subscriber.findFirstOrThrow({
        where: { publicationId: pubId, email: 'new-then-deleted@prev.test' },
      });
      await db.segmentMember.create({
        data: {
          publicationId: pubId,
          segmentId: targetSeg.id,
          subscriberId: signedUp.id,
        },
      });

      await post(owner, bulkUrl(pubId, targetSeg.id), {
        action: 'delete',
        confirmed: true,
      }).expect(200);

      // Neither open preview can be committed now.
      const pubCommit = await post(
        owner,
        `${transfersBase(pubId)}/${pubPreview.body.id}/commit`,
        { ...pubBody, confirmed: true },
      ).expect(404);
      expect(pubCommit.body.code).toBe('transfer_not_found');

      const segCommit = await post(
        owner,
        `${transfersBase(pubId)}/${segPreview.body.id}/commit`,
        { ...segBody, confirmed: true },
      ).expect(404);
      expect(segCommit.body.code).toBe('transfer_not_found');

      // Completed receipt is preserved.
      expect(
        await db.subscriberTransfer.findUnique({
          where: { id: donePreview.body.id as string },
        }),
      ).not.toBeNull();
    });
  });

  describe('do_not_send opt-out list', () => {
    it('records non-ACTIVE statuses without storing readable addresses and blocks imports only in that publication', async () => {
      const { id: pubA } = await createPublication();
      const { id: pubB } = await createPublication();
      const manualA = await createSegment(pubA, { type: 'MANUAL' });

      const active = await createSubscriber(pubA, {
        email: 'active@opt.test',
        status: 'ACTIVE',
      });
      const unsub = await createSubscriber(pubA, {
        email: 'unsub@opt.test',
        status: 'UNSUBSCRIBED',
      });
      const bounced = await createSubscriber(pubA, {
        email: 'bounced@opt.test',
        status: 'BOUNCED',
      });
      const complained = await createSubscriber(pubA, {
        email: 'complained@opt.test',
        status: 'COMPLAINED',
      });
      const suppressed = await createSubscriber(pubA, {
        email: 'suppressed@opt.test',
        status: 'SUPPRESSED',
      });
      const seg = await createSegment(pubA, {
        memberIds: [
          active.id,
          unsub.id,
          bounced.id,
          complained.id,
          suppressed.id,
        ],
      });

      await post(owner, bulkUrl(pubA, seg.id), {
        action: 'delete',
        confirmed: true,
      }).expect(200);

      // 4 non-ACTIVE recorded; ACTIVE is not.
      const rows = await findDoNotSendRows(pubA);
      expect(rows).toHaveLength(4);
      expect(rows.map((r) => r.reason).sort()).toEqual([
        'BOUNCED',
        'COMPLAINED',
        'SUPPRESSED',
        'UNSUBSCRIBED',
      ]);
      // No readable address stored anywhere in the row.
      for (const row of rows) {
        expect(row.emailHash.length).toBe(32);
        const asText = Buffer.from(row.emailHash).toString('utf8');
        expect(asText).not.toContain('@opt.test');
      }
      expect(await lookupDoNotSend(pubA, 'active@opt.test')).toBeNull();
      expect((await lookupDoNotSend(pubA, 'unsub@opt.test'))?.reason).toBe(
        'UNSUBSCRIBED',
      );
      expect((await lookupDoNotSend(pubA, 'bounced@opt.test'))?.reason).toBe(
        'BOUNCED',
      );
      expect((await lookupDoNotSend(pubA, 'complained@opt.test'))?.reason).toBe(
        'COMPLAINED',
      );
      expect((await lookupDoNotSend(pubA, 'suppressed@opt.test'))?.reason).toBe(
        'SUPPRESSED',
      );

      // Publication-wide audience preview: active is ready, opt-outs are blocked,
      // and rows already excluded by CSV status or tier stay excluded.
      const pubPreview = await post(
        owner,
        `${transfersBase(pubA)}/preview`,
        upload(
          [
            'email,status,tier',
            'active@opt.test,active,free',
            'unsub@opt.test,active,free',
            'bounced@opt.test,active,free',
            'complained@opt.test,unsubscribed,free',
            'suppressed@opt.test,active,paid',
          ].join('\n'),
          { mapping: { email: 0, status: 1, tier: 2 } },
        ),
      ).expect(200);
      expect(pubPreview.body.ready).toBe(1);
      expect(pubPreview.body.issues).toEqual([
        { row: 2, code: 'blocked' },
        { row: 3, code: 'blocked' },
        { row: 4, code: 'excluded' },
        { row: 5, code: 'excluded' },
      ]);

      // Manual segment audience preview: blocked for opt-outs, paid non-subscriber stays excluded.
      const segPreview = await post(
        owner,
        `${transfersBase(pubA)}/preview`,
        upload(
          [
            'email,tier',
            'active@opt.test,free',
            'unsub@opt.test,free',
            'bounced@opt.test,free',
            'complained@opt.test,paid',
          ].join('\n'),
          { segmentId: manualA.id, mapping: { email: 0, tier: 1 } },
        ),
      ).expect(200);
      expect(segPreview.body.ready).toBe(1);
      expect(segPreview.body.issues).toEqual([
        { row: 2, code: 'blocked' },
        { row: 3, code: 'blocked' },
        { row: 4, code: 'excluded' },
      ]);

      // Suppression mode is unchanged (still ready to write a suppression record).
      const suppPreview = await post(
        owner,
        `${transfersBase(pubA)}/preview`,
        upload('email\nbounced@opt.test', { mode: 'suppression' }),
      ).expect(200);
      expect(suppPreview.body.ready).toBe(1);
      expect(suppPreview.body.issues).toEqual([]);

      // Another publication is unaffected by pubA's opt-out list.
      const otherPreview = await post(
        owner,
        `${transfersBase(pubB)}/preview`,
        upload('email\nbounced@opt.test\nunsub@opt.test'),
      ).expect(200);
      expect(otherPreview.body.ready).toBe(2);
      expect(otherPreview.body.issues).toEqual([]);
    });

    it('handles website signup for UNSUBSCRIBED vs harder opt-outs, existing UNSUBSCRIBED rows, and other publications', async () => {
      const { id: pubId, slug } = await createPublication([], {
        welcomeEmailEnabled: true,
        publishedSite: true,
        onboarding: true,
      });
      const { id: pubB, slug: slugB } = await createPublication([], {
        publishedSite: true,
      });
      const existing = await createSubscriber(pubId, {
        email: 'existing@web.test',
        status: 'ACTIVE',
      });
      const unsub = await createSubscriber(pubId, {
        email: 'unsub@web.test',
        status: 'UNSUBSCRIBED',
      });
      const bounced = await createSubscriber(pubId, {
        email: 'bounced@web.test',
        status: 'BOUNCED',
      });
      const complained = await createSubscriber(pubId, {
        email: 'complained@web.test',
        status: 'COMPLAINED',
      });
      const suppressed = await createSubscriber(pubId, {
        email: 'suppressed@web.test',
        status: 'SUPPRESSED',
      });
      const seg = await createSegment(pubId, {
        memberIds: [unsub.id, bounced.id, complained.id, suppressed.id],
      });
      await post(owner, bulkUrl(pubId, seg.id), {
        action: 'delete',
        confirmed: true,
      }).expect(200);

      // Baseline response for an already-existing address.
      const existingRes = await request(app.getHttpServer())
        .post(`/v1/public/sites/${slug}/subscribe`)
        .send({ email: existing.email })
        .expect(204);
      expect(existingRes.headers['x-subscriber-onboarding-path']).toBe(
        '/welcome',
      );
      expect(existingRes.headers['x-subscriber-onboarding-token']).toBeTruthy();

      // UNSUBSCRIBED can sign up again: becomes ACTIVE, queues welcome email, removes do_not_send entry.
      const unsubRes = await request(app.getHttpServer())
        .post(`/v1/public/sites/${slug}/subscribe`)
        .send({ email: 'unsub@web.test' })
        .expect(204);
      expect(unsubRes.headers['x-subscriber-onboarding-path']).toBe('/welcome');
      const resubscribed = await db.subscriber.findFirst({
        where: { publicationId: pubId, email: 'unsub@web.test' },
      });
      expect(resubscribed?.status).toBe('ACTIVE');
      expect(
        await db.welcomeEmail.findUnique({
          where: { subscriberId: resubscribed!.id },
        }),
      ).not.toBeNull();
      expect(await lookupDoNotSend(pubId, 'unsub@web.test')).toBeNull();

      // BOUNCED, COMPLAINED, SUPPRESSED stay off with the same response shape.
      for (const email of [
        'bounced@web.test',
        'complained@web.test',
        'suppressed@web.test',
      ]) {
        const res = await request(app.getHttpServer())
          .post(`/v1/public/sites/${slug}/subscribe`)
          .send({ email })
          .expect(204);
        expect(res.headers['x-subscriber-onboarding-path']).toBe('/welcome');
        expect(res.headers['x-subscriber-onboarding-token']).toBeTruthy();
        expect(
          await db.subscriber.findFirst({
            where: { publicationId: pubId, email },
          }),
        ).toBeNull();
      }
      expect(
        await db.welcomeEmail.count({ where: { publicationId: pubId } }),
      ).toBe(1);

      // Existing row with status UNSUBSCRIBED + BOUNCED in do_not_send: must NOT reactivate.
      const staleUnsub = await createSubscriber(pubId, {
        email: 'bounced@web.test',
        status: 'UNSUBSCRIBED',
      });
      await request(app.getHttpServer())
        .post(`/v1/public/sites/${slug}/subscribe`)
        .send({ email: 'bounced@web.test' })
        .expect(204);
      expect(
        (
          await db.subscriber.findUniqueOrThrow({
            where: { id: staleUnsub.id },
          })
        ).status,
      ).toBe('UNSUBSCRIBED');

      // Another publication lets the same address sign up freely.
      await request(app.getHttpServer())
        .post(`/v1/public/sites/${slugB}/subscribe`)
        .send({ email: 'bounced@web.test' })
        .expect(204);
      expect(
        await db.subscriber.findFirst({
          where: { publicationId: pubB, email: 'bounced@web.test' },
        }),
      ).not.toBeNull();
    });

    it('reactivates an existing UNSUBSCRIBED row and clears an UNSUBSCRIBED do_not_send entry on signup', async () => {
      const { id: pubId, slug } = await createPublication([], {
        welcomeEmailEnabled: true,
        publishedSite: true,
      });
      const email = 'both-unsub@web.test';
      const first = await createSubscriber(pubId, {
        email,
        status: 'UNSUBSCRIBED',
        unsubscribedAt: new Date('2025-01-02T00:00:00.000Z'),
      });
      const seg = await createSegment(pubId, { memberIds: [first.id] });
      await post(owner, bulkUrl(pubId, seg.id), {
        action: 'delete',
        confirmed: true,
      }).expect(200);
      expect((await lookupDoNotSend(pubId, email))?.reason).toBe(
        'UNSUBSCRIBED',
      );

      // An UNSUBSCRIBED subscriber row also exists for the same address.
      const row = await createSubscriber(pubId, {
        email,
        status: 'UNSUBSCRIBED',
        unsubscribedAt: new Date('2025-02-03T00:00:00.000Z'),
      });

      await request(app.getHttpServer())
        .post(`/v1/public/sites/${slug}/subscribe`)
        .send({ email })
        .expect(204);

      expect(
        await db.subscriber.findUniqueOrThrow({
          where: { id: row.id },
          select: { status: true, unsubscribedAt: true },
        }),
      ).toEqual({ status: 'ACTIVE', unsubscribedAt: null });
      expect(await lookupDoNotSend(pubId, email)).toBeNull();
      expect(
        await db.welcomeEmail.count({ where: { publicationId: pubId } }),
      ).toBe(0);
    });

    it('blocks a website signup racing with a delete of a BOUNCED subscriber', async () => {
      const { id: pubId, slug } = await createPublication([], {
        welcomeEmailEnabled: true,
        publishedSite: true,
      });
      const bounced = await createSubscriber(pubId, {
        email: 'race-bounced@web.test',
        status: 'BOUNCED',
      });
      const seg = await createSegment(pubId, { memberIds: [bounced.id] });

      // Hold the delete transaction open after it has deleted the subscriber and
      // written do_not_send, before commit. Signup's insert blocks on the deleted
      // unique key, then reads do_not_send after the insert and stays off.
      let signupReq: Promise<request.Response> | undefined;
      try {
        await db.$transaction(async (tx) => {
          const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`
            SELECT pg_backend_pid() AS pid
          `;
          await runBulkAction(tx, pubId, seg.id, {
            action: 'delete',
            confirmed: true,
          });
          signupReq = request(app.getHttpServer())
            .post(`/v1/public/sites/${slug}/subscribe`)
            .send({ email: 'race-bounced@web.test' })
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
        });

        const signupRes = await signupReq!;
        expect(signupRes.status).toBe(204);
        expect(
          await db.subscriber.findFirst({
            where: { publicationId: pubId, email: 'race-bounced@web.test' },
          }),
        ).toBeNull();
        expect(
          await db.welcomeEmail.count({ where: { publicationId: pubId } }),
        ).toBe(0);
      } finally {
        await signupReq?.catch(() => {});
      }
    });

    it('retries signup insert when a locked UNSUBSCRIBED row is deleted while waiting', async () => {
      const { id: pubId, slug } = await createPublication([], {
        welcomeEmailEnabled: true,
        publishedSite: true,
      });
      const email = 'race-unsub-lock@web.test';
      const unsub = await createSubscriber(pubId, {
        email,
        status: 'UNSUBSCRIBED',
      });
      const seg = await createSegment(pubId, { memberIds: [unsub.id] });

      let signupReq: Promise<request.Response> | undefined;
      try {
        await db.$transaction(async (tx) => {
          const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`
            SELECT pg_backend_pid() AS pid FROM subscribers
            WHERE id = ${unsub.id}::uuid FOR UPDATE
          `;
          signupReq = request(app.getHttpServer())
            .post(`/v1/public/sites/${slug}/subscribe`)
            .send({ email })
            .then((res) => res);
          // Signup's first insert sees the existing row, then blocks on SELECT ... FOR UPDATE.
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
          await runBulkAction(tx, pubId, seg.id, {
            action: 'delete',
            confirmed: true,
          });
        });

        const signupRes = await signupReq!;
        expect(signupRes.status).toBe(204);
        const recreated = await db.subscriber.findFirst({
          where: { publicationId: pubId, email },
        });
        expect(recreated?.status).toBe('ACTIVE');
        expect(await lookupDoNotSend(pubId, email)).toBeNull();
        expect(
          await db.welcomeEmail.findUnique({
            where: { subscriberId: recreated!.id },
          }),
        ).not.toBeNull();
      } finally {
        await signupReq?.catch(() => {});
      }
    });

    it('upgrades UNSUBSCRIBED to stronger reasons and never downgrades stronger reasons to UNSUBSCRIBED', async () => {
      const { id: pubId } = await createPublication();

      // Upgrade UNSUBSCRIBED -> BOUNCED.
      const u1 = await createSubscriber(pubId, {
        email: 'upgrade@rule.test',
        status: 'UNSUBSCRIBED',
      });
      const seg = await createSegment(pubId, { memberIds: [u1.id] });
      await post(owner, bulkUrl(pubId, seg.id), {
        action: 'delete',
        confirmed: true,
      }).expect(200);
      expect((await lookupDoNotSend(pubId, 'upgrade@rule.test'))?.reason).toBe(
        'UNSUBSCRIBED',
      );

      const b1 = await createSubscriber(pubId, {
        email: 'upgrade@rule.test',
        status: 'BOUNCED',
      });
      await db.segmentMember.create({
        data: { publicationId: pubId, segmentId: seg.id, subscriberId: b1.id },
      });
      await post(owner, bulkUrl(pubId, seg.id), {
        action: 'delete',
        confirmed: true,
      }).expect(200);
      expect((await lookupDoNotSend(pubId, 'upgrade@rule.test'))?.reason).toBe(
        'BOUNCED',
      );

      // Never downgrade BOUNCED, COMPLAINED or SUPPRESSED to UNSUBSCRIBED.
      for (const strong of ['BOUNCED', 'COMPLAINED', 'SUPPRESSED'] as const) {
        const email = `keep-${strong.toLowerCase()}@rule.test`;
        const first = await createSubscriber(pubId, { email, status: strong });
        await db.segmentMember.create({
          data: {
            publicationId: pubId,
            segmentId: seg.id,
            subscriberId: first.id,
          },
        });
        await post(owner, bulkUrl(pubId, seg.id), {
          action: 'delete',
          confirmed: true,
        }).expect(200);
        expect((await lookupDoNotSend(pubId, email))?.reason).toBe(strong);

        const second = await createSubscriber(pubId, {
          email,
          status: 'UNSUBSCRIBED',
        });
        await db.segmentMember.create({
          data: {
            publicationId: pubId,
            segmentId: seg.id,
            subscriberId: second.id,
          },
        });
        await post(owner, bulkUrl(pubId, seg.id), {
          action: 'delete',
          confirmed: true,
        }).expect(200);
        expect((await lookupDoNotSend(pubId, email))?.reason).toBe(strong);
      }
    });
  });

  describe('newsletter sending, SES events, and welcome emails during bulk actions', () => {
    async function createQueuedSend(pubId: string) {
      return db.emailSend.create({
        data: {
          publicationId: pubId,
          subject: 'Breaking news',
          audience: 'EVERYONE',
          status: 'QUEUED',
          html: '<p>Hello {{first_name}}</p><a href="{{unsubscribe_url}}">Unsub</a>',
          fromAddress: '"News" <news@example.test>',
          trackOpens: true,
          trackClicks: true,
        },
      });
    }

    it('finishes cleanly when readers are deleted or unsubscribed mid-send, skips them, emails nobody twice, and keeps counts consistent', async () => {
      const { id: pubId } = await createPublication();
      const s1 = await createSubscriber(pubId, {
        id: '01900000-0000-7000-8000-000000000001',
        email: 's1@send.test',
      });
      const s2 = await createSubscriber(pubId, {
        id: '01900000-0000-7000-8000-000000000002',
        email: 's2@send.test',
      });
      const s3 = await createSubscriber(pubId, {
        id: '01900000-0000-7000-8000-000000000003',
        email: 's3@send.test',
      });
      const s4 = await createSubscriber(pubId, {
        id: '01900000-0000-7000-8000-000000000004',
        email: 's4@send.test',
      });
      const s5 = await createSubscriber(pubId, {
        id: '01900000-0000-7000-8000-000000000005',
        email: 's5@send.test',
      });
      const segDeleteInFlight = await createSegment(pubId, {
        memberIds: [s1.id],
      });
      const segUnsubNext = await createSegment(pubId, { memberIds: [s2.id] });
      const segDeleteNext = await createSegment(pubId, { memberIds: [s3.id] });
      const segDeleteOnFail = await createSegment(pubId, {
        memberIds: [s4.id],
      });

      const send = await createQueuedSend(pubId);
      const originalSend = subscriberMailer.send.bind(subscriberMailer);
      const deliveredTo: string[] = [];
      vi.spyOn(subscriberMailer, 'send').mockImplementation(
        async (message, recipient, opts) => {
          deliveredTo.push(recipient.email);
          if (recipient.id === s1.id) {
            // While s1's email is going out: delete s1 (in flight), unsubscribe s2 (claimed), delete s3 (claimed).
            await post(owner, bulkUrl(pubId, segDeleteInFlight.id), {
              action: 'delete',
              confirmed: true,
            }).expect(200);
            await post(owner, bulkUrl(pubId, segUnsubNext.id), {
              action: 'unsubscribe',
              confirmed: true,
            }).expect(200);
            await post(owner, bulkUrl(pubId, segDeleteNext.id), {
              action: 'delete',
              confirmed: true,
            }).expect(200);
          }
          if (recipient.id === s4.id) {
            // Delete s4 while their email fails.
            await post(owner, bulkUrl(pubId, segDeleteOnFail.id), {
              action: 'delete',
              confirmed: true,
            }).expect(200);
            throw new Error('simulated delivery failure');
          }
          return originalSend(message, recipient, opts);
        },
      );

      expect(await newsletters.work()).toBe(true);

      // s1 (sent), s4 (failed), s5 (sent) were attempted; s2 (unsubscribed) and s3 (deleted) were skipped.
      expect(deliveredTo).toEqual([
        's1@send.test',
        's4@send.test',
        's5@send.test',
      ]);
      // Nobody was emailed twice.
      expect(new Set(deliveredTo).size).toBe(deliveredTo.length);

      const done = await db.emailSend.findUniqueOrThrow({
        where: { id: send.id },
      });
      expect(done.status).toBe('SENT');
      expect(done.sentCount).toBe(2); // s1 + s5
      expect(done.failedCount).toBe(1); // s4
      // Only s5 still has an email_deliveries row (s2's unsent claim was removed; s1, s3, s4 were deleted),
      // so recipientCount must not fall below sentCount + failedCount (3).
      expect(done.recipientCount).toBe(3);
      expect(
        await db.emailDelivery.findMany({
          where: { sendId: send.id },
          select: { subscriberId: true },
        }),
      ).toEqual([{ subscriberId: s5.id }]);
    });

    it('skips a reader deleted between loading the batch and claiming without failing the batch', async () => {
      const { id: pubId } = await createPublication();
      const s1 = await createSubscriber(pubId, { email: 'gone@claim.test' });
      const s2 = await createSubscriber(pubId, { email: 'stays@claim.test' });
      const seg = await createSegment(pubId, { memberIds: [s1.id] });
      const send = await createQueuedSend(pubId);

      const originalFindMany = db.subscriber.findMany.bind(db.subscriber);
      let intercepted = false;
      vi.spyOn(db.subscriber, 'findMany').mockImplementation((async (
        args: Parameters<typeof originalFindMany>[0],
      ) => {
        const result = await originalFindMany(args);
        if (!intercepted && result.some((r) => r.id === s1.id)) {
          intercepted = true;
          await post(owner, bulkUrl(pubId, seg.id), {
            action: 'delete',
            confirmed: true,
          }).expect(200);
        }
        return result;
      }) as typeof originalFindMany);

      expect(await newsletters.work()).toBe(true);

      const done = await db.emailSend.findUniqueOrThrow({
        where: { id: send.id },
      });
      expect(done.status).toBe('SENT');
      expect(done.sentCount).toBe(1);
      expect(done.failedCount).toBe(0);
      expect(done.recipientCount).toBe(1);
      expect(
        mailbox
          .filter({ subject: /Breaking news/ })
          .map((m) => m.to[0].address),
      ).toEqual([s2.email]);
    });

    it('waits past 5 s for a long bulk delete while recording a send result and still finishes the batch', async () => {
      const { id: pubId } = await createPublication();
      const s1 = await createSubscriber(pubId, {
        id: '01900000-0000-7000-8000-000000000011',
        email: 'long-s1@send.test',
      });
      const s2 = await createSubscriber(pubId, {
        id: '01900000-0000-7000-8000-000000000012',
        email: 'long-s2@send.test',
      });
      const seg = await createSegment(pubId, { memberIds: [s1.id] });
      const send = await createQueuedSend(pubId);

      let releaseDelete: (() => void) | undefined;
      let deleteTx: Promise<void> | undefined;
      let releaser: Promise<void> | undefined;
      let lockedSendWhileWaiting = false;
      const deliveredTo: string[] = [];
      const originalSend = subscriberMailer.send.bind(subscriberMailer);

      vi.spyOn(subscriberMailer, 'send').mockImplementation(
        async (message, recipient, opts) => {
          deliveredTo.push(recipient.email);
          if (recipient.id === s1.id) {
            let markReady!: (pid: number) => void;
            let failReady!: (err: unknown) => void;
            const ready = new Promise<number>((resolve, reject) => {
              markReady = resolve;
              failReady = reject;
            });
            const hold = new Promise<void>((resolve) => {
              releaseDelete = resolve;
            });
            deleteTx = db
              .$transaction(
                async (tx) => {
                  const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`
                    SELECT pg_backend_pid() AS pid
                  `;
                  await runBulkAction(tx, pubId, seg.id, {
                    action: 'delete',
                    confirmed: true,
                  });
                  markReady(pid);
                  await hold;
                },
                { timeout: 20_000 },
              )
              .catch((err: unknown) => {
                failReady(err);
                throw err;
              });
            deleteTx.catch(() => {});

            const deletePid = await ready;
            // Wait until the newsletter result statement is blocked on the delete,
            // verify email_sends is not held locked while waiting, then hold >5 s
            // past Prisma's default transaction timeout before releasing.
            releaser = (async () => {
              try {
                await vi.waitFor(
                  async () => {
                    const [{ blocked }] = await db.$queryRaw<
                      { blocked: number }[]
                    >`
                      SELECT count(*)::int AS blocked FROM pg_stat_activity
                      WHERE ${deletePid}::int = ANY(pg_blocking_pids(pid))
                    `;
                    expect(blocked).toBe(1);
                  },
                  { timeout: 3000, interval: 20 },
                );
                await db.$transaction(async (tx) => {
                  const rows = await tx.$queryRaw<{ id: string }[]>`
                    SELECT id FROM email_sends
                    WHERE id = ${send.id}::uuid
                    FOR UPDATE NOWAIT
                  `;
                  expect(rows).toEqual([{ id: send.id }]);
                  lockedSendWhileWaiting = true;
                });
                await new Promise((r) => setTimeout(r, 5_500));
              } finally {
                releaseDelete?.();
              }
            })();
            releaser.catch(() => {});
          }
          return originalSend(message, recipient, opts);
        },
      );

      try {
        expect(await newsletters.work()).toBe(true);
        await releaser;
        await deleteTx;
      } finally {
        releaseDelete?.();
        await Promise.allSettled([releaser, deleteTx]);
      }

      expect(lockedSendWhileWaiting).toBe(true);
      expect(deliveredTo).toEqual([s1.email, s2.email]);
      const done = await db.emailSend.findUniqueOrThrow({
        where: { id: send.id },
      });
      expect(done.status).toBe('SENT');
      expect(done.sentCount).toBe(2);
      expect(done.failedCount).toBe(0);
      expect(done.recipientCount).toBe(2);
      expect(
        await db.subscriber.findUnique({ where: { id: s1.id } }),
      ).toBeNull();
    }, 25_000);

    it('upgrades an UNSUBSCRIBED reader on complaint or bounce (keeping unsubscribed_at), so delete + signup stays off', async () => {
      const { id: pubId, slug } = await createPublication([], {
        welcomeEmailEnabled: true,
        publishedSite: true,
      });
      const unsubAt = new Date('2025-03-04T05:06:07.000Z');
      const complainer = await createSubscriber(pubId, {
        email: 'unsub-then-spam@ev.test',
        status: 'UNSUBSCRIBED',
        unsubscribedAt: unsubAt,
      });
      const welcomeBouncer = await createSubscriber(pubId, {
        email: 'unsub-welcome-bounce@ev.test',
        status: 'UNSUBSCRIBED',
        unsubscribedAt: unsubAt,
      });
      const alreadyBounced = await createSubscriber(pubId, {
        email: 'stay-bounced@ev.test',
        status: 'BOUNCED',
        unsubscribedAt: unsubAt,
      });
      const alreadySuppressed = await createSubscriber(pubId, {
        email: 'stay-suppressed@ev.test',
        status: 'SUPPRESSED',
      });
      const send = await db.emailSend.create({
        data: {
          publicationId: pubId,
          subject: 'Last issue',
          audience: 'EVERYONE',
          status: 'SENT',
        },
      });
      const complaintMsg = `msg-c-${randomUUID()}`;
      const stayBouncedMsg = `msg-b-${randomUUID()}`;
      const staySuppressedMsg = `msg-s-${randomUUID()}`;
      const welcomeMsg = `msg-w-${randomUUID()}`;
      await db.emailDelivery.createMany({
        data: [
          {
            sendId: send.id,
            subscriberId: complainer.id,
            messageId: complaintMsg,
            sentAt: new Date(),
          },
          {
            sendId: send.id,
            subscriberId: alreadyBounced.id,
            messageId: stayBouncedMsg,
            sentAt: new Date(),
          },
          {
            sendId: send.id,
            subscriberId: alreadySuppressed.id,
            messageId: staySuppressedMsg,
            sentAt: new Date(),
          },
        ],
      });
      await db.welcomeEmail.create({
        data: {
          subscriberId: welcomeBouncer.id,
          publicationId: pubId,
          status: 'SENT',
          messageId: welcomeMsg,
        },
      });

      // Newsletter complaint upgrades UNSUBSCRIBED -> COMPLAINED and preserves unsubscribed_at.
      await events.record({
        eventType: 'Complaint',
        mail: { messageId: complaintMsg },
      });
      expect(
        await db.subscriber.findUniqueOrThrow({
          where: { id: complainer.id },
          select: { status: true, unsubscribedAt: true },
        }),
      ).toEqual({ status: 'COMPLAINED', unsubscribedAt: unsubAt });

      // Welcome email permanent bounce upgrades UNSUBSCRIBED -> BOUNCED and preserves unsubscribed_at.
      await events.record({
        eventType: 'Bounce',
        mail: { messageId: welcomeMsg },
        bounce: { bounceType: 'Permanent' },
      });
      expect(
        await db.subscriber.findUniqueOrThrow({
          where: { id: welcomeBouncer.id },
          select: { status: true, unsubscribedAt: true },
        }),
      ).toEqual({ status: 'BOUNCED', unsubscribedAt: unsubAt });

      // BOUNCED and SUPPRESSED stay as they are.
      await events.record({
        eventType: 'Complaint',
        mail: { messageId: stayBouncedMsg },
      });
      await events.record({
        eventType: 'Bounce',
        mail: { messageId: staySuppressedMsg },
        bounce: { bounceType: 'Permanent' },
      });
      expect(
        (
          await db.subscriber.findUniqueOrThrow({
            where: { id: alreadyBounced.id },
          })
        ).status,
      ).toBe('BOUNCED');
      expect(
        (
          await db.subscriber.findUniqueOrThrow({
            where: { id: alreadySuppressed.id },
          })
        ).status,
      ).toBe('SUPPRESSED');

      // Delete the complained subscriber, verify do_not_send stores COMPLAINED,
      // and confirm a website signup stays off.
      const seg = await createSegment(pubId, { memberIds: [complainer.id] });
      await post(owner, bulkUrl(pubId, seg.id), {
        action: 'delete',
        confirmed: true,
      }).expect(200);
      expect(
        (await lookupDoNotSend(pubId, 'unsub-then-spam@ev.test'))?.reason,
      ).toBe('COMPLAINED');

      await request(app.getHttpServer())
        .post(`/v1/public/sites/${slug}/subscribe`)
        .send({ email: 'unsub-then-spam@ev.test' })
        .expect(204);
      expect(
        await db.subscriber.findFirst({
          where: { publicationId: pubId, email: 'unsub-then-spam@ev.test' },
        }),
      ).toBeNull();
      expect(
        await db.welcomeEmail.count({
          where: {
            publicationId: pubId,
            subscriberId: { not: welcomeBouncer.id },
          },
        }),
      ).toBe(0);
    });

    it('ignores SES events for deleted readers and lets the welcome email worker cope with deletes', async () => {
      const { id: pubId } = await createPublication([], {
        welcomeEmailEnabled: true,
      });
      const sub = await createSubscriber(pubId, { email: 'ses@del.test' });
      const send = await db.emailSend.create({
        data: {
          publicationId: pubId,
          subject: 'Hi',
          audience: 'EVERYONE',
          status: 'SENT',
        },
      });
      const messageId = `ses-del-${randomUUID()}`;
      await db.emailDelivery.create({
        data: {
          sendId: send.id,
          subscriberId: sub.id,
          messageId,
          sentAt: new Date(),
        },
      });
      await db.welcomeEmail.create({
        data: { subscriberId: sub.id, publicationId: pubId, status: 'QUEUED' },
      });
      const seg = await createSegment(pubId, { memberIds: [sub.id] });

      // Intercept emailDelivery.findUnique to delete the subscriber between lookup and transaction.
      const originalFindUnique = db.emailDelivery.findUnique.bind(
        db.emailDelivery,
      );
      let deletedOnce = false;
      vi.spyOn(db.emailDelivery, 'findUnique').mockImplementation((async (
        args: Parameters<typeof originalFindUnique>[0],
      ) => {
        const delivery = await originalFindUnique(args);
        if (!deletedOnce && args?.where?.messageId === messageId) {
          deletedOnce = true;
          await post(owner, bulkUrl(pubId, seg.id), {
            action: 'delete',
            confirmed: true,
          }).expect(200);
        }
        return delivery;
      }) as unknown as typeof originalFindUnique);

      // SES event arriving while subscriber is deleted finishes cleanly without throwing.
      await expect(
        events.record({
          eventType: 'Bounce',
          mail: { messageId },
          bounce: { bounceType: 'Permanent' },
        }),
      ).resolves.toBeUndefined();
      expect(deletedOnce).toBe(true);
      expect(
        await db.subscriber.findUnique({ where: { id: sub.id } }),
      ).toBeNull();
      expect(await db.emailEvent.count({ where: { sendId: send.id } })).toBe(0);
      expect(
        (await db.emailSend.findUniqueOrThrow({ where: { id: send.id } }))
          .bounceCount,
      ).toBe(0);

      // Welcome email worker also copes cleanly if a subscriber is deleted while sending.
      const sub2 = await createSubscriber(pubId, { email: 'wel@del.test' });
      await db.welcomeEmail.create({
        data: { subscriberId: sub2.id, publicationId: pubId, status: 'QUEUED' },
      });
      const seg2 = await createSegment(pubId, { memberIds: [sub2.id] });
      const originalMailSend = subscriberMailer.send.bind(subscriberMailer);
      vi.spyOn(subscriberMailer, 'send').mockImplementation(
        async (message, recipient, opts) => {
          if (recipient.id === sub2.id) {
            await post(owner, bulkUrl(pubId, seg2.id), {
              action: 'delete',
              confirmed: true,
            }).expect(200);
          }
          return originalMailSend(message, recipient, opts);
        },
      );
      while (await welcomes.work()) {
        // Drain any earlier queued welcome emails as well as sub2.
      }
      expect(
        await db.welcomeEmail.findUnique({ where: { subscriberId: sub2.id } }),
      ).toBeNull();
    });

    it('does not hold the delivery row while an event waits on a subscriber row being deleted', async () => {
      const { id: pubId } = await createPublication();
      const sub = await createSubscriber(pubId, { email: 'lock-ord@ev.test' });
      const send = await db.emailSend.create({
        data: {
          publicationId: pubId,
          subject: 'Lock order',
          audience: 'EVERYONE',
          status: 'SENT',
        },
      });
      const messageId = `lock-ord-${randomUUID()}`;
      await db.emailDelivery.create({
        data: {
          sendId: send.id,
          subscriberId: sub.id,
          messageId,
          sentAt: new Date(),
        },
      });

      let pending: Promise<void> | undefined;
      try {
        await db.$transaction(async (tx) => {
          const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`
            SELECT pg_backend_pid() AS pid FROM subscribers
            WHERE id = ${sub.id}::uuid FOR UPDATE
          `;
          pending = events.record({
            eventType: 'Open',
            mail: { messageId },
          });
          pending.catch(() => {});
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
          const lockedDelivery = await tx.$queryRaw<{ ok: number }[]>`
            SELECT 1 AS ok FROM email_deliveries
            WHERE send_id = ${send.id}::uuid
              AND subscriber_id = ${sub.id}::uuid
            FOR UPDATE NOWAIT
          `;
          expect(lockedDelivery).toEqual([{ ok: 1 }]);
        });
        await pending;
      } finally {
        await pending?.catch(() => {});
      }

      expect(
        await db.emailEvent.count({
          where: { sendId: send.id, subscriberId: sub.id, type: 'OPENED' },
        }),
      ).toBe(1);
    });

    it('backfills historical complaints and bounces on UNSUBSCRIBED readers via the migration SQL', async () => {
      const { id: pubId } = await createPublication();
      const oldUnsubAt = new Date('2025-01-10T00:00:00.000Z');
      const oldUpdatedAt = new Date('2025-01-11T00:00:00.000Z');
      const send = await db.emailSend.create({
        data: {
          publicationId: pubId,
          subject: 'Historical',
          audience: 'EVERYONE',
          status: 'SENT',
        },
      });

      const unsubComplaint = await createSubscriber(pubId, {
        email: 'hist-complaint@mig.test',
        status: 'UNSUBSCRIBED',
        unsubscribedAt: oldUnsubAt,
      });
      const unsubBounce = await createSubscriber(pubId, {
        email: 'hist-bounce@mig.test',
        status: 'UNSUBSCRIBED',
        unsubscribedAt: oldUnsubAt,
      });
      const unsubBoth = await createSubscriber(pubId, {
        email: 'hist-both@mig.test',
        status: 'UNSUBSCRIBED',
        unsubscribedAt: oldUnsubAt,
      });
      const unsubNeither = await createSubscriber(pubId, {
        email: 'hist-neither@mig.test',
        status: 'UNSUBSCRIBED',
        unsubscribedAt: oldUnsubAt,
      });
      const activeBounce = await createSubscriber(pubId, {
        email: 'hist-active-bounce@mig.test',
        status: 'ACTIVE',
      });

      const allIds = [
        unsubComplaint.id,
        unsubBounce.id,
        unsubBoth.id,
        unsubNeither.id,
        activeBounce.id,
      ];
      await db.$executeRaw`
        UPDATE subscribers
        SET updated_at = ${oldUpdatedAt}
        WHERE id = ANY(${allIds}::uuid[])
      `;
      await db.emailDelivery.createMany({
        data: allIds.map((subscriberId) => ({
          sendId: send.id,
          subscriberId,
          sentAt: oldUnsubAt,
        })),
      });
      await db.emailEvent.createMany({
        data: [
          {
            sendId: send.id,
            subscriberId: unsubComplaint.id,
            type: 'COMPLAINED',
          },
          { sendId: send.id, subscriberId: unsubBounce.id, type: 'BOUNCED' },
          { sendId: send.id, subscriberId: unsubBoth.id, type: 'BOUNCED' },
          { sendId: send.id, subscriberId: unsubBoth.id, type: 'COMPLAINED' },
          {
            sendId: send.id,
            subscriberId: unsubNeither.id,
            type: 'DELIVERED',
          },
          { sendId: send.id, subscriberId: activeBounce.id, type: 'BOUNCED' },
        ],
      });

      const sql = readFileSync(
        join(
          import.meta.dirname,
          '../prisma/migrations/20261224140000_backfill_unsubscribed_suppressions/migration.sql',
        ),
        'utf8',
      );
      await db.$executeRawUnsafe(sql);

      const load = (id: string) =>
        db.subscriber.findUniqueOrThrow({
          where: { id },
          select: { status: true, unsubscribedAt: true, updatedAt: true },
        });

      const afterComplaint = await load(unsubComplaint.id);
      expect(afterComplaint.status).toBe('COMPLAINED');
      expect(afterComplaint.unsubscribedAt).toEqual(oldUnsubAt);
      expect(afterComplaint.updatedAt.getTime()).toBeGreaterThan(
        oldUpdatedAt.getTime(),
      );

      const afterBounce = await load(unsubBounce.id);
      expect(afterBounce.status).toBe('BOUNCED');
      expect(afterBounce.unsubscribedAt).toEqual(oldUnsubAt);
      expect(afterBounce.updatedAt.getTime()).toBeGreaterThan(
        oldUpdatedAt.getTime(),
      );

      const afterBoth = await load(unsubBoth.id);
      expect(afterBoth.status).toBe('COMPLAINED');
      expect(afterBoth.unsubscribedAt).toEqual(oldUnsubAt);
      expect(afterBoth.updatedAt.getTime()).toBeGreaterThan(
        oldUpdatedAt.getTime(),
      );

      const afterNeither = await load(unsubNeither.id);
      expect(afterNeither.status).toBe('UNSUBSCRIBED');
      expect(afterNeither.unsubscribedAt).toEqual(oldUnsubAt);
      expect(afterNeither.updatedAt).toEqual(oldUpdatedAt);

      const afterActive = await load(activeBounce.id);
      expect(afterActive.status).toBe('ACTIVE');
      expect(afterActive.updatedAt).toEqual(oldUpdatedAt);
    });
  });
});
