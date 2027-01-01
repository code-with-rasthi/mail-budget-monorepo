import { createHmac, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { parse } from 'csv-parse/sync';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { EmailEventsService } from '../src/email/email-events.service.js';
import type {
  MemberRole,
  Prisma,
  SegmentType,
} from '../src/generated/prisma/client.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';

const origin = process.env.WEB_ORIGIN ?? 'http://localhost:3000';
const suffix = 'segment-transfers-' + Date.now().toString(36);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

type TestUser = { id: string; cookie: string };

const upload = (csv: string, overrides: Record<string, unknown> = {}) => ({
  csv,
  format: 'generic',
  mode: 'audience',
  mapping: { email: 0 },
  ...overrides,
});

function parseCsv(text: string): string[][] {
  return parse(text, { bom: true, skip_empty_lines: true });
}

describe('Segment transfers (e2e)', () => {
  let app: INestApplication<App>;
  let db: PrismaService;
  let events: EmailEventsService;
  let owner: TestUser;
  let admin: TestUser;
  let member: TestUser; // EDITOR
  let contributor: TestUser; // WRITER
  const publications: string[] = [];

  const transfersBase = (pubId: string) =>
    '/v1/publications/' + pubId + '/subscriber-transfers';
  const segmentsBase = (pubId: string) =>
    '/v1/publications/' + pubId + '/segments';

  const post = (user: TestUser, url: string, body: unknown, from = origin) =>
    request(app.getHttpServer())
      .post(url)
      .set('Cookie', user.cookie)
      .set('Origin', from)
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
    welcomeEmailEnabled = false,
  ) {
    const id = randomUUID();
    publications.push(id);
    await db.publication.create({
      data: {
        id,
        slug: id,
        name: 'Test ' + id.slice(0, 8),
        members: {
          create: [
            { userId: owner.id, role: 'OWNER' },
            ...members.map(({ user, role }) => ({ userId: user.id, role })),
          ],
        },
        emailSettings: {
          create: { fromName: 'News', welcomeEmailEnabled },
        },
      },
    });
    return id;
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
        ...(rules ? { rules } : {}),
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

  async function createNewsletter(
    publicationId: string,
    to: string[],
    {
      opens = true,
      clicks = true,
      sentAt,
    }: {
      opens?: boolean | null;
      clicks?: boolean | null;
      sentAt: Date;
    },
  ) {
    const messages = new Map(to.map((id) => [id, randomUUID()]));
    const { id } = await db.emailSend.create({
      data: {
        publicationId,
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
    const record = (readerId: string, event: object) =>
      events.record({ mail: { messageId: messages.get(readerId) }, ...event });
    return {
      id,
      delivered: (readerId: string, at = sentAt) =>
        record(readerId, {
          eventType: 'Delivery',
          delivery: { timestamp: at.toISOString() },
        }),
      opened: (readerId: string, at = new Date(sentAt.getTime() + 60_000)) =>
        record(readerId, {
          eventType: 'Open',
          open: { timestamp: at.toISOString() },
        }),
      clicked: (
        readerId: string,
        url = 'https://example.test/post',
        at = new Date(sentAt.getTime() + 120_000),
      ) =>
        record(readerId, {
          eventType: 'Click',
          click: { timestamp: at.toISOString(), link: url },
        }),
    };
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = setupApp(moduleRef.createNestApplication({ bodyParser: false }));
    await app.init();
    db = app.get(PrismaService);
    events = app.get(EmailEventsService);
    [owner, admin, member, contributor] = await Promise.all([
      signup('owner'),
      signup('admin'),
      signup('member'),
      signup('contributor'),
    ]);
  });

  beforeEach(() => {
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
      if (publications.length) {
        await db.publication.deleteMany({
          where: { id: { in: publications } },
        });
      }
      await db.user.deleteMany({
        where: { email: { endsWith: `@${suffix}.test` } },
      });
    } finally {
      await app.close();
    }
  });

  it('imports a mixed CSV into a manual segment with exact preview, commit, history, and immutability', async () => {
    const pubId = await createPublication([], true);
    const existingFree = await createSubscriber(pubId, {
      email: 'existing-free@example.test',
      name: 'Original Free',
      status: 'ACTIVE',
      tier: 'FREE',
      source: 'WEBSITE',
      metadata: { keep: 'free' },
    });
    const alreadyMember = await createSubscriber(pubId, {
      email: 'already-member@example.test',
      name: 'Already Here',
      status: 'ACTIVE',
      tier: 'FREE',
    });
    const unsub = await createSubscriber(pubId, {
      email: 'unsub@example.test',
      status: 'UNSUBSCRIBED',
    });
    const unsubInSeg = await createSubscriber(pubId, {
      email: 'unsub-in-seg@example.test',
      status: 'UNSUBSCRIBED',
    });
    await createSubscriber(pubId, {
      email: 'bounced@example.test',
      status: 'BOUNCED',
    });
    await createSubscriber(pubId, {
      email: 'complained@example.test',
      status: 'COMPLAINED',
    });
    await createSubscriber(pubId, {
      email: 'suppressed@example.test',
      status: 'SUPPRESSED',
    });
    const paidExisting = await createSubscriber(pubId, {
      email: 'paid-existing@example.test',
      name: 'Original Paid',
      status: 'ACTIVE',
      tier: 'PAID',
      source: 'WEBSITE',
      metadata: { keep: 'paid' },
    });
    const paidAlready = await createSubscriber(pubId, {
      email: 'paid-already@example.test',
      status: 'ACTIVE',
      tier: 'PAID',
    });
    const activeBlockedInCsv = await createSubscriber(pubId, {
      email: 'active-csv-unsub@example.test',
      status: 'ACTIVE',
      tier: 'FREE',
    });

    const seg = await createSegment(pubId, {
      type: 'MANUAL',
      memberIds: [alreadyMember.id, unsubInSeg.id, paidAlready.id],
    });

    const csv = [
      'email,name,status,tier,subscribed_at,source',
      'new-free@example.test,New Free,active,free,2025-05-01,referral',
      'existing-free@example.test,Attempted Rename,active,free,2024-01-01,other',
      'already-member@example.test,Already,active,free,,',
      'unsub@example.test,Unsub,active,free,,',
      'unsub-in-seg@example.test,UnsubInSeg,active,free,,',
      'bounced@example.test,Bounced,active,free,,',
      'complained@example.test,Complained,active,free,,',
      'suppressed@example.test,Suppressed,active,free,,',
      'not-an-email,Bad,active,free,,',
      'NEW-FREE@example.test,New Free,active,free,2025-05-01,referral',
      'paid-new@example.test,Paid New,active,paid,,',
      'paid-existing@example.test,Renamed Paid,active,paid,,',
      'paid-already@example.test,Paid Already,active,premium,,',
      'active-csv-unsub@example.test,Csv Blocked,unsubscribed,free,,',
    ].join('\n');

    const body = upload(csv, {
      segmentId: seg.id,
      mapping: {
        email: 0,
        name: 1,
        status: 2,
        tier: 3,
        subscribedAt: 4,
        source: 5,
      },
    });

    const preview = await post(
      owner,
      transfersBase(pubId) + '/preview',
      body,
    ).expect(200);
    expect(preview.body).toMatchObject({
      total: 14,
      ready: 3,
      issues: [
        { row: 3, code: 'existing' },
        { row: 4, code: 'blocked', reason: 'unsubscribed' },
        { row: 5, code: 'blocked', reason: 'unsubscribed' },
        { row: 6, code: 'blocked' },
        { row: 7, code: 'blocked' },
        { row: 8, code: 'blocked' },
        { row: 9, code: 'invalid' },
        { row: 10, code: 'duplicate' },
        { row: 11, code: 'excluded' },
        { row: 13, code: 'existing' },
        { row: 14, code: 'excluded' },
      ],
    });

    // Preview writes nothing to subscribers, segment_members or changes.
    expect(
      await db.subscriber.findUnique({
        where: {
          publicationId_email: {
            publicationId: pubId,
            email: 'new-free@example.test',
          },
        },
      }),
    ).toBeNull();
    expect(
      await db.segmentMember.count({
        where: { publicationId: pubId, segmentId: seg.id },
      }),
    ).toBe(3);
    expect(
      await db.segmentMembershipChange.count({
        where: { publicationId: pubId, segmentId: seg.id },
      }),
    ).toBe(0);

    const committed = await post(
      owner,
      `${transfersBase(pubId)}/${preview.body.id}/commit`,
      { ...body, confirmed: true },
    ).expect(200);
    expect(committed.body).toEqual({
      applied: 3,
      skipped: 11,
      issues: [],
    });

    // Exact new subscriber created without welcome email, paid-new never created.
    const newFree = await db.subscriber.findUniqueOrThrow({
      where: {
        publicationId_email: {
          publicationId: pubId,
          email: 'new-free@example.test',
        },
      },
    });
    expect(newFree).toMatchObject({
      name: 'New Free',
      status: 'ACTIVE',
      tier: 'FREE',
      source: 'IMPORT',
    });
    expect(newFree.subscribedAt.toISOString()).toBe('2025-05-01T00:00:00.000Z');
    expect(
      await db.welcomeEmail.count({ where: { publicationId: pubId } }),
    ).toBe(0);
    expect(
      await db.subscriber.findUnique({
        where: {
          publicationId_email: {
            publicationId: pubId,
            email: 'paid-new@example.test',
          },
        },
      }),
    ).toBeNull();

    // Existing subscribers completely untouched.
    expect(
      await db.subscriber.findUniqueOrThrow({ where: { id: existingFree.id } }),
    ).toMatchObject({
      name: 'Original Free',
      status: 'ACTIVE',
      tier: 'FREE',
      source: 'WEBSITE',
      metadata: { keep: 'free' },
    });
    expect(
      await db.subscriber.findUniqueOrThrow({ where: { id: paidExisting.id } }),
    ).toMatchObject({
      name: 'Original Paid',
      status: 'ACTIVE',
      tier: 'PAID',
      source: 'WEBSITE',
      metadata: { keep: 'paid' },
    });
    expect(
      await db.subscriber.findUniqueOrThrow({ where: { id: unsub.id } }),
    ).toMatchObject({ status: 'UNSUBSCRIBED' });
    expect(
      await db.subscriber.findUniqueOrThrow({
        where: { id: activeBlockedInCsv.id },
      }),
    ).toMatchObject({ status: 'ACTIVE' });

    // Exact members in the segment.
    const members = await db.segmentMember.findMany({
      where: { publicationId: pubId, segmentId: seg.id },
      orderBy: { subscriberId: 'asc' },
    });
    expect(members.map((m) => m.subscriberId).sort()).toEqual(
      [
        alreadyMember.id,
        unsubInSeg.id,
        paidAlready.id,
        newFree.id,
        existingFree.id,
        paidExisting.id,
      ].sort(),
    );

    // Exactly one JOINED row per newly added member, matching joinedAt.
    const changes = await db.segmentMembershipChange.findMany({
      where: { publicationId: pubId, segmentId: seg.id },
      orderBy: { subscriberId: 'asc' },
    });
    expect(changes).toHaveLength(3);
    expect(changes.map((c) => c.subscriberId).sort()).toEqual(
      [newFree.id, existingFree.id, paidExisting.id].sort(),
    );
    expect(changes.every((c) => c.type === 'JOINED')).toBe(true);
    const sharedTimestamp = changes[0].occurredAt.toISOString();
    expect(
      changes.every((c) => c.occurredAt.toISOString() === sharedTimestamp),
    ).toBe(true);
    const addedMembers = members.filter((m) =>
      [newFree.id, existingFree.id, paidExisting.id].includes(m.subscriberId),
    );
    expect(
      addedMembers.every((m) => m.joinedAt.toISOString() === sharedTimestamp),
    ).toBe(true);

    // Segment metadata untouched.
    const updatedSeg = await db.segment.findUniqueOrThrow({
      where: { id: seg.id },
    });
    expect(updatedSeg.version).toBe(1);
    expect(updatedSeg.calculatedAt).toBeNull();
    expect(updatedSeg.rules).toBeNull();
  });

  it('imports a pasted email list with quoted values, mixed case and repeats', async () => {
    const pubId = await createPublication();
    const seg = await createSegment(pubId, { type: 'MANUAL' });
    const csv = [
      'email',
      '"First@Example.Test"',
      '"first@example.test"',
      '"Second@Example.Test"',
      '"not-valid"',
    ].join('\n');

    const inspected = await post(owner, transfersBase(pubId) + '/inspect', {
      csv,
      format: 'generic',
    }).expect(200);
    expect(inspected.body.suggested).toEqual({ email: 0 });
    expect(inspected.body.total).toBe(4);

    const body = upload(csv, {
      segmentId: seg.id,
      mapping: inspected.body.suggested,
    });
    const preview = await post(
      owner,
      transfersBase(pubId) + '/preview',
      body,
    ).expect(200);
    expect(preview.body).toMatchObject({
      total: 4,
      ready: 2,
      issues: [
        { row: 2, code: 'duplicate' },
        { row: 4, code: 'invalid' },
      ],
    });

    const commit = await post(
      owner,
      `${transfersBase(pubId)}/${preview.body.id}/commit`,
      { ...body, confirmed: true },
    ).expect(200);
    expect(commit.body).toEqual({ applied: 2, skipped: 2, issues: [] });

    const members = await db.segmentMember.findMany({
      where: { publicationId: pubId, segmentId: seg.id },
      include: { subscriber: { select: { email: true } } },
    });
    expect(members.map((m) => m.subscriber.email).sort()).toEqual([
      'first@example.test',
      'second@example.test',
    ]);
  });

  it('handles subscriber and segment state changes between preview and commit', async () => {
    const pubId = await createPublication();
    const seg = await createSegment(pubId, { type: 'MANUAL' });
    const goesUnsub = await createSubscriber(pubId, {
      email: 'goes-unsub@example.test',
      status: 'ACTIVE',
    });
    const paidDeleted = await createSubscriber(pubId, {
      email: 'paid-deleted@example.test',
      status: 'ACTIVE',
      tier: 'PAID',
    });
    // The file doesn't say these two already subscribe, or that one is paid.
    const freeDeleted = await createSubscriber(pubId, {
      email: 'free-deleted@example.test',
    });
    const upgradedDeleted = await createSubscriber(pubId, {
      email: 'upgraded-deleted@example.test',
      tier: 'PAID',
    });

    const csv = [
      'email,tier',
      'goes-unsub@example.test,free',
      'paid-deleted@example.test,paid',
      'signs-up-late@example.test,free',
      'already-raced@example.test,free',
      'stays-new@example.test,free',
      'free-deleted@example.test,free',
      'upgraded-deleted@example.test,free',
    ].join('\n');
    const body = upload(csv, {
      segmentId: seg.id,
      mapping: { email: 0, tier: 1 },
    });
    const preview = await post(
      owner,
      transfersBase(pubId) + '/preview',
      body,
    ).expect(200);
    expect(preview.body.ready).toBe(7);
    expect(preview.body.issues).toEqual([]);

    // Mutations between preview and commit:
    // 1. Unsubscribed
    await db.subscriber.update({
      where: { id: goesUnsub.id },
      data: { status: 'UNSUBSCRIBED', unsubscribedAt: new Date() },
    });
    // 2. Deleted: a commit must never bring a former subscriber back
    const deleted = [paidDeleted, freeDeleted, upgradedDeleted];
    await db.subscriber.deleteMany({
      where: { id: { in: deleted.map(({ id }) => id) } },
    });
    // 3. Signed up as ACTIVE via website
    const lateSignup = await createSubscriber(pubId, {
      email: 'signs-up-late@example.test',
      name: 'Website Reader',
      status: 'ACTIVE',
      source: 'WEBSITE',
    });
    // 4. Added by another import into the same segment
    const otherBody = upload('email\nalready-raced@example.test', {
      segmentId: seg.id,
    });
    const otherPreview = await post(
      owner,
      transfersBase(pubId) + '/preview',
      otherBody,
    ).expect(200);
    await post(
      owner,
      `${transfersBase(pubId)}/${otherPreview.body.id}/commit`,
      { ...otherBody, confirmed: true },
    ).expect(200);

    // Commit the original preview
    const commit = await post(
      owner,
      `${transfersBase(pubId)}/${preview.body.id}/commit`,
      { ...body, confirmed: true },
    ).expect(200);
    expect(commit.body).toEqual({
      applied: 2,
      skipped: 5,
      issues: [
        { row: 1, code: 'changed' },
        { row: 2, code: 'changed' },
        { row: 4, code: 'changed' },
        { row: 6, code: 'changed' },
        { row: 7, code: 'changed' },
      ],
    });

    expect(
      await db.subscriber.count({
        where: {
          publicationId: pubId,
          email: { in: deleted.map(({ email }) => email) },
        },
      }),
    ).toBe(0);
    // Late website signup was added and kept its website source & name
    expect(
      await db.subscriber.findUniqueOrThrow({ where: { id: lateSignup.id } }),
    ).toMatchObject({ name: 'Website Reader', source: 'WEBSITE' });
    // Already-raced has only 1 JOINED row total
    const racedSub = await db.subscriber.findUniqueOrThrow({
      where: {
        publicationId_email: {
          publicationId: pubId,
          email: 'already-raced@example.test',
        },
      },
    });
    expect(
      await db.segmentMembershipChange.count({
        where: {
          publicationId: pubId,
          segmentId: seg.id,
          subscriberId: racedSub.id,
        },
      }),
    ).toBe(1);

    // 5. Segment deleted between preview and commit
    const doomedSeg = await createSegment(pubId, { type: 'MANUAL' });
    const doomedBody = upload('email\nnever-created@example.test', {
      segmentId: doomedSeg.id,
    });
    const doomedPreview = await post(
      owner,
      transfersBase(pubId) + '/preview',
      doomedBody,
    ).expect(200);
    await db.segment.delete({ where: { id: doomedSeg.id } });
    const deletedCommit = await post(
      owner,
      `${transfersBase(pubId)}/${doomedPreview.body.id}/commit`,
      { ...doomedBody, confirmed: true },
    ).expect(404);
    expect(deletedCommit.body.code).toBe('segment_not_found');
    expect(
      await db.subscriber.findUnique({
        where: {
          publicationId_email: {
            publicationId: pubId,
            email: 'never-created@example.test',
          },
        },
      }),
    ).toBeNull();
  });

  it('keeps concurrent identical commits idempotent and deduplicates concurrent distinct imports', async () => {
    const pubId = await createPublication();
    const seg = await createSegment(pubId, { type: 'MANUAL' });

    const body = upload('email\none@example.test\ntwo@example.test', {
      segmentId: seg.id,
    });
    const preview = await post(
      owner,
      transfersBase(pubId) + '/preview',
      body,
    ).expect(200);
    const [first, second] = await Promise.all([
      post(owner, `${transfersBase(pubId)}/${preview.body.id}/commit`, {
        ...body,
        confirmed: true,
      }).expect(200),
      post(owner, `${transfersBase(pubId)}/${preview.body.id}/commit`, {
        ...body,
        confirmed: true,
      }).expect(200),
    ]);
    expect(first.body).toEqual({ applied: 2, skipped: 0, issues: [] });
    expect(second.body).toEqual(first.body);
    expect(
      await db.segmentMembershipChange.count({
        where: { publicationId: pubId, segmentId: seg.id },
      }),
    ).toBe(2);

    // Two different imports overlapping on shared@example.test at the same time
    const bodyA = upload('email\nonly-a@example.test\nshared@example.test', {
      segmentId: seg.id,
    });
    const bodyB = upload('email\nonly-b@example.test\nshared@example.test', {
      segmentId: seg.id,
    });
    const [prevA, prevB] = await Promise.all([
      post(owner, transfersBase(pubId) + '/preview', bodyA).expect(200),
      post(owner, transfersBase(pubId) + '/preview', bodyB).expect(200),
    ]);
    const [resA, resB] = await Promise.all([
      post(owner, `${transfersBase(pubId)}/${prevA.body.id}/commit`, {
        ...bodyA,
        confirmed: true,
      }).expect(200),
      post(owner, `${transfersBase(pubId)}/${prevB.body.id}/commit`, {
        ...bodyB,
        confirmed: true,
      }).expect(200),
    ]);
    expect(resA.body.applied + resB.body.applied).toBe(3);
    expect([resA.body.issues, resB.body.issues]).toContainEqual([]);
    expect([resA.body.issues, resB.body.issues]).toContainEqual([
      { row: 2, code: 'changed' },
    ]);
    expect(
      await db.segmentMember.count({
        where: { publicationId: pubId, segmentId: seg.id },
      }),
    ).toBe(5);
    expect(
      await db.segmentMembershipChange.count({
        where: { publicationId: pubId, segmentId: seg.id },
      }),
    ).toBe(5);
  });

  it('binds fingerprints to segmentId and preserves non-segment commits', async () => {
    const pubId = await createPublication();
    const segA = await createSegment(pubId, { type: 'MANUAL' });
    const segB = await createSegment(pubId, { type: 'MANUAL' });
    const csv = 'email\nbound@example.test';

    // Preview made for segA (sent uppercase to verify normalization)
    const segBodyA = upload(csv, { segmentId: segA.id.toUpperCase() });
    const segPreview = await post(
      owner,
      transfersBase(pubId) + '/preview',
      segBodyA,
    ).expect(200);

    // Cannot commit for segB or without segmentId
    const wrongSeg = await post(
      owner,
      `${transfersBase(pubId)}/${segPreview.body.id}/commit`,
      { ...upload(csv, { segmentId: segB.id }), confirmed: true },
    ).expect(409);
    expect(wrongSeg.body.code).toBe('preview_changed');

    const noSeg = await post(
      owner,
      `${transfersBase(pubId)}/${segPreview.body.id}/commit`,
      { ...upload(csv), confirmed: true },
    ).expect(409);
    expect(noSeg.body.code).toBe('preview_changed');

    // Commits with matching lowercase segmentId
    await post(owner, `${transfersBase(pubId)}/${segPreview.body.id}/commit`, {
      ...upload(csv, { segmentId: segA.id }),
      confirmed: true,
    }).expect(200);

    // Preview without segmentId cannot commit with segmentId, still commits without one
    const plainBody = upload('email\nplain@example.test');
    const plainPreview = await post(
      owner,
      transfersBase(pubId) + '/preview',
      plainBody,
    ).expect(200);

    const addedSeg = await post(
      owner,
      `${transfersBase(pubId)}/${plainPreview.body.id}/commit`,
      { ...plainBody, segmentId: segA.id, confirmed: true },
    ).expect(409);
    expect(addedSeg.body.code).toBe('preview_changed');

    const plainCommit = await post(
      owner,
      `${transfersBase(pubId)}/${plainPreview.body.id}/commit`,
      { ...plainBody, confirmed: true },
    ).expect(200);
    expect(plainCommit.body).toEqual({ applied: 1, skipped: 0, issues: [] });
  });

  it('commits a preview that was made before segment imports existed', async () => {
    const pubId = await createPublication();
    const csv = 'email,name\nearlier@example.test,Earlier';
    // Written out rather than imported: this is the format already in storage.
    const fingerprint = createHmac('sha256', process.env.JWT_SECRET!)
      .update('subscriber-transfer-preview:v1\0')
      .update(
        JSON.stringify([
          'generic',
          'audience',
          0,
          1,
          null,
          null,
          null,
          null,
          null,
          csv,
        ]),
      )
      .digest('hex');
    const { id } = await db.subscriberTransfer.create({
      data: {
        publicationId: pubId,
        actorId: owner.id,
        format: 'generic',
        operation: 'audience',
        fingerprint,
        eligibleRows: [1],
        expiresAt: new Date(Date.now() + HOUR),
      },
    });
    const commit = await post(owner, `${transfersBase(pubId)}/${id}/commit`, {
      ...upload(csv, { mapping: { email: 0, name: 1 } }),
      confirmed: true,
    }).expect(200);
    expect(commit.body).toEqual({ applied: 1, skipped: 0, issues: [] });
  });

  it('rejects invalid segment types, missing/protected/foreign segments, and invalid schema combinations', async () => {
    const pubId = await createPublication();
    const otherPubId = await createPublication();
    const rules = {
      match: 'all',
      conditions: [{ field: 'tier', operator: 'is', value: 'FREE' }],
      groups: [],
    };
    const dynamicSeg = await createSegment(pubId, { type: 'DYNAMIC', rules });
    const staticSeg = await createSegment(pubId, { type: 'STATIC', rules });
    const protectedSeg = await createSegment(pubId, {
      type: 'DYNAMIC',
      rules,
      systemKey: 'preset-free',
    });
    const foreignSeg = await createSegment(otherPubId, { type: 'MANUAL' });
    const missingId = randomUUID();

    // Schema validation 400s
    const supRes = await post(
      owner,
      transfersBase(pubId) + '/preview',
      upload('email\na@example.test', {
        mode: 'suppression',
        segmentId: dynamicSeg.id,
      }),
    ).expect(400);
    expect(supRes.body.code).toBe('validation_failed');

    const colsNoSeg = await post(owner, transfersBase(pubId) + '/export', {
      format: 'generic',
      audience: 'records',
      segmentColumns: ['identity'],
    }).expect(400);
    expect(colsNoSeg.body.code).toBe('validation_failed');

    const colsBeehiiv = await post(owner, transfersBase(pubId) + '/export', {
      format: 'beehiiv',
      audience: 'eligible',
      segmentId: dynamicSeg.id,
      segmentColumns: ['identity'],
    }).expect(400);
    expect(colsBeehiiv.body.code).toBe('validation_failed');

    // Preview errors: 400 for DYNAMIC and STATIC
    for (const seg of [dynamicSeg, staticSeg]) {
      const res = await post(
        owner,
        transfersBase(pubId) + '/preview',
        upload('email\na@example.test', { segmentId: seg.id }),
      ).expect(400);
      expect(res.body.code).toBe('invalid_segment_type');
    }

    // Preview errors: 404 for missing, protected, foreign
    for (const id of [missingId, protectedSeg.id, foreignSeg.id]) {
      const res = await post(
        owner,
        transfersBase(pubId) + '/preview',
        upload('email\na@example.test', { segmentId: id }),
      ).expect(404);
      expect(res.body.code).toBe('segment_not_found');
    }

    // Commit rechecks segment type and systemKey under lock
    const manualSeg = await createSegment(pubId, { type: 'MANUAL' });
    const body = upload('email\nrecheck@example.test', {
      segmentId: manualSeg.id,
    });
    const prev = await post(
      owner,
      transfersBase(pubId) + '/preview',
      body,
    ).expect(200);
    await db.segment.update({
      where: { id: manualSeg.id },
      data: { type: 'STATIC', rules },
    });
    const wrongType = await post(
      owner,
      `${transfersBase(pubId)}/${prev.body.id}/commit`,
      { ...body, confirmed: true },
    ).expect(400);
    expect(wrongType.body.code).toBe('invalid_segment_type');

    await db.segment.update({
      where: { id: manualSeg.id },
      data: { type: 'DYNAMIC', rules, systemKey: 'locked-preset' },
    });
    const protectedCommit = await post(
      owner,
      `${transfersBase(pubId)}/${prev.body.id}/commit`,
      { ...body, confirmed: true },
    ).expect(404);
    expect(protectedCommit.body.code).toBe('segment_not_found');

    // Export errors: 404 for missing and foreign; protected preset is readable like SegmentsService.members
    for (const id of [missingId, foreignSeg.id]) {
      const res = await post(owner, transfersBase(pubId) + '/export', {
        format: 'generic',
        audience: 'records',
        segmentId: id,
      }).expect(404);
      expect(res.body.code).toBe('segment_not_found');
    }
    const presetExport = await post(owner, transfersBase(pubId) + '/export', {
      format: 'generic',
      audience: 'records',
      segmentId: protectedSeg.id,
    }).expect(200);
    expect(presetExport.body.count).toBe(0);
  });

  it('enforces roles, post-preview demotion, and 30-minute session freshness', async () => {
    const pubId = await createPublication([
      { user: admin, role: 'ADMIN' },
      { user: member, role: 'EDITOR' },
      { user: contributor, role: 'WRITER' },
    ]);
    const seg = await createSegment(pubId, { type: 'MANUAL' });
    const body = upload('email\nrole-check@example.test', {
      segmentId: seg.id,
    });

    // Contributor refused everywhere
    await post(contributor, transfersBase(pubId) + '/preview', body).expect(
      403,
    );
    await post(contributor, transfersBase(pubId) + '/export', {
      format: 'generic',
      audience: 'eligible',
      segmentId: seg.id,
    }).expect(403);

    // Member imports, cannot export
    const memberPrev = await post(
      member,
      transfersBase(pubId) + '/preview',
      body,
    ).expect(200);
    await post(member, `${transfersBase(pubId)}/${memberPrev.body.id}/commit`, {
      ...body,
      confirmed: true,
    }).expect(200);
    for (const audience of ['eligible', 'records'] as const) {
      await post(member, transfersBase(pubId) + '/export', {
        format: 'generic',
        audience,
        segmentId: seg.id,
      }).expect(403);
    }

    // Role lost after preview
    const demoteBody = upload('email\nafter-demotion@example.test', {
      segmentId: seg.id,
    });
    const demotePrev = await post(
      member,
      transfersBase(pubId) + '/preview',
      demoteBody,
    ).expect(200);
    await db.publicationMember.update({
      where: {
        publicationId_userId: { publicationId: pubId, userId: member.id },
      },
      data: { role: 'WRITER' },
    });
    await post(member, `${transfersBase(pubId)}/${demotePrev.body.id}/commit`, {
      ...demoteBody,
      confirmed: true,
    }).expect(403);
    expect(
      await db.subscriber.findUnique({
        where: {
          publicationId_email: {
            publicationId: pubId,
            email: 'after-demotion@example.test',
          },
        },
      }),
    ).toBeNull();

    // Admin does both
    const adminBody = upload('email\nfrom-admin@example.test', {
      segmentId: seg.id,
    });
    const adminPrev = await post(
      admin,
      transfersBase(pubId) + '/preview',
      adminBody,
    ).expect(200);
    await post(admin, `${transfersBase(pubId)}/${adminPrev.body.id}/commit`, {
      ...adminBody,
      confirmed: true,
    }).expect(200);
    const adminExport = await post(admin, transfersBase(pubId) + '/export', {
      format: 'generic',
      audience: 'records',
      segmentId: seg.id,
    }).expect(200);
    expect(adminExport.body.count).toBe(2);

    // Session older than 30 minutes fails both commit and export
    const stalePrev = await post(
      admin,
      transfersBase(pubId) + '/preview',
      upload('email\nstale@example.test', { segmentId: seg.id }),
    ).expect(200);
    await db.session.updateMany({
      where: { userId: admin.id },
      data: { createdAt: new Date(Date.now() - 45 * 60_000) },
    });
    try {
      const staleCommit = await post(
        admin,
        `${transfersBase(pubId)}/${stalePrev.body.id}/commit`,
        {
          ...upload('email\nstale@example.test', { segmentId: seg.id }),
          confirmed: true,
        },
      ).expect(403);
      expect(staleCommit.body.code).toBe('transfer_sign_in_required');

      const staleExport = await post(admin, transfersBase(pubId) + '/export', {
        format: 'generic',
        audience: 'records',
        segmentId: seg.id,
      }).expect(403);
      expect(staleExport.body.code).toBe('transfer_sign_in_required');
    } finally {
      await db.session.updateMany({
        where: { userId: admin.id },
        data: { createdAt: new Date() },
      });
    }
  });

  it('rechecks the role after a preview waited for its turn', async () => {
    const pubId = await createPublication([{ user: member, role: 'EDITOR' }]);
    const inside = await createSubscriber(pubId, {
      email: 'inside@example.test',
    });
    const seg = await createSegment(pubId, { memberIds: [inside.id] });
    let waiting!: Promise<request.Response>;
    await db.$transaction(async (tx) => {
      const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`
        SELECT pg_backend_pid() AS pid FROM publications
        WHERE id = ${pubId}::uuid FOR NO KEY UPDATE`;
      waiting = post(
        member,
        transfersBase(pubId) + '/preview',
        upload('email\ninside@example.test', { segmentId: seg.id }),
      ).then((response) => response);
      await vi.waitFor(
        async () => {
          const [{ blocked }] = await db.$queryRaw<{ blocked: number }[]>`
            SELECT count(*)::int AS blocked FROM pg_stat_activity
            WHERE ${pid}::int = ANY(pg_blocking_pids(pid))`;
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
    const refused = await waiting;
    expect(refused.status).toBe(403);
    expect(refused.body.code).toBe('forbidden');
    expect(
      await db.subscriberTransfer.count({ where: { publicationId: pubId } }),
    ).toBe(0);
  });

  it('exports all three segment types with chosen columns, filters, formula protection and tenant isolation', async () => {
    const pubA = await createPublication();
    const pubB = await createPublication();
    const pubC = await createPublication();

    const subIds = [
      randomUUID(),
      randomUUID(),
      randomUUID(),
      randomUUID(),
    ].sort();
    const t1 = new Date('2025-01-10T00:00:00.000Z');
    const t2 = new Date('2025-02-10T00:00:00.000Z');
    const t3 = new Date('2025-03-10T00:00:00.000Z');
    const t4 = new Date('2025-04-10T00:00:00.000Z');

    await db.subscriber.createMany({
      data: [
        {
          id: subIds[0],
          publicationId: pubA,
          email: 'ada@example.test',
          name: 'Ada_100%',
          status: 'ACTIVE',
          tier: 'FREE',
          subscribedAt: t1,
        },
        {
          id: subIds[1],
          publicationId: pubA,
          email: 'ben@example.test',
          name: '=SUM(A1:A2)',
          status: 'ACTIVE',
          tier: 'PAID',
          subscribedAt: t2,
        },
        {
          id: subIds[2],
          publicationId: pubA,
          email: 'cy@example.test',
          name: 'Cy',
          status: 'UNSUBSCRIBED',
          tier: 'FREE',
          subscribedAt: t3,
        },
        {
          id: subIds[3],
          publicationId: pubA,
          email: '=evil@example.test',
          name: 'Evil',
          status: 'ACTIVE',
          tier: 'FREE',
          subscribedAt: t4,
        },
      ],
    });
    // Non-member in pubA
    await createSubscriber(pubA, {
      email: 'outsider@example.test',
      name: 'Outsider',
    });

    const rules = {
      match: 'all',
      conditions: [{ field: 'email', operator: 'present' }],
      groups: [],
    };
    const manualSeg = await createSegment(pubA, {
      type: 'MANUAL',
      memberIds: subIds,
    });
    const dynamicSeg = await createSegment(pubA, {
      type: 'DYNAMIC',
      rules,
      memberIds: [subIds[0], subIds[1]],
    });
    const staticSeg = await createSegment(pubA, {
      type: 'STATIC',
      rules,
      memberIds: [subIds[0], subIds[2]],
    });

    // 1. Default columns (identity + subscription) on MANUAL records: unsafe email omitted, formula name blanked
    const defaultExp = await post(owner, transfersBase(pubA) + '/export', {
      format: 'generic',
      audience: 'records',
      segmentId: manualSeg.id,
    }).expect(200);
    expect(defaultExp.body.count).toBe(3);
    expect(defaultExp.body.omitted).toBe(1);
    expect(parseCsv(defaultExp.body.csv)).toEqual([
      ['email', 'name', 'tier', 'status', 'subscribed_at'],
      ['ada@example.test', 'Ada_100%', 'FREE', 'ACTIVE', t1.toISOString()],
      ['ben@example.test', '', 'PAID', 'ACTIVE', t2.toISOString()],
      ['cy@example.test', 'Cy', 'FREE', 'UNSUBSCRIBED', t3.toISOString()],
    ]);

    // 2. Without identity column: unsafe email is NOT omitted! Also tests repeats ignored.
    const subOnly = await post(owner, transfersBase(pubA) + '/export', {
      format: 'generic',
      audience: 'records',
      segmentId: manualSeg.id,
      segmentColumns: ['subscription', 'subscription'],
    }).expect(200);
    expect(subOnly.body.count).toBe(4);
    expect(subOnly.body.omitted).toBe(0);
    expect(parseCsv(subOnly.body.csv)).toEqual([
      ['tier', 'status', 'subscribed_at'],
      ['FREE', 'ACTIVE', t1.toISOString()],
      ['PAID', 'ACTIVE', t2.toISOString()],
      ['FREE', 'UNSUBSCRIBED', t3.toISOString()],
      ['FREE', 'ACTIVE', t4.toISOString()],
    ]);

    // 3. Order independence across all three groups on DYNAMIC segment
    const ordered = await post(owner, transfersBase(pubA) + '/export', {
      format: 'generic',
      audience: 'records',
      segmentId: dynamicSeg.id,
      segmentColumns: ['activity', 'subscription', 'identity'],
    }).expect(200);
    expect(parseCsv(ordered.body.csv)).toEqual([
      [
        'email',
        'name',
        'tier',
        'status',
        'subscribed_at',
        'opens_30d',
        'clicks_30d',
      ],
      [
        'ada@example.test',
        'Ada_100%',
        'FREE',
        'ACTIVE',
        t1.toISOString(),
        '',
        '',
      ],
      ['ben@example.test', '', 'PAID', 'ACTIVE', t2.toISOString(), '', ''],
    ]);

    // 4. beehiiv export on STATIC segment (eligible free active only -> Ada only, Cy excluded)
    const beehiivExp = await post(owner, transfersBase(pubA) + '/export', {
      format: 'beehiiv',
      audience: 'eligible',
      segmentId: staticSeg.id,
    }).expect(200);
    expect(beehiivExp.body.count).toBe(1);
    expect(parseCsv(beehiivExp.body.csv)).toEqual([
      ['email', 'Name', 'Original Signup Date'],
      ['ada@example.test', 'Ada_100%', t1.toISOString()],
    ]);

    // Use pubB for eligible vs records, q, and cross-publication isolation
    const bIds = [randomUUID(), randomUUID(), randomUUID()].sort();
    await db.subscriber.createMany({
      data: [
        {
          id: bIds[0],
          publicationId: pubB,
          email: 'ada@example.test',
          name: 'PubB Ada_100%',
          status: 'ACTIVE',
          tier: 'FREE',
          subscribedAt: t1,
        },
        {
          id: bIds[1],
          publicationId: pubB,
          email: 'paid@example.test',
          name: 'PubB Paid',
          status: 'ACTIVE',
          tier: 'PAID',
          subscribedAt: t2,
        },
        {
          id: bIds[2],
          publicationId: pubB,
          email: 'third@example.test',
          name: 'PubB Third',
          status: 'ACTIVE',
          tier: 'FREE',
          subscribedAt: t3,
        },
      ],
    });
    // Same address in pubC must never bleed into pubB
    await createSubscriber(pubC, {
      email: 'ada@example.test',
      name: 'PubC Ada',
      status: 'ACTIVE',
      tier: 'PAID',
    });
    const segB = await createSegment(pubB, { type: 'MANUAL', memberIds: bIds });

    // Eligible filters out paid
    const eligibleB = await post(owner, transfersBase(pubB) + '/export', {
      format: 'generic',
      audience: 'eligible',
      segmentId: segB.id,
      segmentColumns: ['identity'],
    }).expect(200);
    expect(parseCsv(eligibleB.body.csv)).toEqual([
      ['email', 'name'],
      ['ada@example.test', 'PubB Ada_100%'],
      ['third@example.test', 'PubB Third'],
    ]);

    // Literal q matching _ and %
    const searchB = await post(owner, transfersBase(pubB) + '/export', {
      format: 'generic',
      audience: 'records',
      segmentId: segB.id,
      segmentColumns: ['identity'],
      q: '_100%',
    }).expect(200);
    expect(parseCsv(searchB.body.csv)).toEqual([
      ['email', 'name'],
      ['ada@example.test', 'PubB Ada_100%'],
    ]);

    // Additional column combinations (activity-only, subscription+activity), tier and ids filters
    const pubD = await createPublication();
    const dIds = Array.from({ length: 4 }, () => randomUUID()).sort();
    await db.subscriber.createMany({
      data: [
        {
          id: dIds[0],
          publicationId: pubD,
          email: 'free@example.test',
          status: 'ACTIVE',
          tier: 'FREE',
          subscribedAt: t1,
        },
        {
          id: dIds[1],
          publicationId: pubD,
          email: '=unsafe@example.test',
          status: 'ACTIVE',
          tier: 'PAID',
          subscribedAt: t2,
        },
        {
          id: dIds[2],
          publicationId: pubD,
          email: 'outside-seg@example.test',
          status: 'ACTIVE',
          tier: 'PAID',
          subscribedAt: t3,
        },
        {
          id: dIds[3],
          publicationId: pubD,
          email: 'not-selected@example.test',
          status: 'ACTIVE',
          tier: 'PAID',
          subscribedAt: t4,
        },
      ],
    });
    const segD = await createSegment(pubD, {
      type: 'MANUAL',
      memberIds: [dIds[0], dIds[1], dIds[3]],
    });

    const actOnly = await post(owner, transfersBase(pubD) + '/export', {
      format: 'generic',
      audience: 'records',
      segmentId: segD.id,
      segmentColumns: ['activity'],
    }).expect(200);
    expect(actOnly.body.count).toBe(3);
    expect(actOnly.body.omitted).toBe(0);
    expect(parseCsv(actOnly.body.csv)).toEqual([
      ['opens_30d', 'clicks_30d'],
      ['', ''],
      ['', ''],
      ['', ''],
    ]);

    const subAct = await post(owner, transfersBase(pubD) + '/export', {
      format: 'generic',
      audience: 'records',
      segmentId: segD.id,
      segmentColumns: ['activity', 'subscription'],
      tier: 'PAID',
      ids: [dIds[1], dIds[2]],
    }).expect(200);
    expect(subAct.body.count).toBe(1);
    expect(subAct.body.omitted).toBe(0);
    expect(parseCsv(subAct.body.csv)).toEqual([
      ['tier', 'status', 'subscribed_at', 'opens_30d', 'clicks_30d'],
      ['PAID', 'ACTIVE', t2.toISOString(), '', ''],
    ]);
  });

  it('continues a large export where the first file ended', async () => {
    const pubId = await createPublication();
    const seg = await createSegment(pubId);
    const prefix = randomUUID().slice(0, 24);
    const idAt = (n: number) => prefix + n.toString(16).padStart(12, '0');
    await db.$executeRaw`
      INSERT INTO subscribers (id, publication_id, email, updated_at)
      SELECT (${prefix} || lpad(to_hex(n), 12, '0'))::uuid, ${pubId}::uuid,
        'reader' || n || '@example.test', now()
      FROM generate_series(1, 25003) n`;
    // Without statistics, the foreign key checks below can take seconds.
    await db.$executeRaw`ANALYZE subscribers`;
    await db.$executeRaw`
      INSERT INTO segment_members (publication_id, segment_id, subscriber_id, joined_at)
      SELECT publication_id, ${seg.id}::uuid, id, now() - interval '1 hour'
      FROM subscribers
      WHERE publication_id = ${pubId}::uuid AND id <= ${idAt(25_002)}::uuid`;

    const body = {
      format: 'generic',
      audience: 'records',
      segmentId: seg.id,
      segmentColumns: ['identity'],
    };
    const first = await post(
      owner,
      transfersBase(pubId) + '/export',
      body,
    ).expect(200);
    expect(first.body.count).toBe(25_000);
    expect(first.body.next.after).toBe(idAt(25_000));
    const rows = parseCsv(first.body.csv);
    expect(rows[1][0]).toBe('reader1@example.test');
    expect(rows.at(-1)![0]).toBe('reader25000@example.test');

    // Neither someone who joins the segment now nor a later signup is part of
    // the export that already started.
    const late = await createSubscriber(pubId, {
      id: idAt(25_004),
      email: 'late@example.test',
    });
    await db.segmentMember.createMany({
      data: [idAt(25_003), late.id].map((subscriberId) => ({
        publicationId: pubId,
        segmentId: seg.id,
        subscriberId,
        joinedAt: new Date(Date.parse(first.body.next.asOf) + 1),
      })),
    });
    const second = await post(owner, transfersBase(pubId) + '/export', {
      ...body,
      cursor: first.body.next,
    }).expect(200);
    expect(parseCsv(second.body.csv)).toEqual([
      ['email', 'name'],
      ['reader25001@example.test', ''],
      ['reader25002@example.test', ''],
    ]);
    expect(second.body.next).toBeNull();
  });

  it('exports 30-day activity matching segment rule previews for opens and clicks', async () => {
    const pubId = await createPublication();
    const now = new Date();
    const ago = (ms: number) => new Date(now.getTime() - ms);

    const ids = [
      randomUUID(),
      randomUUID(),
      randomUUID(),
      randomUUID(),
      randomUUID(),
    ].sort();
    const [activeId, zeroId, untrackedId, noSendsId, gapId] = ids;
    await db.subscriber.createMany({
      data: [
        { id: activeId, publicationId: pubId, email: '1-active@example.test' },
        { id: zeroId, publicationId: pubId, email: '2-zero@example.test' },
        {
          id: untrackedId,
          publicationId: pubId,
          email: '3-untracked@example.test',
        },
        { id: noSendsId, publicationId: pubId, email: '4-none@example.test' },
        { id: gapId, publicationId: pubId, email: '5-gap@example.test' },
      ],
    });
    const seg = await createSegment(pubId, { type: 'MANUAL', memberIds: ids });

    // Recent tracked send 1 (10 days ago)
    const recent1 = await createNewsletter(pubId, [activeId, zeroId, gapId], {
      opens: true,
      clicks: true,
      sentAt: ago(10 * DAY),
    });
    await recent1.delivered(activeId);
    await recent1.opened(activeId, ago(10 * DAY - HOUR));
    await recent1.opened(activeId, ago(9 * DAY)); // repeat open counts once
    await recent1.clicked(activeId, 'https://example.test/a', ago(9 * DAY));
    await recent1.clicked(activeId, 'https://example.test/b', ago(9 * DAY)); // second link same send counts once
    await recent1.delivered(zeroId);
    await recent1.delivered(gapId);

    // Recent tracked send 2 (5 days ago)
    const recent2 = await createNewsletter(pubId, [activeId], {
      opens: true,
      clicks: true,
      sentAt: ago(5 * DAY),
    });
    await recent2.delivered(activeId);
    await recent2.opened(activeId, ago(5 * DAY - HOUR));

    // Recent untracked send (4 days ago)
    const untracked = await createNewsletter(pubId, [untrackedId], {
      opens: false,
      clicks: false,
      sentAt: ago(4 * DAY),
    });
    await untracked.delivered(untrackedId);

    // Recent send with open tracking gap (null) and click tracking on (3 days ago)
    const gapSend = await createNewsletter(pubId, [gapId], {
      opens: null,
      clicks: true,
      sentAt: ago(3 * DAY),
    });
    await gapSend.delivered(gapId);

    // Old send (35 days ago) — must be ignored for both opens_30d and clicks_30d
    const oldSend = await createNewsletter(
      pubId,
      [activeId, zeroId, noSendsId],
      { opens: true, clicks: true, sentAt: ago(35 * DAY) },
    );
    for (const id of [activeId, zeroId, noSendsId]) {
      await oldSend.delivered(id);
      await oldSend.opened(id);
      await oldSend.clicked(id);
    }

    const exported = await post(owner, transfersBase(pubId) + '/export', {
      format: 'generic',
      audience: 'records',
      segmentId: seg.id,
      segmentColumns: ['identity', 'activity'],
    }).expect(200);
    expect(parseCsv(exported.body.csv)).toEqual([
      ['email', 'name', 'opens_30d', 'clicks_30d'],
      ['1-active@example.test', '', '2', '1'],
      ['2-zero@example.test', '', '0', '0'],
      ['3-untracked@example.test', '', '', ''],
      ['4-none@example.test', '', '', ''],
      ['5-gap@example.test', '', '', '0'],
    ]);

    // Compare directly against rule previews with opens/clicks and windowDays: 30
    const rulePreview = async (
      field: 'opens' | 'clicks',
      value: number,
    ): Promise<{ matches: number; measured: number; emails: string[] }> => {
      const res = await post(owner, segmentsBase(pubId) + '/preview', {
        match: 'all',
        conditions: [{ field, operator: 'eq', value, windowDays: 30 }],
        groups: [],
      }).expect(200);
      return {
        matches: res.body.matches,
        measured: res.body.measured,
        emails: res.body.sample.map((s: { email: string }) => s.email),
      };
    };

    expect(await rulePreview('opens', 2)).toEqual({
      matches: 1,
      measured: 2,
      emails: ['1-active@example.test'],
    });
    expect(await rulePreview('opens', 0)).toEqual({
      matches: 1,
      measured: 2,
      emails: ['2-zero@example.test'],
    });
    expect(await rulePreview('clicks', 1)).toEqual({
      matches: 1,
      measured: 3,
      emails: ['1-active@example.test'],
    });
    expect(await rulePreview('clicks', 0)).toEqual({
      matches: 2,
      measured: 3,
      emails: ['2-zero@example.test', '5-gap@example.test'],
    });
  });

  it('round-trips a segment export into a manual segment, including existing paid members', async () => {
    const pubId = await createPublication();
    const otherPubId = await createPublication();

    const freeActive = await createSubscriber(pubId, {
      email: 'free@example.test',
      name: 'Free Reader',
      status: 'ACTIVE',
      tier: 'FREE',
    });
    const paidActive = await createSubscriber(pubId, {
      email: 'paid@example.test',
      name: 'Paid Reader',
      status: 'ACTIVE',
      tier: 'PAID',
      source: 'WEBSITE',
    });
    const unsub = await createSubscriber(pubId, {
      email: 'off@example.test',
      name: 'Off Reader',
      status: 'UNSUBSCRIBED',
      tier: 'FREE',
    });

    const sourceSeg = await createSegment(pubId, {
      type: 'STATIC',
      rules: {
        match: 'all',
        conditions: [{ field: 'email', operator: 'present' }],
        groups: [],
      },
      memberIds: [freeActive.id, paidActive.id, unsub.id],
    });
    const targetSeg = await createSegment(pubId, { type: 'MANUAL' });
    const foreignTarget = await createSegment(otherPubId, { type: 'MANUAL' });

    const exported = await post(owner, transfersBase(pubId) + '/export', {
      format: 'generic',
      audience: 'records',
      segmentId: sourceSeg.id,
      segmentColumns: ['identity', 'subscription', 'activity'],
    }).expect(200);
    expect(exported.body.count).toBe(3);

    // Inspect auto-maps email, name, tier, status, subscribedAt
    const inspected = await post(owner, transfersBase(pubId) + '/inspect', {
      csv: exported.body.csv,
      format: 'generic',
    }).expect(200);
    expect(inspected.body.suggested).toEqual({
      email: 0,
      name: 1,
      tier: 2,
      status: 3,
      subscribedAt: 4,
    });

    // Re-import into manual segment in same publication: free + paid active join, unsub excluded
    const reimportBody = upload(exported.body.csv, {
      segmentId: targetSeg.id,
      mapping: inspected.body.suggested,
    });
    const prev = await post(
      owner,
      transfersBase(pubId) + '/preview',
      reimportBody,
    ).expect(200);
    expect(prev.body).toMatchObject({
      total: 3,
      ready: 2,
      issues: [{ row: expect.any(Number), code: 'excluded' }],
    });
    const commit = await post(
      owner,
      `${transfersBase(pubId)}/${prev.body.id}/commit`,
      { ...reimportBody, confirmed: true },
    ).expect(200);
    expect(commit.body).toEqual({ applied: 2, skipped: 1, issues: [] });

    const targetMembers = await db.segmentMember.findMany({
      where: { publicationId: pubId, segmentId: targetSeg.id },
      include: { subscriber: { select: { email: true, tier: true } } },
    });
    expect(
      targetMembers
        .map((m) => [m.subscriber.email, m.subscriber.tier])
        .sort(([a], [b]) => a.localeCompare(b)),
    ).toEqual([
      ['free@example.test', 'FREE'],
      ['paid@example.test', 'PAID'],
    ]);

    // Importing the same export into another publication never grants paid access to a new address
    const foreignPrev = await post(
      owner,
      transfersBase(otherPubId) + '/preview',
      upload(exported.body.csv, {
        segmentId: foreignTarget.id,
        mapping: inspected.body.suggested,
      }),
    ).expect(200);
    expect(foreignPrev.body.ready).toBe(1);
    expect(
      foreignPrev.body.issues.map((i: { code: string }) => i.code),
    ).toEqual(['excluded', 'excluded']);
  });
});
