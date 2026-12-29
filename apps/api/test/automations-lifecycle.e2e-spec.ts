import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InMemoryMailTransport, MailConnectionError, MailProviderError, MailTransport } from '@nestjs/mail';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { AutomationAdmissionService } from '../src/automations/automation-admission.service.js';
import { AutomationExecutionService } from '../src/automations/automation-execution.service.js';
import { AutomationLifecycleService } from '../src/automations/automation-lifecycle.service.js';
import { lockAutomationRegistryShared } from '../src/automations/automation-registry-lock.js';
import { AutomationSendingService } from '../src/automations/automation-sending.service.js';
import { AUTOMATIONS_CLOCK, ENABLED_TRIGGERS } from '../src/automations/automations.service.js';
import type { WorkflowGraph, WorkflowStep } from '../src/automations/workflow.schemas.js';
import type { Env } from '../src/config/env.js';
import { editorModule } from '../src/documents/editor-source.js';
import { EmailEventsService, type SesEvent } from '../src/email/email-events.service.js';
import { NewsletterRenderer, RenderError, type WelcomeRenderInput } from '../src/email/newsletter-renderer.js';
import { WelcomeEmailsService } from '../src/email/welcome-emails.service.js';
import type { Prisma } from '../src/generated/prisma/client.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';

const runId = `life6a${Date.now().toString(36)}`;
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const origin = process.env.WEB_ORIGIN ?? 'http://localhost:3000';

/** Computes a future Monday at 10:00 UTC (8–14 days ahead of real DB clock, within the 30-day lookback). */
function futureMonday(): Date {
  const base = new Date(Date.now() + 7 * DAY);
  base.setUTCHours(10, 0, 0, 0);
  const daysToMonday = (8 - base.getUTCDay()) % 7 || 7;
  base.setUTCDate(base.getUTCDate() + daysToMonday);
  return base;
}
const BASE_NOW = futureMonday();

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

let duringRender: (() => Promise<unknown>) | null = null;
const renderer = {
  render: (input: { post: { title: string } }) =>
    Promise.resolve({ html: `<p>${input.post.title}</p><a href="{{unsubscribe_url}}">Unsubscribe</a>`, subject: 'N', preheader: '' }),
  renderWelcome: async (input: WelcomeRenderInput) => {
    await duringRender?.();
    try {
      return renderWelcomeEmail(input.welcome, input.publication, input.baseUrl);
    } catch (err) {
      throw new RenderError((err as Error).message);
    }
  },
};

let duringSend: (() => Promise<unknown>) | null = null;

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

describe('Automation lifecycle: turn-off, delete, undo & reactivation (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let admission: AutomationAdmissionService;
  let execution: AutomationExecutionService;
  let sender: AutomationSendingService;
  let lifecycle: AutomationLifecycleService;
  let welcomes: WelcomeEmailsService;
  let events: EmailEventsService;
  let mailbox: InMemoryMailTransport;

  let fakeNow = new Date(BASE_NOW);
  let switches = { AUTOMATIONS_ADMISSION_ENABLED: true, AUTOMATIONS_DISPATCH_ENABLED: true };
  const cookies = {} as Record<User, string>;
  const userIds = {} as Record<User, string>;
  let pub = '';
  let slug = '';
  let otherPub = '';
  let otherSlug = '';
  let people = 0;
  let originalTransaction: PrismaService['$transaction'];

  /** Queries pg_locks + pg_stat_activity until a backend is blocked on this publication's advisory registry lock. */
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
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error(`Timed out waiting for advisory ${mode} waiter`);
  };

  /** Queries pg_stat_activity + pg_locks until another backend is blocked on a lock while executing a matching query. */
  const waitForBlockedQuery = async (queryPattern: string, timeoutMs = 2500) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const rows = await prisma.$queryRaw<{ pid: number; locktype: string; mode: string }[]>`
        SELECT a.pid, l.locktype, l.mode
        FROM pg_stat_activity a
        JOIN pg_locks l ON l.pid = a.pid
        WHERE a.pid <> pg_backend_pid()
          AND a.datname = current_database()
          AND a.query LIKE ${queryPattern}
          AND NOT l.granted
      `;
      if (rows.length > 0) return rows;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error(`Timed out waiting for blocked query matching ${queryPattern}`);
  };

  /** Intercepts the next prisma.$transaction to pause right before COMMIT while holding all real DB locks. */
  const pauseNextTransactionBeforeCommit = () => {
    const ready = deferred();
    const release = deferred();
    const spy = vi.spyOn(prisma, '$transaction').mockImplementationOnce(((
      fn: (tx: Prisma.TransactionClient) => Promise<unknown>,
      opts?: unknown,
    ) =>
      originalTransaction(async (tx) => {
        const result = await fn(tx);
        ready.resolve();
        await release.promise;
        return result;
      }, opts as never)) as typeof prisma.$transaction);
    return { ready: ready.promise, release: () => release.resolve(), restore: () => spy.mockRestore() };
  };

  const at = (label: string) => `${label}-${++people}@${runId}.test`;
  const advance = (ms: number) => {
    fakeNow = new Date(fakeNow.getTime() + ms);
    return fakeNow;
  };
  const sentTo = (address: string) => mailbox.filter({ to: address });

  const api = () => request(app.getHttpServer());
  const pubCall = (
    user: User,
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    body?: object,
    opts: { publicationId?: string; key?: string; ifMatch?: string } = {},
  ) => {
    const req = api()
      [method](`/v1/publications/${opts.publicationId ?? pub}${path}`)
      .set('Cookie', cookies[user])
      .set('Origin', origin);
    if (opts.key !== undefined) req.set('Idempotency-Key', opts.key);
    if (opts.ifMatch !== undefined) req.set('If-Match', opts.ifMatch);
    return req.send(body);
  };

  const call = (
    user: User,
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    body?: object,
    opts: { publicationId?: string; key?: string; ifMatch?: string } = {},
  ) => pubCall(user, method, `/automations${path}`, body, { key: randomUUID(), ...opts });

  const subscribe = (email: string, siteSlug = slug) =>
    api().post(`/v1/public/sites/${siteSlug}/subscribe`).send({ email }).expect(204);

  const createAndActivate = async (
    name = `Flow ${++people}`,
    opts: {
      reEntry?: 'ONCE' | 'EVERY_TIME';
      editSteps?: (steps: WorkflowStep[]) => WorkflowStep[];
      audience?: 'FUTURE' | 'INCLUDE_LAST_30_DAYS';
      user?: User;
      publicationId?: string;
    } = {},
  ) => {
    const user = opts.user ?? 'EDITOR';
    const pubOpt = opts.publicationId ? { publicationId: opts.publicationId } : {};
    const created = (await call(user, 'post', '', { name, starterKey: 'welcome-new-readers' }, pubOpt).expect(201)).body as {
      id: string;
      revision: number;
      graph: WorkflowGraph;
    };
    let rev = created.revision;
    if (opts.reEntry || opts.editSteps) {
      const graph: WorkflowGraph = {
        ...created.graph,
        ...(opts.reEntry ? { reEntry: opts.reEntry } : {}),
        ...(opts.editSteps ? { steps: opts.editSteps(created.graph.steps) } : {}),
      };
      if (opts.editSteps && graph.steps.length) graph.first = graph.steps[0].id;
      const saved = (await call(user, 'put', `/${created.id}/draft`, { expectedRevision: rev, graph }, pubOpt).expect(200)).body;
      rev = saved.revision;
    }
    const pre = (await call(user, 'post', `/${created.id}/preflight`, { expectedRevision: rev, intent: 'ACTIVATE' }, pubOpt).expect(200)).body;
    expect(pre.ready).toBe(true);
    const act = (
      await call(user, 'post', `/${created.id}/activate`, {
        expectedRevision: rev,
        confirmationId: pre.confirmationId,
        audience: opts.audience ?? 'FUTURE',
      }, pubOpt).expect(opts.audience === 'INCLUDE_LAST_30_DAYS' ? 202 : 200)
    ).body;
    return act as {
      id: string;
      revision: number;
      liveVersion: { id: string; number: number };
      generation: { id: string; number: number; openedAt: string };
      batchId: string | null;
      graph: WorkflowGraph;
    };
  };

  const turnOff = (
    id: string,
    expectedRevision: number,
    mode: 'FINISH' | 'STOP',
    opts: { user?: User; key?: string; publicationId?: string } = {},
  ) =>
    call(opts.user ?? 'EDITOR', 'post', `/${id}/turn-off`, { expectedRevision, mode }, {
      key: opts.key ?? randomUUID(),
      publicationId: opts.publicationId,
    });

  const remove = (
    id: string,
    ifMatch: string | undefined,
    opts: { user?: User; key?: string; publicationId?: string } = {},
  ) =>
    call(opts.user ?? 'EDITOR', 'delete', `/${id}`, undefined, {
      key: opts.key ?? randomUUID(),
      ifMatch,
      publicationId: opts.publicationId,
    });

  const undo = (
    id: string,
    expectedRevision: number,
    token: string,
    opts: { user?: User; key?: string; publicationId?: string } = {},
  ) =>
    call(opts.user ?? 'EDITOR', 'post', `/${id}/undo`, { expectedRevision, token }, {
      key: opts.key ?? randomUUID(),
      publicationId: opts.publicationId,
    });

  const drainWorkers = async (now = fakeNow) => {
    for (let busy = true; busy; ) {
      busy = false;
      while (await admission.runPass(now)) busy = true;
      while (await execution.runPass(now)) busy = true;
      while (await sender.work(now)) busy = true;
    }
  };

  const enableLegacyWelcome = async (enabled: boolean) => {
    const design = createWelcomeDesign('logoipsum', `${runId} Alpha`);
    design.email.root.props.subject = 'Legacy welcome subject';
    const current = (await pubCall('OWNER', 'get', '/welcome-email/design').expect(200)).body;
    const saved = (await pubCall('OWNER', 'put', '/welcome-email/design', { revision: current.revision, design }).expect(200)).body;
    await pubCall('OWNER', 'patch', '/welcome-email', { enabled, revision: saved.revision }).expect(200);
  };

  beforeAll(async () => {
    mailbox = new InMemoryMailTransport();
    const rawSend = mailbox.send.bind(mailbox);
    mailbox.send = (async (message: Parameters<typeof rawSend>[0]) => {
      await duringSend?.();
      return rawSend(message);
    }) as typeof mailbox.send;

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .overrideProvider(ENABLED_TRIGGERS)
      .useValue(new Set(['SIGNUP']))
      .overrideProvider(AUTOMATIONS_CLOCK)
      .useValue(() => fakeNow)
      .overrideProvider(NewsletterRenderer)
      .useValue(renderer)
      .overrideProvider(MailTransport)
      .useValue(mailbox)
      .compile();

    app = setupApp(moduleRef.createNestApplication());
    await app.init();
    prisma = app.get(PrismaService);
    originalTransaction = prisma.$transaction.bind(prisma);
    const config = app.get<ConfigService<Env, true>>(ConfigService);
    const origGet = config.get.bind(config);
    vi.spyOn(config, 'get').mockImplementation(((key: keyof Env, options?: unknown) => {
      if (key === 'AUTOMATIONS_ADMISSION_ENABLED') return switches.AUTOMATIONS_ADMISSION_ENABLED;
      if (key === 'AUTOMATIONS_DISPATCH_ENABLED') return switches.AUTOMATIONS_DISPATCH_ENABLED;
      return origGet(key, options as never);
    }) as typeof config.get);

    admission = app.get(AutomationAdmissionService);
    execution = app.get(AutomationExecutionService);
    sender = app.get(AutomationSendingService);
    lifecycle = app.get(AutomationLifecycleService);
    welcomes = app.get(WelcomeEmailsService);
    events = app.get(EmailEventsService);

    for (const user of ['OWNER', 'ADMIN', 'EDITOR', 'WRITER', 'OTHER'] as const) {
      const res = await api()
        .post('/v1/auth/signup')
        .send({ email: `${user.toLowerCase()}@${runId}.test`, password: 'a-long-enough-password', name: user })
        .expect(201);
      const setCookie = res.headers['set-cookie'] as unknown as string[];
      cookies[user] = setCookie.find((c) => c.startsWith('mb_access='))!.split(';')[0];
      userIds[user] = res.body.id;
    }

    const p1 = (
      await api()
        .post('/v1/publications')
        .set('Cookie', cookies.OWNER)
        .set('Origin', origin)
        .send({ name: `${runId} Alpha`, slug: `${runId}-alpha` })
        .expect(201)
    ).body;
    pub = p1.id;
    slug = p1.slug;

    const p2 = (
      await api()
        .post('/v1/publications')
        .set('Cookie', cookies.OTHER)
        .set('Origin', origin)
        .send({ name: `${runId} Beta`, slug: `${runId}-beta` })
        .expect(201)
    ).body;
    otherPub = p2.id;
    otherSlug = p2.slug;

    await prisma.publicationMember.createMany({
      data: (['ADMIN', 'EDITOR', 'WRITER'] as const).map((role) => ({
        publicationId: pub,
        userId: userIds[role],
        role,
      })),
    });

    const address = { street: '18 Test Lane', city: 'Melbourne', region: 'VIC', postalCode: '3175', country: 'Australia' };
    await pubCall('OWNER', 'put', '/mailing-address', { address }).expect(200);
    await pubCall('OTHER', 'put', '/mailing-address', { address }, { publicationId: otherPub }).expect(200);
    const site = (await pubCall('OWNER', 'post', '/website', {}).expect(201)).body;
    await pubCall('OWNER', 'post', '/website/publish', { revision: site.revision }).expect(200);
    const otherSite = (await pubCall('OTHER', 'post', '/website', {}, { publicationId: otherPub }).expect(201)).body;
    await pubCall('OTHER', 'post', '/website/publish', { revision: otherSite.revision }, { publicationId: otherPub }).expect(200);
  });

  beforeEach(async () => {
    fakeNow = new Date(BASE_NOW);
    switches = { AUTOMATIONS_ADMISSION_ENABLED: true, AUTOMATIONS_DISPATCH_ENABLED: true };
    duringRender = null;
    duringSend = null;
    mailbox.clear();
    // Keep tests isolated from earlier automations in pub.
    await prisma.automation.deleteMany({ where: { publicationId: { in: [pub, otherPub] } } });
    await prisma.subscriber.deleteMany({ where: { publicationId: { in: [pub, otherPub] } } });
    await prisma.tag.deleteMany({ where: { publicationId: { in: [pub, otherPub] } } });
    await prisma.emailSettings.update({
      where: { publicationId: pub },
      data: { welcomeEmailEnabled: false },
    });
  });

  afterAll(async () => {
    if (!app) return;
    // Delete high-volume automation rows set-wise before deleting publications (fast vs per-subscriber FK cascade).
    const pubIds = [pub, otherPub].filter(Boolean);
    if (pubIds.length) {
      await prisma.automationDelivery.deleteMany({ where: { publicationId: { in: pubIds } } });
      await prisma.automationStepExecution.deleteMany({ where: { publicationId: { in: pubIds } } });
      await prisma.automationEnrollment.deleteMany({ where: { publicationId: { in: pubIds } } });
      await prisma.automation.deleteMany({ where: { publicationId: { in: pubIds } } });
      await prisma.subscriber.deleteMany({ where: { publicationId: { in: pubIds } } });
    }
    await prisma.publication.deleteMany({ where: { slug: { startsWith: runId } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${runId}.test` } } });
    await app.close();
  }, 30_000);

  // ── 1. FINISH mode, draining, estimates, skipped pending work & draining end ──

  it('FINISH closes admission, estimates last due date, skips pending signals/batches, and ends draining when last run ends', async () => {
    const flow = await createAndActivate('Finish welcome');
    const r1Email = at('finish-r1');
    const r2Email = at('finish-r2');
    const pendingEmail = at('finish-pending');
    const afterOffEmail = at('finish-after');

    await subscribe(r1Email);
    await drainWorkers(fakeNow);
    expect(sentTo(r1Email)).toHaveLength(1);

    // Second reader signs up 1 day later, gets email 1, now waits 2d -> email 2 -> wait 3d -> email 3 (total +5d from r2)
    advance(DAY);
    await subscribe(r2Email);
    await drainWorkers(fakeNow);
    expect(sentTo(r2Email)).toHaveLength(1);

    // A third reader signs up while admission is off (stays PENDING signal)
    switches.AUTOMATIONS_ADMISSION_ENABLED = false;
    await subscribe(pendingEmail);
    const pendingSub = await prisma.subscriber.findFirstOrThrow({ where: { publicationId: pub, email: pendingEmail } });

    // Also add a pending batch member on the open generation
    const batchSub = await prisma.subscriber.create({
      data: { publicationId: pub, email: at('finish-batch'), source: 'WEBSITE' },
    });
    const batch = await prisma.automationBatch.create({
      data: {
        publicationId: pub,
        automationId: flow.id,
        versionId: flow.liveVersion.id,
        generationId: flow.generation.id,
        generation: flow.generation.number,
        actorId: userIds.EDITOR,
        kind: 'BACKFILL_30D',
        totalCount: 1,
      },
    });
    await prisma.automationBatchMember.create({
      data: { batchId: batch.id, publicationId: pub, subscriberId: batchSub.id, consentEpoch: 0 },
    });

    // Turn off with FINISH
    const offRes = (await turnOff(flow.id, flow.revision, 'FINISH').expect(200)).body;
    expect(offRes.state).toBe('OFF');
    expect(offRes.offReason).toBe('manual_finish');
    expect(offRes.drainMode).toBe('FINISH');
    expect(offRes.draining).toBe(true);
    expect(offRes.drainingCount).toBe(2);
    expect(offRes.insideCount).toBe(2);
    expect(offRes.metrics.inside).toBe(2);
    // r2 entered at BASE_NOW+1d, welcome starter has waits 2d + 3d = +5d => BASE_NOW+6d
    expect(offRes.estimatedLastDueAt).toBe(new Date(BASE_NOW.getTime() + 6 * DAY).toISOString());
    expect(offRes.estimatedLastDueAtUnavailableReason).toBeNull();
    expect(offRes.undo).toEqual({
      token: expect.any(String),
      operation: 'TURN_OFF_FINISH',
      expiresAt: new Date(fakeNow.getTime() + 30 * SECOND).toISOString(),
    });
    expect(offRes.allowedCommands).toEqual(
      expect.arrayContaining(['PREFLIGHT', 'ACTIVATE', 'TURN_OFF_STOP', 'UNDO', 'DELETE']),
    );
    expect(offRes.allowedCommands).not.toContain('TURN_OFF_FINISH');

    // Re-enabling admission skips pending signal and batch member with generation_closed
    switches.AUTOMATIONS_ADMISSION_ENABLED = true;
    await subscribe(afterOffEmail); // creates NO signal at all
    await admission.runPass(fakeNow);

    const pendingSig = await prisma.automationSignal.findFirstOrThrow({
      where: { publicationId: pub, automationId: flow.id, subscriberId: pendingSub.id },
    });
    expect(pendingSig.status).toBe('SKIPPED');
    expect(pendingSig.skipReason).toBe('generation_closed');

    const batchMember = await prisma.automationBatchMember.findUniqueOrThrow({
      where: { batchId_subscriberId: { batchId: batch.id, subscriberId: batchSub.id } },
    });
    expect(batchMember.status).toBe('SKIPPED');
    expect(batchMember.skipReason).toBe('generation_closed');

    const afterOffSub = await prisma.subscriber.findFirstOrThrow({ where: { publicationId: pub, email: afterOffEmail } });
    expect(
      await prisma.automationSignal.count({ where: { publicationId: pub, subscriberId: afterOffSub.id } }),
    ).toBe(0);

    // Current runs continue draining: advance through wait 1 (+2d) and wait 2 (+3d)
    advance(2 * DAY);
    await drainWorkers(fakeNow);
    expect(sentTo(r1Email)).toHaveLength(2);
    expect(sentTo(r2Email)).toHaveLength(2);

    // Still draining
    const genMid = await prisma.automationActivationGeneration.findUniqueOrThrow({ where: { id: flow.generation.id } });
    expect(genMid.draining).toBe(true);

    // Advance +3d so both r1 and r2 finish email 3 and COMPLETE
    advance(3 * DAY);
    await drainWorkers(fakeNow);
    expect(sentTo(r1Email)).toHaveLength(3);
    expect(sentTo(r2Email)).toHaveLength(3);

    // Trigger automatically cleared draining on the generation when the last run ended!
    const genDone = await prisma.automationActivationGeneration.findUniqueOrThrow({ where: { id: flow.generation.id } });
    expect(genDone.draining).toBe(false);

    const afterView = (await call('EDITOR', 'get', `/${flow.id}`).expect(200)).body;
    expect(afterView.state).toBe('OFF');
    expect(afterView.offReason).toBe('manual_finish');
    expect(afterView.draining).toBe(false);
    expect(afterView.drainingCount).toBe(0);
    expect(afterView.metrics.inside).toBe(0);
    expect(afterView.metrics.completed).toBe(2);
    expect(afterView.allowedCommands).not.toContain('TURN_OFF_STOP');

    // Also verify draining ends automatically when the last draining reader is deleted,
    // and that FINISH -> STOP -> UNDO restores OFF/FINISH draining without opening a new generation.
    const delDrain = await createAndActivate('Drain delete & finish-stop-undo');
    const subEmail = at('drain-del-sub');
    await subscribe(subEmail);
    await drainWorkers(fakeNow);
    const fin = (await turnOff(delDrain.id, delDrain.revision, 'FINISH').expect(200)).body;
    expect(fin.draining).toBe(true);

    // STOP while OFF & draining, then UNDO -> back to OFF & FINISH draining (no new generation opened)
    const stoppedDraining = (await turnOff(delDrain.id, fin.revision, 'STOP').expect(200)).body;
    expect(stoppedDraining.drainMode).toBe('STOP');
    expect(stoppedDraining.draining).toBe(false);
    const undoneStop = (await undo(delDrain.id, stoppedDraining.revision, stoppedDraining.undo.token).expect(200)).body;
    expect(undoneStop.state).toBe('OFF');
    expect(undoneStop.offReason).toBe('manual_finish');
    expect(undoneStop.drainMode).toBe('FINISH');
    expect(undoneStop.draining).toBe(true);
    expect(undoneStop.generation).toBeNull();

    // Deleting the sole draining subscriber clears draining automatically via AFTER DELETE trigger
    const subRow = await prisma.subscriber.findFirstOrThrow({ where: { publicationId: pub, email: subEmail } });
    await prisma.subscriber.delete({ where: { id: subRow.id } });
    const genAfterDel = await prisma.automationActivationGeneration.findUniqueOrThrow({ where: { id: delDrain.generation.id } });
    expect(genAfterDel.draining).toBe(false);
  });

  it('FINISH returns null estimatedLastDueAt with reason when empty, held, or conditionally branched', async () => {
    // 1. No readers inside
    const emptyFlow = await createAndActivate('Empty finish');
    const emptyOff = (await turnOff(emptyFlow.id, emptyFlow.revision, 'FINISH').expect(200)).body;
    expect(emptyOff.insideCount).toBe(0);
    expect(emptyOff.estimatedLastDueAt).toBeNull();
    expect(emptyOff.estimatedLastDueAtUnavailableReason).toBe('no_readers_inside');
    const emptyGen = await prisma.automationActivationGeneration.findUniqueOrThrow({ where: { id: emptyFlow.generation.id } });
    expect(emptyGen.draining).toBe(false);

    // 2. Held run (dispatch disabled -> parked with holdReason = dispatch_disabled)
    switches.AUTOMATIONS_DISPATCH_ENABLED = false;
    const heldFlow = await createAndActivate('Held finish');
    await subscribe(at('held-sub'));
    await admission.runPass(fakeNow);
    await execution.runPass(fakeNow);
    const heldOff = (await turnOff(heldFlow.id, heldFlow.revision, 'FINISH').expect(200)).body;
    expect(heldOff.insideCount).toBe(1);
    expect(heldOff.estimatedLastDueAt).toBeNull();
    expect(heldOff.estimatedLastDueAtUnavailableReason).toBe('held_runs');

    // 3. Conditional branch with unequal wait durations
    switches.AUTOMATIONS_DISPATCH_ENABLED = true;
    const branchFlow = await createAndActivate('Branched finish', {
      editSteps: (steps) => {
        const e1 = steps.find((s) => s.id === 'email_1')!;
        const e2 = steps.find((s) => s.id === 'email_2')!;
        return [
          { ...e1, next: 'wait_1' } as WorkflowStep,
          { id: 'wait_1', type: 'WAIT', amount: 1, unit: 'DAY', next: 'check_1' },
          { id: 'check_1', type: 'CHECK', rule: { type: 'PAID', planId: null }, yes: null, no: 'wait_2' },
          { id: 'wait_2', type: 'WAIT', amount: 4, unit: 'DAY', next: 'email_2' },
          { ...e2, next: null } as WorkflowStep,
        ];
      },
    });
    await subscribe(at('branch-sub'));
    await drainWorkers(fakeNow);
    const branchOff = (await turnOff(branchFlow.id, branchFlow.revision, 'FINISH').expect(200)).body;
    expect(branchOff.insideCount).toBe(1);
    expect(branchOff.estimatedLastDueAt).toBeNull();
    expect(branchOff.estimatedLastDueAtUnavailableReason).toBe('conditional_branches');
  });

  it('FINISH anchors unstarted WAIT estimates to previous step completion or entry time, and finalizer clears orphaned draining generations', async () => {
    // 1. Flow A: email_1 -> wait_1 (2d) -> email_2. Email 1 completes at T0; worker is 3h late before starting wait_1.
    const flowA = await createAndActivate('Unstarted wait after email', {
      editSteps: (steps) => {
        const e1 = steps.find((s) => s.id === 'email_1')!;
        const e2 = steps.find((s) => s.id === 'email_2')!;
        return [
          { ...e1, next: 'wait_1' } as WorkflowStep,
          { id: 'wait_1', type: 'WAIT', amount: 2, unit: 'DAY', next: 'email_2' },
          { ...e2, next: null } as WorkflowStep,
        ];
      },
    });
    const emailA = at('unstarted-wait-a');
    const t0 = new Date(fakeNow);
    await subscribe(emailA);
    await admission.runPass(fakeNow);
    await execution.runPass(fakeNow); // queues email_1
    await sender.work(fakeNow); // sends email_1 at T0, moves run to wait_1 WITHOUT starting wait_1 yet
    expect(sentTo(emailA)).toHaveLength(1);

    // Advance 3 hours without running execution.runPass so wait_1 is still unstarted
    advance(3 * HOUR);
    const offA = (await turnOff(flowA.id, flowA.revision, 'FINISH').expect(200)).body;
    expect(offA.estimatedLastDueAt).toBe(new Date(t0.getTime() + 2 * DAY).toISOString());

    // 2. Flow B: wait_1 (2d) -> email_1. Enters at T1; worker is 3h late before starting wait_1 (anchored to enteredAt).
    const flowB = await createAndActivate('Unstarted wait at entry', {
      editSteps: (steps) => {
        const e1 = steps.find((s) => s.id === 'email_1')!;
        return [
          { id: 'wait_1', type: 'WAIT', amount: 2, unit: 'DAY', next: 'email_1' },
          { ...e1, next: null } as WorkflowStep,
        ];
      },
    });
    const t1 = new Date(fakeNow);
    await subscribe(at('unstarted-wait-b'));
    await admission.runPass(fakeNow); // enteredAt = T1, wait_1 NOT started
    advance(3 * HOUR);
    const offB = (await turnOff(flowB.id, flowB.revision, 'FINISH').expect(200)).body;
    expect(offB.estimatedLastDueAt).toBe(new Date(t1.getTime() + 2 * DAY).toISOString());

    // 3. Finding 6: if FINISH raced the last run ending and left draining=true with 0 RUNNING runs, finalizer clears it.
    await prisma.automationEnrollment.updateMany({
      where: { automationId: flowB.id },
      data: { status: 'COMPLETED', reason: 'completed', endedAt: fakeNow, currentStepId: null, nextRunAt: null },
    });
    await prisma.automationActivationGeneration.update({
      where: { id: flowB.generation.id },
      data: { draining: true },
    });
    const finalized = await lifecycle.runFinalizationPass(fakeNow);
    expect(finalized.clearedDraining).toBeGreaterThanOrEqual(1);
    const genB = await prisma.automationActivationGeneration.findUniqueOrThrow({ where: { id: flowB.generation.id } });
    expect(genB.draining).toBe(false);
  });

  // ── 2. STOP fences immediately, includes parked/held runs with dispatch on/off, and sweeps in batches ──

  it('STOP fences immediately before sweep, cancels parked & held runs even with dispatch off, and sweeps cleanly after 30s', async () => {
    const flow = await createAndActivate('Stop all runs');
    const waitingEmail = at('stop-wait');
    const parkedEmail = at('stop-parked');
    const heldEmail = at('stop-held');

    // Reader 1: sent email 1, now waiting on wait_1
    await subscribe(waitingEmail);
    await drainWorkers(fakeNow);
    expect(sentTo(waitingEmail)).toHaveLength(1);

    // Reader 2: parked at email_1 with dispatch disabled
    switches.AUTOMATIONS_DISPATCH_ENABLED = false;
    await subscribe(parkedEmail);
    await admission.runPass(fakeNow);
    await execution.runPass(fakeNow);

    // Reader 3: held at email_1 with emails_paused
    await subscribe(heldEmail);
    await admission.runPass(fakeNow);
    await execution.runPass(fakeNow);
    const heldSub = await prisma.subscriber.findFirstOrThrow({ where: { publicationId: pub, email: heldEmail } });
    await prisma.automationEnrollment.updateMany({
      where: { automationId: flow.id, subscriberId: heldSub.id },
      data: { holdReason: 'emails_paused', heldAt: fakeNow },
    });

    // Call STOP
    const stopRes = (await turnOff(flow.id, flow.revision, 'STOP').expect(200)).body;
    expect(stopRes.state).toBe('OFF');
    expect(stopRes.offReason).toBe('manual_stop');
    expect(stopRes.drainMode).toBe('STOP');
    expect(stopRes.insideCount).toBe(3);
    expect(stopRes.metrics.inside).toBe(0); // immediately fenced out of active counts!
    expect(stopRes.draining).toBe(false);
    expect(stopRes.drainingCount).toBe(0);
    expect(stopRes.estimatedLastDueAt).toBeNull();
    expect(stopRes.estimatedLastDueAtUnavailableReason).toBe('stopped');

    // Even with dispatch turned ON during the 30s undo window (and before sweep), NOTHING is sent!
    switches.AUTOMATIONS_DISPATCH_ENABLED = true;
    advance(10 * SECOND);
    await drainWorkers(fakeNow);
    expect(sentTo(waitingEmail)).toHaveLength(1);
    expect(sentTo(parkedEmail)).toHaveLength(0);
    expect(sentTo(heldEmail)).toHaveLength(0);

    // Runs are still reversibly held (RUNNING) during the 30s window
    expect(await prisma.automationEnrollment.count({ where: { automationId: flow.id, status: 'RUNNING' } })).toBe(3);

    // Turn dispatch OFF again and advance past 30s: finalization + sweep still cancels all 3 (parked, held, waiting)!
    switches.AUTOMATIONS_DISPATCH_ENABLED = false;
    advance(25 * SECOND);
    const swept = await lifecycle.runFinalizationPass(fakeNow);
    expect(swept.finalizedGenerations).toBe(1);
    expect(swept.sweptRuns).toBe(3);

    const enrollments = await prisma.automationEnrollment.findMany({ where: { automationId: flow.id } });
    expect(enrollments).toHaveLength(3);
    for (const e of enrollments) {
      expect(e.status).toBe('REMOVED');
      expect(e.reason).toBe('generation_canceled');
      expect(e.holdReason).toBeNull();
      expect(e.currentStepId).toBeNull();
    }
    const openSteps = await prisma.automationStepExecution.count({
      where: { automationId: flow.id, state: { in: ['WAITING', 'HELD'] } },
    });
    expect(openSteps).toBe(0);
    const queuedDeliveries = await prisma.automationDelivery.count({
      where: { automationId: flow.id, state: 'QUEUED' },
    });
    expect(queuedDeliveries).toBe(0);
    const gen = await prisma.automationActivationGeneration.findUniqueOrThrow({ where: { id: flow.generation.id } });
    expect(gen.canceled).toBe(true);
    expect(gen.cancelSweptAt).not.toBeNull();
  });

  // ── 3. Real worker races: claiming, rendering, at the final gate (both orders), step(), and sending ──

  describe('real overlapping races against workers (deterministic lock barriers)', () => {
    const setupQueuedEmails = async (count = 1) => {
      const flow = await createAndActivate('Race flow');
      const entries: { email: string; subId: string }[] = [];
      switches.AUTOMATIONS_DISPATCH_ENABLED = false;
      for (let i = 0; i < count; i += 1) {
        const email = at(`race-reader-${i}`);
        await subscribe(email);
        await admission.runPass(fakeNow);
        await execution.runPass(fakeNow);
        const sub = await prisma.subscriber.findFirstOrThrow({ where: { publicationId: pub, email } });
        entries.push({ email, subId: sub.id });
        if (i + 1 < count) advance(10); // deterministic next_attempt_at ordering
      }
      switches.AUTOMATIONS_DISPATCH_ENABLED = true;
      return { flow, entries };
    };

    const runLifecycleCmd = (id: string, revision: number, cmd: 'FINISH' | 'STOP' | 'DELETE') =>
      (cmd === 'DELETE' ? remove(id, `"${revision}"`) : turnOff(id, revision, cmd)).then((res) => res);

    it.each(['FINISH', 'STOP', 'DELETE'] as const)('%s while worker has claimed delivery and is blocked in pre-render check', async (cmd) => {
      const { flow, entries } = await setupQueuedEmails(1);
      const { email, subId } = entries[0];

      // Hold a real PostgreSQL lock on the subscriber row so sender.work() claims the delivery,
      // takes ShareLock on automation-registry, then blocks on lockReader() inside before-check.
      const lockHeld = deferred();
      const releaseLock = deferred();
      const locker = prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM subscribers WHERE id = ${subId}::uuid FOR NO KEY UPDATE`;
        lockHeld.resolve();
        await releaseLock.promise;
      });
      await lockHeld.promise;

      const workerPromise = sender.work(fakeNow);
      await waitForBlockedQuery('%FROM subscribers%');
      const dBefore = await prisma.automationDelivery.findFirstOrThrow({ where: { automationId: flow.id } });
      expect(dBefore.leaseToken).toBeTruthy();

      // Start lifecycle command concurrently; it must queue behind the worker's ShareLock on the registry.
      const cmdPromise = runLifecycleCmd(flow.id, flow.revision, cmd);
      await waitForAdvisoryWaiter('ExclusiveLock');

      releaseLock.resolve();
      const [cmdRes] = await Promise.all([cmdPromise, locker, workerPromise]);
      expect(cmdRes.status).toBe(200);

      if (cmd === 'FINISH') {
        expect(sentTo(email)).toHaveLength(1);
      } else {
        expect(sentTo(email)).toHaveLength(0);
        const d = await prisma.automationDelivery.findFirstOrThrow({ where: { automationId: flow.id } });
        expect(d.state).toBe('QUEUED');
        expect(d.claimedAt).toBeNull();
        expect(d.leaseToken).toBeNull();
        expect(d.attempts).toBe(0);
      }
    });

    it.each(['FINISH', 'STOP', 'DELETE'] as const)('%s while worker is rendering outside locks', async (cmd) => {
      const { flow, entries } = await setupQueuedEmails(1);
      const { email } = entries[0];

      let triggered = false;
      duringRender = async () => {
        if (triggered) return;
        triggered = true;
        expect((await runLifecycleCmd(flow.id, flow.revision, cmd)).status).toBe(200);
      };

      await sender.work(fakeNow);
      duringRender = null;

      if (cmd === 'FINISH') {
        expect(sentTo(email)).toHaveLength(1);
      } else {
        expect(sentTo(email)).toHaveLength(0);
        const d = await prisma.automationDelivery.findFirstOrThrow({ where: { automationId: flow.id } });
        expect(d.state).toBe('QUEUED');
        expect(d.claimedAt).toBeNull();
      }
    });

    it.each(['FINISH', 'STOP', 'DELETE'] as const)(
      '%s at the final gate (Order A: gate holds ShareLock first; command waits, and no delivery newly becomes SENDING after command answers)',
      async (cmd) => {
        const { flow, entries } = await setupQueuedEmails(2);
        const [first, second] = entries;

        // Right before render returns, lock subscriber #1 so gate acquires ShareLock then blocks on lockReader.
        const lockHeld = deferred();
        const releaseLock = deferred();
        const sendEntered = deferred();
        const releaseSend = deferred();
        let locker: Promise<void> | null = null;
        let hooked = false;
        duringRender = async () => {
          if (hooked) return;
          hooked = true;
          locker = prisma.$transaction(async (tx) => {
            await tx.$queryRaw`SELECT id FROM subscribers WHERE id = ${first.subId}::uuid FOR NO KEY UPDATE`;
            lockHeld.resolve();
            await releaseLock.promise;
          });
          await lockHeld.promise;
        };
        duringSend = async () => {
          sendEntered.resolve();
          await releaseSend.promise;
        };

        const workPromise = sender.work(fakeNow);
        await lockHeld.promise;
        await waitForBlockedQuery('%FROM subscribers%');

        // Start command concurrently: it MUST wait on the registry ExclusiveLock behind gate's ShareLock.
        let cmdFinished = false;
        const cmdPromise = runLifecycleCmd(flow.id, flow.revision, cmd).then((res) => {
          cmdFinished = true;
          return res;
        });
        await waitForAdvisoryWaiter('ExclusiveLock');
        expect(cmdFinished).toBe(false);

        // Release subscriber #1: gate commits SENDING for #1 first, then command commits and answers 200.
        releaseLock.resolve();
        const [cmdRes] = await Promise.all([cmdPromise, locker ?? Promise.resolve(), sendEntered.promise]);
        expect(cmdRes.status).toBe(200);

        // At the moment command answered: #1 was already SENDING (committed before command), #2 is still QUEUED.
        const d1Mid = await prisma.automationDelivery.findFirstOrThrow({
          where: { automationId: flow.id, subscriberId: first.subId },
        });
        const d2Mid = await prisma.automationDelivery.findFirstOrThrow({
          where: { automationId: flow.id, subscriberId: second.subId },
        });
        expect(d1Mid.state).toBe('SENDING');
        expect(d2Mid.state).toBe('QUEUED');
        expect(d2Mid.claimedAt).toBeNull();

        releaseSend.resolve();
        await workPromise;
        duringRender = null;
        duringSend = null;

        // #1 (already SENDING before command answered) settles ACCEPTED cleanly.
        expect(sentTo(first.email)).toHaveLength(1);
        const d1After = await prisma.automationDelivery.findFirstOrThrow({
          where: { automationId: flow.id, subscriberId: first.subId },
        });
        expect(d1After.state).toBe('ACCEPTED');

        // After command has answered, try sending #2: for STOP/DELETE no delivery may newly become SENDING.
        await sender.work(fakeNow);
        const d2After = await prisma.automationDelivery.findFirstOrThrow({
          where: { automationId: flow.id, subscriberId: second.subId },
        });
        if (cmd === 'FINISH') {
          expect(sentTo(second.email)).toHaveLength(1);
          expect(d2After.state).toBe('ACCEPTED');
        } else {
          expect(sentTo(second.email)).toHaveLength(0);
          expect(d2After.state).toBe('QUEUED');
          expect(d2After.claimedAt).toBeNull();
        }
      },
    );

    it.each(['FINISH', 'STOP', 'DELETE'] as const)(
      '%s at the final gate (Order B: command holds ExclusiveLock first; gate waits and never marks SENDING for STOP/DELETE)',
      async (cmd) => {
        const { flow, entries } = await setupQueuedEmails(1);
        const { email, subId } = entries[0];

        const renderEntered = deferred();
        const releaseRender = deferred();
        duringRender = async () => {
          renderEntered.resolve();
          await releaseRender.promise;
        };

        const workPromise = sender.work(fakeNow);
        await renderEntered.promise;

        // Pause the command's single runCommand transaction right before COMMIT (holding ExclusiveLock on registry).
        const pause = pauseNextTransactionBeforeCommit();
        let cmdRes!: Awaited<ReturnType<typeof runLifecycleCmd>>;
        try {
          const cmdPromise = runLifecycleCmd(flow.id, flow.revision, cmd);
          await pause.ready;

          // Let worker exit render and hit the final gate: it MUST block waiting for ShareLock on the registry!
          releaseRender.resolve();
          await waitForAdvisoryWaiter('ShareLock');

          // Commit the command -> command answers 200 -> gate unblocks and sees the committed fence.
          pause.release();
          [cmdRes] = await Promise.all([cmdPromise, workPromise]);
        } finally {
          pause.restore();
          duringRender = null;
        }
        expect(cmdRes.status).toBe(200);

        const d = await prisma.automationDelivery.findFirstOrThrow({
          where: { automationId: flow.id, subscriberId: subId },
        });
        if (cmd === 'FINISH') {
          expect(sentTo(email)).toHaveLength(1);
          expect(d.state).toBe('ACCEPTED');
        } else {
          expect(sentTo(email)).toHaveLength(0);
          expect(d.state).toBe('QUEUED');
          expect(d.claimedAt).toBeNull();
          expect(d.leaseToken).toBeNull();
          expect(d.attempts).toBe(0);
        }
      },
    );

    it('STOP waits for an in-flight ADD_TAG step transaction (shared registry lock before reader lock) and stops before the next step', async () => {
      const tag = await prisma.tag.create({ data: { publicationId: pub, name: 'Race VIP' } });
      const flow = await createAndActivate('Tag step race', {
        editSteps: (steps) => {
          const e1 = steps.find((s) => s.id === 'email_1')!;
          return [
            { id: 'tag_1', type: 'ADD_TAG', tagId: tag.id, next: 'email_1' },
            { ...e1, next: null } as WorkflowStep,
          ];
        },
      });
      const email = at('tag-race-sub');
      await subscribe(email);
      await admission.runPass(fakeNow);
      const sub = await prisma.subscriber.findFirstOrThrow({ where: { publicationId: pub, email } });

      // Hold subscriber lock so execution.step() acquires ShareLock on registry first, then blocks on lockReader.
      const lockHeld = deferred();
      const releaseLock = deferred();
      const locker = prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM subscribers WHERE id = ${sub.id}::uuid FOR NO KEY UPDATE`;
        lockHeld.resolve();
        await releaseLock.promise;
      });
      await lockHeld.promise;

      const execPromise = execution.runPass(fakeNow);
      await waitForBlockedQuery('%FROM subscribers%');

      let stopAnswered = false;
      const stopPromise = turnOff(flow.id, flow.revision, 'STOP').then((res) => {
        stopAnswered = true;
        return res;
      });
      await waitForAdvisoryWaiter('ExclusiveLock');
      expect(stopAnswered).toBe(false);

      // Release subscriber: ADD_TAG commits BEFORE STOP answers; subsequent email_1 step does NOT queue/send.
      releaseLock.resolve();
      const [stopRes] = await Promise.all([stopPromise, locker, execPromise]);
      expect(stopRes.status).toBe(200);

      expect(await prisma.subscriberTag.count({ where: { publicationId: pub, subscriberId: sub.id, tagId: tag.id } })).toBe(1);
      expect(await prisma.automationDelivery.count({ where: { automationId: flow.id } })).toBe(0);
      expect(sentTo(email)).toHaveLength(0);
    });

    it.each(['FINISH', 'STOP', 'DELETE'] as const)('%s while email is already handed over (SENDING) records ACCEPTED normally', async (cmd) => {
      const { flow, entries } = await setupQueuedEmails(1);
      const { email } = entries[0];

      let hooked = false;
      duringSend = async () => {
        if (hooked) return;
        hooked = true;
        expect((await runLifecycleCmd(flow.id, flow.revision, cmd)).status).toBe(200);
        // Even if the 30s window expires and finalizer sweeps while the mail transport is still in-flight:
        if (cmd !== 'FINISH') {
          await lifecycle.runFinalizationPass(new Date(fakeNow.getTime() + 31 * SECOND));
        }
      };

      await sender.work(fakeNow);
      duringSend = null;

      // Already handed over email is recorded ACCEPTED with messageId & step COMPLETED!
      expect(sentTo(email)).toHaveLength(1);
      const delivery = await prisma.automationDelivery.findFirstOrThrow({ where: { automationId: flow.id } });
      expect(delivery.state).toBe('ACCEPTED');
      expect(delivery.messageId).toBeTruthy();
      expect(delivery.acceptedAt).not.toBeNull();
      const step = await prisma.automationStepExecution.findUniqueOrThrow({ where: { id: delivery.executionId } });
      expect(step.state).toBe('COMPLETED');

      const enrollment = await prisma.automationEnrollment.findFirstOrThrow({ where: { automationId: flow.id } });
      if (cmd === 'FINISH') {
        expect(enrollment.status).toBe('RUNNING');
        expect(enrollment.currentStepId).toBe('wait_1');
      } else {
        expect(enrollment.status).toBe('REMOVED');
        // Advance past wait_1: email 2 is NEVER sent!
        advance(5 * DAY);
        await drainWorkers(fakeNow);
        expect(sentTo(email)).toHaveLength(1);
      }
    });

    it.each(['takeBack', 'retry', 'hold'] as const)(
      'finalizer cancels stray QUEUED delivery put back via %s after STOP removed its enrollment, and only then sets cancelSweptAt',
      async (putBackPath) => {
        const { flow, entries } = await setupQueuedEmails(1);
        const { email } = entries[0];

        if (putBackPath === 'takeBack') {
          // Intercept the gate transaction (2nd $transaction in sender.work) AFTER it commits SENDING,
          // so STOP + finalization run while state='SENDING', then fakeNow advances past HANDOVER_MS (30s)
          // so sender.work() invokes takeBack() and puts the delivery back to QUEUED.
          let txCount = 0;
          const gateCommitted = deferred();
          const releaseAfterGate = deferred();
          const spy = vi.spyOn(prisma, '$transaction').mockImplementation(((
            fn: (tx: Prisma.TransactionClient) => Promise<unknown>,
            opts?: unknown,
          ) => {
            txCount += 1;
            const n = txCount;
            return originalTransaction(fn, opts as never).then(async (res) => {
              if (n === 2) {
                gateCommitted.resolve();
                await releaseAfterGate.promise;
              }
              return res;
            });
          }) as typeof prisma.$transaction);

          try {
            // Call sender.work() without explicit date so it uses the live injected clock () => fakeNow.
            const workPromise = sender.work();
            await gateCommitted.promise;
            spy.mockRestore();

            await turnOff(flow.id, flow.revision, 'STOP').expect(200);
            advance(31 * SECOND);
            const midSweep = await lifecycle.runFinalizationPass(fakeNow);
            expect(midSweep.sweptRuns).toBe(1);
            const genMid = await prisma.automationActivationGeneration.findUniqueOrThrow({ where: { id: flow.generation.id } });
            expect(genMid.cancelSweptAt).toBeNull(); // still SENDING!

            releaseAfterGate.resolve();
            await workPromise;
          } finally {
            spy.mockRestore();
          }
        } else {
          duringSend = async () => {
            await turnOff(flow.id, flow.revision, 'STOP').expect(200);
            advance(31 * SECOND);
            const midSweep = await lifecycle.runFinalizationPass(fakeNow);
            expect(midSweep.sweptRuns).toBe(1);
            const genMid = await prisma.automationActivationGeneration.findUniqueOrThrow({ where: { id: flow.generation.id } });
            expect(genMid.cancelSweptAt).toBeNull(); // still SENDING!
            if (putBackPath === 'retry') {
              throw new MailConnectionError('refused', { permanent: false, cause: { cause: { code: 'ECONNREFUSED' } } });
            }
            throw new MailProviderError({ provider: 'ses', status: 403, providerCode: 'SendingPausedException' });
          };
          await sender.work();
          duringSend = null;
        }

        // Delivery was put back to QUEUED on an already-REMOVED enrollment; generation is NOT swept yet.
        expect(sentTo(email)).toHaveLength(0);
        const dBefore = await prisma.automationDelivery.findFirstOrThrow({ where: { automationId: flow.id } });
        expect(dBefore.state).toBe('QUEUED');
        const eBefore = await prisma.automationEnrollment.findFirstOrThrow({ where: { automationId: flow.id } });
        expect(eBefore.status).toBe('REMOVED');
        const genBefore = await prisma.automationActivationGeneration.findUniqueOrThrow({ where: { id: flow.generation.id } });
        expect(genBefore.cancelSweptAt).toBeNull();

        // Finalization pass sweeps the stray QUEUED delivery and marks cancelSweptAt!
        const finalSweep = await lifecycle.runFinalizationPass(fakeNow);
        expect(finalSweep.canceledDeliveries).toBe(1);
        const dAfter = await prisma.automationDelivery.findFirstOrThrow({ where: { automationId: flow.id } });
        expect(dAfter.state).toBe('CANCELED');
        const genAfter = await prisma.automationActivationGeneration.findUniqueOrThrow({ where: { id: flow.generation.id } });
        expect(genAfter.cancelSweptAt).not.toBeNull();
      },
    );
  });

  // ── 4. STOP then quick reactivation & FINISH then reactivation with draining runs ──

  it('STOP then quick reactivation finalizes old work so it never resumes, while new events enter cleanly', async () => {
    const flow = await createAndActivate('Stop reactivate', { reEntry: 'EVERY_TIME' });
    const oldEmail = at('old-stopped');
    const newEmail = at('new-after-stop');

    await subscribe(oldEmail);
    await drainWorkers(fakeNow);
    expect(sentTo(oldEmail)).toHaveLength(1); // now waiting at wait_1 in gen 1

    const stopRes = (await turnOff(flow.id, flow.revision, 'STOP').expect(200)).body;

    // Reactivate just 5 seconds later (INSIDE the 30s undo window!)
    advance(5 * SECOND);
    const pre = (await call('EDITOR', 'post', `/${flow.id}/preflight`, { expectedRevision: stopRes.revision, intent: 'ACTIVATE' }).expect(200)).body;
    const reactivated = (
      await call('EDITOR', 'post', `/${flow.id}/activate`, {
        expectedRevision: stopRes.revision,
        confirmationId: pre.confirmationId,
        audience: 'FUTURE',
      }).expect(200)
    ).body;
    expect(reactivated.state).toBe('ON');
    expect(reactivated.generation.number).toBe(2);

    // Gen 1 was immediately finalized (`canceled = true`), and the STOP undo token was invalidated!
    const gen1 = await prisma.automationActivationGeneration.findUniqueOrThrow({ where: { id: flow.generation.id } });
    expect(gen1.canceled).toBe(true);
    expect(gen1.pendingCancelUntil).toBeNull();

    // Old STOP undo token can no longer be used
    const undoRes = await undo(flow.id, reactivated.revision, stopRes.undo.token);
    expect(undoRes.status).toBe(409);
    expect(undoRes.body.code).toBe('undo_conflict');

    // A new signup enters Gen 2
    await subscribe(newEmail);
    // Even BEFORE the background sweep runs, an EVERY_TIME signal for oldEmail enters Gen 2 cleanly!
    const oldSub = await prisma.subscriber.findFirstOrThrow({ where: { publicationId: pub, email: oldEmail } });
    await prisma.automationSignal.create({
      data: {
        publicationId: pub,
        automationId: flow.id,
        versionId: reactivated.liveVersion.id,
        generationId: reactivated.generation.id,
        generation: reactivated.generation.number,
        sourceKind: 'SIGNUP',
        eventKey: `reentry:${randomUUID()}`,
        subscriberId: oldSub.id,
        consentEpoch: 0,
        occurredAt: new Date(fakeNow.getTime() + SECOND),
        availableAt: fakeNow,
      },
    });

    await drainWorkers(fakeNow);
    expect(sentTo(newEmail)).toHaveLength(1);
    expect(sentTo(oldEmail)).toHaveLength(2); // 1 from gen 1 + 1 fresh entry in gen 2 (NOT email 2 from gen 1!)

    // Advance 2 days: old gen 1 run was REMOVED and never sends email 2 from gen 1
    const oldGen1Run = await prisma.automationEnrollment.findFirstOrThrow({
      where: { automationId: flow.id, generationId: flow.generation.id, subscriberId: oldSub.id },
    });
    expect(oldGen1Run.status).toBe('REMOVED');
    expect(oldGen1Run.reason).toBe('generation_canceled');
  });

  it('uses the generation cancellation time as endedAt in every worker cleanup path so quick reactivation never loses a new event', async () => {
    // Path 1: AutomationExecutionService cleans up a canceled waiting run AFTER a new event occurred
    const execFlow = await createAndActivate('EndedAt exec cleanup', { reEntry: 'EVERY_TIME' });
    const execEmail = at('ended-exec');
    await subscribe(execEmail);
    await drainWorkers(fakeNow); // waiting at wait_1 (nextRunAt = T0 + 2d)
    const execSub = await prisma.subscriber.findFirstOrThrow({ where: { publicationId: pub, email: execEmail } });

    const stopAt = new Date(fakeNow);
    const stopExec = (await turnOff(execFlow.id, execFlow.revision, 'STOP').expect(200)).body;

    // Reactivate at T0 + 5s (finalizes Gen 1 with canceledAt = stopAt or reactivate time <= T2)
    advance(5 * SECOND);
    const reactivateAt = new Date(fakeNow);
    const preExec = (await call('EDITOR', 'post', `/${execFlow.id}/preflight`, { expectedRevision: stopExec.revision, intent: 'ACTIVATE' }).expect(200)).body;
    const onExec = (
      await call('EDITOR', 'post', `/${execFlow.id}/activate`, {
        expectedRevision: stopExec.revision,
        confirmationId: preExec.confirmationId,
        audience: 'FUTURE',
      }).expect(200)
    ).body;
    const gen1Exec = await prisma.automationActivationGeneration.findUniqueOrThrow({ where: { id: execFlow.generation.id } });
    const expectedCancelAt = gen1Exec.canceledAt!;
    // Finding 3: canceledAt is written once at STOP and kept through reactivation/cleanup.
    expect(expectedCancelAt.toISOString()).toBe(stopAt.toISOString());

    // New event arrives at T2 + 1s (BEFORE worker cleans up Gen 1 at T2 + 2d!)
    const eventAt = new Date(reactivateAt.getTime() + SECOND);
    const sig = await prisma.automationSignal.create({
      data: {
        publicationId: pub,
        automationId: execFlow.id,
        versionId: onExec.liveVersion.id,
        generationId: onExec.generation.id,
        generation: onExec.generation.number,
        sourceKind: 'SIGNUP',
        eventKey: `after-stop-exec:${randomUUID()}`,
        subscriberId: execSub.id,
        consentEpoch: 0,
        occurredAt: eventAt,
        availableAt: eventAt,
      },
    });

    // Advance 2 days so execution worker claims & removes the old Gen 1 run at T2 + 2d (BEFORE admission runs)
    advance(2 * DAY);
    await execution.runPass(fakeNow);
    const gen1Run = await prisma.automationEnrollment.findFirstOrThrow({
      where: { automationId: execFlow.id, generationId: execFlow.generation.id, subscriberId: execSub.id },
    });
    expect(gen1Run.status).toBe('REMOVED');
    expect(gen1Run.endedAt?.toISOString()).toBe(expectedCancelAt.toISOString());

    // Admission runs AFTER worker cleanup: eventAt (> expectedCancelAt) MUST be admitted, NOT skipped as overlapping!
    await admission.runPass(fakeNow);
    const admittedSig = await prisma.automationSignal.findUniqueOrThrow({ where: { id: sig.id } });
    expect(admittedSig.status).toBe('ADMITTED');

    // Path 2: AutomationSendingService cleans up a canceled queued delivery later -> endedAt still equals canceledAt
    const sendFlow = await createAndActivate('EndedAt send cleanup', { reEntry: 'EVERY_TIME' });
    const sendEmail = at('ended-send');
    switches.AUTOMATIONS_DISPATCH_ENABLED = false;
    await subscribe(sendEmail);
    await admission.runPass(fakeNow);
    await execution.runPass(fakeNow);
    switches.AUTOMATIONS_DISPATCH_ENABLED = true;

    const stopSend = (await turnOff(sendFlow.id, sendFlow.revision, 'STOP').expect(200)).body;
    advance(5 * SECOND);
    const preSend = (await call('EDITOR', 'post', `/${sendFlow.id}/preflight`, { expectedRevision: stopSend.revision, intent: 'ACTIVATE' }).expect(200)).body;
    await call('EDITOR', 'post', `/${sendFlow.id}/activate`, {
      expectedRevision: stopSend.revision,
      confirmationId: preSend.confirmationId,
      audience: 'FUTURE',
    }).expect(200);
    const gen1Send = await prisma.automationActivationGeneration.findUniqueOrThrow({ where: { id: sendFlow.generation.id } });

    // Clean up via sending worker 10 minutes later (drain all queued deliveries so sendFlow is processed)
    advance(10 * MINUTE);
    while (await sender.work(fakeNow)) {
      /* drain */
    }
    const sendRun = await prisma.automationEnrollment.findFirstOrThrow({
      where: { automationId: sendFlow.id, generationId: sendFlow.generation.id },
    });
    expect(sendRun.status).toBe('REMOVED');
    expect(sendRun.endedAt?.toISOString()).toBe(gen1Send.canceledAt!.toISOString());
  });

  it('writes canceledAt once at STOP/DELETE (including FINISH-closed generations), clears it on undo, and keeps it across final cleanup', async () => {
    // 1. FINISH at T1 -> STOP at T2 -> UNDO clears canceledAt -> STOP at T3 -> sweep at T4 keeps exact T3!
    const flow = await createAndActivate('Exact cancel time');
    await subscribe(at('exact-cancel-r1'));
    await drainWorkers(fakeNow);

    advance(HOUR);
    const finishAt = new Date(fakeNow);
    const fin = (await turnOff(flow.id, flow.revision, 'FINISH').expect(200)).body;
    const afterFinish = await prisma.automationActivationGeneration.findUniqueOrThrow({ where: { id: flow.generation.id } });
    expect(afterFinish.closedAt?.toISOString()).toBe(finishAt.toISOString());
    expect(afterFinish.canceledAt).toBeNull();

    advance(10 * MINUTE);
    const stop1At = new Date(fakeNow);
    const stop1 = (await turnOff(flow.id, fin.revision, 'STOP').expect(200)).body;
    const afterStop1 = await prisma.automationActivationGeneration.findUniqueOrThrow({ where: { id: flow.generation.id } });
    expect(afterStop1.closedAt?.toISOString()).toBe(finishAt.toISOString());
    expect(afterStop1.canceledAt?.toISOString()).toBe(stop1At.toISOString());

    advance(5 * SECOND);
    const undone = (await undo(flow.id, stop1.revision, stop1.undo.token).expect(200)).body;
    const afterUndo = await prisma.automationActivationGeneration.findUniqueOrThrow({ where: { id: flow.generation.id } });
    expect(afterUndo.canceledAt).toBeNull();

    advance(10 * SECOND);
    const stop2At = new Date(fakeNow);
    await turnOff(flow.id, undone.revision, 'STOP').expect(200);
    const afterStop2 = await prisma.automationActivationGeneration.findUniqueOrThrow({ where: { id: flow.generation.id } });
    expect(afterStop2.canceledAt?.toISOString()).toBe(stop2At.toISOString());

    // Finalize & sweep 5 minutes later -> canceledAt and enrollment.endedAt equal exact STOP command time (stop2At)!
    advance(5 * MINUTE);
    await lifecycle.runFinalizationPass(fakeNow);
    const genFinal = await prisma.automationActivationGeneration.findUniqueOrThrow({ where: { id: flow.generation.id } });
    const runFinal = await prisma.automationEnrollment.findFirstOrThrow({ where: { automationId: flow.id } });
    expect(genFinal.canceledAt?.toISOString()).toBe(stop2At.toISOString());
    expect(runFinal.status).toBe('REMOVED');
    expect(runFinal.endedAt?.toISOString()).toBe(stop2At.toISOString());

    // 2. DELETE after FINISH also records exact DELETE time (not FINISH closedAt, not sweep time)
    const delFlow = await createAndActivate('Exact delete time');
    await subscribe(at('exact-del-r1'));
    await drainWorkers(fakeNow);
    advance(HOUR);
    const delFin = (await turnOff(delFlow.id, delFlow.revision, 'FINISH').expect(200)).body;
    advance(10 * MINUTE);
    const deleteAt = new Date(fakeNow);
    await remove(delFlow.id, `"${delFin.revision}"`).expect(200);
    const genAtDel = await prisma.automationActivationGeneration.findUniqueOrThrow({ where: { id: delFlow.generation.id } });
    expect(genAtDel.canceledAt?.toISOString()).toBe(deleteAt.toISOString());

    advance(5 * MINUTE);
    await lifecycle.runFinalizationPass(fakeNow);
    const delRun = await prisma.automationEnrollment.findFirstOrThrow({ where: { automationId: delFlow.id } });
    expect(delRun.status).toBe('REMOVED');
    expect(delRun.endedAt?.toISOString()).toBe(deleteAt.toISOString());
  });

  it.each(['settle-first', 'admit-first'] as const)(
    'late provider ACCEPTED answer after STOP + quick reactivation keeps delivery result, ends old run at STOP time without advancing cursor, and admits new event (%s)',
    async (order) => {
      // Test both a multi-step flow (cursor must NOT move to wait_1) and a single-step flow (must NOT end COMPLETED at T4).
      for (const multiStep of [true, false]) {
        const flow = await createAndActivate(`Late settle ${order} ${multiStep ? 'multi' : 'single'}`, {
          reEntry: 'EVERY_TIME',
          editSteps: multiStep
            ? undefined
            : (steps) => {
                const e1 = steps.find((s) => s.id === 'email_1')!;
                return [{ ...e1, next: null } as WorkflowStep];
              },
        });
        const email = at(`late-settle-${order}-${multiStep ? 'm' : 's'}`);
        switches.AUTOMATIONS_DISPATCH_ENABLED = false;
        await subscribe(email);
        await admission.runPass(fakeNow);
        await execution.runPass(fakeNow);
        switches.AUTOMATIONS_DISPATCH_ENABLED = true;
        const sub = await prisma.subscriber.findFirstOrThrow({ where: { publicationId: pub, email } });

        let stopAt!: Date;
        let sigId = '';
        duringSend = async () => {
          advance(SECOND);
          stopAt = new Date(fakeNow);
          const stopRes = (await turnOff(flow.id, flow.revision, 'STOP').expect(200)).body;

          advance(5 * SECOND);
          const pre = (await call('EDITOR', 'post', `/${flow.id}/preflight`, { expectedRevision: stopRes.revision, intent: 'ACTIVATE' }).expect(200)).body;
          const on2 = (
            await call('EDITOR', 'post', `/${flow.id}/activate`, {
              expectedRevision: stopRes.revision,
              confirmationId: pre.confirmationId,
              audience: 'FUTURE',
            }).expect(200)
          ).body;

          const eventAt = new Date(fakeNow.getTime() + SECOND);
          const sig = await prisma.automationSignal.create({
            data: {
              publicationId: pub,
              automationId: flow.id,
              versionId: on2.liveVersion.id,
              generationId: on2.generation.id,
              generation: on2.generation.number,
              sourceKind: 'SIGNUP',
              eventKey: `late-settle:${randomUUID()}`,
              subscriberId: sub.id,
              consentEpoch: 0,
              occurredAt: eventAt,
              availableAt: eventAt,
            },
          });
          sigId = sig.id;

          if (order === 'admit-first') {
            advance(2 * SECOND);
            await admission.runPass(fakeNow);
          }
          // Provider answers ACCEPTED at T4 (well after eventAt!)
          advance(10 * SECOND);
        };

        await sender.work();
        duringSend = null;

        // True delivery result is kept (ACCEPTED with messageId, step COMPLETED),
        // while old Gen 1 run ended as REMOVED at exact stopAt with currentStepId = null!
        const gen1Run = await prisma.automationEnrollment.findFirstOrThrow({
          where: { automationId: flow.id, generationId: flow.generation.id, subscriberId: sub.id },
        });
        expect(gen1Run.status).toBe('REMOVED');
        expect(gen1Run.reason).toBe('generation_canceled');
        expect(gen1Run.currentStepId).toBeNull();
        expect(gen1Run.endedAt?.toISOString()).toBe(stopAt.toISOString());

        const gen1Delivery = await prisma.automationDelivery.findFirstOrThrow({
          where: { automationId: flow.id, enrollmentId: gen1Run.id },
        });
        expect(gen1Delivery.state).toBe('ACCEPTED');
        expect(gen1Delivery.messageId).toBeTruthy();
        const gen1Step = await prisma.automationStepExecution.findUniqueOrThrow({ where: { id: gen1Delivery.executionId } });
        expect(gen1Step.state).toBe('COMPLETED');

        if (order === 'settle-first') {
          await admission.runPass(fakeNow);
        }
        const checkedSig = await prisma.automationSignal.findUniqueOrThrow({ where: { id: sigId } });
        expect(checkedSig.status).toBe('ADMITTED');

        await prisma.automation.deleteMany({ where: { publicationId: pub } });
        await prisma.subscriber.deleteMany({ where: { publicationId: pub } });
        mailbox.clear();
      }
    },
  );

  it.each(['closeProven-first', 'admit-first'] as const)(
    '4c closeProven() after STOP + quick reactivation proves delivery ACCEPTED, ends old run at STOP time, and admits new event (%s)',
    async (order) => {
      const flow = await createAndActivate(`CloseProven ${order}`, { reEntry: 'EVERY_TIME' });
      const email = at(`close-proven-${order.toLowerCase()}`);
      switches.AUTOMATIONS_DISPATCH_ENABLED = false;
      await subscribe(email);
      await admission.runPass(fakeNow);
      await execution.runPass(fakeNow);
      const sub = await prisma.subscriber.findFirstOrThrow({ where: { publicationId: pub, email } });
      const delivery = await prisma.automationDelivery.findFirstOrThrow({ where: { automationId: flow.id } });

      // Record an early provider Send/Delivery event while delivery is still QUEUED (stored in automation_unmatched_events).
      const provedMsgId = `ses-proved-${randomUUID()}`;
      const sentAt = new Date(fakeNow);
      const sesEvent: SesEvent = {
        eventType: 'Delivery',
        mail: { messageId: provedMsgId, timestamp: sentAt.toISOString(), tags: { automation_delivery: [delivery.id] } },
        delivery: { timestamp: sentAt.toISOString() },
      };
      await events.record(sesEvent, sentAt);
      expect(await prisma.automationUnmatchedEvent.count({ where: { deliveryId: delivery.id } })).toBe(1);

      // STOP at T1, reactivate at T2, new event arrives at T3 = T2 + 1s.
      advance(SECOND);
      const stopAt = new Date(fakeNow);
      const stopRes = (await turnOff(flow.id, flow.revision, 'STOP').expect(200)).body;

      advance(5 * SECOND);
      const pre = (await call('EDITOR', 'post', `/${flow.id}/preflight`, { expectedRevision: stopRes.revision, intent: 'ACTIVATE' }).expect(200)).body;
      const on2 = (
        await call('EDITOR', 'post', `/${flow.id}/activate`, {
          expectedRevision: stopRes.revision,
          confirmationId: pre.confirmationId,
          audience: 'FUTURE',
        }).expect(200)
      ).body;

      const eventAt = new Date(fakeNow.getTime() + SECOND);
      const sig = await prisma.automationSignal.create({
        data: {
          publicationId: pub,
          automationId: flow.id,
          versionId: on2.liveVersion.id,
          generationId: on2.generation.id,
          generation: on2.generation.number,
          sourceKind: 'SIGNUP',
          eventKey: `close-proven:${randomUUID()}`,
          subscriberId: sub.id,
          consentEpoch: 0,
          occurredAt: eventAt,
          availableAt: eventAt,
        },
      });

      if (order === 'admit-first') {
        advance(2 * SECOND);
        await admission.runPass(fakeNow);
      }

      // Advance past keepUp's 1-minute throttle (distinct timestamp per test order) so keepUp() runs closeProven() even with dispatch off!
      advance(order === 'admit-first' ? 5 * MINUTE : 2 * MINUTE);
      await sender.work(fakeNow);

      if (order === 'closeProven-first') {
        await admission.runPass(fakeNow);
      }

      // True delivery result proved ACCEPTED with messageId & deliveredAt; old run REMOVED at exact stopAt; new event ADMITTED!
      const provedDelivery = await prisma.automationDelivery.findUniqueOrThrow({ where: { id: delivery.id } });
      expect(provedDelivery.state).toBe('ACCEPTED');
      expect(provedDelivery.messageId).toBe(provedMsgId);
      expect(provedDelivery.deliveredAt).not.toBeNull();

      const gen1Run = await prisma.automationEnrollment.findFirstOrThrow({
        where: { automationId: flow.id, generationId: flow.generation.id, subscriberId: sub.id },
      });
      expect(gen1Run.status).toBe('REMOVED');
      expect(gen1Run.currentStepId).toBeNull();
      expect(gen1Run.endedAt?.toISOString()).toBe(stopAt.toISOString());

      const checkedSig = await prisma.automationSignal.findUniqueOrThrow({ where: { id: sig.id } });
      expect(checkedSig.status).toBe('ADMITTED');
    },
  );

  it('paused run keeps stored opens/clicks across STOP + UNDO, and only final cancellation removes observations', async () => {
    const flow = await createAndActivate('Paused observations', {
      editSteps: (steps) => {
        const [e1, e2, e3] = steps.filter((s) => s.type === 'EMAIL');
        return [
          { ...e1, next: 'wait_1' },
          { id: 'wait_1', type: 'WAIT', amount: 1, unit: 'DAY', next: 'check_1' },
          { id: 'check_1', type: 'CHECK', rule: { type: 'OPENED', emailStepId: e1.id }, yes: e2.id, no: e3.id },
          { ...e2, next: null },
          { ...e3, next: null },
        ] as WorkflowStep[];
      },
    });
    const email = at('obs-reader');
    await subscribe(email);
    await drainWorkers(fakeNow);
    expect(sentTo(email)).toHaveLength(1);

    const d1 = await prisma.automationDelivery.findFirstOrThrow({ where: { automationId: flow.id, stepId: 'email_1' } });
    expect(d1.messageId).toBeTruthy();

    // Reader opens email_1 -> stored in automation_observations for undecided check_1!
    const openAt = new Date(fakeNow.getTime() + MINUTE);
    await events.record(
      {
        eventType: 'Open',
        mail: { messageId: d1.messageId!, timestamp: fakeNow.toISOString(), tags: { automation_delivery: [d1.id] } },
        open: { timestamp: openAt.toISOString(), isBotEvent: 'Unlikely' },
      },
      openAt,
    );
    expect(await prisma.automationObservation.count({ where: { deliveryId: d1.id } })).toBe(1);

    // STOP (paused for undo): observations MUST be kept!
    const stopRes = (await turnOff(flow.id, flow.revision, 'STOP').expect(200)).body;
    expect(await prisma.automationObservation.count({ where: { deliveryId: d1.id } })).toBe(1);

    // UNDO restores the run with its observation intact -> after 1 day check_1 takes the YES branch (email_2)!
    advance(5 * SECOND);
    const undone = (await undo(flow.id, stopRes.revision, stopRes.undo.token).expect(200)).body;
    expect(await prisma.automationObservation.count({ where: { deliveryId: d1.id } })).toBe(1);

    advance(DAY);
    await drainWorkers(fakeNow);
    const checkStep = await prisma.automationStepExecution.findFirstOrThrow({
      where: { automationId: flow.id, stepId: 'check_1' },
    });
    expect(checkStep.decision).toBe('yes');
    expect(sentTo(email)).toHaveLength(2);
    expect(undone.state).toBe('ON');

    // Now test final cancellation: observations ARE deleted once STOP is finalized & swept, while openedAt history stays.
    const flow2 = await createAndActivate('Final cancel drops observations', {
      editSteps: (steps) => {
        const [e1, e2, e3] = steps.filter((s) => s.type === 'EMAIL');
        return [
          { ...e1, next: 'wait_1' },
          { id: 'wait_1', type: 'WAIT', amount: 1, unit: 'DAY', next: 'check_1' },
          { id: 'check_1', type: 'CHECK', rule: { type: 'OPENED', emailStepId: e1.id }, yes: e2.id, no: e3.id },
          { ...e2, next: null },
          { ...e3, next: null },
        ] as WorkflowStep[];
      },
    });
    const email2 = at('obs-final-cancel');
    await subscribe(email2);
    await drainWorkers(fakeNow);
    const d2 = await prisma.automationDelivery.findFirstOrThrow({ where: { automationId: flow2.id, stepId: 'email_1' } });
    const openAt2 = new Date(fakeNow.getTime() + MINUTE);
    await events.record(
      {
        eventType: 'Open',
        mail: { messageId: d2.messageId!, timestamp: fakeNow.toISOString(), tags: { automation_delivery: [d2.id] } },
        open: { timestamp: openAt2.toISOString(), isBotEvent: 'Unlikely' },
      },
      openAt2,
    );
    expect(await prisma.automationObservation.count({ where: { deliveryId: d2.id } })).toBe(1);

    await turnOff(flow2.id, flow2.revision, 'STOP').expect(200);
    // Still kept during the 30s undo window
    expect(await prisma.automationObservation.count({ where: { deliveryId: d2.id } })).toBe(1);

    advance(31 * SECOND);
    await lifecycle.runFinalizationPass(fakeNow);
    // Removed on final cancellation while delivery.openedAt history stays!
    expect(await prisma.automationObservation.count({ where: { deliveryId: d2.id } })).toBe(0);
    const d2After = await prisma.automationDelivery.findUniqueOrThrow({ where: { id: d2.id } });
    expect(d2After.openedAt).not.toBeNull();
  });

  it('reactivating with INCLUDE_LAST_30_DAYS excludes readers who already entered in preflight preview and frozen batch', async () => {
    for (const reEntry of ['ONCE', 'EVERY_TIME'] as const) {
      const flow = await createAndActivate(`Backfill exclude ${reEntry}`, { reEntry });
      const alreadyEmail = at(`bf-already-${reEntry.toLowerCase()}`);
      const newEmail = at(`bf-new-${reEntry.toLowerCase()}`);

      await subscribe(alreadyEmail);
      await drainWorkers(fakeNow);
      expect(sentTo(alreadyEmail)).toHaveLength(1);

      const offRes = (await turnOff(flow.id, flow.revision, 'FINISH').expect(200)).body;

      // New reader subscribes while OFF (never entered this automation)
      advance(HOUR);
      await subscribe(newEmail);

      // Preflight preview counts ONLY the new reader (1), excluding the already-enrolled reader
      const pre = (await call('EDITOR', 'post', `/${flow.id}/preflight`, { expectedRevision: offRes.revision, intent: 'ACTIVATE' }).expect(200)).body;
      expect(pre.eligibleRecent).toBe(1);
      expect(pre.affectedReaders.last30Days).toBe(1);

      // Activate with INCLUDE_LAST_30_DAYS freezes ONLY the new reader in the batch
      const act = (
        await call('EDITOR', 'post', `/${flow.id}/activate`, {
          expectedRevision: offRes.revision,
          confirmationId: pre.confirmationId,
          audience: 'INCLUDE_LAST_30_DAYS',
        }).expect(202)
      ).body;
      expect(act.batchId).toBeTruthy();

      const batch = await prisma.automationBatch.findUniqueOrThrow({ where: { id: act.batchId } });
      expect(batch.totalCount).toBe(1);
      const members = await prisma.automationBatchMember.findMany({ where: { batchId: act.batchId } });
      const newSub = await prisma.subscriber.findFirstOrThrow({ where: { publicationId: pub, email: newEmail } });
      expect(members.map((m) => m.subscriberId)).toEqual([newSub.id]);

      await drainWorkers(fakeNow);
      expect(sentTo(newEmail)).toHaveLength(1);
      expect(sentTo(alreadyEmail)).toHaveLength(1); // never duplicated!

      // Clean up before next loop iteration
      await prisma.automation.deleteMany({ where: { publicationId: pub } });
      await prisma.subscriber.deleteMany({ where: { publicationId: pub } });
      mailbox.clear();
    }
  });

  it('FINISH then reactivation keeps draining readers inside without duplicating them under ONCE or EVERY_TIME', async () => {
    const flow = await createAndActivate('Finish reactivate', { reEntry: 'EVERY_TIME' });
    const r1Email = at('draining-r1');
    const r2Email = at('fresh-r2');

    await subscribe(r1Email);
    await drainWorkers(fakeNow);
    expect(sentTo(r1Email)).toHaveLength(1);

    const offRes = (await turnOff(flow.id, flow.revision, 'FINISH').expect(200)).body;
    expect(offRes.drainingCount).toBe(1);

    // Reactivate while r1 is still draining in Gen 1
    advance(5 * SECOND);
    const pre = (await call('EDITOR', 'post', `/${flow.id}/preflight`, { expectedRevision: offRes.revision, intent: 'ACTIVATE' }).expect(200)).body;
    const onAgain = (
      await call('EDITOR', 'post', `/${flow.id}/activate`, {
        expectedRevision: offRes.revision,
        confirmationId: pre.confirmationId,
        audience: 'FUTURE',
      }).expect(200)
    ).body;
    expect(onAgain.state).toBe('ON');
    expect(onAgain.draining).toBe(true);
    expect(onAgain.drainingCount).toBe(1);
    expect(onAgain.metrics.inside).toBe(1);

    // A duplicate event for r1 into Gen 2 is skipped with already_inside (no duplication across generations!)
    const r1Sub = await prisma.subscriber.findFirstOrThrow({ where: { publicationId: pub, email: r1Email } });
    const dupSig = await prisma.automationSignal.create({
      data: {
        publicationId: pub,
        automationId: flow.id,
        versionId: onAgain.liveVersion.id,
        generationId: onAgain.generation.id,
        generation: onAgain.generation.number,
        sourceKind: 'SIGNUP',
        eventKey: `overlap:${randomUUID()}`,
        subscriberId: r1Sub.id,
        consentEpoch: 0,
        occurredAt: fakeNow,
        availableAt: fakeNow,
      },
    });
    await subscribe(r2Email);
    await drainWorkers(fakeNow);

    const checkedDup = await prisma.automationSignal.findUniqueOrThrow({ where: { id: dupSig.id } });
    expect(checkedDup.status).toBe('SKIPPED');
    expect(checkedDup.skipReason).toBe('already_inside');
    expect(sentTo(r2Email)).toHaveLength(1);

    // GET A shows 2 inside (1 draining in Gen 1 + 1 active in Gen 2)
    const midView = (await call('EDITOR', 'get', `/${flow.id}`).expect(200)).body;
    expect(midView.metrics.inside).toBe(2);
    expect(midView.draining).toBe(true);
    expect(midView.drainingCount).toBe(1);

    // Also test STOP while ON with BOTH Gen 1 (draining) and Gen 2 (open): fences BOTH at once!
    const stopBoth = (await turnOff(flow.id, midView.revision, 'STOP').expect(200)).body;
    expect(stopBoth.insideCount).toBe(2);
    expect(stopBoth.metrics.inside).toBe(0);
    expect(stopBoth.draining).toBe(false);
    expect(stopBoth.drainingCount).toBe(0);

    advance(31 * SECOND);
    const swept = await lifecycle.runFinalizationPass(fakeNow);
    expect(swept.finalizedGenerations).toBe(2);
    expect(swept.sweptRuns).toBe(2);

    // Also verify ONCE across FINISH + reactivate skips previously enrolled readers with already_enrolled
    const onceFlow = await createAndActivate('Finish reactivate ONCE', { reEntry: 'ONCE' });
    const onceEmail = at('once-draining');
    await subscribe(onceEmail);
    await drainWorkers(fakeNow);
    const onceOff = (await turnOff(onceFlow.id, onceFlow.revision, 'FINISH').expect(200)).body;
    advance(5 * SECOND);
    const oncePre = (await call('EDITOR', 'post', `/${onceFlow.id}/preflight`, { expectedRevision: onceOff.revision, intent: 'ACTIVATE' }).expect(200)).body;
    const onceOn = (
      await call('EDITOR', 'post', `/${onceFlow.id}/activate`, {
        expectedRevision: onceOff.revision,
        confirmationId: oncePre.confirmationId,
        audience: 'FUTURE',
      }).expect(200)
    ).body;
    const onceSub = await prisma.subscriber.findFirstOrThrow({ where: { publicationId: pub, email: onceEmail } });
    const onceDup = await prisma.automationSignal.create({
      data: {
        publicationId: pub,
        automationId: onceFlow.id,
        versionId: onceOn.liveVersion.id,
        generationId: onceOn.generation.id,
        generation: onceOn.generation.number,
        sourceKind: 'SIGNUP',
        eventKey: `once-again:${randomUUID()}`,
        subscriberId: onceSub.id,
        consentEpoch: 0,
        occurredAt: fakeNow,
        availableAt: fakeNow,
      },
    });
    await admission.runPass(fakeNow);
    expect((await prisma.automationSignal.findUniqueOrThrow({ where: { id: onceDup.id } })).skipReason).toBe('already_enrolled');
  });

  // ── 5. Undo: inside, at, after window; another person; after edit; after unsubscribe; no replay; no resend ──

  it('undo works inside window, fails at exact boundary & after window, rejects another person, edits, and never undoes consent changes or replays off-interval events', async () => {
    const flow = await createAndActivate('Undo full');
    const activeEmail = at('undo-active');
    const unsubEmail = at('undo-unsub');
    const offIntervalEmail = at('undo-off-interval');
    const afterUndoEmail = at('undo-after');

    await subscribe(activeEmail);
    await subscribe(unsubEmail);
    await drainWorkers(fakeNow);
    expect(sentTo(activeEmail)).toHaveLength(1);
    expect(sentTo(unsubEmail)).toHaveLength(1);

    // STOP by EDITOR
    const stopRes = (await turnOff(flow.id, flow.revision, 'STOP', { user: 'EDITOR' }).expect(200)).body;
    const stopToken = stopRes.undo.token as string;

    // GET A & GET / show undo available to EDITOR, but NOT to ADMIN!
    const editorGet = (await call('EDITOR', 'get', `/${flow.id}`).expect(200)).body;
    expect(editorGet.undo).toEqual({ operation: 'TURN_OFF_STOP', expiresAt: stopRes.undo.expiresAt });
    expect(editorGet.allowedCommands).toContain('UNDO');

    const adminGet = (await call('ADMIN', 'get', `/${flow.id}`).expect(200)).body;
    expect(adminGet.undo).toBeNull();
    expect(adminGet.allowedCommands).not.toContain('UNDO');

    const editorList = (await call('EDITOR', 'get', '').expect(200)).body;
    expect(editorList.items[0].undo).toEqual({ operation: 'TURN_OFF_STOP', expiresAt: stopRes.undo.expiresAt });
    const adminList = (await call('ADMIN', 'get', '').expect(200)).body;
    expect(adminList.items[0].undo).toBeNull();

    // Another person (ADMIN) cannot use EDITOR's undo token
    const byOther = await undo(flow.id, stopRes.revision, stopToken, { user: 'ADMIN' });
    expect(byOther.status).toBe(403);
    expect(byOther.body.code).toBe('forbidden');

    // During the off interval: unsubEmail unsubscribes (and even resubscribes -> epoch incremented!),
    // and offIntervalEmail signs up on the website.
    advance(10 * SECOND);
    const unsubRow = await prisma.subscriber.findFirstOrThrow({ where: { publicationId: pub, email: unsubEmail } });
    await prisma.subscriber.update({ where: { id: unsubRow.id }, data: { status: 'UNSUBSCRIBED' } });
    await prisma.subscriber.update({ where: { id: unsubRow.id }, data: { status: 'ACTIVE' } }); // consent epoch now 1!
    await subscribe(offIntervalEmail);

    // Undo at T0 + 29.999s (inside the 30s window!)
    advance(19_999);
    const undoKey = randomUUID();
    const restored = (await undo(flow.id, stopRes.revision, stopToken, { user: 'EDITOR', key: undoKey }).expect(200)).body;
    expect(restored.state).toBe('ON');
    expect(restored.offReason).toBeNull();
    expect(restored.drainMode).toBeNull();
    expect(restored.undo).toBeNull();
    expect(restored.undoneOperation).toBe('TURN_OFF_STOP');
    expect(restored.generation.number).toBe(2); // fresh generation for future events
    expect(restored.restored).toEqual({
      automationRestored: false,
      state: 'ON',
      admissionReopened: true,
      activeRunsResumed: 1,
    });
    expect(restored.notRestored).toEqual({
      missedEventsReplayed: false,
      sentEmailsRecalled: false,
      consentChangedRuns: 1,
      endedDuringWindowRuns: 0,
      skippedSignalsOrBatchesReplayed: false,
    });
    expect(restored.summary).toContain('1 active reader resumed');
    expect(restored.summary).toContain('consent changed');
    expect(restored.summary).toContain('not replayed');

    // Idempotent replay of the exact same undo returns identical response
    const replayedUndo = (await undo(flow.id, stopRes.revision, stopToken, { user: 'EDITOR', key: undoKey }).expect(200)).body;
    expect(replayedUndo).toEqual(restored);

    // Reusing the same token with a NEW Idempotency-Key returns 409 undo_already_used
    const reused = await undo(flow.id, restored.revision, stopToken, { user: 'EDITOR' });
    expect(reused.status).toBe(409);
    expect(reused.body.code).toBe('undo_already_used');

    // After undo: offIntervalEmail is NEVER replayed, unsubEmail stays EXITED, activeEmail does NOT get email 1 resent,
    // afterUndoEmail enters Gen 2, and 2 days later activeEmail gets email 2!
    await subscribe(afterUndoEmail);
    await drainWorkers(fakeNow);
    expect(sentTo(offIntervalEmail)).toHaveLength(0);
    expect(sentTo(afterUndoEmail)).toHaveLength(1);
    expect(sentTo(activeEmail)).toHaveLength(1); // email 1 NOT resent!
    expect(sentTo(unsubEmail)).toHaveLength(1); // consent-changed reader NOT restored!

    const unsubEnrollment = await prisma.automationEnrollment.findFirstOrThrow({
      where: { automationId: flow.id, subscriberId: unsubRow.id },
    });
    expect(unsubEnrollment.status).toBe('EXITED');
    expect(unsubEnrollment.reason).toBe('consent_changed');

    advance(2 * DAY);
    await drainWorkers(fakeNow);
    expect(sentTo(activeEmail)).toHaveLength(2); // resumed cleanly to email 2!
    expect(sentTo(unsubEmail)).toHaveLength(1); // still exited!
  });

  it('undo fails at exact 30s boundary, after 30s, after an edit, and when legacy welcome conflicts', async () => {
    // 1. Exact boundary (T0 + 30.000s) -> 409 undo_expired
    const f1 = await createAndActivate('Boundary undo');
    const off1 = (await turnOff(f1.id, f1.revision, 'FINISH').expect(200)).body;
    advance(30 * SECOND); // exact expiresAt
    const atBoundary = await undo(f1.id, off1.revision, off1.undo.token);
    expect(atBoundary.status).toBe(409);
    expect(atBoundary.body.code).toBe('undo_expired');

    // 2. After 30s -> 409 undo_expired
    advance(5 * SECOND);
    const afterBoundary = await undo(f1.id, off1.revision, off1.undo.token);
    expect(afterBoundary.status).toBe(409);
    expect(afterBoundary.body.code).toBe('undo_expired');

    // 3. After another person's (or own) edit -> 409 undo_conflict (with current rev) / 409 version_conflict (with old rev)
    const f2 = await createAndActivate('Edit conflict undo');
    const off2 = (await turnOff(f2.id, f2.revision, 'STOP').expect(200)).body;
    const renamed = (
      await call('ADMIN', 'patch', `/${f2.id}`, { expectedRevision: off2.revision, name: 'Renamed by admin' }).expect(200)
    ).body;
    expect(renamed.undo).toBeNull();
    const withOldRev = await undo(f2.id, off2.revision, off2.undo.token);
    expect(withOldRev.status).toBe(409);
    expect(withOldRev.body.code).toBe('version_conflict');
    const withNewRev = await undo(f2.id, renamed.revision, off2.undo.token);
    expect(withNewRev.status).toBe(409);
    expect(withNewRev.body.code).toBe('undo_conflict');

    // 4. Legacy welcome turned back on after REPLACE signup automation was turned off -> 409 undo_conflict
    await enableLegacyWelcome(true);
    const f3Created = (await call('EDITOR', 'post', '', { name: 'Replace welcome', starterKey: 'welcome-new-readers' }).expect(201)).body;
    const f3Pre = (await call('EDITOR', 'post', `/${f3Created.id}/preflight`, { expectedRevision: f3Created.revision, intent: 'ACTIVATE' }).expect(200)).body;
    const f3On = (
      await call('EDITOR', 'post', `/${f3Created.id}/activate`, {
        expectedRevision: f3Created.revision,
        confirmationId: f3Pre.confirmationId,
        audience: 'FUTURE',
        welcomePolicy: 'REPLACE',
      }).expect(200)
    ).body;
    const f3Off = (await turnOff(f3On.id, f3On.revision, 'FINISH').expect(200)).body;
    await enableLegacyWelcome(true);
    const conflictWelcome = await undo(f3On.id, f3Off.revision, f3Off.undo.token);
    expect(conflictWelcome.status).toBe(409);
    expect(conflictWelcome.body.code).toBe('undo_conflict');

    // 5. Finding 2: legacy welcome was OFF at activation (no REPLACE policy), then turned ON after STOP -> 409 undo_conflict
    await enableLegacyWelcome(false);
    const f4 = await createAndActivate('No replace welcome');
    const f4Off = (await turnOff(f4.id, f4.revision, 'STOP').expect(200)).body;
    await enableLegacyWelcome(true);
    const conflictNoReplace = await undo(f4.id, f4Off.revision, f4Off.undo.token);
    expect(conflictNoReplace.status).toBe(409);
    expect(conflictNoReplace.body.code).toBe('undo_conflict');

    // 6. Finding 2: another SIGNUP automation turned ON after FINISH/STOP/DELETE -> 409 undo_conflict
    await enableLegacyWelcome(false);
    const f5 = await createAndActivate('First signup');
    const f5Off = (await turnOff(f5.id, f5.revision, 'STOP').expect(200)).body;
    await createAndActivate('Replacement signup');
    const conflictOtherSignup = await undo(f5.id, f5Off.revision, f5Off.undo.token);
    expect(conflictOtherSignup.status).toBe(409);
    expect(conflictOtherSignup.body.code).toBe('undo_conflict');

    // 7. Finding 2: if another SIGNUP automation was ALREADY active before turn-off (same id + liveVersionId), undo STILL succeeds
    const existingSignup = await createAndActivate('Pre-existing signup');
    const f6 = await createAndActivate('Second concurrent signup');
    const f6Off = (await turnOff(f6.id, f6.revision, 'FINISH').expect(200)).body;
    const okUndo = (await undo(f6.id, f6Off.revision, f6Off.undo.token).expect(200)).body;
    expect(okUndo.state).toBe('ON');
    expect(existingSignup.id).not.toBe(f6.id);

    // 8. Final review Finding 1: if that pre-existing SIGNUP automation was edited & republished (new liveVersionId) while f6 was off -> 409 undo_conflict
    const f6Off2 = (await turnOff(f6.id, okUndo.revision, 'FINISH').expect(200)).body;
    const existingOff = (await turnOff(existingSignup.id, existingSignup.revision, 'STOP').expect(200)).body;
    const editedExisting = (
      await call('EDITOR', 'put', `/${existingSignup.id}/draft`, {
        expectedRevision: existingOff.revision,
        graph: { ...existingSignup.graph, reEntry: 'EVERY_TIME' },
      }).expect(200)
    ).body;
    const preEdited = (
      await call('EDITOR', 'post', `/${existingSignup.id}/preflight`, {
        expectedRevision: editedExisting.revision,
        intent: 'ACTIVATE',
      }).expect(200)
    ).body;
    const republished = (
      await call('EDITOR', 'post', `/${existingSignup.id}/activate`, {
        expectedRevision: editedExisting.revision,
        confirmationId: preEdited.confirmationId,
        audience: 'FUTURE',
      }).expect(200)
    ).body;
    expect(republished.liveVersion.id).not.toBe(existingSignup.liveVersion.id);
    const conflictVersionChanged = await undo(f6.id, f6Off2.revision, f6Off2.undo.token);
    expect(conflictVersionChanged.status).toBe(409);
    expect(conflictVersionChanged.body.code).toBe('undo_conflict');
  });

  it('undo reopening a REPLACE generation on the same version does not cancel an ordinary welcome email retry queued in between', async () => {
    // 1. Activate signup automation A (v1) with welcomePolicy=REPLACE -> turns legacy welcome OFF, opens g1 (v1, REPLACE).
    await enableLegacyWelcome(true);
    const created = (await call('EDITOR', 'post', '', { name: 'Replace undo welcome', starterKey: 'welcome-new-readers' }).expect(201)).body;
    const pre = (await call('EDITOR', 'post', `/${created.id}/preflight`, { expectedRevision: created.revision, intent: 'ACTIVATE' }).expect(200)).body;
    const flow = (
      await call('EDITOR', 'post', `/${created.id}/activate`, {
        expectedRevision: created.revision,
        confirmationId: pre.confirmationId,
        audience: 'FUTURE',
        welcomePolicy: 'REPLACE',
      }).expect(200)
    ).body;

    // 2. Owner manually turns legacy welcome back ON, then turns A OFF (STOP).
    await enableLegacyWelcome(true);
    const stopRes = (await turnOff(flow.id, flow.revision, 'STOP').expect(200)).body;

    // 3. Reader signs up while A is OFF -> ordinary welcome email is queued (and no signal for A).
    const email = at('welcome-between');
    await subscribe(email);
    const sub = await prisma.subscriber.findFirstOrThrow({ where: { publicationId: pub, email } });
    const queuedWelcome = await prisma.welcomeEmail.findUniqueOrThrow({ where: { subscriberId: sub.id } });
    expect(queuedWelcome.status).toBe('QUEUED');

    // 4. Welcome worker claims the email (recording replacedBefore = [v1]), then while SENDING:
    //    undo reopens A on a NEW generation g2 with the SAME versionId v1 & welcomePolicy=REPLACE,
    //    and the welcome transport fails transiently (ECONNREFUSED).
    duringSend = async () => {
      await undo(flow.id, stopRes.revision, stopRes.undo.token).expect(200);
      throw new MailConnectionError('refused', { permanent: false, cause: { cause: { code: 'ECONNREFUSED' } } });
    };
    await welcomes.work();
    duringSend = null;

    // Retry MUST keep the welcome email QUEUED (not CANCELED!), because no new REPLACE version activated!
    const afterRetry = await prisma.welcomeEmail.findUniqueOrThrow({ where: { subscriberId: sub.id } });
    expect(afterRetry.status).toBe('QUEUED');

    // Deliver the retry cleanly so the reader receives the welcome email.
    await prisma.welcomeEmail.update({
      where: { subscriberId: sub.id },
      data: { nextAttemptAt: new Date(Date.now() - SECOND) },
    });
    await welcomes.work();
    const afterSend = await prisma.welcomeEmail.findUniqueOrThrow({ where: { subscriberId: sub.id } });
    expect(afterSend.status).toBe('SENT');
    expect(sentTo(email)).toHaveLength(1);
  });

  it('one blocked publication in sweepCanceledGenerations times out its lock wait and lets other publications sweep', async () => {
    const flowA = await createAndActivate('Blocked pub flow');
    const flowB = await createAndActivate('Healthy pub flow', { user: 'OTHER', publicationId: otherPub });

    await subscribe(at('blocked-pub-r1'), slug);
    await subscribe(at('healthy-pub-r1'), otherSlug);
    await drainWorkers(fakeNow);

    // STOP pub A slightly earlier so it orders first in sweepCanceledGenerations (ORDER BY canceled_at ASC)
    await turnOff(flowA.id, flowA.revision, 'STOP').expect(200);
    advance(SECOND);
    await turnOff(flowB.id, flowB.revision, 'STOP', { user: 'OTHER', publicationId: otherPub }).expect(200);

    // Finalize both generations so both are canceled=true, cancelSweptAt=null, with 1 RUNNING enrollment each.
    advance(31 * SECOND);
    await prisma.automationActivationGeneration.updateMany({
      where: { id: { in: [flowA.generation.id, flowB.generation.id] } },
      data: { canceled: true, pendingCancelUntil: null, draining: false, cancelSweptAt: null },
    });

    // Hold a real exclusive lock on pub A's row so lockPublication(pub) blocks!
    const lockHeld = deferred();
    const releaseLock = deferred();
    const blocker = prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM publications WHERE id = ${pub}::uuid FOR UPDATE`;
        lockHeld.resolve();
        await releaseLock.promise;
      },
      { timeout: 10_000 },
    );
    await lockHeld.promise;

    const pass1 = await lifecycle.runFinalizationPass(fakeNow);
    releaseLock.resolve();
    await blocker;

    // Healthy publication B was swept even though publication A was blocked!
    expect(pass1.sweptRuns).toBe(1);
    const genB = await prisma.automationActivationGeneration.findUniqueOrThrow({ where: { id: flowB.generation.id } });
    const runB = await prisma.automationEnrollment.findFirstOrThrow({ where: { automationId: flowB.id } });
    expect(genB.cancelSweptAt).not.toBeNull();
    expect(runB.status).toBe('REMOVED');

    // Publication A was skipped on pass 1 and sweeps cleanly on pass 2 once unblocked.
    const genAMid = await prisma.automationActivationGeneration.findUniqueOrThrow({ where: { id: flowA.generation.id } });
    expect(genAMid.cancelSweptAt).toBeNull();
    const pass2 = await lifecycle.runFinalizationPass(fakeNow);
    expect(pass2.sweptRuns).toBe(1);
    const genAAfter = await prisma.automationActivationGeneration.findUniqueOrThrow({ where: { id: flowA.generation.id } });
    const runA = await prisma.automationEnrollment.findFirstOrThrow({ where: { automationId: flowA.id } });
    expect(genAAfter.cancelSweptAt).not.toBeNull();
    expect(runA.status).toBe('REMOVED');
  });

  it('fenced generations are skipped by sender.claim() and undo preserves real retry delays without early sends', async () => {
    const flow = await createAndActivate('Retry delay undo');
    const email = at('retry-undo');
    switches.AUTOMATIONS_DISPATCH_ENABLED = false;
    await subscribe(email);
    await admission.runPass(fakeNow);
    await execution.runPass(fakeNow);
    switches.AUTOMATIONS_DISPATCH_ENABLED = true;

    // Attempt 1 fails with a transient connection error -> retry schedules nextAttemptAt = T0 + 15s
    const t0 = new Date(fakeNow);
    duringSend = async () => {
      throw new MailConnectionError('refused', { permanent: false, cause: { cause: { code: 'ECONNREFUSED' } } });
    };
    await sender.work(fakeNow);
    duringSend = null;

    const afterRetry = await prisma.automationDelivery.findFirstOrThrow({ where: { automationId: flow.id } });
    expect(afterRetry.state).toBe('QUEUED');
    expect(afterRetry.attempts).toBe(1);
    const retryDueAt = new Date(t0.getTime() + 15 * SECOND);
    expect(afterRetry.nextAttemptAt.toISOString()).toBe(retryDueAt.toISOString());

    // STOP at T0 + 5s (pendingCancelUntil = T0 + 35s)
    advance(5 * SECOND);
    const stopRes = (await turnOff(flow.id, flow.revision, 'STOP').expect(200)).body;

    // Even when queried at T0 + 15s (retry due), claim() skips the fenced generation without touching attempts or nextAttemptAt
    expect(await sender.work(retryDueAt)).toBe(false);
    const whileFenced = await prisma.automationDelivery.findFirstOrThrow({ where: { automationId: flow.id } });
    expect(whileFenced.attempts).toBe(1);
    expect(whileFenced.nextAttemptAt.toISOString()).toBe(retryDueAt.toISOString());

    // UNDO at T0 + 10s preserves nextAttemptAt = T0 + 15s (does NOT rewrite it to T0 + 10s)
    advance(5 * SECOND);
    await undo(flow.id, stopRes.revision, stopRes.undo.token).expect(200);
    const afterUndo = await prisma.automationDelivery.findFirstOrThrow({ where: { automationId: flow.id } });
    expect(afterUndo.nextAttemptAt.toISOString()).toBe(retryDueAt.toISOString());

    // At T0 + 12s: must NOT send early!
    advance(2 * SECOND);
    expect(await sender.work(fakeNow)).toBe(false);
    expect(sentTo(email)).toHaveLength(0);

    // At T0 + 15s: sends right on schedule!
    advance(3 * SECOND);
    expect(await sender.work(fakeNow)).toBe(true);
    expect(sentTo(email)).toHaveLength(1);
  });

  // ── 6. DELETE hides from all ordinary reads/writes, keeps history, and supports undo ──

  it('DELETE soft-deletes with If-Match, hides from ordinary reads/writes, keeps history, and undo restores cleanly', async () => {
    const flow = await createAndActivate('Delete me');
    const readerEmail = at('del-reader');
    await subscribe(readerEmail);
    await drainWorkers(fakeNow);
    expect(sentTo(readerEmail)).toHaveLength(1);

    // Invalid If-Match headers rejected (strict quoting & weak prefix)
    for (const bad of [undefined, '*', '"12', '12"', 'W/12', 'W/"12', 'w/"1"', '"01"', '""']) {
      await remove(flow.id, bad).expect(400);
    }
    await remove(flow.id, '"999"').expect(409);

    // Valid weak If-Match succeeds
    const delRes = (await remove(flow.id, `W/"${flow.revision}"`).expect(200)).body;
    expect(delRes.id).toBe(flow.id);
    expect(delRes.revision).toBe(flow.revision + 1);
    expect(delRes.deletedAt).toBe(fakeNow.toISOString());
    expect(delRes.fencedRuns).toBe(1);
    expect(delRes.undo.operation).toBe('DELETE');

    // Hidden from EVERY ordinary read and write
    const list = (await call('EDITOR', 'get', '').expect(200)).body;
    expect(list.items.find((i: { id: string }) => i.id === flow.id)).toBeUndefined();
    expect(list.summary).toMatchObject({ draft: 0, on: 0, off: 0, metrics: { insideNow: 0 } });
    await call('EDITOR', 'get', `/${flow.id}`).expect(404);
    await call('EDITOR', 'patch', `/${flow.id}`, { expectedRevision: delRes.revision, name: 'Nope' }).expect(404);
    await call('EDITOR', 'post', `/${flow.id}/copy`, { expectedRevision: delRes.revision }).expect(404);
    await call('EDITOR', 'post', `/${flow.id}/preflight`, { expectedRevision: delRes.revision, intent: 'ACTIVATE' }).expect(404);
    await turnOff(flow.id, delRes.revision, 'STOP').expect(404);
    await remove(flow.id, `"${delRes.revision}"`).expect(404);

    // History is kept in DB
    expect(await prisma.automationVersion.count({ where: { automationId: flow.id } })).toBe(1);
    expect(await prisma.automationDelivery.count({ where: { automationId: flow.id, state: 'ACCEPTED' } })).toBe(1);

    // Undo restores the deleted automation
    advance(5 * SECOND);
    const undone = (await undo(flow.id, delRes.revision, delRes.undo.token).expect(200)).body;
    expect(undone.state).toBe('ON');
    expect(undone.restored.automationRestored).toBe(true);
    expect(undone.restored.activeRunsResumed).toBe(1);
    expect((await call('EDITOR', 'get', `/${flow.id}`).expect(200)).body.id).toBe(flow.id);

    // Delete again and let 30s expire: permanently swept with automation_deleted while keeping delivery history
    const del2 = (await remove(flow.id, `"${undone.revision}"`).expect(200)).body;
    advance(31 * SECOND);
    await lifecycle.runFinalizationPass(fakeNow);
    const enr = await prisma.automationEnrollment.findFirstOrThrow({ where: { automationId: flow.id } });
    expect(enr.status).toBe('REMOVED');
    expect(enr.reason).toBe('automation_deleted');
    expect(await prisma.automationDelivery.count({ where: { automationId: flow.id, state: 'ACCEPTED' } })).toBe(1);
    expect((await undo(flow.id, del2.revision, del2.undo.token)).status).toBe(409);

    // Deleting a DRAFT and undoing restores DRAFT without opening any generation
    const draft = (await call('EDITOR', 'post', '', { name: 'Draft to delete' }).expect(201)).body;
    const delDraft = (await remove(draft.id, `${draft.revision}`).expect(200)).body;
    expect(delDraft.fencedRuns).toBe(0);
    const restoredDraft = (await undo(draft.id, delDraft.revision, delDraft.undo.token).expect(200)).body;
    expect(restoredDraft.state).toBe('DRAFT');
    expect(restoredDraft.generation).toBeNull();
    expect(restoredDraft.restored.automationRestored).toBe(true);
    expect(restoredDraft.restored.admissionReopened).toBe(false);
  });

  // ── 7. Crash halfway through a large STOP ──

  it('resumes cleanly after a crash halfway through a large STOP sweep while staying fenced throughout', async () => {
    const flow = await createAndActivate('Crash resume stop');
    const total = 250;
    const stepId = 'email_1';

    await prisma.$executeRaw`
      WITH subs AS (
        INSERT INTO subscribers (id, publication_id, email, source, status, tier, automation_consent_epoch, created_at, updated_at)
        SELECT gen_random_uuid(), ${pub}::uuid, 'crash-' || g || '@' || ${runId} || '.test', 'WEBSITE'::"SubscriberSource",
               'ACTIVE'::"SubscriberStatus", 'FREE'::"SubscriberTier", 0, ${fakeNow}, ${fakeNow}
        FROM generate_series(1, ${total}) g
        RETURNING id
      ),
      runs AS (
        INSERT INTO automation_enrollments (
          id, publication_id, automation_id, version_id, generation_id, generation,
          subscriber_id, consent_epoch, event_key, entry_kind, occurred_at, entered_at,
          current_step_id, next_run_at, status, revision, created_at, updated_at
        )
        SELECT gen_random_uuid(), ${pub}::uuid, ${flow.id}::uuid, ${flow.liveVersion.id}::uuid,
               ${flow.generation.id}::uuid, ${flow.generation.number},
               s.id, 0, 'signup:' || s.id::text, 'SIGNAL'::"AutomationEnrollmentEntryKind",
               ${fakeNow}, ${fakeNow}, ${stepId}, NULL, 'RUNNING'::"AutomationEnrollmentStatus", 1, ${fakeNow}, ${fakeNow}
        FROM subs s
        RETURNING id, subscriber_id
      ),
      execs AS (
        INSERT INTO automation_step_executions (
          id, publication_id, automation_id, enrollment_id, step_id, step_type,
          resolved_version_id, state, started_at, due_at, created_at, updated_at
        )
        SELECT gen_random_uuid(), ${pub}::uuid, ${flow.id}::uuid, r.id, ${stepId}, 'EMAIL',
               ${flow.liveVersion.id}::uuid, 'WAITING'::"AutomationStepExecutionState",
               ${fakeNow}, ${fakeNow}, ${fakeNow}, ${fakeNow}
        FROM runs r
        RETURNING id, enrollment_id
      )
      INSERT INTO automation_deliveries (
        id, publication_id, automation_id, enrollment_id, step_id, execution_id, subscriber_id,
        state, next_attempt_at, created_at, updated_at
      )
      SELECT gen_random_uuid(), ${pub}::uuid, ${flow.id}::uuid, r.id, ${stepId}, x.id, r.subscriber_id,
             'QUEUED'::"AutomationDeliveryState", ${fakeNow}, ${fakeNow}, ${fakeNow}
      FROM execs x
      JOIN runs r ON r.id = x.enrollment_id`;

    await turnOff(flow.id, flow.revision, 'STOP').expect(200);
    advance(31 * SECOND);

    // Simulate crash after 2 batches of 50 (= 100 runs swept, 150 still unswept)
    const partial = await lifecycle.runFinalizationPass(fakeNow, { maxBatches: 2, batchSize: 50 });
    expect(partial.finalizedGenerations).toBe(1);
    expect(partial.sweptRuns).toBe(100);
    expect(partial.batchesRun).toBe(2);

    expect(await prisma.automationEnrollment.count({ where: { automationId: flow.id, status: 'REMOVED' } })).toBe(100);
    expect(await prisma.automationEnrollment.count({ where: { automationId: flow.id, status: 'RUNNING' } })).toBe(150);
    const genMid = await prisma.automationActivationGeneration.findUniqueOrThrow({ where: { id: flow.generation.id } });
    expect(genMid.canceled).toBe(true);
    expect(genMid.cancelSweptAt).toBeNull();

    // While paused mid-sweep, a sending worker MUST NOT send any of the remaining 150 queued emails!
    await sender.work(fakeNow);
    expect(mailbox.mails).toHaveLength(0);

    // Restart & resume sweep to completion
    const rest = await lifecycle.runFinalizationPass(fakeNow, { batchSize: 50 });
    expect(rest.sweptRuns).toBeGreaterThanOrEqual(149); // 1 may have been finalized by sender.work above
    expect(await prisma.automationEnrollment.count({ where: { automationId: flow.id, status: 'RUNNING' } })).toBe(0);
    expect(await prisma.automationEnrollment.count({ where: { automationId: flow.id, status: 'REMOVED' } })).toBe(total);
    expect(await prisma.automationDelivery.count({ where: { automationId: flow.id, state: 'QUEUED' } })).toBe(0);
    expect(await prisma.automationDelivery.count({ where: { automationId: flow.id, state: 'CANCELED' } })).toBe(total);

    const genDone = await prisma.automationActivationGeneration.findUniqueOrThrow({ where: { id: flow.generation.id } });
    expect(genDone.cancelSweptAt).not.toBeNull();
  });

  // ── 8. Duplicate, concurrent commands, busy retry, copies, views, Contributor & cross-pub denial ──

  it('handles duplicate idempotent commands, concurrent conflicts, busy retry, copies, Contributor & cross-publication denial', async () => {
    const flow = await createAndActivate('Concurrent & copies');

    // Contributor (WRITER) denied on all lifecycle endpoints
    await turnOff(flow.id, flow.revision, 'FINISH', { user: 'WRITER' }).expect(403);
    await remove(flow.id, `"${flow.revision}"`, { user: 'WRITER' }).expect(403);
    await undo(flow.id, flow.revision, 'any-token', { user: 'WRITER' }).expect(403);

    // Cross-publication user denied (404)
    await turnOff(flow.id, flow.revision, 'FINISH', { user: 'OTHER', publicationId: otherPub }).expect(404);
    await remove(flow.id, `"${flow.revision}"`, { user: 'OTHER', publicationId: otherPub }).expect(404);
    await undo(flow.id, flow.revision, 'any-token', { user: 'OTHER', publicationId: otherPub }).expect(404);

    // Duplicate concurrent Idempotency-Key returns identical 200 result
    const sameKey = randomUUID();
    const dupes = await Promise.all([
      turnOff(flow.id, flow.revision, 'FINISH', { key: sameKey }),
      turnOff(flow.id, flow.revision, 'FINISH', { key: sameKey }),
      turnOff(flow.id, flow.revision, 'FINISH', { key: sameKey }),
    ]);
    expect(dupes.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(dupes[1].body).toEqual(dupes[0].body);
    expect(dupes[2].body).toEqual(dupes[0].body);

    // Same key with mismatched payload returns 409 idempotency_mismatch
    const mismatch = await turnOff(flow.id, flow.revision, 'STOP', { key: sameKey });
    expect(mismatch.status).toBe(409);
    expect(mismatch.body.code).toBe('idempotency_mismatch');

    // Copy of an OFF automation is OFF with clean state, no offReason, no drainMode, no undo, no history
    const copy = (await call('EDITOR', 'post', `/${flow.id}/copy`, { expectedRevision: dupes[0].body.revision }).expect(201)).body;
    expect(copy.state).toBe('OFF');
    expect(copy.offReason).toBeNull();
    expect(copy.drainMode).toBeNull();
    expect(copy.draining).toBe(false);
    expect(copy.drainingCount).toBe(0);
    expect(copy.undo).toBeNull();
    expect(copy.metrics.inside).toBe(0);
    expect(copy.allowedCommands).toEqual(
      expect.arrayContaining(['PREFLIGHT', 'ACTIVATE', 'DELETE']),
    );
    expect(copy.allowedCommands).not.toContain('UNDO');
    expect(copy.allowedCommands).not.toContain('TURN_OFF_FINISH');

    // Concurrent conflicting commands (STOP vs DELETE on an ON automation): exactly 1 wins
    const flow2 = await createAndActivate('Race off vs delete');
    const race = await Promise.all([
      turnOff(flow2.id, flow2.revision, 'STOP'),
      remove(flow2.id, `"${flow2.revision}"`),
    ]);
    const statuses = race.map((r) => r.status).toSorted((a, b) => a - b);
    expect(statuses[0]).toBe(200);
    expect([404, 409]).toContain(statuses[1]);

    // Bounded busy retry returns 409 busy when registry lock is held beyond budget, leaving Idempotency-Key free
    const flow3 = await createAndActivate('Busy retry');
    const held = deferred();
    const release = deferred();
    const holder = prisma.$transaction(
      async (tx) => {
        await lockAutomationRegistryShared(tx, pub);
        held.resolve();
        await release.promise;
      },
      { timeout: 10_000 },
    );
    await held.promise;
    const busyKey = randomUUID();
    const busyRes = await turnOff(flow3.id, flow3.revision, 'FINISH', { key: busyKey });
    release.resolve();
    await holder;
    expect(busyRes.status).toBe(409);
    expect(busyRes.body.code).toBe('busy');
    // Key was left free after 409 busy!
    await turnOff(flow3.id, flow3.revision, 'FINISH', { key: busyKey }).expect(200);
  });

  // ── 9. Scale measurement: 50,000 runs stopped ──

  it('fences and sweeps 50,000 running enrollments cleanly within bounded batches', async () => {
    const flow = await createAndActivate('Scale 50k stop');
    const TOTAL = 50_000;
    const stepId = 'email_1';

    const t0 = performance.now();
    await prisma.$executeRaw`
      INSERT INTO subscribers (id, publication_id, email, source, status, tier, automation_consent_epoch, created_at, updated_at)
      SELECT gen_random_uuid(), ${pub}::uuid, 's50k-' || g || '@' || ${runId} || '.test', 'WEBSITE'::"SubscriberSource",
             'ACTIVE'::"SubscriberStatus", 'FREE'::"SubscriberTier", 0, ${fakeNow}, ${fakeNow}
      FROM generate_series(1, ${TOTAL}) g`;
    await prisma.$executeRaw`ANALYZE subscribers`;
    await prisma.$executeRaw`
      INSERT INTO automation_enrollments (
        id, publication_id, automation_id, version_id, generation_id, generation,
        subscriber_id, consent_epoch, event_key, entry_kind, occurred_at, entered_at,
        current_step_id, next_run_at, status, revision, created_at, updated_at
      )
      SELECT gen_random_uuid(), ${pub}::uuid, ${flow.id}::uuid, ${flow.liveVersion.id}::uuid,
             ${flow.generation.id}::uuid, ${flow.generation.number},
             s.id, 0, 'signup:' || s.id::text, 'SIGNAL'::"AutomationEnrollmentEntryKind",
             ${fakeNow}, ${fakeNow}, ${stepId}, NULL, 'RUNNING'::"AutomationEnrollmentStatus", 1, ${fakeNow}, ${fakeNow}
      FROM subscribers s
      WHERE s.publication_id = ${pub}::uuid`;
    await prisma.$executeRaw`ANALYZE automation_enrollments`;
    await prisma.$executeRaw`
      INSERT INTO automation_step_executions (
        id, publication_id, automation_id, enrollment_id, step_id, step_type,
        resolved_version_id, state, started_at, due_at, created_at, updated_at
      )
      SELECT gen_random_uuid(), ${pub}::uuid, ${flow.id}::uuid, r.id, ${stepId}, 'EMAIL',
             ${flow.liveVersion.id}::uuid, 'WAITING'::"AutomationStepExecutionState",
             ${fakeNow}, ${fakeNow}, ${fakeNow}, ${fakeNow}
      FROM automation_enrollments r
      WHERE r.publication_id = ${pub}::uuid AND r.automation_id = ${flow.id}::uuid`;
    await prisma.$executeRaw`ANALYZE automation_step_executions`;
    await prisma.$executeRaw`
      INSERT INTO automation_deliveries (
        id, publication_id, automation_id, enrollment_id, step_id, execution_id, subscriber_id,
        state, next_attempt_at, created_at, updated_at
      )
      SELECT gen_random_uuid(), ${pub}::uuid, ${flow.id}::uuid, r.id, ${stepId}, x.id, r.subscriber_id,
             'QUEUED'::"AutomationDeliveryState", ${fakeNow}, ${fakeNow}, ${fakeNow}
      FROM automation_step_executions x
      JOIN automation_enrollments r ON r.id = x.enrollment_id
      WHERE x.publication_id = ${pub}::uuid AND x.automation_id = ${flow.id}::uuid`;
    await prisma.$executeRaw`ANALYZE automation_deliveries`;
    const seedMs = Math.round(performance.now() - t0);

    const tFenceStart = performance.now();
    const stopRes = (await turnOff(flow.id, flow.revision, 'STOP').expect(200)).body;
    const fenceMs = Math.round(performance.now() - tFenceStart);
    expect(stopRes.insideCount).toBe(TOTAL);
    expect(stopRes.metrics.inside).toBe(0);

    // Worker cannot send any of the 50,000 while fenced
    await sender.work(fakeNow);
    expect(mailbox.mails).toHaveLength(0);

    advance(31 * SECOND);
    const tSweepStart = performance.now();
    const swept = await lifecycle.runFinalizationPass(fakeNow);
    const sweepMs = Math.round(performance.now() - tSweepStart);

    console.info(`[50k STOP benchmark] seed=${seedMs}ms, fence=${fenceMs}ms, sweep=${sweepMs}ms, batches=${swept.batchesRun}, swept=${swept.sweptRuns}`);

    expect(swept.finalizedGenerations).toBe(1);
    expect(swept.sweptRuns).toBe(TOTAL);
    expect(swept.batchesRun).toBe(51); // 50 full batches of 1,000 + 1 final empty check batch
    expect(await prisma.automationEnrollment.count({ where: { automationId: flow.id, status: 'REMOVED' } })).toBe(TOTAL);
    expect(await prisma.automationStepExecution.count({ where: { automationId: flow.id, state: 'CANCELED' } })).toBe(TOTAL);
    expect(await prisma.automationDelivery.count({ where: { automationId: flow.id, state: 'CANCELED' } })).toBe(TOTAL);

    const gen = await prisma.automationActivationGeneration.findUniqueOrThrow({ where: { id: flow.generation.id } });
    expect(gen.cancelSweptAt).not.toBeNull();
  }, 60_000);
});
