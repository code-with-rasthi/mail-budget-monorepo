import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { completeAutomationBatchIfDrained } from '../src/automations/automation-audience.js';
import { AutomationDraftsService } from '../src/automations/automation-drafts.service.js';
import { AutomationReadinessService } from '../src/automations/automation-readiness.service.js';
import { AUTOMATIONS_CLOCK, ENABLED_TRIGGERS } from '../src/automations/automations.service.js';
import type { WorkflowGraph } from '../src/automations/workflow.schemas.js';
import { editorModule } from '../src/documents/editor-source.js';
import { NewsletterRenderer, RenderError, type WelcomeRenderInput } from '../src/email/newsletter-renderer.js';
import { WelcomeEmailsService } from '../src/email/welcome-emails.service.js';
import { Prisma, type MemberRole } from '../src/generated/prisma/client.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';
import { emailHashSql } from '../src/subscribers/do-not-send.js';

const { Client: PgClient } = createRequire(createRequire(import.meta.url).resolve('@prisma/adapter-pg'))('pg') as {
  Client: new (opts: { connectionString: string }) => {
    connect: () => Promise<void>;
    query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
    end: () => Promise<void>;
  };
};

const runId = `auto3b${Date.now().toString(36)}`;
const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
const origin = process.env.WEB_ORIGIN ?? 'http://localhost:3000';

const { renderWelcomeEmail, createWelcomeDesign } = await editorModule<{
  renderWelcomeEmail: (
    saved: WelcomeRenderInput['welcome'],
    publication: WelcomeRenderInput['publication'],
    baseUrl: string,
  ) => { html: string; subject: string; preheader: string };
  createWelcomeDesign: (starter: string, name: string) => {
    starter: string;
    email: { root: { props: { subject: string } }; content: object[] };
  };
}>('content/welcome-email.ts');

const renderReal = (input: WelcomeRenderInput) => {
  try {
    return Promise.resolve(renderWelcomeEmail(input.welcome, input.publication, input.baseUrl));
  } catch (err) {
    return Promise.reject(new RenderError((err as Error).message));
  }
};
const renderer = { renderWelcome: vi.fn(renderReal) };

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

type User = 'OWNER' | 'EDITOR' | 'WRITER' | 'OTHER';

describe('Automation 30-day backfill batches & operations (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;

  let clockOffsetMs = 0;
  const nowDate = () => new Date(Date.now() + clockOffsetMs);
  const cookies = {} as Record<User, string>;
  const userIds = {} as Record<User, string>;
  let pub = '';
  let slug = '';
  let otherPub = '';
  let people = 0;

  const at = (label: string) => `${label}-${++people}@${runId}.test`;
  const api = () => request(app.getHttpServer());

  const pubCall = (
    user: User,
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    body?: object,
    { publicationId = pub, key }: { publicationId?: string; key?: string } = {},
  ) => {
    const req = api()
      [method](`/v1/publications/${publicationId}${path}`)
      .set('Cookie', cookies[user])
      .set('Origin', origin);
    if (key !== undefined) req.set('Idempotency-Key', key);
    return req.send(body);
  };

  const call = (
    user: User,
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    body?: object,
    opts: { publicationId?: string; key?: string } = {},
  ) => pubCall(user, method, `/automations${path}`, body, { key: randomUUID(), ...opts });

  const create = async (name = 'Backfill flow', starterKey = 'welcome-new-readers', user: User = 'EDITOR') =>
    (await call(user, 'post', '', { name, starterKey }).expect(201)).body as {
      id: string;
      revision: number;
      graph: WorkflowGraph;
    };

  const preflight = async (id: string, expectedRevision = 1, user: User = 'EDITOR') =>
    (await call(user, 'post', `/${id}/preflight`, { expectedRevision, intent: 'ACTIVATE' }).expect(200)).body;

  const activate = (
    id: string,
    body: {
      expectedRevision: number;
      confirmationId: string;
      audience: 'FUTURE' | 'INCLUDE_LAST_30_DAYS';
      welcomePolicy?: 'REPLACE' | 'BOTH' | null;
    },
    opts: { user?: User; key?: string; publicationId?: string } = {},
  ) =>
    call(opts.user ?? 'EDITOR', 'post', `/${id}/activate`, body, {
      key: opts.key ?? randomUUID(),
      publicationId: opts.publicationId ?? pub,
    });

  const subscribe = (email: string) => api().post(`/v1/public/sites/${slug}/subscribe`).send({ email });

  const addSubscriber = (data: Partial<Prisma.SubscriberUncheckedCreateInput> = {}, daysAgo = 5) =>
    prisma.subscriber.create({
      data: {
        publicationId: pub,
        email: at('sub'),
        source: 'WEBSITE',
        createdAt: new Date(nowDate().getTime() - daysAgo * DAY_MS),
        ...data,
      },
    });

  const addWelcome = (subscriberId: string, status: 'QUEUED' | 'SENDING' | 'SENT' | 'FAILED' | 'CANCELED') =>
    prisma.welcomeEmail.create({
      data: { subscriberId, publicationId: pub, status, nextAttemptAt: new Date('2999-01-01') },
    });

  const enableLegacyWelcome = async (enabled: boolean) => {
    const design = createWelcomeDesign('logoipsum', `${runId} Alpha`);
    design.email.root.props.subject = 'Legacy welcome';
    const current = (await pubCall('OWNER', 'get', '/welcome-email/design').expect(200)).body;
    const saved = (await pubCall('OWNER', 'put', '/welcome-email/design', { revision: current.revision, design }).expect(200)).body;
    await pubCall('OWNER', 'patch', '/welcome-email', { enabled, revision: saved.revision }).expect(200);
  };

  const waitForAdvisoryWaiter = async (mode: 'ShareLock' | 'ExclusiveLock', timeoutMs = 2500) => {
    const lockKey = `automation-registry:${pub}`;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const rows = await prisma.$queryRaw<{ pid: number; mode: string }[]>`
        WITH k AS (SELECT hashtextextended(${lockKey}, 0) AS h)
        SELECT l.pid, l.mode
        FROM pg_locks l
        CROSS JOIN k
        WHERE l.locktype = 'advisory'
          AND NOT l.granted
          AND l.mode = ${mode}
          AND l.classid = ((k.h >> 32) & x'ffffffff'::bigint)::oid
          AND l.objid = (k.h & x'ffffffff'::bigint)::oid
      `;
      if (rows.length > 0) return rows;
      await new Promise((r) => setTimeout(r, 15));
    }
    return [];
  };

  beforeAll(async () => {
    const builder = Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .overrideProvider(NewsletterRenderer)
      .useValue(renderer)
      .overrideProvider(AUTOMATIONS_CLOCK)
      .useValue(() => nowDate())
      .overrideProvider(ENABLED_TRIGGERS)
      .useValue(new Set(['SIGNUP', 'QUIET']));
    app = setupApp((await builder.compile()).createNestApplication({ bodyParser: false }));
    await app.init();
    prisma = app.get(PrismaService);

    for (const user of ['OWNER', 'EDITOR', 'WRITER', 'OTHER'] as const) {
      const res = await api()
        .post('/v1/auth/signup')
        .send({ email: `${user.toLowerCase()}@${runId}.test`, password: 'a-long-enough-password', name: user })
        .expect(201);
      userIds[user] = res.body.id;
      cookies[user] = (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('mb_access='))!.split(';')[0];
    }

    const mkPub = async (user: User, suffix: string) => {
      const { body } = await api()
        .post('/v1/publications')
        .set('Cookie', cookies[user])
        .set('Origin', origin)
        .send({ name: `${runId} ${suffix}`, slug: `${runId}-${suffix}` })
        .expect(201);
      const id = body.id as string;
      await prisma.emailSettings.upsert({
        where: { publicationId: id },
        create: { publicationId: id, fromName: suffix, mailingAddress: '1 Main St\nTown\nST\n12345\nUS' },
        update: { mailingAddress: '1 Main St\nTown\nST\n12345\nUS' },
      });
      const site = (await pubCall(user, 'post', '/website', {}, { publicationId: id }).expect(201)).body;
      await pubCall(user, 'post', '/website/publish', { revision: site.revision }, { publicationId: id }).expect(200);
      return { id, slug: body.slug as string };
    };

    const alpha = await mkPub('OWNER', 'alpha');
    pub = alpha.id;
    slug = alpha.slug;
    otherPub = (await mkPub('OTHER', 'beta')).id;

    await prisma.publicationMember.createMany({
      data: (['EDITOR', 'WRITER'] as const).map((role: MemberRole) => ({
        publicationId: pub,
        userId: userIds[role as User],
        role,
      })),
    });
  });

  beforeEach(async () => {
    clockOffsetMs = 0;
    renderer.renderWelcome.mockReset().mockImplementation(renderReal);
    await prisma.automationCommand.deleteMany({ where: { publicationId: pub } });
    await prisma.automation.deleteMany({ where: { publicationId: pub } });
    await prisma.segment.deleteMany({ where: { publicationId: pub } });
    await prisma.subscriber.deleteMany({ where: { publicationId: pub } });
    await prisma.doNotSend.deleteMany({ where: { publicationId: pub } });
    await prisma.publicationMember.upsert({
      where: { publicationId_userId: { publicationId: pub, userId: userIds.EDITOR } },
      create: { publicationId: pub, userId: userIds.EDITOR, role: 'EDITOR', status: 'ACTIVE' },
      update: { role: 'EDITOR', status: 'ACTIVE' },
    });
    await prisma.emailSettings.update({
      where: { publicationId: pub },
      data: {
        mailingAddress: '1 Main St\nTown\nST\n12345\nUS',
        trackOpens: true,
        trackClicks: true,
        welcomeEmailEnabled: false,
        welcomeEmailSubject: '',
        welcomeEmailBody: '',
        welcomeEmailDesign: Prisma.DbNull,
        welcomeEmailRevision: 0,
      },
    });
  });

  afterEach(() => vi.restoreAllMocks());

  afterAll(async () => {
    if (!app) return;
    await prisma.publication.deleteMany({ where: { slug: { startsWith: runId } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${runId}.test` } } });
    await app.close();
  });

  it('freezes the exact confirmed 30-day set with REPLACE exclusions, canceled-queued accounting, BOTH inclusion, segment filtering, non-signup refusal, and no backlog under FUTURE', async () => {
    await enableLegacyWelcome(true);

    // Eligible 30-day website subscribers across welcome states:
    const plain = await addSubscriber({ automationConsentEpoch: 0 }, 3);
    const reactivatedEligible = await addSubscriber({ automationConsentEpoch: 2 }, 4);
    const queuedRecent = await addSubscriber({}, 2);
    await addWelcome(queuedRecent.id, 'QUEUED');
    const canceledRecent = await addSubscriber({}, 6);
    await addWelcome(canceledRecent.id, 'CANCELED');
    const sentRecent = await addSubscriber({}, 7);
    await addWelcome(sentRecent.id, 'SENT');
    const sendingRecent = await addSubscriber({}, 8);
    await addWelcome(sendingRecent.id, 'SENDING');
    const failedRecent = await addSubscriber({}, 9);
    await addWelcome(failedRecent.id, 'FAILED');

    // Ineligible subscribers:
    await addSubscriber({ status: 'UNSUBSCRIBED' }, 2);
    await addSubscriber({ source: 'IMPORT' }, 2);
    await addSubscriber({ source: 'MANUAL' }, 2);
    const oldQueued = await addSubscriber({}, 40); // outside 30-day window, has QUEUED welcome
    await addWelcome(oldQueued.id, 'QUEUED');
    const suppressed = await addSubscriber({}, 2);
    await prisma.$executeRaw`
      INSERT INTO do_not_send (publication_id, email_hash, reason)
      VALUES (${pub}::uuid, ${emailHashSql(Prisma.sql`${pub}::uuid`, Prisma.sql`${suppressed.email}`)}, 'SUPPRESSED')
    `;

    // 1. Non-signup (QUIET) automation refuses INCLUDE_LAST_30_DAYS with 422 audience_not_allowed.
    const quiet = await create('Quiet flow', 'win-back-quiet-readers');
    const preQuiet = await preflight(quiet.id, 1);
    expect(preQuiet.ready).toBe(true);
    const badAudience = await activate(quiet.id, {
      expectedRevision: 1,
      confirmationId: preQuiet.confirmationId,
      audience: 'INCLUDE_LAST_30_DAYS',
    }).expect(422);
    expect(badAudience.body.code).toBe('audience_not_allowed');

    // 2. FUTURE creates no batch and no backlog signals.
    const futureFlow = await create('Future only');
    const preFuture = await preflight(futureFlow.id, 1);
    const futureRes = (
      await activate(futureFlow.id, {
        expectedRevision: 1,
        confirmationId: preFuture.confirmationId,
        audience: 'FUTURE',
        welcomePolicy: 'BOTH',
      }).expect(200)
    ).body;
    expect(futureRes.batchId).toBeNull();
    expect(await prisma.automationBatch.count({ where: { publicationId: pub } })).toBe(0);
    expect(await prisma.automationSignal.count({ where: { publicationId: pub } })).toBe(0);

    // 3. INCLUDE_LAST_30_DAYS with BOTH includes all 7 eligible 30-day signups (including SENT/SENDING/FAILED).
    const bothFlow = await create('Backfill BOTH');
    const preBoth = await preflight(bothFlow.id, 1);
    expect(preBoth).toMatchObject({ eligibleRecent: 7, alreadyWelcomed: 3 });
    const bothRes = (
      await activate(bothFlow.id, {
        expectedRevision: 1,
        confirmationId: preBoth.confirmationId,
        audience: 'INCLUDE_LAST_30_DAYS',
        welcomePolicy: 'BOTH',
      }).expect(202)
    ).body;
    expect(bothRes.batchId).toEqual(expect.any(String));
    expect(bothRes.replacedQueuedIncluded).toBe(0);
    const bothMembers = await prisma.automationBatchMember.findMany({ where: { batchId: bothRes.batchId } });
    expect(bothMembers.map((m) => m.subscriberId).toSorted()).toEqual(
      [plain.id, reactivatedEligible.id, queuedRecent.id, canceledRecent.id, sentRecent.id, sendingRecent.id, failedRecent.id].toSorted(),
    );

    // 4. INCLUDE_LAST_30_DAYS with REPLACE cancels both QUEUED welcomes (queuedRecent + oldQueued),
    // excludes SENT/SENDING/FAILED, includes queuedRecent in the batch, and accounts for replacedQueuedIncluded = 1!
    const repFlow = await create('Backfill REPLACE');
    const preRep = await preflight(repFlow.id, 1);
    expect(preRep).toMatchObject({
      eligibleRecent: 7,
      alreadyWelcomed: 3,
      conflicts: { welcomeEmail: { queuedToCancel: 2, sending: 1 } },
    });
    const repRes = (
      await activate(repFlow.id, {
        expectedRevision: 1,
        confirmationId: preRep.confirmationId,
        audience: 'INCLUDE_LAST_30_DAYS',
        welcomePolicy: 'REPLACE',
      }).expect(202)
    ).body;
    expect(repRes).toMatchObject({
      state: 'ON',
      audience: 'INCLUDE_LAST_30_DAYS',
      welcomePolicy: 'REPLACE',
      canceledWelcomes: 2,
      replacedQueuedIncluded: 1,
      batchId: expect.any(String),
    });

    const repMembers = await prisma.automationBatchMember.findMany({ where: { batchId: repRes.batchId } });
    expect(repMembers.map((m) => [m.subscriberId, m.consentEpoch, m.status]).toSorted((a, b) => String(a[0]).localeCompare(String(b[0])))).toEqual(
      [
        [plain.id, 0, 'PENDING'],
        [reactivatedEligible.id, 2, 'PENDING'],
        [queuedRecent.id, 0, 'PENDING'],
        [canceledRecent.id, 0, 'PENDING'],
      ].toSorted((a, b) => String(a[0]).localeCompare(String(b[0]))),
    );
    expect(await prisma.automationBatch.findUniqueOrThrow({ where: { id: repRes.batchId } })).toMatchObject({
      status: 'PENDING',
      totalCount: 4,
      replacedQueuedCount: 1,
      preSkipped: { already_welcomed: 3 },
    });

    // GET A/operations/:operationId reports exact counts and keeps excludedAtActivation separate from skipped/skippedByReason.
    const op = (await call('EDITOR', 'get', `/${repFlow.id}/operations/${repRes.batchId}`).expect(200)).body;
    expect(op).toMatchObject({
      id: repRes.batchId,
      automationId: repFlow.id,
      versionId: repRes.liveVersion.id,
      generationId: repRes.generation.id,
      generation: 1,
      kind: 'BACKFILL_30D',
      status: 'PENDING',
      total: 4,
      pending: 4,
      processed: 0,
      enrolled: 0,
      failed: 0,
      skipped: 0,
      skippedByReason: {},
      excludedAtActivation: { already_welcomed: 3 },
      replacedQueuedIncluded: 1,
      failureSummary: null,
      completedAt: null,
    });
    expect(op.pending + op.enrolled + op.skipped + op.failed).toBe(op.total);
    expect(JSON.stringify(op)).not.toContain(plain.email);

    // 5. Segment-scoped INCLUDE_LAST_30_DAYS freezes only eligible segment members.
    const seg = await prisma.segment.create({ data: { publicationId: pub, name: 'Subset', type: 'MANUAL', createdById: userIds.OWNER } });
    await prisma.segmentMember.createMany({
      data: [plain, sentRecent].map((s) => ({ publicationId: pub, segmentId: seg.id, subscriberId: s.id })),
    });
    const segFlow = await create('Segment backfill');
    await call('EDITOR', 'put', `/${segFlow.id}/draft`, {
      expectedRevision: 1,
      graph: { ...segFlow.graph, audience: { type: 'SEGMENT', segmentId: seg.id } },
    }).expect(200);
    const preSeg = await preflight(segFlow.id, 2);
    expect(preSeg).toMatchObject({ eligibleRecent: 2, alreadyWelcomed: 1 });
    const segRes = (
      await activate(segFlow.id, {
        expectedRevision: 2,
        confirmationId: preSeg.confirmationId,
        audience: 'INCLUDE_LAST_30_DAYS',
      }).expect(202)
    ).body;
    const segMembers = await prisma.automationBatchMember.findMany({ where: { batchId: segRes.batchId } });
    expect(segMembers.map((m) => m.subscriberId).toSorted()).toEqual([plain.id, sentRecent.id].toSorted());
  });

  it('returns 409 preflight_stale with updated counts and commits nothing on signup, opt-out, unsubscribe-then-resubscribe, or legacy delivery between preflight and activation', async () => {
    await enableLegacyWelcome(true);
    const s1 = await addSubscriber({}, 3);
    const s2 = await addSubscriber({}, 4);
    await addWelcome(s2.id, 'QUEUED');

    const assertNothingCommitted = async (id: string) => {
      expect(await prisma.automation.findUniqueOrThrow({ where: { id } })).toMatchObject({ state: 'DRAFT', liveVersionId: null });
      expect(await prisma.automationVersion.count({ where: { automationId: id } })).toBe(0);
      expect(await prisma.automationBatch.count({ where: { automationId: id } })).toBe(0);
    };

    const a = await create('Drift check');

    // (a) New signup between preflight and activation -> 409 preflight_stale.
    const pre1 = await preflight(a.id, 1);
    await subscribe(at('gap-signup')).expect(204);
    const staleSignup = await activate(a.id, {
      expectedRevision: 1,
      confirmationId: pre1.confirmationId,
      audience: 'INCLUDE_LAST_30_DAYS',
      welcomePolicy: 'BOTH',
    }).expect(409);
    expect(staleSignup.body).toMatchObject({ code: 'preflight_stale', details: { eligibleRecent: 3 } });
    await assertNothingCommitted(a.id);

    // (b) Opt-out between preflight and activation -> 409 preflight_stale.
    const pre2 = await preflight(a.id, 1);
    await prisma.subscriber.update({ where: { id: s1.id }, data: { status: 'UNSUBSCRIBED', unsubscribedAt: new Date() } });
    const staleOptOut = await activate(a.id, {
      expectedRevision: 1,
      confirmationId: pre2.confirmationId,
      audience: 'INCLUDE_LAST_30_DAYS',
      welcomePolicy: 'BOTH',
    }).expect(409);
    expect(staleOptOut.body).toMatchObject({ code: 'preflight_stale', details: { eligibleRecent: 2 } });
    await assertNothingCommitted(a.id);

    // (c) Unsubscribe THEN resubscribe (back to ACTIVE, same ID, consent epoch bumped!) -> 409 preflight_stale!
    await subscribe(s1.email).expect(204); // bring s1 back ACTIVE (epoch = 1)
    const pre3 = await preflight(a.id, 1);
    await prisma.subscriber.update({ where: { id: s1.id }, data: { status: 'UNSUBSCRIBED', unsubscribedAt: new Date() } });
    await subscribe(s1.email).expect(204); // back to ACTIVE (epoch = 2)
    expect((await prisma.subscriber.findUniqueOrThrow({ where: { id: s1.id } })).automationConsentEpoch).toBe(2);
    const staleEpoch = await activate(a.id, {
      expectedRevision: 1,
      confirmationId: pre3.confirmationId,
      audience: 'INCLUDE_LAST_30_DAYS',
      welcomePolicy: 'BOTH',
    }).expect(409);
    expect(staleEpoch.body.code).toBe('preflight_stale');
    await assertNothingCommitted(a.id);

    // (d) Legacy welcome delivery (QUEUED -> SENT) between preflight and activation -> 409 preflight_stale!
    const pre4 = await preflight(a.id, 1);
    await prisma.welcomeEmail.update({ where: { subscriberId: s2.id }, data: { status: 'SENT', sentAt: new Date() } });
    const staleDelivery = await activate(a.id, {
      expectedRevision: 1,
      confirmationId: pre4.confirmationId,
      audience: 'INCLUDE_LAST_30_DAYS',
      welcomePolicy: 'REPLACE',
    }).expect(409);
    expect(staleDelivery.body).toMatchObject({ code: 'preflight_stale', details: { alreadyWelcomed: 1 } });
    await assertNothingCommitted(a.id);
  });

  it('places a concurrent signup in either the batch or a signal—never both and never neither—in both lock orders, and never grows the batch after cutover', async () => {
    const preExisting = await addSubscriber({}, 2);

    // Order 1: Activation holds registry(X) first, real signup blocks on ShareLock, then lands in SIGNUP signal only (not batch).
    const a1 = await create('Concurrent order 1');
    const pre1 = await preflight(a1.id, 1);
    const readiness = app.get(AutomationReadinessService);
    const realCheck = readiness.check.bind(readiness);
    const inLock = deferred();
    const releaseLock = deferred();
    const checkSpy = vi.spyOn(readiness, 'check').mockImplementationOnce(async (...args) => {
      inLock.resolve();
      await releaseLock.promise;
      return realCheck(...args);
    });

    const act1Promise = activate(a1.id, {
      expectedRevision: 1,
      confirmationId: pre1.confirmationId,
      audience: 'INCLUDE_LAST_30_DAYS',
    }).then((r) => r);
    await inLock.promise;

    const afterEmail = at('after-cutover');
    const sub1Promise = subscribe(afterEmail).then((r) => r);
    expect((await waitForAdvisoryWaiter('ShareLock')).length).toBeGreaterThan(0);

    releaseLock.resolve();
    const [act1Res, sub1Res] = await Promise.all([act1Promise, sub1Promise]);
    checkSpy.mockRestore();
    expect(act1Res.status).toBe(202);
    expect(sub1Res.status).toBe(204);

    const afterSub = await prisma.subscriber.findUniqueOrThrow({ where: { publicationId_email: { publicationId: pub, email: afterEmail } } });
    const batchMembers = await prisma.automationBatchMember.findMany({ where: { batchId: act1Res.body.batchId } });
    const signals = await prisma.automationSignal.findMany({ where: { automationId: a1.id } });
    expect(batchMembers.map((m) => m.subscriberId)).toEqual([preExisting.id]);
    expect(signals.map((s) => s.subscriberId)).toEqual([afterSub.id]);

    // Additional signup later never grows the frozen batch.
    await subscribe(at('much-later')).expect(204);
    expect(await prisma.automationBatchMember.count({ where: { batchId: act1Res.body.batchId } })).toBe(1);

    // Order 2: Real signup holds registry(S) first, activation blocks on ExclusiveLock, then gets 409 preflight_stale with 0 batches and 0 signals.
    await prisma.automation.deleteMany({ where: { publicationId: pub } });
    const a2 = await create('Concurrent order 2');
    const pre2 = await preflight(a2.id, 1);

    const signupReady = deferred();
    const releaseSignup = deferred();
    const realTx = prisma.$transaction.bind(prisma);
    const txSpy = vi.spyOn(prisma, '$transaction').mockImplementationOnce(((
      fn: (tx: Prisma.TransactionClient) => Promise<unknown>,
      opts?: unknown,
    ) =>
      realTx(async (tx) => {
        const res = await fn(tx);
        signupReady.resolve();
        await releaseSignup.promise;
        return res;
      }, opts as never)) as typeof prisma.$transaction);

    const duringEmail = at('before-cutover');
    const sub2Promise = subscribe(duringEmail).then((r) => r);
    await signupReady.promise;

    const act2Promise = activate(a2.id, {
      expectedRevision: 1,
      confirmationId: pre2.confirmationId,
      audience: 'INCLUDE_LAST_30_DAYS',
    }).then((r) => r);
    expect((await waitForAdvisoryWaiter('ExclusiveLock')).length).toBeGreaterThan(0);

    releaseSignup.resolve();
    const [sub2Res, act2Res] = await Promise.all([sub2Promise, act2Promise]);
    txSpy.mockRestore();
    expect(sub2Res.status).toBe(204);
    expect(act2Res.status).toBe(409);
    expect(act2Res.body.code).toBe('preflight_stale');
    expect(await prisma.automationBatch.count({ where: { automationId: a2.id } })).toBe(0);
    expect(await prisma.automationSignal.count({ where: { automationId: a2.id } })).toBe(0);

    // Fresh preflight now includes duringEmail in the batch cleanly, with 0 signals.
    const duringSub = await prisma.subscriber.findUniqueOrThrow({ where: { publicationId_email: { publicationId: pub, email: duringEmail } } });
    const freshPre2 = await preflight(a2.id, 1);
    const freshAct2 = await activate(a2.id, {
      expectedRevision: 1,
      confirmationId: freshPre2.confirmationId,
      audience: 'INCLUDE_LAST_30_DAYS',
    }).expect(202);
    const freshMembers = await prisma.automationBatchMember.findMany({ where: { batchId: freshAct2.body.batchId } });
    expect(freshMembers.map((m) => m.subscriberId)).toContain(duringSub.id);
    expect(await prisma.automationSignal.count({ where: { automationId: a2.id } })).toBe(0);
  });

  it('handles duplicate, concurrent, rollback, and lost-response replays with one batch, and enforces operation scope, permissions, and deletion safety', async () => {
    const s1 = await addSubscriber({}, 2);
    const s2 = await addSubscriber({}, 3);
    const a = await create('Idempotent backfill');
    const pre = await preflight(a.id, 1);

    // 1. Pre-commit failure rolls back batch, members, version, generation, and command.
    const key = randomUUID();
    const drafts = app.get(AutomationDraftsService);
    const viewSpy = vi.spyOn(drafts, 'view').mockRejectedValueOnce(new Error('boom before commit'));
    await activate(
      a.id,
      { expectedRevision: 1, confirmationId: pre.confirmationId, audience: 'INCLUDE_LAST_30_DAYS' },
      { key },
    ).expect(500);
    viewSpy.mockRestore();
    expect(await prisma.automationBatch.count({ where: { automationId: a.id } })).toBe(0);
    expect(await prisma.automationBatchMember.count({ where: { publicationId: pub } })).toBe(0);
    expect(await prisma.automationCommand.count({ where: { publicationId: pub, key } })).toBe(0);

    // 2. Concurrent duplicate requests with the SAME key create exactly 1 batch and all return 202 with the same batchId.
    const dupResults = await Promise.all([
      activate(a.id, { expectedRevision: 1, confirmationId: pre.confirmationId, audience: 'INCLUDE_LAST_30_DAYS' }, { key }),
      activate(a.id, { expectedRevision: 1, confirmationId: pre.confirmationId, audience: 'INCLUDE_LAST_30_DAYS' }, { key }),
      activate(a.id, { expectedRevision: 1, confirmationId: pre.confirmationId, audience: 'INCLUDE_LAST_30_DAYS' }, { key }),
    ]);
    expect(dupResults.map((r) => r.status)).toEqual([202, 202, 202]);
    for (const r of dupResults) expect(r.body).toEqual(dupResults[0].body);
    const batchId = dupResults[0].body.batchId as string;
    expect(await prisma.automationBatch.count({ where: { automationId: a.id } })).toBe(1);

    // 3. Lost-response replay after clock +120m and rename returns 202 with the exact same batchId.
    await call('EDITOR', 'patch', `/${a.id}`, { expectedRevision: 2, name: 'Renamed' }).expect(200);
    clockOffsetMs += 120 * MINUTE_MS;
    const replayed = await activate(
      a.id,
      { expectedRevision: 1, confirmationId: pre.confirmationId, audience: 'INCLUDE_LAST_30_DAYS' },
      { key },
    ).expect(202);
    expect(replayed.body).toEqual(dupResults[0].body);
    expect(replayed.body.batchId).toBe(batchId);
    clockOffsetMs = 0;

    // 4. Concurrent requests with DIFFERENT keys create exactly 1 batch.
    const b = await create('Racing backfill keys');
    const preB = await preflight(b.id, 1);
    const diffResults = await Promise.all(
      Array.from({ length: 4 }, () =>
        activate(b.id, { expectedRevision: 1, confirmationId: preB.confirmationId, audience: 'INCLUDE_LAST_30_DAYS' }),
      ),
    );
    expect(diffResults.map((r) => r.status).toSorted((x, y) => x - y)).toEqual([202, 409, 409, 409]);
    expect(await prisma.automationBatch.count({ where: { automationId: b.id } })).toBe(1);

    // 5. GET A/operations/:operationId is requester-scoped and enforces original operation permissions.
    await call('EDITOR', 'get', `/${a.id}/operations/${batchId}`).expect(200);
    await call('OWNER', 'get', `/${a.id}/operations/${batchId}`).expect(404); // different actor
    await call('OTHER', 'get', `/${a.id}/operations/${batchId}`, undefined, { publicationId: otherPub }).expect(404); // different pub
    await call('WRITER', 'get', `/${a.id}/operations/${batchId}`).expect(403);

    // Demoting requester -> WRITER revokes access to their own operation (403 forbidden).
    await pubCall('OWNER', 'patch', `/members/${userIds.EDITOR}`, { role: 'WRITER' }).expect(200);
    await call('EDITOR', 'get', `/${a.id}/operations/${batchId}`).expect(403);
    await pubCall('OWNER', 'patch', `/members/${userIds.EDITOR}`, { role: 'EDITOR' }).expect(200);

    // 6. Single subscriber delete & segment bulk delete clean up automation_batch_members safely,
    // keep total === pending + enrolled + skipped + failed, and auto-complete when the last PENDING member is deleted.
    await prisma.subscriber.delete({ where: { id: s1.id } });
    expect(await prisma.automationBatchMember.count({ where: { batchId, subscriberId: s1.id } })).toBe(0);
    const afterSingleDelete = (await call('EDITOR', 'get', `/${a.id}/operations/${batchId}`).expect(200)).body;
    expect(afterSingleDelete).toMatchObject({
      status: 'PENDING',
      completedAt: null,
      total: 2,
      pending: 1,
      processed: 1,
      enrolled: 0,
      failed: 0,
      skipped: 1,
      skippedByReason: { subscriber_deleted: 1 },
      excludedAtActivation: {},
    });
    expect(afterSingleDelete.pending + afterSingleDelete.enrolled + afterSingleDelete.skipped + afterSingleDelete.failed).toBe(
      afterSingleDelete.total,
    );

    const seg = await prisma.segment.create({ data: { publicationId: pub, name: 'Del', type: 'MANUAL', createdById: userIds.OWNER } });
    await prisma.segmentMember.create({ data: { publicationId: pub, segmentId: seg.id, subscriberId: s2.id } });
    await pubCall('OWNER', 'post', `/segments/${seg.id}/bulk`, { action: 'delete', confirmed: true }).expect(200);
    expect(await prisma.automationBatchMember.count({ where: { batchId } })).toBe(0);
    const afterLastDelete = (await call('EDITOR', 'get', `/${a.id}/operations/${batchId}`).expect(200)).body;
    expect(afterLastDelete).toMatchObject({
      status: 'COMPLETED',
      total: 2,
      pending: 0,
      processed: 2,
      enrolled: 0,
      failed: 0,
      skipped: 2,
      skippedByReason: { subscriber_deleted: 2 },
    });
    expect(afterLastDelete.completedAt).toEqual(expect.any(String));

    // Also verify single delete of the sole pending member (with excludedAtActivation) completes the batch cleanly without contradicting counts.
    await enableLegacyWelcome(true);
    const sole = await addSubscriber({}, 2);
    const welcomed = await addSubscriber({}, 3);
    await addWelcome(welcomed.id, 'SENT');
    const c = await create('Sole pending');
    const preC = await preflight(c.id, 1);
    const actC = (
      await activate(c.id, {
        expectedRevision: 1,
        confirmationId: preC.confirmationId,
        audience: 'INCLUDE_LAST_30_DAYS',
        welcomePolicy: 'REPLACE',
      }).expect(202)
    ).body;
    await prisma.subscriber.delete({ where: { id: sole.id } });
    const soleOp = (await call('EDITOR', 'get', `/${c.id}/operations/${actC.batchId}`).expect(200)).body;
    expect(soleOp).toMatchObject({
      status: 'COMPLETED',
      total: 1,
      pending: 0,
      processed: 1,
      enrolled: 0,
      failed: 0,
      skipped: 1,
      skippedByReason: { subscriber_deleted: 1 },
      excludedAtActivation: { already_welcomed: 1 },
    });
    expect(soleOp.completedAt).toEqual(expect.any(String));
    expect(soleOp.pending + soleOp.enrolled + soleOp.skipped + soleOp.failed).toBe(soleOp.total);

    // 7. Publication delete cascades automation_batches and automation_batch_members cleanly.
    const tempPubRes = (
      await api()
        .post('/v1/publications')
        .set('Cookie', cookies.OWNER)
        .set('Origin', origin)
        .send({ name: `${runId} temp-del`, slug: `${runId}-temp-del` })
        .expect(201)
    ).body as { id: string };
    await prisma.emailSettings.upsert({
      where: { publicationId: tempPubRes.id },
      create: { publicationId: tempPubRes.id, fromName: 'Temp', mailingAddress: '1 Main St\nTown\nST\n12345\nUS' },
      update: { mailingAddress: '1 Main St\nTown\nST\n12345\nUS' },
    });
    const tempSite = (await pubCall('OWNER', 'post', '/website', {}, { publicationId: tempPubRes.id }).expect(201)).body;
    await pubCall('OWNER', 'post', '/website/publish', { revision: tempSite.revision }, { publicationId: tempPubRes.id }).expect(200);
    await prisma.subscriber.create({
      data: {
        publicationId: tempPubRes.id,
        email: at('temp-del-sub'),
        source: 'WEBSITE',
        createdAt: new Date(nowDate().getTime() - 2 * DAY_MS),
      },
    });
    const tempFlow = (
      await call('OWNER', 'post', '', { name: 'Temp flow', starterKey: 'welcome-new-readers' }, { publicationId: tempPubRes.id }).expect(201)
    ).body as { id: string };
    const tempPre = (
      await call('OWNER', 'post', `/${tempFlow.id}/preflight`, { expectedRevision: 1, intent: 'ACTIVATE' }, { publicationId: tempPubRes.id }).expect(200)
    ).body;
    const tempAct = (
      await activate(
        tempFlow.id,
        { expectedRevision: 1, confirmationId: tempPre.confirmationId, audience: 'INCLUDE_LAST_30_DAYS' },
        { user: 'OWNER', publicationId: tempPubRes.id },
      ).expect(202)
    ).body;
    expect(await prisma.automationBatchMember.count({ where: { batchId: tempAct.batchId } })).toBe(1);
    await prisma.publication.delete({ where: { id: tempPubRes.id } });
    expect(await prisma.automationBatch.count({ where: { id: tempAct.batchId } })).toBe(0);
    expect(await prisma.automationBatchMember.count({ where: { batchId: tempAct.batchId } })).toBe(0);
  });

  it('bounds locked subscriber/welcome waits via lock_timeout, pins checkedAt cutoff, enforces composite batch FK, avoids duplicate audience scans, and survives welcome claim waits', async () => {
    const subs = await Promise.all(Array.from({ length: 5 }, () => addSubscriber({}, 2)));
    const otherSub = await prisma.subscriber.create({
      data: { publicationId: otherPub, email: at('other-pub'), source: 'WEBSITE', createdAt: new Date(nowDate().getTime() - 2 * DAY_MS) },
    });

    const blocker = new PgClient({ connectionString: process.env.DATABASE_URL! });
    await blocker.connect();
    try {
      // 1. Fixed cutoff: advancing clock +5m between preflight and activate keeps batch.cutoffAt === confirmation.checkedAt,
      // and activation scans subscribers only ONCE (no duplicate sha256 digest query under the lock).
      const a = await create('Pinned cutoff');
      const preA = await preflight(a.id, 1);
      clockOffsetMs += 5 * MINUTE_MS;

      const querySpy = vi.spyOn(PgClient.prototype, 'query');
      const actA = (
        await activate(a.id, {
          expectedRevision: 1,
          confirmationId: preA.confirmationId,
          audience: 'INCLUDE_LAST_30_DAYS',
        }).expect(202)
      ).body;
      const audienceDigestQueries = querySpy.mock.calls
        .map(([q]) => (typeof q === 'string' ? q : JSON.stringify(q)))
        .filter((sql) => sql.includes('FROM subscribers s') && sql.includes('sha256'));
      querySpy.mockRestore();
      expect(audienceDigestQueries).toHaveLength(1);

      const batchA = await prisma.automationBatch.findUniqueOrThrow({ where: { id: actA.batchId } });
      expect(batchA.cutoffAt?.toISOString()).toBe(preA.checkedAt);
      expect(batchA.totalCount).toBe(5);
      clockOffsetMs = 0;

      // 2. Composite FK (publication_id, batch_id) rejects a member from another publication referencing this batch.
      await expect(
        prisma.$executeRaw`
          INSERT INTO automation_batch_members (batch_id, publication_id, subscriber_id, consent_epoch, status)
          VALUES (${actA.batchId}::uuid, ${otherPub}::uuid, ${otherSub.id}::uuid, 0, 'PENDING'::"AutomationBatchMemberStatus")
        `,
      ).rejects.toThrow(/automation_batch_members_batch_fkey|23503|violates foreign key/i);

      // 3. Locked subscriber row hits lock_timeout -> busy retry -> 409 busy (never 16s / 500), key stays free.
      const b = await create('Locked sub');
      const preB = await preflight(b.id, 1);
      const lockedKey = randomUUID();
      await blocker.query('BEGIN');
      await blocker.query('SELECT id FROM subscribers WHERE id = $1::uuid FOR UPDATE', [subs[0].id]);

      const tLocked = performance.now();
      const subBusy = await activate(
        b.id,
        { expectedRevision: 1, confirmationId: preB.confirmationId, audience: 'INCLUDE_LAST_30_DAYS' },
        { key: lockedKey },
      ).expect(409);
      expect(subBusy.body.code).toBe('busy');
      expect(performance.now() - tLocked).toBeLessThan(3_000);
      expect(await prisma.automationBatch.count({ where: { automationId: b.id } })).toBe(0);
      await blocker.query('ROLLBACK');

      // Same key now succeeds cleanly once subscriber lock is released.
      await activate(
        b.id,
        { expectedRevision: 1, confirmationId: preB.confirmationId, audience: 'INCLUDE_LAST_30_DAYS' },
        { key: lockedKey },
      ).expect(202);

      // 4. Short lock_timeout after registry(X) routes a locked QUEUED welcome row under REPLACE to 409 busy (never hangs/500).
      await enableLegacyWelcome(true);
      await addWelcome(subs[0].id, 'QUEUED');
      const c = await create('Locked welcome');
      const preC = await preflight(c.id, 1);
      await blocker.query('BEGIN');
      await blocker.query('SELECT subscriber_id FROM welcome_emails WHERE subscriber_id = $1::uuid FOR UPDATE', [subs[0].id]);

      const tWel = performance.now();
      const welBusy = await activate(c.id, {
        expectedRevision: 1,
        confirmationId: preC.confirmationId,
        audience: 'INCLUDE_LAST_30_DAYS',
        welcomePolicy: 'REPLACE',
      }).expect(409);
      expect(welBusy.body.code).toBe('busy');
      expect(performance.now() - tWel).toBeLessThan(3_000);
      expect(await prisma.automationBatch.count({ where: { automationId: c.id } })).toBe(0);
      await blocker.query('ROLLBACK');

      // 5. Welcome worker survives a wait timeout (P2028) on the registry lock: refunds attempts and stays QUEUED instead of failing.
      const welcomes = app.get(WelcomeEmailsService);
      await prisma.welcomeEmail.update({
        where: { subscriberId: subs[0].id },
        data: { status: 'QUEUED', attempts: 0, nextAttemptAt: new Date(Date.now() - 10_000) },
      });
      const txSpy = vi.spyOn(prisma, '$transaction').mockRejectedValueOnce(
        Object.assign(new Error('Transaction API error: Transaction already closed'), { code: 'P2028' }),
      );
      await expect(welcomes.work()).resolves.toBe(true);
      txSpy.mockRestore();
      const afterWait = await prisma.welcomeEmail.findUniqueOrThrow({ where: { subscriberId: subs[0].id } });
      expect(afterWait.status).toBe('QUEUED');
      expect(afterWait.attempts).toBe(0);
      expect(afterWait.nextAttemptAt.getTime()).toBeLessThan(Date.now() + 10_000);

      // Next worker turn sends it cleanly once the lock clears.
      await prisma.welcomeEmail.update({
        where: { subscriberId: subs[0].id },
        data: { nextAttemptAt: new Date(Date.now() - 10_000) },
      });
      await expect(welcomes.work()).resolves.toBe(true);
      expect((await prisma.welcomeEmail.findUniqueOrThrow({ where: { subscriberId: subs[0].id } })).status).toBe('SENT');

      // 5b. Once older than PAUSED_AT_MOST (3 days), contention stops refunding and cancels the row cleanly.
      await addWelcome(subs[1].id, 'QUEUED');
      await prisma.welcomeEmail.update({
        where: { subscriberId: subs[1].id },
        data: {
          createdAt: new Date(Date.now() - 4 * DAY_MS),
          attempts: 0,
          nextAttemptAt: new Date(Date.now() - 10_000),
        },
      });
      const oldTxSpy = vi.spyOn(prisma, '$transaction').mockRejectedValueOnce(
        Object.assign(new Error('Transaction API error: Transaction already closed'), { code: 'P2028' }),
      );
      await expect(welcomes.work()).resolves.toBe(true);
      oldTxSpy.mockRestore();
      const expiredWelcome = await prisma.welcomeEmail.findUniqueOrThrow({ where: { subscriberId: subs[1].id } });
      expect(expiredWelcome.status).toBe('CANCELED');
      expect(expiredWelcome.error).toBeTruthy();

      // 6. Fixed cutoff upper bound: subscriber created after checkedAt is excluded from preview and triggers preflight_stale.
      const d = await create('Cutoff upper bound');
      await addSubscriber({ createdAt: new Date(nowDate().getTime() + 10_000) }, 0);
      const preD = await preflight(d.id, 1);
      expect(preD.eligibleRecent).toBe(5); // upper bound excludes the +10s subscriber from preview
      const staleAfter = await activate(d.id, {
        expectedRevision: 1,
        confirmationId: preD.confirmationId,
        audience: 'INCLUDE_LAST_30_DAYS',
        welcomePolicy: 'BOTH',
      }).expect(409);
      expect(staleAfter.body).toMatchObject({ code: 'preflight_stale', details: { eligibleRecent: 6 } });
      expect(await prisma.automationBatch.count({ where: { automationId: d.id } })).toBe(0);
    } finally {
      await blocker.query('ROLLBACK').catch(() => {});
      await blocker.end();
    }
  });

  it('reauthorizes duplicate runCommand waiters after rollback, bounds registry(X) lock wait, completes batches under concurrent delete/processing, and reads operations in one snapshot', async () => {
    // 1. Duplicate runCommand waiter: req1 holds command insert then rolls back; EDITOR is demoted
    // while req2 waits on createMany -> req2 must return 403 forbidden and NOT execute work.
    const dupKey = randomUUID();
    const drafts = app.get(AutomationDraftsService);
    const inWork = deferred();
    const releaseReq1 = deferred();
    const viewSpy = vi.spyOn(drafts, 'view').mockImplementationOnce(async () => {
      inWork.resolve();
      await releaseReq1.promise;
      throw new Error('rollback req1');
    });

    const req1 = call('EDITOR', 'post', '', { name: 'Should roll back', starterKey: 'welcome-new-readers' }, { key: dupKey }).then((r) => r);
    await inWork.promise;

    const req2 = call('EDITOR', 'post', '', { name: 'Should roll back', starterKey: 'welcome-new-readers' }, { key: dupKey }).then((r) => r);
    // Wait until req2 is actually blocked on req1's uncommitted automation_commands insert.
    const cmdWaitDeadline = Date.now() + 2500;
    let sawWaiter = false;
    while (Date.now() < cmdWaitDeadline) {
      const waiters = await prisma.$queryRaw<{ pid: number }[]>`
        SELECT l.pid FROM pg_locks l
        JOIN pg_stat_activity a ON a.pid = l.pid
        WHERE NOT l.granted AND a.query LIKE '%automation_commands%'
      `;
      if (waiters.length > 0) {
        sawWaiter = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 15));
    }
    expect(sawWaiter).toBe(true);

    // Demote EDITOR -> WRITER while req2 is waiting, then let req1 fail and roll back.
    await pubCall('OWNER', 'patch', `/members/${userIds.EDITOR}`, { role: 'WRITER' }).expect(200);
    releaseReq1.resolve();
    const [res1, res2] = await Promise.all([req1, req2]);
    viewSpy.mockRestore();
    expect(res1.status).toBe(500);
    expect(res2.status).toBe(403);
    expect(res2.body.code).toBe('forbidden');
    expect(await prisma.automation.count({ where: { publicationId: pub, name: 'Should roll back' } })).toBe(0);
    await pubCall('OWNER', 'patch', `/members/${userIds.EDITOR}`, { role: 'EDITOR' }).expect(200);

    // 2. Signup holding registry(S) while blocked on a locked subscriber: activation must bound
    // its lock_timeout (~3s) across retries and return 409 busy (never 16s / 500 P2028).
    const existing = await addSubscriber({}, 3);
    const a = await create('Bounded registry wait');
    const preA = await preflight(a.id, 1);

    const c1 = new PgClient({ connectionString: process.env.DATABASE_URL! });
    const c2 = new PgClient({ connectionString: process.env.DATABASE_URL! });
    await c1.connect();
    await c2.connect();
    try {
      await c1.query('BEGIN');
      await c1.query('SELECT id FROM subscribers WHERE id = $1::uuid FOR UPDATE', [existing.id]);

      // Real website signup for `existing.email` takes registry(S) and blocks on lockExisting().
      const stuckSignup = subscribe(existing.email).then((r) => r);
      const shareDeadline = Date.now() + 2500;
      let sawShare = false;
      const lockKey = `automation-registry:${pub}`;
      while (Date.now() < shareDeadline) {
        const held = await prisma.$queryRaw<{ pid: number }[]>`
          WITH k AS (SELECT hashtextextended(${lockKey}, 0) AS h)
          SELECT l.pid FROM pg_locks l CROSS JOIN k
          WHERE l.locktype = 'advisory' AND l.granted AND l.mode = 'ShareLock'
            AND l.classid = ((k.h >> 32) & x'ffffffff'::bigint)::oid
            AND l.objid = (k.h & x'ffffffff'::bigint)::oid
        `;
        if (held.length > 0) {
          sawShare = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 15));
      }
      expect(sawShare).toBe(true);

      const actKey = randomUUID();
      const tWait = performance.now();
      const busyAct = await activate(
        a.id,
        { expectedRevision: 1, confirmationId: preA.confirmationId, audience: 'INCLUDE_LAST_30_DAYS' },
        { key: actKey },
      ).expect(409);
      const waitMs = performance.now() - tWait;
      expect(busyAct.body.code).toBe('busy');
      expect(waitMs).toBeGreaterThanOrEqual(2_500);
      expect(waitMs).toBeLessThan(6_000);

      await c1.query('ROLLBACK');
      expect((await stuckSignup).status).toBe(204);
      // Same key now succeeds cleanly once contention clears.
      await activate(
        a.id,
        { expectedRevision: 1, confirmationId: preA.confirmationId, audience: 'INCLUDE_LAST_30_DAYS' },
        { key: actKey },
      ).expect(202);

      // 3a. Two concurrent deletions of a batch's last 2 PENDING members still complete the batch.
      await prisma.subscriber.deleteMany({ where: { publicationId: pub } });
      const d1 = await addSubscriber({}, 2);
      const d2 = await addSubscriber({}, 2);
      const bDel = await create('Concurrent deletes');
      const preBDel = await preflight(bDel.id, 1);
      const actBDel = (
        await activate(bDel.id, {
          expectedRevision: 1,
          confirmationId: preBDel.confirmationId,
          audience: 'INCLUDE_LAST_30_DAYS',
        }).expect(202)
      ).body;

      await c1.query('BEGIN');
      await c1.query('DELETE FROM subscribers WHERE id = $1::uuid', [d1.id]); // locks batch FOR UPDATE in trigger

      await c2.query('BEGIN');
      const c2Pid = Number((await c2.query('SELECT pg_backend_pid() AS pid')).rows[0].pid);
      const del2Promise = c2.query('DELETE FROM subscribers WHERE id = $1::uuid', [d2.id]);
      // Confirm c2 is waiting on the transaction/tuple lock held by c1's trigger on automation_batches.
      const batchWaitDeadline = Date.now() + 2500;
      let sawBatchWaiter = false;
      while (Date.now() < batchWaitDeadline) {
        const rows = await prisma.$queryRaw<{ pid: number }[]>`
          SELECT l.pid FROM pg_locks l
          WHERE NOT l.granted AND l.pid = ${c2Pid}::int
        `;
        if (rows.length > 0) {
          sawBatchWaiter = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 15));
      }
      expect(sawBatchWaiter).toBe(true);

      await c1.query('COMMIT');
      await del2Promise;
      await c2.query('COMMIT');

      const completedBothDel = await prisma.automationBatch.findUniqueOrThrow({ where: { id: actBDel.batchId } });
      expect(completedBothDel.status).toBe('COMPLETED');
      expect(completedBothDel.completedAt).not.toBeNull();

      // 3b. Deletion overlapping worker processing (completeAutomationBatchIfDrained) completes in both orders.
      const w1 = await addSubscriber({}, 2);
      const w2 = await addSubscriber({}, 2);
      const bWork = await create('Delete vs worker');
      const preBWork = await preflight(bWork.id, 1);
      const actBWork = (
        await activate(bWork.id, {
          expectedRevision: 1,
          confirmationId: preBWork.confirmationId,
          audience: 'INCLUDE_LAST_30_DAYS',
        }).expect(202)
      ).body;

      // Order A: worker marks w1 ENROLLED and calls completeAutomationBatchIfDrained (holding batch lock),
      // concurrent delete removes w2 -> after commit, batch MUST be COMPLETED.
      const workerLocked = deferred();
      const releaseWorker = deferred();
      const workerTx = prisma.$transaction(async (tx) => {
        await tx.automationBatchMember.update({
          where: { batchId_subscriberId: { batchId: actBWork.batchId, subscriberId: w1.id } },
          data: { status: 'ENROLLED' },
        });
        const done = await completeAutomationBatchIfDrained(tx, pub, actBWork.batchId);
        expect(done).toBe(false);
        workerLocked.resolve();
        await releaseWorker.promise;
      });
      await workerLocked.promise;

      await c1.query('BEGIN');
      const delW2 = c1.query('DELETE FROM subscribers WHERE id = $1::uuid', [w2.id]);
      await new Promise((r) => setTimeout(r, 40));
      releaseWorker.resolve();
      await workerTx;
      await delW2;
      await c1.query('COMMIT');

      expect((await prisma.automationBatch.findUniqueOrThrow({ where: { id: actBWork.batchId } })).status).toBe('COMPLETED');

      // Order B: delete removes w3 first (holding batch lock), concurrent worker marks w4 ENROLLED
      // and calls completeAutomationBatchIfDrained -> unblocks after delete commits and completes batch!
      await prisma.subscriber.deleteMany({ where: { publicationId: pub } });
      const w3 = await addSubscriber({}, 2);
      const w4 = await addSubscriber({}, 2);
      const bWork2 = await create('Delete vs worker rev');
      const preBWork2 = await preflight(bWork2.id, 1);
      const actBWork2 = (
        await activate(bWork2.id, {
          expectedRevision: 1,
          confirmationId: preBWork2.confirmationId,
          audience: 'INCLUDE_LAST_30_DAYS',
        }).expect(202)
      ).body;

      await c1.query('BEGIN');
      await c1.query('DELETE FROM subscribers WHERE id = $1::uuid', [w3.id]);

      const workerTx2 = prisma.$transaction(async (tx) => {
        await tx.automationBatchMember.update({
          where: { batchId_subscriberId: { batchId: actBWork2.batchId, subscriberId: w4.id } },
          data: { status: 'ENROLLED' },
        });
        return completeAutomationBatchIfDrained(tx, pub, actBWork2.batchId);
      });
      await new Promise((r) => setTimeout(r, 40));
      await c1.query('COMMIT');
      expect(await workerTx2).toBe(true);
      expect((await prisma.automationBatch.findUniqueOrThrow({ where: { id: actBWork2.batchId } })).status).toBe('COMPLETED');

      // 4. GET A/operations/:operationId reads batch and member counts in one RepeatableRead snapshot:
      // deleting the sole pending member between findFirst and groupBy never produces torn counts.
      await prisma.subscriber.deleteMany({ where: { publicationId: pub } });
      const sole = await addSubscriber({}, 2);
      const bSnap = await create('Snapshot op');
      const preBSnap = await preflight(bSnap.id, 1);
      const actBSnap = (
        await activate(bSnap.id, {
          expectedRevision: 1,
          confirmationId: preBSnap.confirmationId,
          audience: 'INCLUDE_LAST_30_DAYS',
        }).expect(202)
      ).body;

      const realTx = prisma.$transaction.bind(prisma);
      const snapSpy = vi.spyOn(prisma, '$transaction').mockImplementationOnce(((
        fn: (tx: Prisma.TransactionClient) => Promise<unknown>,
        opts?: unknown,
      ) =>
        realTx(async (tx) => {
          const realGroupBy = tx.automationBatchMember.groupBy.bind(tx.automationBatchMember);
          tx.automationBatchMember.groupBy = (async (...args: unknown[]) => {
            // Delete the sole subscriber on a separate connection AFTER findFirst has already run!
            await c1.query('DELETE FROM subscribers WHERE id = $1::uuid', [sole.id]);
            return realGroupBy(...(args as [never]));
          }) as unknown as typeof tx.automationBatchMember.groupBy;
          return fn(tx);
        }, opts as never)) as typeof prisma.$transaction);

      const snapOp = (await call('EDITOR', 'get', `/${bSnap.id}/operations/${actBSnap.batchId}`).expect(200)).body;
      snapSpy.mockRestore();
      // RepeatableRead sees consistent pre-delete snapshot: PENDING with pending = 1 (never PENDING with pending = 0).
      expect(snapOp).toMatchObject({ status: 'PENDING', total: 1, pending: 1, skipped: 0 });
      // Subsequent read sees consistent post-delete COMPLETED snapshot.
      const afterSnapOp = (await call('EDITOR', 'get', `/${bSnap.id}/operations/${actBSnap.batchId}`).expect(200)).body;
      expect(afterSnapOp).toMatchObject({ status: 'COMPLETED', total: 1, pending: 0, skipped: 1 });
    } finally {
      await c1.query('ROLLBACK').catch(() => {});
      await c2.query('ROLLBACK').catch(() => {});
      await c1.end();
      await c2.end();
    }
  }, 30_000);

  it('commits a large generated 30-day audience (5,000 subscribers) in bounded time without blocking signups for long', async () => {
    const TOTAL = 5_000;
    const createdAt = new Date(nowDate().getTime() - 5 * DAY_MS);
    await prisma.subscriber.createMany({
      data: Array.from({ length: TOTAL }, (_, i) => ({
        publicationId: pub,
        email: `bulk-${i}@${runId}.test`,
        source: 'WEBSITE' as const,
        createdAt,
      })),
    });

    const a = await create('Large backfill');
    const preStart = performance.now();
    const pre = await preflight(a.id, 1);
    const preMs = performance.now() - preStart;
    expect(pre.eligibleRecent).toBe(TOTAL);

    // Fire the concurrent signup right as activation holds registry(X) (with zero artificial
    // hold) so signup deterministically overlaps the 5,000-row set-based insert and commit.
    const readiness = app.get(AutomationReadinessService);
    const realCheck = readiness.check.bind(readiness);
    let subPromise: Promise<{ res: request.Response; ms: number }> | null = null;
    const checkSpy = vi.spyOn(readiness, 'check').mockImplementationOnce((...args) => {
      const signupStart = performance.now();
      subPromise = subscribe(at('large-race')).then((r) => ({ res: r, ms: performance.now() - signupStart }));
      return realCheck(...args);
    });

    const t0 = performance.now();
    const actRes = await activate(a.id, {
      expectedRevision: 1,
      confirmationId: pre.confirmationId,
      audience: 'INCLUDE_LAST_30_DAYS',
    }).expect(202);
    const actMs = performance.now() - t0;
    checkSpy.mockRestore();

    const sub = await subPromise!;
    expect(sub.res.status).toBe(204);
    expect(preMs).toBeLessThan(5_000);
    expect(actMs).toBeLessThan(5_000);
    expect(sub.ms).toBeLessThan(3_000);
    expect(await prisma.automationBatchMember.count({ where: { batchId: actRes.body.batchId } })).toBe(TOTAL);
    expect(await prisma.automationSignal.count({ where: { automationId: a.id } })).toBe(1);
    if (process.env.MEASURE_BACKFILL) {
      process.stdout.write(
        `[backfill-5k] preflight=${Math.round(preMs)}ms activate=${Math.round(actMs)}ms concurrent_signup=${Math.round(sub.ms)}ms\n`,
      );
    }
  }, 20_000);
});
