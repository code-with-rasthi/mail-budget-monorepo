import { INestApplication } from '@nestjs/common';
import { InMemoryMailTransport, MailConnectionError, MailTransport } from '@nestjs/mail';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { AutomationActivationService } from '../src/automations/automation-activation.service.js';
import { AutomationDraftsService } from '../src/automations/automation-drafts.service.js';
import { AutomationReadinessService } from '../src/automations/automation-readiness.service.js';
import { recordSignupSignals } from '../src/automations/automation-signals.js';
import { AUTOMATIONS_CLOCK, ENABLED_TRIGGERS } from '../src/automations/automations.service.js';
import type { WorkflowGraph } from '../src/automations/workflow.schemas.js';
import { TokenService } from '../src/auth/token.service.js';
import { editorModule } from '../src/documents/editor-source.js';
import { EmailEventsService } from '../src/email/email-events.service.js';
import { NewsletterRenderer, RenderError, type WelcomeRenderInput } from '../src/email/newsletter-renderer.js';
import { SendPacer } from '../src/email/send-pacer.js';
import { SubscriberMailer } from '../src/email/subscriber-mailer.js';
import { WelcomeEmailsService } from '../src/email/welcome-emails.service.js';
import { Prisma, type MemberRole } from '../src/generated/prisma/client.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { PublinnPlansService } from '../src/publinn-plans/publinn-plans.service.js';
import { setupApp } from '../src/setup.js';
import { emailHashSql } from '../src/subscribers/do-not-send.js';

const runId = `auto3a${Date.now().toString(36)}`;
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

type User = 'OWNER' | 'ADMIN' | 'EDITOR' | 'WRITER' | 'OTHER';

describe('Automation activation, signals, cutover & consent epochs (e2e)', () => {
  let app: INestApplication<App>;
  let asShipped: INestApplication<App>;
  let prisma: PrismaService;
  let welcomes: WelcomeEmailsService;
  let events: EmailEventsService;
  let mailbox: InMemoryMailTransport;
  let tokens: TokenService;

  let fakeNow = new Date('2026-06-15T10:00:00.000Z');
  const cookies = {} as Record<User, string>;
  const userIds = {} as Record<User, string>;
  let pub = '';
  let slug = '';
  let otherPub = '';
  let people = 0;

  const at = (label: string) => `${label}-${++people}@${runId}.test`;

  const api = (on = app) => request(on.getHttpServer());
  const pubCall = (
    user: User,
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    body?: object,
    { on = app, publicationId = pub, key }: { on?: INestApplication<App>; publicationId?: string; key?: string } = {},
  ) => {
    const req = api(on)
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
    opts: { on?: INestApplication<App>; publicationId?: string; key?: string } = {},
  ) => pubCall(user, method, `/automations${path}`, body, { key: randomUUID(), ...opts });

  const create = async (name = 'Welcome flow', starterKey = 'welcome-new-readers', user: User = 'EDITOR', publicationId = pub) =>
    (await call(user, 'post', '', { name, starterKey }, { publicationId }).expect(201)).body as {
      id: string;
      revision: number;
      graph: WorkflowGraph;
    };

  const preflight = async (id: string, expectedRevision = 1, user: User = 'EDITOR', on = app) =>
    (await call(user, 'post', `/${id}/preflight`, { expectedRevision, intent: 'ACTIVATE' }, { on }).expect(200)).body;

  const activate = (
    id: string,
    body: { expectedRevision: number; confirmationId: string; audience?: 'FUTURE' | 'INCLUDE_LAST_30_DAYS'; welcomePolicy?: 'REPLACE' | 'BOTH' | null },
    opts: { user?: User; key?: string; on?: INestApplication<App>; publicationId?: string } = {},
  ) =>
    call(opts.user ?? 'EDITOR', 'post', `/${id}/activate`, { audience: 'FUTURE', ...body }, {
      key: opts.key ?? randomUUID(),
      on: opts.on ?? app,
      publicationId: opts.publicationId ?? pub,
    });

  const subscribe = (email: string) =>
    api().post(`/v1/public/sites/${slug}/subscribe`).send({ email });

  const enableLegacyWelcome = async (enabled: boolean) => {
    const design = createWelcomeDesign('logoipsum', `${runId} Alpha`);
    design.email.root.props.subject = 'Legacy welcome subject';
    const current = (await pubCall('OWNER', 'get', '/welcome-email/design').expect(200)).body;
    const saved = (await pubCall('OWNER', 'put', '/welcome-email/design', { revision: current.revision, design }).expect(200)).body;
    await pubCall('OWNER', 'patch', '/welcome-email', { enabled, revision: saved.revision }).expect(200);
  };

  /** Queries pg_locks + pg_stat_activity until a backend is blocked on this publication's advisory registry lock. */
  const waitForAdvisoryWaiter = async (mode: 'ShareLock' | 'ExclusiveLock', timeoutMs = 2500) => {
    const lockKey = `automation-registry:${pub}`;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const rows = await prisma.$queryRaw<{ pid: number; mode: string; waitEvent: string | null }[]>`
        WITH k AS (SELECT hashtextextended(${lockKey}, 0) AS h)
        SELECT l.pid, l.mode, a.wait_event AS "waitEvent"
        FROM pg_locks l
        JOIN pg_stat_activity a ON a.pid = l.pid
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

  /** Queries pg_stat_activity + pg_locks for the specific backend running a query tagged with `marker` waiting on a lock. */
  const waitForMarkedBackendLockWait = async (marker: string, timeoutMs = 2500) => {
    const pattern = `%${marker}%`;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const rows = await prisma.$queryRaw<{ pid: number; locktype: string; mode: string; waitEvent: string | null }[]>`
        SELECT a.pid, l.locktype, l.mode, a.wait_event AS "waitEvent"
        FROM pg_stat_activity a
        JOIN pg_locks l ON l.pid = a.pid
        WHERE a.pid <> pg_backend_pid()
          AND a.query LIKE ${pattern}
          AND NOT l.granted
      `;
      if (rows.length > 0) return rows;
      await new Promise((r) => setTimeout(r, 15));
    }
    return [];
  };

  /** Intercepts the next prisma.$transaction to pause right before COMMIT while still holding all real transaction locks. */
  const pauseNextTransactionBeforeCommit = () => {
    const ready = deferred();
    const release = deferred();
    const realTx = prisma.$transaction.bind(prisma);
    const spy = vi.spyOn(prisma, '$transaction').mockImplementationOnce(((
      fn: (tx: Prisma.TransactionClient) => Promise<unknown>,
      opts?: unknown,
    ) =>
      realTx(async (tx) => {
        const result = await fn(tx);
        ready.resolve();
        await release.promise;
        return result;
      }, opts as never)) as typeof prisma.$transaction);
    return { ready: ready.promise, release: () => release.resolve(), spy };
  };

  /** Holds the next activation inside its exclusive lock right at AutomationReadinessService.check. */
  const holdNextActivationAtReadiness = () => {
    const entered = deferred();
    const release = deferred();
    const service = app.get(AutomationReadinessService);
    const realCheck = service.check.bind(service);
    const spy = vi.spyOn(service, 'check').mockImplementationOnce(async (...args) => {
      entered.resolve();
      await release.promise;
      return realCheck(...args);
    });
    return { entered: entered.promise, release: () => release.resolve(), spy };
  };

  /** Holds the next activation AFTER readiness has passed, right before COMMIT (at drafts.view). */
  const holdNextActivationBeforeCommit = () => {
    const entered = deferred();
    const release = deferred();
    const drafts = app.get(AutomationDraftsService);
    const realView = drafts.view.bind(drafts);
    const spy = vi.spyOn(drafts, 'view').mockImplementationOnce(async (...args) => {
      entered.resolve();
      await release.promise;
      return realView(...args);
    });
    return { entered: entered.promise, release: () => release.resolve(), spy };
  };

  const drainWelcomes = async () => {
    while (await welcomes.work()) {
      /* drain */
    }
  };

  beforeAll(async () => {
    const buildApp = async (triggers?: Set<string>) => {
      const builder = Test.createTestingModule({ imports: [AppModule] })
        .overrideGuard(ThrottlerGuard)
        .useValue({ canActivate: () => true })
        .overrideProvider(NewsletterRenderer)
        .useValue(renderer)
        .overrideProvider(AUTOMATIONS_CLOCK)
        .useValue(() => new Date(fakeNow));
      if (triggers) builder.overrideProvider(ENABLED_TRIGGERS).useValue(triggers);
      const nest = setupApp((await builder.compile()).createNestApplication());
      await nest.init();
      return nest;
    };

    app = await buildApp(new Set(['SIGNUP', 'QUIET']));
    asShipped = await buildApp();
    prisma = app.get(PrismaService);
    welcomes = app.get(WelcomeEmailsService);
    events = app.get(EmailEventsService);
    mailbox = app.get(MailTransport) as InMemoryMailTransport;
    tokens = app.get(TokenService);

    for (const user of ['OWNER', 'ADMIN', 'EDITOR', 'WRITER', 'OTHER'] as const) {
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
      // Publish website so /v1/public/sites/:slug/subscribe works.
      const site = (await pubCall(user, 'post', '/website', {}, { publicationId: id }).expect(201)).body;
      await pubCall(user, 'post', '/website/publish', { revision: site.revision }, { publicationId: id }).expect(200);
      return { id, slug: body.slug as string };
    };

    const alpha = await mkPub('OWNER', 'alpha');
    pub = alpha.id;
    slug = alpha.slug;
    otherPub = (await mkPub('OTHER', 'beta')).id;

    await prisma.publicationMember.createMany({
      data: (['ADMIN', 'EDITOR', 'WRITER'] as const).map((role: MemberRole) => ({
        publicationId: pub,
        userId: userIds[role as User],
        role,
      })),
    });
  });

  beforeEach(async () => {
    fakeNow = new Date('2026-06-15T10:00:00.000Z');
    renderer.renderWelcome.mockReset().mockImplementation(renderReal);
    mailbox.clear();
    await prisma.automationCommand.deleteMany({ where: { publicationId: pub } });
    await prisma.automation.deleteMany({ where: { publicationId: pub } });
    await prisma.post.deleteMany({ where: { publicationId: pub } });
    await prisma.domain.deleteMany({ where: { publicationId: pub } });
    await prisma.paidPlan.deleteMany({ where: { publicationId: pub } });
    await prisma.tag.deleteMany({ where: { publicationId: pub } });
    await prisma.segment.deleteMany({ where: { publicationId: pub } });
    await prisma.subscriber.deleteMany({ where: { publicationId: pub } });
    await prisma.doNotSend.deleteMany({ where: { publicationId: pub } });
    await prisma.publicationMember.upsert({
      where: { publicationId_userId: { publicationId: pub, userId: userIds.EDITOR } },
      create: { publicationId: pub, userId: userIds.EDITOR, role: 'EDITOR', status: 'ACTIVE' },
      update: { role: 'EDITOR', status: 'ACTIVE' },
    });
    await prisma.publication.update({ where: { id: pub }, data: { name: `${runId} alpha` } });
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
    await asShipped.close();
  });

  it('activates FUTURE only, publishes an immutable version and generation, updates views/copy/preflight, and refuses INCLUDE_LAST_30_DAYS and production disabled triggers', async () => {
    const beforeSub = at('before-cutover');
    await subscribe(beforeSub).expect(204);

    const a = await create('Onboarding');
    const draftView = (await call('EDITOR', 'get', `/${a.id}`).expect(200)).body;
    expect(draftView).toMatchObject({
      state: 'DRAFT',
      liveVersion: null,
      hasUnpublishedChanges: true,
      firstActivatedAt: null,
      lastActivatedAt: null,
    });
    expect(draftView.allowedCommands).toEqual(expect.arrayContaining(['PREFLIGHT', 'ACTIVATE']));

    // Production configuration keeps ENABLED_TRIGGERS empty.
    const shippedPre = await preflight(a.id, 1, 'EDITOR', asShipped);
    expect(shippedPre).toMatchObject({ ready: false, confirmationId: null });
    expect(shippedPre.issues.map((i: { code: string }) => i.code)).toContain('trigger_unavailable');

    const pre = await preflight(a.id, 1);
    expect(pre.ready).toBe(true);

    // Refuses INCLUDE_LAST_30_DAYS with clear 422 and leaves the Idempotency-Key free.
    const reuseKey = randomUUID();
    const refusedAudience = await activate(
      a.id,
      { expectedRevision: 1, confirmationId: pre.confirmationId, audience: 'INCLUDE_LAST_30_DAYS' },
      { key: reuseKey },
    ).expect(422);
    expect(refusedAudience.body.code).toBe('audience_unavailable');

    // Refuses WRITER (403) and missing Idempotency-Key (400) and cross-tenant (404).
    await activate(a.id, { expectedRevision: 1, confirmationId: pre.confirmationId }, { user: 'WRITER' }).expect(403);
    await pubCall('EDITOR', 'post', `/automations/${a.id}/activate`, {
      expectedRevision: 1,
      confirmationId: pre.confirmationId,
      audience: 'FUTURE',
    }).expect(400);
    await activate(a.id, { expectedRevision: 1, confirmationId: pre.confirmationId }, { user: 'OTHER', publicationId: otherPub }).expect(404);

    // Activate with FUTURE using the previously-freed key; no external rendering call happens in activate.
    renderer.renderWelcome.mockClear();
    const activated = (
      await activate(a.id, { expectedRevision: 1, confirmationId: pre.confirmationId, audience: 'FUTURE' }, { key: reuseKey }).expect(200)
    ).body;
    expect(renderer.renderWelcome).not.toHaveBeenCalled();

    expect(activated).toMatchObject({
      id: a.id,
      state: 'ON',
      revision: 2,
      hasUnpublishedChanges: false,
      audience: 'FUTURE',
      welcomePolicy: null,
      canceledWelcomes: 0,
      batchId: null,
      firstActivatedAt: fakeNow.toISOString(),
      lastActivatedAt: fakeNow.toISOString(),
      liveVersion: {
        id: expect.any(String),
        number: 1,
        sourceRevision: 1,
        trigger: { type: 'SIGNUP' },
        emailCount: 3,
      },
      generation: {
        id: expect.any(String),
        number: 1,
        openedAt: fakeNow.toISOString(),
      },
    });
    expect(activated.allowedCommands).not.toContain('ACTIVATE');
    expect(activated.allowedCommands).not.toContain('PREFLIGHT');

    // Published AutomationVersion is immutable at the database level (except clearing published_by_id).
    await expect(
      prisma.$executeRaw`UPDATE automation_versions SET trigger_type = 'QUIET' WHERE id = ${activated.liveVersion.id}::uuid`,
    ).rejects.toThrow(/can't be changed/);
    await expect(
      prisma.$executeRaw`UPDATE automation_versions SET published_by_id = NULL WHERE id = ${activated.liveVersion.id}::uuid`,
    ).resolves.toBe(1);

    // No unintended backlog for readers who signed up before cutover.
    expect(await prisma.automationSignal.count({ where: { publicationId: pub } })).toBe(0);

    // New website signup AFTER cutover creates one signal capturing version, generation and consent epoch.
    const afterSub = at('after-cutover');
    await subscribe(afterSub).expect(204);
    const subRow = await prisma.subscriber.findUniqueOrThrow({
      where: { publicationId_email: { publicationId: pub, email: afterSub } },
    });
    const signals = await prisma.automationSignal.findMany({ where: { publicationId: pub } });
    expect(signals).toHaveLength(1);
    expect(signals[0]).toMatchObject({
      publicationId: pub,
      automationId: a.id,
      versionId: activated.liveVersion.id,
      generationId: activated.generation.id,
      generation: 1,
      sourceKind: 'SIGNUP',
      eventKey: `signup:${subRow.id}`,
      subscriberId: subRow.id,
      consentEpoch: 0,
      status: 'PENDING',
    });

    // Deduplication: re-calling recordSignupSignals for the same subscriber adds nothing.
    const dupCount = await prisma.$transaction((tx) =>
      recordSignupSignals(tx, {
        publicationId: pub,
        subscriberId: subRow.id,
        consentEpoch: 0,
        occurredAt: subRow.createdAt,
      }),
    );
    expect(dupCount).toBe(0);

    // Rename while ON does NOT mark unpublished changes.
    const renamed = (await call('EDITOR', 'patch', `/${a.id}`, { expectedRevision: 2, name: 'Onboarding v1' }).expect(200)).body;
    expect(renamed).toMatchObject({ revision: 3, hasUnpublishedChanges: false });

    // Draft edit while ON marks hasUnpublishedChanges=true, keeps liveVersion intact and keeps live trigger in list & preflight.
    const edited = (
      await call('EDITOR', 'put', `/${a.id}/draft`, {
        expectedRevision: 3,
        graph: { ...a.graph, trigger: { type: 'QUIET', days: 30 } },
      }).expect(200)
    ).body;
    expect(edited).toMatchObject({
      revision: 4,
      state: 'ON',
      hasUnpublishedChanges: true,
      liveVersion: { id: activated.liveVersion.id, number: 1, trigger: { type: 'SIGNUP' } },
    });

    const listed = (await call('EDITOR', 'get', '').expect(200)).body;
    expect(listed.summary).toMatchObject({ draft: 0, on: 1, off: 0 });
    expect(listed.items[0]).toMatchObject({
      id: a.id,
      state: 'ON',
      trigger: { type: 'SIGNUP' }, // live trigger, not the unpublished QUIET draft
      hasUnpublishedChanges: true,
      liveVersion: { id: activated.liveVersion.id, number: 1 },
    });

    // Preflight on another SIGNUP automation still surfaces A in otherSignupAutomations based on A's live version.
    const b = await create('Second welcome');
    const preB = await preflight(b.id, 1);
    expect(preB.conflicts.otherSignupAutomations).toEqual([{ id: a.id, name: 'Onboarding v1' }]);

    // Copy of a previously activated automation starts OFF with no liveVersion or history.
    const copy = (await call('EDITOR', 'post', `/${a.id}/copy`, { expectedRevision: 4 }).expect(201)).body;
    expect(copy).toMatchObject({
      state: 'OFF',
      liveVersion: null,
      hasUnpublishedChanges: true,
      firstActivatedAt: null,
      lastActivatedAt: null,
    });
    expect(copy.allowedCommands).toEqual(expect.arrayContaining(['PREFLIGHT', 'ACTIVATE']));
    expect(await prisma.automationVersion.count({ where: { automationId: copy.id } })).toBe(0);
    expect(await prisma.automationActivationGeneration.count({ where: { automationId: copy.id } })).toBe(0);
  });

  it('captures SIGNUP signals only for genuinely new eligible website subscribers, never existing, reactivated, imported, manual, suppressed, or closed generations', async () => {
    const a = await create('Live signup');
    const pre = await preflight(a.id, 1);
    await activate(a.id, { expectedRevision: 1, confirmationId: pre.confirmationId }).expect(200);

    // 1. Existing ACTIVE subscriber resubmitting gets no second signal.
    const fresh = at('fresh');
    await subscribe(fresh).expect(204);
    await subscribe(fresh).expect(204);
    expect(await prisma.automationSignal.count({ where: { publicationId: pub } })).toBe(1);

    // 2. Reactivation of UNSUBSCRIBED subscriber gets no signal.
    const returning = at('returning');
    await prisma.subscriber.create({
      data: { publicationId: pub, email: returning, status: 'UNSUBSCRIBED', source: 'WEBSITE', automationConsentEpoch: 1 },
    });
    await subscribe(returning).expect(204);
    expect(
      await prisma.subscriber.findUniqueOrThrow({ where: { publicationId_email: { publicationId: pub, email: returning } } }),
    ).toMatchObject({ status: 'ACTIVE', automationConsentEpoch: 1 });
    expect(await prisma.automationSignal.count({ where: { publicationId: pub } })).toBe(1);

    // 3. Suppressed address in do_not_send gets no signal.
    const suppressed = at('suppressed');
    await prisma.$executeRaw`
      INSERT INTO do_not_send (publication_id, email_hash, reason)
      VALUES (${pub}::uuid, ${emailHashSql(Prisma.sql`${pub}::uuid`, Prisma.sql`${suppressed}`)}, 'BOUNCED')
    `;
    await subscribe(suppressed).expect(204);
    expect(await prisma.subscriber.findUnique({ where: { publicationId_email: { publicationId: pub, email: suppressed } } })).toBeNull();
    expect(await prisma.automationSignal.count({ where: { publicationId: pub } })).toBe(1);

    // 4. Audience CSV import gets no SIGNUP signal.
    const imported = at('imported');
    const preview = (
      await pubCall('OWNER', 'post', '/subscriber-transfers/preview', {
        csv: `email\n${imported}`,
        format: 'generic',
        mode: 'audience',
        mapping: { email: 0 },
      }).expect(200)
    ).body;
    await pubCall('OWNER', 'post', `/subscriber-transfers/${preview.id}/commit`, {
      csv: `email\n${imported}`,
      format: 'generic',
      mode: 'audience',
      mapping: { email: 0 },
      confirmed: true,
    }).expect(200);
    expect(await prisma.automationSignal.count({ where: { publicationId: pub } })).toBe(1);

    // 5. Direct manual/admin subscriber creation gets no SIGNUP signal.
    await prisma.subscriber.create({ data: { publicationId: pub, email: at('manual'), source: 'MANUAL' } });
    expect(await prisma.automationSignal.count({ where: { publicationId: pub } })).toBe(1);

    // 6. Closed generation receives no signals.
    await prisma.automationActivationGeneration.updateMany({
      where: { automationId: a.id },
      data: { closedAt: new Date() },
    });
    await subscribe(at('after-close')).expect(204);
    expect(await prisma.automationSignal.count({ where: { publicationId: pub } })).toBe(1);
  });

  it('handles welcome conflicts with BOTH and REPLACE, preserves content and non-queued rows, and invalidates stale welcome edits', async () => {
    await enableLegacyWelcome(true);
    const beforeSettings = await prisma.emailSettings.findUniqueOrThrow({ where: { publicationId: pub } });
    const staleWelcomeRev = beforeSettings.welcomeEmailRevision;

    // Seed one row of each legacy welcome status.
    const mkWelcome = async (label: string, status: 'QUEUED' | 'SENDING' | 'SENT' | 'FAILED') => {
      const sub = await prisma.subscriber.create({ data: { publicationId: pub, email: at(label), source: 'WEBSITE' } });
      await prisma.welcomeEmail.create({
        data: { subscriberId: sub.id, publicationId: pub, status, nextAttemptAt: new Date('2999-01-01') },
      });
      return sub.id;
    };
    const [queuedId, sendingId, sentId, failedId] = await Promise.all([
      mkWelcome('q', 'QUEUED'),
      mkWelcome('ing', 'SENDING'),
      mkWelcome('snt', 'SENT'),
      mkWelcome('fld', 'FAILED'),
    ]);

    // Missing welcomePolicy is refused with 422.
    const a = await create('First signup flow');
    const preA = await preflight(a.id, 1);
    expect(preA.conflicts.welcomeEmail).toMatchObject({ choices: ['REPLACE', 'BOTH'], queuedToCancel: 1, sending: 1 });
    const missingPolicy = await activate(a.id, { expectedRevision: 1, confirmationId: preA.confirmationId }).expect(422);
    expect(missingPolicy.body.code).toBe('welcome_policy_required');

    // BOTH keeps legacy welcome enabled and leaves QUEUED rows untouched.
    const bothRes = (
      await activate(a.id, { expectedRevision: 1, confirmationId: preA.confirmationId, welcomePolicy: 'BOTH' }).expect(200)
    ).body;
    expect(bothRes).toMatchObject({ welcomePolicy: 'BOTH', canceledWelcomes: 0 });
    expect((await prisma.emailSettings.findUniqueOrThrow({ where: { publicationId: pub } })).welcomeEmailEnabled).toBe(true);
    expect((await prisma.welcomeEmail.findUniqueOrThrow({ where: { subscriberId: queuedId } })).status).toBe('QUEUED');

    // A signup under BOTH gets BOTH a legacy welcome row and an automation signal.
    const underBoth = at('under-both');
    await subscribe(underBoth).expect(204);
    const underBothSub = await prisma.subscriber.findUniqueOrThrow({
      where: { publicationId_email: { publicationId: pub, email: underBoth } },
      include: { welcomeEmail: true, automationSignals: true },
    });
    expect(underBothSub.welcomeEmail?.status).toBe('QUEUED');
    expect(underBothSub.automationSignals).toHaveLength(1);

    // REPLACE on a second signup automation disables legacy welcome, bumps revision, keeps content, and cancels ONLY QUEUED rows.
    const b = await create('Replacement flow');
    const preB = await preflight(b.id, 1);
    expect(preB.conflicts.welcomeEmail).toMatchObject({ queuedToCancel: 2, sending: 1 });
    const replaceRes = (
      await activate(b.id, { expectedRevision: 1, confirmationId: preB.confirmationId, welcomePolicy: 'REPLACE' }).expect(200)
    ).body;
    expect(replaceRes).toMatchObject({ welcomePolicy: 'REPLACE', canceledWelcomes: 2 });

    const afterSettings = await prisma.emailSettings.findUniqueOrThrow({ where: { publicationId: pub } });
    expect(afterSettings.welcomeEmailEnabled).toBe(false);
    expect(afterSettings.welcomeEmailRevision).toBeGreaterThan(staleWelcomeRev);
    expect(afterSettings.welcomeEmailSubject).toBe('Legacy welcome subject');
    expect(afterSettings.welcomeEmailDesign).not.toBeNull();

    // Stale welcome-email editor tab gets 409 version_conflict.
    const staleDesign = createWelcomeDesign('logoipsum', `${runId} Alpha`);
    await pubCall('OWNER', 'put', '/welcome-email/design', { revision: staleWelcomeRev, design: staleDesign }).expect(409);

    // Only QUEUED rows became CANCELED; SENDING, SENT, FAILED untouched.
    const statuses = await prisma.welcomeEmail.findMany({
      where: { subscriberId: { in: [queuedId, underBothSub.id, sendingId, sentId, failedId] } },
    });
    const byId = new Map(statuses.map((r) => [r.subscriberId, r.status]));
    expect(byId.get(queuedId)).toBe('CANCELED');
    expect(byId.get(underBothSub.id)).toBe('CANCELED');
    expect(byId.get(sendingId)).toBe('SENDING');
    expect(byId.get(sentId)).toBe('SENT');
    expect(byId.get(failedId)).toBe('FAILED');

    // A signup after REPLACE gets signals for active automations and NO legacy welcome.
    const afterReplace = at('after-replace');
    await subscribe(afterReplace).expect(204);
    const afterReplaceSub = await prisma.subscriber.findUniqueOrThrow({
      where: { publicationId_email: { publicationId: pub, email: afterReplace } },
      include: { welcomeEmail: true, automationSignals: true },
    });
    expect(afterReplaceSub.welcomeEmail).toBeNull();
    expect(afterReplaceSub.automationSignals).toHaveLength(2);
  });

  it('handles duplicate, concurrent, mismatched, stale, expired, and post-commit lost-response replays with exactly one version and generation', async () => {
    const a = await create('Idempotent flow');
    const pre = await preflight(a.id, 1);

    // Stale revision and expired confirmation are rejected.
    const staleRev = await activate(a.id, { expectedRevision: 99, confirmationId: pre.confirmationId }).expect(409);
    expect(staleRev.body.code).toBe('version_conflict');

    fakeNow = new Date(fakeNow.getTime() + 16 * MINUTE_MS);
    const expired = await activate(a.id, { expectedRevision: 1, confirmationId: pre.confirmationId }).expect(409);
    expect(expired.body.code).toBe('preflight_stale');

    // Fresh preflight at the new time.
    const freshPre = await preflight(a.id, 1);

    // Concurrent duplicate requests with the SAME Idempotency-Key both return the exact same result, creating 1 version and 1 generation.
    const sharedKey = randomUUID();
    const sameKeyResults = await Promise.all([
      activate(a.id, { expectedRevision: 1, confirmationId: freshPre.confirmationId }, { key: sharedKey }),
      activate(a.id, { expectedRevision: 1, confirmationId: freshPre.confirmationId }, { key: sharedKey }),
      activate(a.id, { expectedRevision: 1, confirmationId: freshPre.confirmationId }, { key: sharedKey }),
    ]);
    expect(sameKeyResults.map((r) => r.status)).toEqual([200, 200, 200]);
    for (const res of sameKeyResults) expect(res.body).toEqual(sameKeyResults[0].body);
    expect(await prisma.automationVersion.count({ where: { automationId: a.id } })).toBe(1);
    expect(await prisma.automationActivationGeneration.count({ where: { automationId: a.id } })).toBe(1);

    // Mismatched reuse of the same key gets 409 idempotency_mismatch.
    const mismatch = await activate(
      a.id,
      { expectedRevision: 1, confirmationId: freshPre.confirmationId, welcomePolicy: 'BOTH' },
      { key: sharedKey },
    ).expect(409);
    expect(mismatch.body.code).toBe('idempotency_mismatch');

    // Crash after commit -> lost response -> client replays AFTER confirmation expired AND AFTER draft was edited!
    await call('EDITOR', 'patch', `/${a.id}`, { expectedRevision: 2, name: 'Renamed later' }).expect(200);
    fakeNow = new Date(fakeNow.getTime() + 120 * MINUTE_MS);
    const replayed = await activate(a.id, { expectedRevision: 1, confirmationId: freshPre.confirmationId }, { key: sharedKey }).expect(200);
    expect(replayed.body).toEqual(sameKeyResults[0].body);
    expect(await prisma.automationVersion.count({ where: { automationId: a.id } })).toBe(1);
    expect(await prisma.automationActivationGeneration.count({ where: { automationId: a.id } })).toBe(1);

    // Concurrent activate requests with DIFFERENT keys on another automation: exactly one wins, others get 409.
    const b = await create('Racing keys');
    const preB = await preflight(b.id, 1);
    const diffKeyResults = await Promise.all(
      Array.from({ length: 4 }, () => activate(b.id, { expectedRevision: 1, confirmationId: preB.confirmationId })),
    );
    expect(diffKeyResults.map((r) => r.status).toSorted((x, y) => x - y)).toEqual([200, 409, 409, 409]);
    expect(await prisma.automationVersion.count({ where: { automationId: b.id } })).toBe(1);
    expect(await prisma.automationActivationGeneration.count({ where: { automationId: b.id } })).toBe(1);
  });

  it('rolls back welcome settings, queued welcomes, version, generation, and command on failure before commit', async () => {
    await enableLegacyWelcome(true);
    const sub = await prisma.subscriber.create({ data: { publicationId: pub, email: at('rollback'), source: 'WEBSITE' } });
    await prisma.welcomeEmail.create({
      data: { subscriberId: sub.id, publicationId: pub, status: 'QUEUED', nextAttemptAt: new Date('2999-01-01') },
    });
    const beforeSettings = await prisma.emailSettings.findUniqueOrThrow({ where: { publicationId: pub } });

    const a = await create('Rollback flow');
    const pre = await preflight(a.id, 1);
    const key = randomUUID();

    // Fail at the very end of the transaction, AFTER disableLegacyWelcomeEmail and DB writes.
    const viewSpy = vi.spyOn(AutomationDraftsService.prototype, 'view').mockRejectedValueOnce(new Error('boom before commit'));
    await activate(
      a.id,
      { expectedRevision: 1, confirmationId: pre.confirmationId, welcomePolicy: 'REPLACE' },
      { key },
    ).expect(500);
    viewSpy.mockRestore();

    // Everything is completely unchanged.
    const afterFailSettings = await prisma.emailSettings.findUniqueOrThrow({ where: { publicationId: pub } });
    expect(afterFailSettings.welcomeEmailEnabled).toBe(true);
    expect(afterFailSettings.welcomeEmailRevision).toBe(beforeSettings.welcomeEmailRevision);
    expect((await prisma.welcomeEmail.findUniqueOrThrow({ where: { subscriberId: sub.id } })).status).toBe('QUEUED');
    expect(await prisma.automation.findUniqueOrThrow({ where: { id: a.id } })).toMatchObject({
      state: 'DRAFT',
      revision: 1,
      liveVersionId: null,
    });
    expect(await prisma.automationVersion.count({ where: { automationId: a.id } })).toBe(0);
    expect(await prisma.automationActivationGeneration.count({ where: { automationId: a.id } })).toBe(0);
    expect(await prisma.automationCommand.count({ where: { publicationId: pub, key } })).toBe(0);

    // Retrying with the SAME key now succeeds cleanly.
    const retry = await activate(
      a.id,
      { expectedRevision: 1, confirmationId: pre.confirmationId, welcomePolicy: 'REPLACE' },
      { key },
    ).expect(200);
    expect(retry.body).toMatchObject({ state: 'ON', canceledWelcomes: 1 });
  });

  it('re-checks mutable readiness under lock and refuses activation when dependencies break after preflight', async () => {
    const seg = await prisma.segment.create({ data: { publicationId: pub, name: 'VIP', type: 'MANUAL', createdById: userIds.OWNER } });
    const a = await create('Segment welcome');
    await call('EDITOR', 'put', `/${a.id}/draft`, {
      expectedRevision: 1,
      graph: { ...a.graph, audience: { type: 'SEGMENT', segmentId: seg.id } },
    }).expect(200);
    const pre = await preflight(a.id, 2);
    expect(pre.ready).toBe(true);

    // Delete the segment after preflight -> activation re-runs AutomationReadinessService.check under lock and refuses with 422.
    await prisma.segment.delete({ where: { id: seg.id } });
    const res = await activate(a.id, { expectedRevision: 2, confirmationId: pre.confirmationId }).expect(422);
    expect(res.body.code).toBe('automation_not_ready');
    expect(await prisma.automation.findUniqueOrThrow({ where: { id: a.id } })).toMatchObject({ state: 'DRAFT', liveVersionId: null });
  });

  it('gives one coherent routing outcome for concurrent signup vs activation in both orders with pg_locks waiter proof', async () => {
    // Order 1: Real activation holds registry(X); real website signup blocks on ShareLock in pg_locks, then routes to new automation.
    await enableLegacyWelcome(true);
    const a1 = await create('Order 1');
    const pre1 = await preflight(a1.id, 1);

    const hold1 = holdNextActivationAtReadiness();
    const email1 = at('race-order1');
    const act1Promise = activate(a1.id, { expectedRevision: 1, confirmationId: pre1.confirmationId, welcomePolicy: 'REPLACE' }).then((r) => r);
    await hold1.entered;

    const sub1Promise = subscribe(email1).then((r) => r);
    const subWaiters = await waitForAdvisoryWaiter('ShareLock');
    expect(subWaiters.length).toBeGreaterThan(0);

    hold1.release();
    const [act1Res, sub1Res] = await Promise.all([act1Promise, sub1Promise]);
    hold1.spy.mockRestore();
    expect(act1Res.status).toBe(200);
    expect(sub1Res.status).toBe(204);

    const sub1 = await prisma.subscriber.findUniqueOrThrow({
      where: { publicationId_email: { publicationId: pub, email: email1 } },
      include: { welcomeEmail: true, automationSignals: true },
    });
    expect(sub1.welcomeEmail).toBeNull();
    expect(sub1.automationSignals).toHaveLength(1);
    expect(sub1.automationSignals[0].automationId).toBe(a1.id);

    // Order 2: REAL SubscribersService.addFromWebsite holds registry(S); real activation blocks on ExclusiveLock in pg_locks, then sees stale queued digest.
    await prisma.automation.deleteMany({ where: { publicationId: pub } });
    await enableLegacyWelcome(true);
    const a2 = await create('Order 2');
    const pre2 = await preflight(a2.id, 1);

    const pauseSignup = pauseNextTransactionBeforeCommit();
    const email2 = at('race-order2');
    const sub2Promise = subscribe(email2).then((r) => r);
    await pauseSignup.ready;

    const act2Promise = activate(a2.id, { expectedRevision: 1, confirmationId: pre2.confirmationId, welcomePolicy: 'REPLACE' }).then((r) => r);
    const actWaiters = await waitForAdvisoryWaiter('ExclusiveLock');
    expect(actWaiters.length).toBeGreaterThan(0);

    pauseSignup.release();
    const [sub2Res, act2Res] = await Promise.all([sub2Promise, act2Promise]);
    pauseSignup.spy.mockRestore();
    expect(sub2Res.status).toBe(204);
    expect(act2Res.status).toBe(409);
    expect(act2Res.body.code).toBe('preflight_stale');
    expect(act2Res.body.details).toMatchObject({ welcomeEnabled: true, queuedWelcomes: 1 });

    const sub2 = await prisma.subscriber.findUniqueOrThrow({
      where: { publicationId_email: { publicationId: pub, email: email2 } },
      include: { welcomeEmail: true, automationSignals: true },
    });
    expect(sub2.welcomeEmail?.status).toBe('QUEUED');
    expect(sub2.automationSignals).toHaveLength(0);
    expect((await prisma.emailSettings.findUniqueOrThrow({ where: { publicationId: pub } })).welcomeEmailEnabled).toBe(true);

    // Unmocked real parallel race: every iteration ends in exactly one coherent routing outcome.
    for (let i = 0; i < 4; i += 1) {
      await prisma.automation.deleteMany({ where: { publicationId: pub } });
      await enableLegacyWelcome(true);
      const a = await create(`Free race ${i}`);
      const pre = await preflight(a.id, 1);
      const email = at(`free-race-${i}`);
      const [subRes, actRes] = await Promise.all([
        subscribe(email).then((r) => r),
        activate(a.id, { expectedRevision: 1, confirmationId: pre.confirmationId, welcomePolicy: 'REPLACE' }).then((r) => r),
      ]);
      expect(subRes.status).toBe(204);
      const row = await prisma.subscriber.findUniqueOrThrow({
        where: { publicationId_email: { publicationId: pub, email } },
        include: { welcomeEmail: true, automationSignals: true },
      });
      if (actRes.status === 200) {
        expect(row.welcomeEmail).toBeNull();
        expect(row.automationSignals).toHaveLength(1);
      } else {
        expect(actRes.status).toBe(409);
        expect(actRes.body.code).toBe('preflight_stale');
        expect(row.welcomeEmail?.status).toBe('QUEUED');
        expect(row.automationSignals).toHaveLength(0);
      }
    }
  });

  it('races the legacy welcome worker final QUEUED -> SENDING claim and SENDING -> QUEUED retry against REPLACE with pg_locks waiter proof', async () => {
    // 1. Worker final QUEUED -> SENDING claim blocks on ShareLock in pg_locks while activation holds registry(X).
    await enableLegacyWelcome(true);
    const emailA = at('worker-claim-blocked');
    await subscribe(emailA).expect(204);
    const subA = await prisma.subscriber.findUniqueOrThrow({ where: { publicationId_email: { publicationId: pub, email: emailA } } });
    await prisma.welcomeEmail.update({ where: { subscriberId: subA.id }, data: { nextAttemptAt: new Date(Date.now() - 10_000) } });

    const a = await create('Replace beats worker claim');
    const preA = await preflight(a.id, 1);

    const atPacer = deferred();
    const releasePacer = deferred();
    const pacer = app.get(SendPacer);
    const pacerSpy = vi.spyOn(pacer, 'turn').mockImplementationOnce(async () => {
      atPacer.resolve();
      await releasePacer.promise;
    });

    const workerA = welcomes.work();
    await atPacer.promise;

    const holdA = holdNextActivationAtReadiness();
    const actAPromise = activate(a.id, { expectedRevision: 1, confirmationId: preA.confirmationId, welcomePolicy: 'REPLACE' }).then((r) => r);
    await holdA.entered;

    // Release pacer so worker enters its final QUEUED -> SENDING tx while activation holds registry(X).
    releasePacer.resolve();
    const claimWaiters = await waitForAdvisoryWaiter('ShareLock');
    expect(claimWaiters.length).toBeGreaterThan(0);

    holdA.release();
    const [actA] = await Promise.all([actAPromise, workerA]);
    holdA.spy.mockRestore();
    pacerSpy.mockRestore();
    expect(actA.status).toBe(200);
    expect(actA.body.canceledWelcomes).toBe(1);
    expect(mailbox.filter({ to: emailA })).toHaveLength(0);
    expect((await prisma.welcomeEmail.findUniqueOrThrow({ where: { subscriberId: subA.id } })).status).toBe('CANCELED');

    // 2. Worker claims QUEUED -> SENDING first, pauses inside mailer.send (proving lock is NOT held during mail I/O).
    await prisma.automation.deleteMany({ where: { publicationId: pub } });
    await enableLegacyWelcome(true);
    const emailB = at('worker-wins-claim');
    await subscribe(emailB).expect(204);
    const subB = await prisma.subscriber.findUniqueOrThrow({ where: { publicationId_email: { publicationId: pub, email: emailB } } });
    await prisma.welcomeEmail.update({ where: { subscriberId: subB.id }, data: { nextAttemptAt: new Date(Date.now() - 10_000) } });

    const b = await create('Worker beats replace');
    const preB = await preflight(b.id, 1);

    const inMailIo = deferred();
    const releaseMailIo = deferred();
    const mailer = app.get(SubscriberMailer);
    const realSend = mailer.send.bind(mailer);
    const sendSpy = vi.spyOn(mailer, 'send').mockImplementationOnce(async (...args) => {
      inMailIo.resolve();
      await releaseMailIo.promise;
      return realSend(...args);
    });

    const workerB = welcomes.work();
    await inMailIo.promise;

    const actB = await activate(b.id, { expectedRevision: 1, confirmationId: preB.confirmationId, welcomePolicy: 'REPLACE' }).expect(409);
    expect(actB.body.code).toBe('preflight_stale');
    expect(actB.body.details).toMatchObject({ welcomeEnabled: true, queuedWelcomes: 0 });

    releaseMailIo.resolve();
    await workerB;
    sendSpy.mockRestore();
    expect(mailbox.filter({ to: emailB })).toHaveLength(1);
    expect((await prisma.welcomeEmail.findUniqueOrThrow({ where: { subscriberId: subB.id } })).status).toBe('SENT');

    // 3a. Blocker #1a: Worker SENDING -> QUEUED retry requeues BEFORE activation -> activation waits on ExclusiveLock in pg_locks, then gets 409 preflight_stale (never cancels an unconfirmed retry).
    await prisma.automation.deleteMany({ where: { publicationId: pub } });
    await enableLegacyWelcome(true);
    const emailC = at('worker-retry-before');
    await subscribe(emailC).expect(204);
    const subC = await prisma.subscriber.findUniqueOrThrow({ where: { publicationId_email: { publicationId: pub, email: emailC } } });
    await prisma.welcomeEmail.update({ where: { subscriberId: subC.id }, data: { nextAttemptAt: new Date(Date.now() - 10_000) } });

    const inMailC = deferred();
    const failMailC = deferred();
    const connErr = new MailConnectionError('refused', { permanent: false, cause: { code: 'ECONNREFUSED' } });
    const sendSpyC = vi.spyOn(mailer, 'send').mockImplementationOnce(async () => {
      inMailC.resolve();
      await failMailC.promise;
      throw connErr;
    });

    const workerC = welcomes.work();
    await inMailC.promise;

    // Preflight while row is SENDING: shows queuedToCancel = 0, sending = 1.
    const c = await create('Retry before replace');
    const preC = await preflight(c.id, 1);
    expect(preC.conflicts.welcomeEmail).toMatchObject({ queuedToCancel: 0, sending: 1 });

    // Pause worker's retry() transaction holding registry(S) before commit.
    const pauseRetry = pauseNextTransactionBeforeCommit();
    failMailC.resolve();
    await pauseRetry.ready;

    const actCPromise = activate(c.id, { expectedRevision: 1, confirmationId: preC.confirmationId, welcomePolicy: 'REPLACE' }).then((r) => r);
    const actCWaiters = await waitForAdvisoryWaiter('ExclusiveLock');
    expect(actCWaiters.length).toBeGreaterThan(0);

    pauseRetry.release();
    const [, actCRes] = await Promise.all([workerC, actCPromise]);
    pauseRetry.spy.mockRestore();
    sendSpyC.mockRestore();
    expect(actCRes.status).toBe(409);
    expect(actCRes.body.code).toBe('preflight_stale');
    expect(actCRes.body.details).toMatchObject({ welcomeEnabled: true, queuedWelcomes: 1 });
    expect((await prisma.welcomeEmail.findUniqueOrThrow({ where: { subscriberId: subC.id } })).status).toBe('QUEUED');
    expect(await prisma.automation.findUniqueOrThrow({ where: { id: c.id } })).toMatchObject({ state: 'DRAFT', liveVersionId: null });

    // 3b. Blocker #1b: Worker SENDING -> QUEUED retry runs while/after REPLACE -> blocks on ShareLock in pg_locks, sees welcome off, marks CANCELED so re-enabling welcome later NEVER sends it.
    await prisma.automation.deleteMany({ where: { publicationId: pub } });
    await prisma.welcomeEmail.deleteMany({ where: { publicationId: pub } });
    await enableLegacyWelcome(true);
    const emailD = at('worker-retry-after');
    await subscribe(emailD).expect(204);
    const subD = await prisma.subscriber.findUniqueOrThrow({ where: { publicationId_email: { publicationId: pub, email: emailD } } });
    await prisma.welcomeEmail.update({ where: { subscriberId: subD.id }, data: { nextAttemptAt: new Date(Date.now() - 10_000) } });

    const inMailD = deferred();
    const failMailD = deferred();
    const sendSpyD = vi.spyOn(mailer, 'send').mockImplementationOnce(async () => {
      inMailD.resolve();
      await failMailD.promise;
      throw connErr;
    });

    const workerD = welcomes.work();
    await inMailD.promise;

    const d = await create('Replace beats retry');
    const preD = await preflight(d.id, 1);
    expect(preD.conflicts.welcomeEmail).toMatchObject({ queuedToCancel: 0, sending: 1 });

    const holdD = holdNextActivationAtReadiness();
    const actDPromise = activate(d.id, { expectedRevision: 1, confirmationId: preD.confirmationId, welcomePolicy: 'REPLACE' }).then((r) => r);
    await holdD.entered;

    // Trigger retry while activation holds registry(X) -> worker blocks on ShareLock in pg_locks!
    failMailD.resolve();
    const retryWaiters = await waitForAdvisoryWaiter('ShareLock');
    expect(retryWaiters.length).toBeGreaterThan(0);

    holdD.release();
    const [actDRes] = await Promise.all([actDPromise, workerD]);
    holdD.spy.mockRestore();
    sendSpyD.mockRestore();
    expect(actDRes.status).toBe(200);
    expect((await prisma.welcomeEmail.findUniqueOrThrow({ where: { subscriberId: subD.id } })).status).toBe('CANCELED');

    // Even if the owner turns welcome email back on later and drains, subD is NEVER sent.
    await enableLegacyWelcome(true);
    await prisma.welcomeEmail.updateMany({ where: { subscriberId: subD.id }, data: { nextAttemptAt: new Date(Date.now() - 10_000) } });
    await drainWelcomes();
    expect(mailbox.filter({ to: emailD })).toHaveLength(0);
    expect((await prisma.welcomeEmail.findUniqueOrThrow({ where: { subscriberId: subD.id } })).status).toBe('CANCELED');

    // 3c. Part A #1: Worker in SENDING, REPLACE commits, owner re-enables legacy welcome, THEN transport reports non-acceptance -> old welcome MUST be canceled, never requeued or sent!
    await prisma.automation.deleteMany({ where: { publicationId: pub } });
    await prisma.welcomeEmail.deleteMany({ where: { publicationId: pub } });
    await enableLegacyWelcome(true);
    const emailE = at('worker-re-enabled-before-fail');
    await subscribe(emailE).expect(204);
    const subE = await prisma.subscriber.findUniqueOrThrow({ where: { publicationId_email: { publicationId: pub, email: emailE } } });
    await prisma.welcomeEmail.update({ where: { subscriberId: subE.id }, data: { nextAttemptAt: new Date(Date.now() - 10_000) } });

    const inMailE = deferred();
    const failMailE = deferred();
    const sendSpyE = vi.spyOn(mailer, 'send').mockImplementationOnce(async () => {
      inMailE.resolve();
      await failMailE.promise;
      throw connErr;
    });
    const workerE = welcomes.work();
    await inMailE.promise;

    const eFlow = await create('Replace then re-enable');
    const preE = await preflight(eFlow.id, 1);
    await activate(eFlow.id, { expectedRevision: 1, confirmationId: preE.confirmationId, welcomePolicy: 'REPLACE' }).expect(200);
    // Owner explicitly turns legacy welcome back on BEFORE transport reports ECONNREFUSED!
    await enableLegacyWelcome(true);
    failMailE.resolve();
    await workerE;
    sendSpyE.mockRestore();

    expect((await prisma.welcomeEmail.findUniqueOrThrow({ where: { subscriberId: subE.id } })).status).toBe('CANCELED');
    await prisma.welcomeEmail.updateMany({ where: { subscriberId: subE.id }, data: { nextAttemptAt: new Date(Date.now() - 10_000) } });
    await drainWelcomes();
    expect(mailbox.filter({ to: emailE })).toHaveLength(0);

    // Brand-new signup AFTER re-enable still retries normally on ECONNREFUSED.
    const emailF = at('after-reenable-retries');
    await subscribe(emailF).expect(204);
    const subF = await prisma.subscriber.findUniqueOrThrow({ where: { publicationId_email: { publicationId: pub, email: emailF } } });
    await prisma.welcomeEmail.update({ where: { subscriberId: subF.id }, data: { nextAttemptAt: new Date(Date.now() - 10_000) } });
    const sendSpyF = vi.spyOn(mailer, 'send').mockRejectedValueOnce(connErr);
    await welcomes.work();
    sendSpyF.mockRestore();
    expect((await prisma.welcomeEmail.findUniqueOrThrow({ where: { subscriberId: subF.id } })).status).toBe('QUEUED');
  });

  it('never deadlocks with pause() or reversed welcome_emails locks, keeps signups and retries fast when a dependency is locked, and retries transient DB errors in worker retry()', async () => {
    // 1. Part A #2: Reversed row lock order on welcome_emails (row B then row A) vs REPLACE activation -> ZERO 40P01 / 500!
    await enableLegacyWelcome(true);
    const [r1, r2] = [at('rev-1'), at('rev-2')];
    await subscribe(r1).expect(204);
    await subscribe(r2).expect(204);
    const rows = await prisma.welcomeEmail.findMany({
      where: { publicationId: pub, status: 'QUEUED' },
      orderBy: { subscriberId: 'asc' },
    });
    expect(rows).toHaveLength(2);
    const [rowA, rowB] = rows;

    const a = await create('Reversed order check');
    const pre = await preflight(a.id, 1);

    const lockedB = deferred();
    const releaseB = deferred();
    const reversedLocker = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT subscriber_id FROM welcome_emails WHERE subscriber_id = ${rowB.subscriberId}::uuid FOR UPDATE`;
      lockedB.resolve();
      await releaseB.promise;
      await tx.$queryRaw`SELECT subscriber_id FROM welcome_emails WHERE subscriber_id = ${rowA.subscriberId}::uuid FOR UPDATE`;
    });
    await lockedB.promise;

    const busyKey = randomUUID();
    const actBusy = await activate(
      a.id,
      { expectedRevision: 1, confirmationId: pre.confirmationId, welcomePolicy: 'REPLACE' },
      { key: busyKey },
    ).expect(409);
    expect(actBusy.body).toEqual({
      code: 'busy',
      message: 'Something else is changing right now. Try again.',
    });
    releaseB.resolve();
    await reversedLocker;

    // Also test real WelcomeEmailsService.pause() concurrently with REPLACE activation -> never 500/40P01.
    const plans = app.get(PublinnPlansService);
    const pauseSpy = vi.spyOn(plans, 'emailsPaused').mockResolvedValueOnce('Paused by subscriber limit');
    await prisma.welcomeEmail.updateMany({ where: { publicationId: pub }, data: { nextAttemptAt: new Date(Date.now() - 10_000) } });
    const [pauseResult, actAfterPause] = await Promise.all([
      welcomes.work(),
      activate(a.id, { expectedRevision: 1, confirmationId: pre.confirmationId, welcomePolicy: 'REPLACE' }, { key: busyKey }).then((r) => r),
    ]);
    pauseSpy.mockRestore();
    expect(pauseResult).toBe(true);
    expect([200, 409]).toContain(actAfterPause.status);

    // 2. Part A #3a: A publication lock held 1.2s by another transaction makes activation fail fast with 409 busy (freeing key),
    // while website signup AND worker retry stay fast (< 500ms) instead of blocking behind the publication lock!
    await prisma.automation.deleteMany({ where: { publicationId: pub } });
    await prisma.welcomeEmail.deleteMany({ where: { publicationId: pub } });
    await enableLegacyWelcome(true);
    const retryEmail = at('fast-retry');
    await subscribe(retryEmail).expect(204);
    const retrySub = await prisma.subscriber.findUniqueOrThrow({ where: { publicationId_email: { publicationId: pub, email: retryEmail } } });
    await prisma.welcomeEmail.update({ where: { subscriberId: retrySub.id }, data: { nextAttemptAt: new Date(Date.now() - 10_000) } });

    const mailer = app.get(SubscriberMailer);
    const connErr = new MailConnectionError('refused', { permanent: false, cause: { code: 'ECONNREFUSED' } });
    const inMail = deferred();
    const failMail = deferred();
    const sendSpy = vi.spyOn(mailer, 'send').mockImplementationOnce(async () => {
      inMail.resolve();
      await failMail.promise;
      throw connErr;
    });
    const workerPromise = welcomes.work();
    await inMail.promise;

    const b = await create('Publication lock test');
    const preB = await preflight(b.id, 1);

    const pubLockHeld = deferred();
    const releasePubLock = deferred();
    const longPubLock = prisma.$transaction(async (tx) => {
      // Matches MembersService.lockPublication / imports: FOR NO KEY UPDATE blocks
      // activation's FOR NO KEY UPDATE NOWAIT while still allowing FK FOR KEY SHARE inserts.
      await tx.$queryRaw`SELECT id FROM publications WHERE id = ${pub}::uuid FOR NO KEY UPDATE`;
      pubLockHeld.resolve();
      await releasePubLock.promise;
    });
    await pubLockHeld.promise;

    const start = performance.now();
    const retryKey = randomUUID();
    const actWhileLocked = activate(
      b.id,
      { expectedRevision: 1, confirmationId: preB.confirmationId, welcomePolicy: 'REPLACE' },
      { key: retryKey },
    ).then((r) => ({ status: r.status, body: r.body, ms: performance.now() - start }));

    const signupStart = performance.now();
    const fastSignup = subscribe(at('fast-signup')).then((r) => ({ status: r.status, ms: performance.now() - signupStart }));

    const retryStart = performance.now();
    failMail.resolve();
    const fastRetry = workerPromise.then(() => ({ ms: performance.now() - retryStart }));

    const [actRes, signupRes, retryRes] = await Promise.all([actWhileLocked, fastSignup, fastRetry]);
    releasePubLock.resolve();
    await longPubLock;
    sendSpy.mockRestore();

    expect(actRes.status).toBe(409);
    expect(actRes.body).toEqual({ code: 'busy', message: 'Something else is changing right now. Try again.' });
    expect(signupRes.status).toBe(204);
    expect(signupRes.ms).toBeLessThan(800);
    expect(retryRes.ms).toBeLessThan(800);
    expect((await prisma.welcomeEmail.findUniqueOrThrow({ where: { subscriberId: retrySub.id } })).status).toBe('QUEUED');

    // Because activation rolled back on 409 busy, the Idempotency-Key stayed free and works once re-preflighted.
    const freshPreB = await preflight(b.id, 1);
    await activate(
      b.id,
      { expectedRevision: 1, confirmationId: freshPreB.confirmationId, welcomePolicy: 'REPLACE' },
      { key: retryKey },
    ).expect(200);

    // 3. Part A #3b: Transient P2028 on worker retry DB write is retried and does NOT strand the row in SENDING!
    await prisma.automation.deleteMany({ where: { publicationId: pub } });
    await prisma.welcomeEmail.deleteMany({ where: { publicationId: pub } });
    await enableLegacyWelcome(true);
    const p2028Email = at('retry-db-p2028');
    await subscribe(p2028Email).expect(204);
    const p2028Sub = await prisma.subscriber.findUniqueOrThrow({ where: { publicationId_email: { publicationId: pub, email: p2028Email } } });
    await prisma.welcomeEmail.update({ where: { subscriberId: p2028Sub.id }, data: { nextAttemptAt: new Date(Date.now() - 10_000) } });

    const sendSpy2 = vi.spyOn(mailer, 'send').mockImplementationOnce(async () => {
      // Right when retry() tries its first DB tx, fail it with P2028!
      vi.spyOn(prisma, '$transaction').mockRejectedValueOnce(
        Object.assign(new Error('Transaction API error: Transaction already closed'), { code: 'P2028' }),
      );
      throw connErr;
    });
    await welcomes.work();
    sendSpy2.mockRestore();
    expect((await prisma.welcomeEmail.findUniqueOrThrow({ where: { subscriberId: p2028Sub.id } })).status).toBe('QUEUED');
  });

  it('blocks stale PUT and PATCH welcome-email re-enables without current revision after REPLACE, serializes both on registry lock, and preserves legacy behavior otherwise', async () => {
    // 1. Both legacy welcome-setting write paths (PUT and PATCH) wait on ExclusiveLock in pg_locks while activation holds registry(X).
    await enableLegacyWelcome(true);
    const lockFlow = await create('Settings lock check');
    const preLock = await preflight(lockFlow.id, 1);

    const holdPut = holdNextActivationAtReadiness();
    const actPut = activate(lockFlow.id, { expectedRevision: 1, confirmationId: preLock.confirmationId, welcomePolicy: 'BOTH' }).then((r) => r);
    await holdPut.entered;
    const putPromise = pubCall('OWNER', 'put', '/welcome-email', { enabled: true, subject: 'Hi', body: 'Hello' }).then((r) => r);
    expect((await waitForAdvisoryWaiter('ExclusiveLock')).length).toBeGreaterThan(0);
    holdPut.release();
    const [actPutRes, putRes] = await Promise.all([actPut, putPromise]);
    holdPut.spy.mockRestore();
    expect(actPutRes.status).toBe(200);
    expect(putRes.status).toBe(200);

    const lockFlow2 = await create('Settings patch lock check');
    const preLock2 = await preflight(lockFlow2.id, 1);
    const holdPatch = holdNextActivationAtReadiness();
    const actPatch = activate(lockFlow2.id, { expectedRevision: 1, confirmationId: preLock2.confirmationId, welcomePolicy: 'BOTH' }).then((r) => r);
    await holdPatch.entered;
    const patchPromise = pubCall('OWNER', 'patch', '/welcome-email', { enabled: true }).then((r) => r);
    expect((await waitForAdvisoryWaiter('ExclusiveLock')).length).toBeGreaterThan(0);
    holdPatch.release();
    const [actPatchRes, patchRes] = await Promise.all([actPatch, patchPromise]);
    holdPatch.spy.mockRestore();
    expect(actPatchRes.status).toBe(200);
    expect(patchRes.status).toBe(200);

    // Without any REPLACE automation open, PUT and PATCH without revision work unchanged (even turning on from off).
    await pubCall('OWNER', 'patch', '/welcome-email', { enabled: false }).expect(200);
    await pubCall('OWNER', 'patch', '/welcome-email', { enabled: true }).expect(200);
    await pubCall('OWNER', 'patch', '/welcome-email', { enabled: false }).expect(200);
    await pubCall('OWNER', 'put', '/welcome-email', { enabled: true, subject: 'Works', body: 'Without revision' }).expect(200);

    // 2. Activate a signup automation with REPLACE -> welcomePolicy='REPLACE' recorded on open generation.
    const replaceFlow = await create('Replace guard');
    const preRep = await preflight(replaceFlow.id, 1);
    const beforeRev = (await prisma.emailSettings.findUniqueOrThrow({ where: { publicationId: pub } })).welcomeEmailRevision;
    await activate(replaceFlow.id, { expectedRevision: 1, confirmationId: preRep.confirmationId, welcomePolicy: 'REPLACE' }).expect(200);
    const afterRev = (await prisma.emailSettings.findUniqueOrThrow({ where: { publicationId: pub } })).welcomeEmailRevision;
    expect(afterRev).toBe(beforeRev + 1);

    // Stale PUT / PATCH without revision or with old revision are refused with 409 version_conflict.
    const stalePutNoRev = await pubCall('OWNER', 'put', '/welcome-email', { enabled: true, subject: 'Stale', body: 'Stale' }).expect(409);
    expect(stalePutNoRev.body).toMatchObject({ code: 'version_conflict', details: { currentRevision: afterRev } });
    const stalePutOldRev = await pubCall('OWNER', 'put', '/welcome-email', { enabled: true, subject: 'Stale', body: 'Stale', revision: beforeRev }).expect(409);
    expect(stalePutOldRev.body).toMatchObject({ code: 'version_conflict', details: { currentRevision: afterRev } });
    const stalePatchNoRev = await pubCall('OWNER', 'patch', '/welcome-email', { enabled: true }).expect(409);
    expect(stalePatchNoRev.body).toMatchObject({ code: 'version_conflict', details: { currentRevision: afterRev } });
    const stalePatchOldRev = await pubCall('OWNER', 'patch', '/welcome-email', { enabled: true, revision: beforeRev }).expect(409);
    expect(stalePatchOldRev.body).toMatchObject({ code: 'version_conflict', details: { currentRevision: afterRev } });
    expect((await prisma.emailSettings.findUniqueOrThrow({ where: { publicationId: pub } })).welcomeEmailEnabled).toBe(false);

    // Content-only edits stay allowed without enabling.
    await pubCall('OWNER', 'put', '/welcome-email', { enabled: false, subject: 'Edited off', body: 'Still off' }).expect(200);
    const revAfterEdit = (await prisma.emailSettings.findUniqueOrThrow({ where: { publicationId: pub } })).welcomeEmailRevision;
    const design = createWelcomeDesign('logoipsum', `${runId} Alpha`);
    await pubCall('OWNER', 'put', '/welcome-email/design', { revision: revAfterEdit, design }).expect(200);
    const revAfterDesign = (await prisma.emailSettings.findUniqueOrThrow({ where: { publicationId: pub } })).welcomeEmailRevision;
    expect((await prisma.emailSettings.findUniqueOrThrow({ where: { publicationId: pub } })).welcomeEmailEnabled).toBe(false);

    // Supplying the current revision explicitly lets the caller turn it back on via PATCH or PUT.
    await pubCall('OWNER', 'patch', '/welcome-email', { enabled: true, revision: revAfterDesign }).expect(200);
    expect((await prisma.emailSettings.findUniqueOrThrow({ where: { publicationId: pub } })).welcomeEmailEnabled).toBe(true);
    await pubCall('OWNER', 'patch', '/welcome-email', { enabled: false }).expect(200);
    const revAfterOff = (await prisma.emailSettings.findUniqueOrThrow({ where: { publicationId: pub } })).welcomeEmailRevision;
    await pubCall('OWNER', 'put', '/welcome-email', { enabled: true, subject: 'Re-enabled', body: 'On purpose', revision: revAfterOff }).expect(200);
    expect((await prisma.emailSettings.findUniqueOrThrow({ where: { publicationId: pub } })).welcomeEmailEnabled).toBe(true);
  });

  it('locks publication and every referenced mutable dependency until commit so overlapping deletions or edits cannot slip in after readiness', async () => {
    const seg = await prisma.segment.create({ data: { publicationId: pub, name: 'Locked seg', type: 'MANUAL', createdById: userIds.OWNER } });
    const tag = await prisma.tag.create({ data: { publicationId: pub, name: 'vip-tag' } });
    const plan = await prisma.paidPlan.create({ data: { publicationId: pub, name: 'Pro', monthlyCents: 1000, status: 'LIVE' } });
    const domain = await prisma.domain.create({
      data: { publicationId: pub, hostname: `${runId}-send.example`, purpose: 'SENDING', status: 'VERIFIED' },
    });
    const post = (
      await pubCall('OWNER', 'post', '/posts', {
        title: 'Linked guide',
        slug: 'linked-guide',
        sendEmail: false,
        publishOnWeb: true,
        body: { root: { props: {} }, content: [{ type: 'BodyText', props: { id: 'p1', style: {}, html: '<p>Guide</p>' } }] },
      }).expect(201)
    ).body;
    await pubCall('OWNER', 'post', `/posts/${post.id}/publish`, { version: post.version }).expect(200);

    const a = await create('Locked deps');
    // Put an internal article link in email_1, add ADD_TAG + CHECK(PAID with planId), and set audience to seg.
    const email1 = (await call('EDITOR', 'get', `/${a.id}/emails/email_1`).expect(200)).body;
    const siteHost = `https://${slug}.${process.env.SITE_DOMAIN ?? 'mailbudget.app'}`;
    email1.design.body.content.push({
      type: 'BodyText',
      props: { id: 'post-link', style: {}, html: `<p><a href="${siteHost}/articles/linked-guide">Read guide</a></p>` },
    });
    const rev2 = (await call('EDITOR', 'put', `/${a.id}/emails/email_1`, { expectedRevision: 1, design: email1.design }).expect(200)).body.revision as number;
    const graphWithDeps: WorkflowGraph = {
      ...a.graph,
      audience: { type: 'SEGMENT', segmentId: seg.id },
      first: 'email_1',
      steps: [
        { id: 'email_1', type: 'EMAIL', emailRevisionId: (await call('EDITOR', 'get', `/${a.id}/emails/email_1`).expect(200)).body.emailRevisionId, next: 'tag_1' },
        { id: 'tag_1', type: 'ADD_TAG', tagId: tag.id, next: 'check_paid' },
        { id: 'check_paid', type: 'CHECK', rule: { type: 'PAID', planId: plan.id }, yes: null, no: null },
      ],
    };
    const rev3 = (await call('EDITOR', 'put', `/${a.id}/draft`, { expectedRevision: rev2, graph: graphWithDeps }).expect(200)).body.revision as number;
    const pre = await preflight(a.id, rev3);
    expect(pre.ready).toBe(true);

    // Hold activation AFTER readiness has passed, right before commit, and fire ONE direct
    // single-table conflicting mutation per dependency, identifying its OWN waiting backend in pg_stat_activity + pg_locks!
    const hold = holdNextActivationBeforeCommit();
    const actPromise = activate(a.id, { expectedRevision: rev3, confirmationId: pre.confirmationId }).then((r) => r);
    await hold.entered;

    const done: Record<string, boolean> = {};
    const directMut = (label: string, sql: Prisma.Sql) =>
      prisma.$executeRaw(sql).then((count) => {
        done[label] = true;
        return count;
      });

    const mutations = {
      segments: directMut('segments', Prisma.sql`/* dep:segments */ DELETE FROM segments WHERE id = ${seg.id}::uuid`),
      email_settings: directMut('email_settings', Prisma.sql`/* dep:email_settings */ UPDATE email_settings SET mailing_address = NULL WHERE publication_id = ${pub}::uuid`),
      tags: directMut('tags', Prisma.sql`/* dep:tags */ DELETE FROM tags WHERE id = ${tag.id}::uuid`),
      paid_plans: directMut('paid_plans', Prisma.sql`/* dep:paid_plans */ DELETE FROM paid_plans WHERE id = ${plan.id}::uuid`),
      publications: directMut('publications', Prisma.sql`/* dep:publications */ UPDATE publications SET name = ${`${runId} Renamed`} WHERE id = ${pub}::uuid`),
      posts: directMut('posts', Prisma.sql`/* dep:posts */ UPDATE posts SET updated_at = now() WHERE id = ${post.id}::uuid`),
      domains: directMut('domains', Prisma.sql`/* dep:domains */ DELETE FROM domains WHERE id = ${domain.id}::uuid`),
      websites: directMut('websites', Prisma.sql`/* dep:websites */ UPDATE websites SET updated_at = now() WHERE publication_id = ${pub}::uuid`),
    };

    for (const key of Object.keys(mutations)) {
      const waiters = await waitForMarkedBackendLockWait(`dep:${key}`);
      expect(waiters.length, `expected ${key} mutation to wait on its own lock`).toBeGreaterThan(0);
      expect(done[key]).toBeUndefined();
    }

    hold.release();
    const [actRes, ...mutCounts] = await Promise.all([actPromise, ...Object.values(mutations)]);
    hold.spy.mockRestore();
    expect(actRes.status).toBe(200);
    for (const count of mutCounts) expect(count).toBe(1);
    for (const key of Object.keys(mutations)) expect(done[key]).toBe(true);
  });

  it('skips locked confirmations during preflight cleanup (never 500) and reauthorizes membership inside runCommand for every command replay and mismatch', async () => {
    // 1. Part A #5: Preflight expired-confirmation cleanup skips locked confirmations (FOR UPDATE SKIP LOCKED), never causing P2025/500.
    const a = await create('Confirmation lock');
    const pre = await preflight(a.id, 1);

    // Hold activation right after requireConfirmation locked confirmation FOR UPDATE NOWAIT (at readiness.check).
    const hold = holdNextActivationAtReadiness();
    const actPromise = activate(a.id, { expectedRevision: 1, confirmationId: pre.confirmationId }).then((r) => r);
    await hold.entered;

    // Advance clock past expiry and fire a concurrent preflight (which runs DELETE ... FOR UPDATE SKIP LOCKED).
    fakeNow = new Date(fakeNow.getTime() + 20 * MINUTE_MS);
    const cleanupPreflight = call('EDITOR', 'post', `/${a.id}/preflight`, { expectedRevision: 1, intent: 'ACTIVATE' }).then((r) => r);
    // Give preflight time to run its SKIP LOCKED cleanup while activation holds the confirmation lock.
    await new Promise((r) => setTimeout(r, 80));
    expect(await prisma.automationConfirmation.count({ where: { id: pre.confirmationId } })).toBe(1);

    // Release activation: confirmation was skipped by cleanup, so activation finishes 200 cleanly (never P2025/500)!
    hold.release();
    const [actRes, preCleanupRes] = await Promise.all([actPromise, cleanupPreflight]);
    hold.spy.mockRestore();
    expect(actRes.status).toBe(200);
    expect([200, 409]).toContain(preCleanupRes.status);

    // 2. Part A #6: runCommand reauthorizes active membership & permissions inside its transaction before returning stored result OR 409 mismatch, for ALL 4 operations!
    const drafts = app.get(AutomationDraftsService);
    const activator = app.get(AutomationActivationService);
    const editorMember = { publicationId: pub, userId: userIds.EDITOR, role: 'EDITOR' as const };

    const kCreate = randomUUID();
    const created = await drafts.create(editorMember, kCreate, { name: 'Cmd create', starterKey: 'welcome-new-readers' });
    const kCopy = randomUUID();
    await drafts.copy(editorMember, created.id, kCopy, { expectedRevision: 1 });
    const kCopyEmail = randomUUID();
    await drafts.copyEmail(editorMember, created.id, 'email_1', kCopyEmail, {
      expectedRevision: 1,
      source: { type: 'STARTER', id: 'warm-welcome' },
    });
    const preCreated = await preflight(created.id, 2, 'EDITOR');
    const kActivate = randomUUID();
    await activator.activate(editorMember, created.id, kActivate, {
      expectedRevision: 2,
      confirmationId: preCreated.confirmationId,
      audience: 'FUTURE',
    });

    // Now demote EDITOR -> WRITER. Even with a stale Membership object (simulating lost permission mid-flight),
    // replaying SAME payload or DIFFERENT payload on EVERY command returns 403 forbidden (never stored result or 409 mismatch)!
    await pubCall('OWNER', 'patch', `/members/${userIds.EDITOR}`, { role: 'WRITER' }).expect(200);

    const forbidden = expect.objectContaining({ response: expect.objectContaining({ code: 'forbidden' }) });
    // Same-payload replays:
    await expect(drafts.create(editorMember, kCreate, { name: 'Cmd create', starterKey: 'welcome-new-readers' })).rejects.toEqual(forbidden);
    await expect(drafts.copy(editorMember, created.id, kCopy, { expectedRevision: 1 })).rejects.toEqual(forbidden);
    await expect(
      drafts.copyEmail(editorMember, created.id, 'email_1', kCopyEmail, {
        expectedRevision: 1,
        source: { type: 'STARTER', id: 'warm-welcome' },
      }),
    ).rejects.toEqual(forbidden);
    await expect(
      activator.activate(editorMember, created.id, kActivate, {
        expectedRevision: 2,
        confirmationId: preCreated.confirmationId,
        audience: 'FUTURE',
      }),
    ).rejects.toEqual(forbidden);
    // Mismatched-payload replays (must still be 403, not 409 idempotency_mismatch):
    await expect(drafts.create(editorMember, kCreate, { name: 'Different' })).rejects.toEqual(forbidden);
    await expect(drafts.copy(editorMember, created.id, kCopy, { expectedRevision: 99 })).rejects.toEqual(forbidden);
    await expect(
      drafts.copyEmail(editorMember, created.id, 'email_1', kCopyEmail, {
        expectedRevision: 99,
        source: { type: 'STARTER', id: 'warm-welcome' },
      }),
    ).rejects.toEqual(forbidden);
    await expect(
      activator.activate(editorMember, created.id, kActivate, {
        expectedRevision: 99,
        confirmationId: preCreated.confirmationId,
        audience: 'FUTURE',
      }),
    ).rejects.toEqual(forbidden);

    // 3. Part A #7: If preloaded email revisions do not match the locked automation, return 409 version_conflict with 0 design reads under lock (no fallback).
    await pubCall('OWNER', 'patch', `/members/${userIds.EDITOR}`, { role: 'EDITOR' }).expect(200);
    const f = await create('Preload mismatch');
    const preF = await preflight(f.id, 1);
    const emailRevFindSpy = vi.spyOn(prisma.automationEmailRevision, 'findMany').mockResolvedValueOnce([]);
    const mismatchRes = await activate(f.id, { expectedRevision: 1, confirmationId: preF.confirmationId }).expect(409);
    emailRevFindSpy.mockRestore();
    expect(mismatchRes.body).toMatchObject({ code: 'version_conflict', details: { currentRevision: 1 } });
  });

  it('rechecks active membership and permissions inside the activation transaction when a member is demoted or removed while waiting', async () => {
    const a = await create('Demote race');
    const pre = await preflight(a.id, 1, 'EDITOR');

    // Pause EDITOR right after guard + pre-check (inside preloadLinks), then OWNER demotes EDITOR -> WRITER!
    const inPreload = deferred();
    const releasePreload = deferred();
    const realFindFirst = prisma.automation.findFirst.bind(prisma.automation);
    const spy = vi.spyOn(prisma.automation, 'findFirst').mockImplementationOnce(((...args: Parameters<typeof realFindFirst>) =>
      (async () => {
        inPreload.resolve();
        await releasePreload.promise;
        return realFindFirst(...args);
      })()) as unknown as typeof prisma.automation.findFirst);

    const actPromise = activate(a.id, { expectedRevision: 1, confirmationId: pre.confirmationId }, { user: 'EDITOR' }).then((r) => r);
    await inPreload.promise;

    await pubCall('OWNER', 'patch', `/members/${userIds.EDITOR}`, { role: 'WRITER' }).expect(200);
    releasePreload.resolve();
    const actRes = await actPromise;
    spy.mockRestore();

    expect(actRes.status).toBe(403);
    expect(actRes.body.code).toBe('forbidden');
    expect(await prisma.automation.findUniqueOrThrow({ where: { id: a.id } })).toMatchObject({ state: 'DRAFT', liveVersionId: null });
  });

  it('retries P2034 serialization conflicts during preflight confirmation instead of returning 500, and rejects concurrent dual signup activation without warning', async () => {
    // 1. Should-fix #6: Two signup automations preflighted with no others shown -> second activation gets 409 preflight_stale.
    const a = await create('Signup A');
    const b = await create('Signup B');
    const preA = await preflight(a.id, 1);
    const preB = await preflight(b.id, 1);
    expect(preA.conflicts.otherSignupAutomations).toEqual([]);
    expect(preB.conflicts.otherSignupAutomations).toEqual([]);

    await activate(a.id, { expectedRevision: 1, confirmationId: preA.confirmationId }).expect(200);
    const staleB = await activate(b.id, { expectedRevision: 1, confirmationId: preB.confirmationId }).expect(409);
    expect(staleB.body.code).toBe('preflight_stale');
    expect(staleB.body.details).toMatchObject({ otherSignupAutomations: [{ id: a.id, name: 'Signup A' }] });
    expect(await prisma.automation.findUniqueOrThrow({ where: { id: b.id } })).toMatchObject({ state: 'DRAFT', liveVersionId: null });

    // Fresh preflight on B now shows A and activates cleanly.
    const freshPreB = await preflight(b.id, 1);
    expect(freshPreB.conflicts.otherSignupAutomations).toEqual([{ id: a.id, name: 'Signup A' }]);
    await activate(b.id, { expectedRevision: 1, confirmationId: freshPreB.confirmationId }).expect(200);

    // 2. Should-fix #5: Concurrent activation during RepeatableRead confirm triggers real P2034 -> retried -> 409 (never 500).
    const c = await create('Preflight race');
    const preC1 = await preflight(c.id, 1);
    const readiness = app.get(AutomationReadinessService);
    const realReadiness = readiness.check.bind(readiness);
    const inConfirm = deferred();
    const releaseConfirm = deferred();
    const readinessSpy = vi.spyOn(readiness, 'check').mockImplementationOnce(async (...args) => {
      inConfirm.resolve();
      await releaseConfirm.promise;
      return realReadiness(...args);
    });

    const racingPreflight = call('EDITOR', 'post', `/${c.id}/preflight`, { expectedRevision: 1, intent: 'ACTIVATE' }).then((r) => r);
    await inConfirm.promise;
    // Commit activation while preflight's RepeatableRead snapshot is open -> causes real PG 40001 / P2034 on confirmation insert.
    await activate(c.id, { expectedRevision: 1, confirmationId: preC1.confirmationId }).expect(200);
    releaseConfirm.resolve();
    const racingPreRes = await racingPreflight;
    readinessSpy.mockRestore();
    expect(racingPreRes.status).toBe(409);

    // Persistent P2034 exhausting retries returns 409 preflight_stale (never 500).
    const d = await create('Persistent P2034');
    const p2034 = Object.assign(new Error('Transaction failed due to a write conflict or a deadlock'), { code: 'P2034' });
    const txSpy = vi.spyOn(prisma, '$transaction').mockRejectedValue(p2034);
    const exhausted = await call('EDITOR', 'post', `/${d.id}/preflight`, { expectedRevision: 1, intent: 'ACTIVATE' }).expect(409);
    txSpy.mockRestore();
    expect(exhausted.body.code).toBe('preflight_stale');
  });

  it('loads and validates email designs in bounded batches outside the exclusive lock, never selecting design JSONB under lock', async () => {
    const a = await create('Seven emails');
    // Expand from 3 email steps to 7 email steps (> DESIGN_BATCH=5), keeping any terminal END step connected.
    const firstEmail = (await call('EDITOR', 'get', `/${a.id}/emails/email_1`).expect(200)).body;
    const email3 = a.graph.steps.find((s) => s.id === 'email_3' && s.type === 'EMAIL');
    const tail = email3 && email3.type === 'EMAIL' ? email3.next : null;
    const extraSteps = [4, 5, 6, 7].map((n) => ({
      id: `email_${n}`,
      type: 'EMAIL' as const,
      emailRevisionId: null as string | null,
      next: n < 7 ? `email_${n + 1}` : tail,
    }));
    const expandedGraph: WorkflowGraph = {
      ...a.graph,
      steps: [
        ...a.graph.steps.map((s) => (s.id === 'email_3' && s.type === 'EMAIL' ? { ...s, next: 'email_4' } : s)),
        ...extraSteps,
      ],
    };
    let rev = (await call('EDITOR', 'put', `/${a.id}/draft`, { expectedRevision: 1, graph: expandedGraph }).expect(200)).body.revision as number;
    for (const n of [4, 5, 6, 7]) {
      rev = (
        await call('EDITOR', 'put', `/${a.id}/emails/email_${n}`, {
          expectedRevision: rev,
          design: firstEmail.design,
        }).expect(200)
      ).body.revision as number;
    }
    const pre = await preflight(a.id, rev);
    expect(pre.ready).toBe(true);

    // Observe SQL queries executed during activate: design reads happen BEFORE pg_advisory_xact_lock in batches of <=5, and 0 design reads happen under lock.
    const { Client } = createRequire(createRequire(import.meta.url).resolve('@prisma/adapter-pg'))('pg') as {
      Client: { prototype: { query: (...args: unknown[]) => unknown } };
    };
    const queries: string[] = [];
    const realClientQuery = Client.prototype.query;
    const querySpy = vi.spyOn(Client.prototype, 'query').mockImplementation(function (this: unknown, ...args: unknown[]) {
      const sql = typeof args[0] === 'string' ? args[0] : String((args[0] as { text?: unknown } | undefined)?.text ?? '');
      queries.push(sql);
      return realClientQuery.apply(this, args);
    });

    await activate(a.id, { expectedRevision: rev, confirmationId: pre.confirmationId }).expect(200);
    querySpy.mockRestore();

    const lockIdx = queries.findIndex((q) => q.includes('pg_advisory_xact_lock'));
    expect(lockIdx).toBeGreaterThan(-1);
    const designQueriesBeforeLock = queries
      .slice(0, lockIdx)
      .filter((q) => q.includes('automation_email_revisions') && q.includes('"design"'));
    const designQueriesUnderLock = queries
      .slice(lockIdx)
      .filter((q) => q.includes('automation_email_revisions') && q.includes('"design"'));

    // 7 emails in batches of 5 -> 2 bounded preload queries before the lock, 0 design queries under the lock!
    expect(designQueriesBeforeLock).toHaveLength(2);
    expect(designQueriesUnderLock).toHaveLength(0);
  });

  it('increments Subscriber.automationConsentEpoch across every non-ACTIVE transition path and never decrements on reactivation', async () => {
    const epochOf = async (id: string) =>
      (await prisma.subscriber.findUniqueOrThrow({ where: { id }, select: { status: true, automationConsentEpoch: true } }));

    // 1. Unsubscribe link + reactivation + second unsubscribe + raw SQL decrement attempt.
    const e1 = at('epoch-unsub');
    await subscribe(e1).expect(204);
    const s1 = await prisma.subscriber.findUniqueOrThrow({ where: { publicationId_email: { publicationId: pub, email: e1 } } });
    expect(s1.automationConsentEpoch).toBe(0);

    // Non-status update leaves epoch at 0.
    await prisma.subscriber.update({ where: { id: s1.id }, data: { name: 'Ada' } });
    expect(await epochOf(s1.id)).toEqual({ status: 'ACTIVE', automationConsentEpoch: 0 });

    const { body: link } = await pubCall('OWNER', 'post', `/subscribers/${s1.id}/unsubscribe-link`).expect(200);
    await api()
      .post('/v1/public/unsubscribe')
      .send({ token: new URL(link.url).searchParams.get('token') })
      .expect(204);
    expect(await epochOf(s1.id)).toEqual({ status: 'UNSUBSCRIBED', automationConsentEpoch: 1 });

    // Reactivation via website signup never decrements or restores epoch.
    await subscribe(e1).expect(204);
    expect(await epochOf(s1.id)).toEqual({ status: 'ACTIVE', automationConsentEpoch: 1 });

    // Raw SQL attempt to decrement epoch is prevented by trigger.
    await prisma.$executeRaw`UPDATE subscribers SET automation_consent_epoch = 0 WHERE id = ${s1.id}::uuid`;
    expect(await epochOf(s1.id)).toEqual({ status: 'ACTIVE', automationConsentEpoch: 1 });

    // 2. Reader account route (/v1/public/sites/:slug/session/unsubscribe).
    const rawSession = `session-${randomUUID()}`;
    await prisma.readerSession.create({
      data: {
        subscriberId: s1.id,
        tokenHash: tokens.hash(rawSession),
        expiresAt: new Date(Date.now() + 60 * MINUTE_MS),
      },
    });
    await api()
      .post(`/v1/public/sites/${slug}/session/unsubscribe`)
      .set('x-reader-session', rawSession)
      .expect(204);
    expect(await epochOf(s1.id)).toEqual({ status: 'UNSUBSCRIBED', automationConsentEpoch: 2 });

    // 3. SES permanent bounce and complaint (EmailEventsService -> raw SQL suppress).
    await enableLegacyWelcome(true);
    const [eBounce, eComplaint] = [at('epoch-bounce'), at('epoch-complaint')];
    await subscribe(eBounce).expect(204);
    await subscribe(eComplaint).expect(204);
    const [sBounce, sComplaint] = await Promise.all([
      prisma.subscriber.findUniqueOrThrow({ where: { publicationId_email: { publicationId: pub, email: eBounce } } }),
      prisma.subscriber.findUniqueOrThrow({ where: { publicationId_email: { publicationId: pub, email: eComplaint } } }),
    ]);
    await prisma.welcomeEmail.updateMany({
      where: { subscriberId: { in: [sBounce.id, sComplaint.id] } },
      data: { nextAttemptAt: new Date(Date.now() - 10_000) },
    });
    await drainWelcomes();
    const [wBounce, wComplaint] = await Promise.all([
      prisma.welcomeEmail.findUniqueOrThrow({ where: { subscriberId: sBounce.id } }),
      prisma.welcomeEmail.findUniqueOrThrow({ where: { subscriberId: sComplaint.id } }),
    ]);
    await events.record({ mail: { messageId: wBounce.messageId! }, eventType: 'Bounce', bounce: { bounceType: 'Permanent' } });
    await events.record({ mail: { messageId: wComplaint.messageId! }, eventType: 'Complaint' });
    expect(await epochOf(sBounce.id)).toEqual({ status: 'BOUNCED', automationConsentEpoch: 1 });
    expect(await epochOf(sComplaint.id)).toEqual({ status: 'COMPLAINED', automationConsentEpoch: 1 });

    // 4. Suppression import (SubscriberTransfersService).
    const eSupp = at('epoch-supp');
    const sSupp = await prisma.subscriber.create({ data: { publicationId: pub, email: eSupp, source: 'WEBSITE' } });
    const suppCsv = `email,status\n${eSupp},suppressed`;
    const suppPre = (
      await pubCall('OWNER', 'post', '/subscriber-transfers/preview', {
        csv: suppCsv,
        format: 'generic',
        mode: 'suppression',
        mapping: { email: 0, status: 1 },
      }).expect(200)
    ).body;
    await pubCall('OWNER', 'post', `/subscriber-transfers/${suppPre.id}/commit`, {
      csv: suppCsv,
      format: 'generic',
      mode: 'suppression',
      mapping: { email: 0, status: 1 },
      confirmed: true,
    }).expect(200);
    expect(await epochOf(sSupp.id)).toEqual({ status: 'SUPPRESSED', automationConsentEpoch: 1 });

    // 5. Segment bulk unsubscribe (raw SQL in segment-bulk-actions.ts) + bulk delete cleans up automation_signals.
    const seg = await prisma.segment.create({ data: { publicationId: pub, name: 'Bulk', type: 'MANUAL', createdById: userIds.OWNER } });
    await enableLegacyWelcome(false);
    const liveFlow = await create('Signal cleanup');
    const preLive = await preflight(liveFlow.id, 1);
    await activate(liveFlow.id, { expectedRevision: 1, confirmationId: preLive.confirmationId }).expect(200);

    const eBulk = at('epoch-bulk');
    await subscribe(eBulk).expect(204);
    const sBulk = await prisma.subscriber.findUniqueOrThrow({ where: { publicationId_email: { publicationId: pub, email: eBulk } } });
    expect(await prisma.automationSignal.count({ where: { subscriberId: sBulk.id } })).toBe(1);
    await prisma.segmentMember.create({ data: { publicationId: pub, segmentId: seg.id, subscriberId: sBulk.id } });

    await pubCall('OWNER', 'post', `/segments/${seg.id}/bulk`, { action: 'unsubscribe', confirmed: true }).expect(200);
    expect(await epochOf(sBulk.id)).toEqual({ status: 'UNSUBSCRIBED', automationConsentEpoch: 1 });

    // Bulk delete safely clears automation_signals and removes the subscriber.
    await pubCall('OWNER', 'post', `/segments/${seg.id}/bulk`, { action: 'delete', confirmed: true }).expect(200);
    expect(await prisma.subscriber.findUnique({ where: { id: sBulk.id } })).toBeNull();
    expect(await prisma.automationSignal.count({ where: { subscriberId: sBulk.id } })).toBe(0);

    // 6. Raw SQL insert (old running version omitting automation_consent_epoch) + raw SQL status update.
    const rawId = randomUUID();
    await prisma.$executeRaw`
      INSERT INTO subscribers (id, publication_id, email, updated_at)
      VALUES (${rawId}::uuid, ${pub}::uuid, ${at('raw-old-app')}, now())
    `;
    expect(await epochOf(rawId)).toEqual({ status: 'ACTIVE', automationConsentEpoch: 0 });
    await prisma.$executeRaw`UPDATE subscribers SET status = 'SUPPRESSED'::"SubscriberStatus" WHERE id = ${rawId}::uuid`;
    expect(await epochOf(rawId)).toEqual({ status: 'SUPPRESSED', automationConsentEpoch: 1 });
  });

  it('never deadlocks across repeated parallel signups, welcome settings saves, welcome worker runs, and activations', async () => {
    await enableLegacyWelcome(true);
    const deadlocks: unknown[] = [];

    for (let round = 0; round < 5; round += 1) {
      await enableLegacyWelcome(true);
      const flow = await create(`Stress ${round}`);
      const pre = await preflight(flow.id, 1);

      const tasks: Promise<unknown>[] = [
        // Parallel website signups
        subscribe(at(`stress-a-${round}`)),
        subscribe(at(`stress-b-${round}`)),
        // Legacy welcome write path 1 (PUT /welcome-email)
        pubCall('OWNER', 'put', '/welcome-email', {
          enabled: round % 2 === 0,
          subject: `Round ${round}`,
          body: 'Welcome!',
        }),
        // Legacy welcome write path 2 (PATCH /welcome-email)
        pubCall('OWNER', 'patch', '/welcome-email', { enabled: true }),
        // Welcome worker pass
        drainWelcomes(),
        // Activation under REPLACE or BOTH
        activate(flow.id, {
          expectedRevision: 1,
          confirmationId: pre.confirmationId,
          welcomePolicy: round % 2 === 0 ? 'REPLACE' : 'BOTH',
        }),
      ];

      const settled = await Promise.allSettled(tasks);
      for (const item of settled) {
        if (item.status === 'rejected') {
          deadlocks.push(item.reason);
        } else if (item.value && typeof item.value === 'object' && 'status' in item.value) {
          const status = (item.value as { status: number }).status;
          expect([200, 204, 409, 422]).toContain(status);
        }
      }
    }

    expect(deadlocks).toEqual([]);
  });
});
