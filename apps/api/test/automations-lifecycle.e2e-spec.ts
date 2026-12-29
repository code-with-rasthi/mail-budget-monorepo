import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InMemoryMailTransport, MailTransport } from '@nestjs/mail';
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
import { NewsletterRenderer, RenderError, type WelcomeRenderInput } from '../src/email/newsletter-renderer.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';

const runId = `life6a${Date.now().toString(36)}`;
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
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
  let mailbox: InMemoryMailTransport;

  let fakeNow = new Date('2027-01-18T10:00:00.000Z'); // Monday (after current system clock so DB default timestamps are <= fakeNow)
  let switches = { AUTOMATIONS_ADMISSION_ENABLED: true, AUTOMATIONS_DISPATCH_ENABLED: true };
  const cookies = {} as Record<User, string>;
  const userIds = {} as Record<User, string>;
  let pub = '';
  let slug = '';
  let otherPub = '';
  let people = 0;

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

  const subscribe = (email: string) => api().post(`/v1/public/sites/${slug}/subscribe`).send({ email }).expect(204);

  const createAndActivate = async (
    name = `Flow ${++people}`,
    opts: {
      reEntry?: 'ONCE' | 'EVERY_TIME';
      editSteps?: (steps: WorkflowStep[]) => WorkflowStep[];
      audience?: 'FUTURE' | 'INCLUDE_LAST_30_DAYS';
      user?: User;
    } = {},
  ) => {
    const user = opts.user ?? 'EDITOR';
    const created = (await call(user, 'post', '', { name, starterKey: 'welcome-new-readers' }).expect(201)).body as {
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
      const saved = (await call(user, 'put', `/${created.id}/draft`, { expectedRevision: rev, graph }).expect(200)).body;
      rev = saved.revision;
    }
    const pre = (await call(user, 'post', `/${created.id}/preflight`, { expectedRevision: rev, intent: 'ACTIVATE' }).expect(200)).body;
    expect(pre.ready).toBe(true);
    const act = (
      await call(user, 'post', `/${created.id}/activate`, {
        expectedRevision: rev,
        confirmationId: pre.confirmationId,
        audience: opts.audience ?? 'FUTURE',
      }).expect(opts.audience === 'INCLUDE_LAST_30_DAYS' ? 202 : 200)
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
  });

  beforeEach(async () => {
    fakeNow = new Date('2027-01-18T10:00:00.000Z');
    switches = { AUTOMATIONS_ADMISSION_ENABLED: true, AUTOMATIONS_DISPATCH_ENABLED: true };
    duringRender = null;
    duringSend = null;
    mailbox.clear();
    // Keep tests isolated from earlier automations in pub.
    await prisma.automation.deleteMany({ where: { publicationId: { in: [pub, otherPub] } } });
    await prisma.subscriber.deleteMany({ where: { publicationId: { in: [pub, otherPub] } } });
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
    // r2 entered at T0+1d, welcome starter has waits 2d + 3d = +5d => T0+6d
    expect(offRes.estimatedLastDueAt).toBe(new Date('2027-01-24T10:00:00.000Z').toISOString());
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

  // ── 3. Real worker races: claiming, rendering, at the gate, and sending ──

  describe('real overlapping races against sending worker (public AutomationSendingService.work)', () => {
    const setupQueuedEmail = async () => {
      const flow = await createAndActivate('Race flow');
      const email = at('race-reader');
      switches.AUTOMATIONS_DISPATCH_ENABLED = false;
      await subscribe(email);
      await admission.runPass(fakeNow);
      await execution.runPass(fakeNow);
      switches.AUTOMATIONS_DISPATCH_ENABLED = true;
      const sub = await prisma.subscriber.findFirstOrThrow({ where: { publicationId: pub, email } });
      return { flow, email, sub };
    };

    it.each(['FINISH', 'STOP', 'DELETE'] as const)('%s while worker has claimed delivery and is entering pre-render check', async (cmd) => {
      const { flow, email, sub } = await setupQueuedEmail();

      // Hold a real PostgreSQL lock on the subscriber row so sender.work() claims the delivery
      // (setting lease_token), then blocks on lockReader() inside its before-check transaction!
      const lockHeld = deferred();
      const releaseLock = deferred();
      const locker = prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM subscribers WHERE id = ${sub.id}::uuid FOR NO KEY UPDATE`;
        lockHeld.resolve();
        await releaseLock.promise;
      });
      await lockHeld.promise;

      const workerPromise = sender.work(fakeNow);
      // Wait briefly until sender.work() has claimed the delivery and blocked on lockReader
      for (let i = 0; i < 40; i += 1) {
        const d = await prisma.automationDelivery.findFirst({ where: { automationId: flow.id } });
        if (d?.leaseToken) break;
        await new Promise((r) => setTimeout(r, 15));
      }

      if (cmd === 'DELETE') await remove(flow.id, `"${flow.revision}"`).expect(200);
      else await turnOff(flow.id, flow.revision, cmd).expect(200);

      releaseLock.resolve();
      await Promise.all([locker, workerPromise]);

      if (cmd === 'FINISH') {
        expect(sentTo(email)).toHaveLength(1);
      } else {
        expect(sentTo(email)).toHaveLength(0);
        // Reversible undo window: delivery stays QUEUED with lease released, attempts not burned
        const d = await prisma.automationDelivery.findFirstOrThrow({ where: { automationId: flow.id } });
        expect(d.state).toBe('QUEUED');
        expect(d.leaseToken).toBeNull();
        expect(d.attempts).toBe(0);
      }
    });

    it.each(['FINISH', 'STOP', 'DELETE'] as const)('%s while worker is rendering outside locks', async (cmd) => {
      const { flow, email } = await setupQueuedEmail();

      let triggered = false;
      duringRender = async () => {
        if (triggered) return;
        triggered = true;
        if (cmd === 'DELETE') await remove(flow.id, `"${flow.revision}"`).expect(200);
        else await turnOff(flow.id, flow.revision, cmd).expect(200);
      };

      await sender.work(fakeNow);
      duringRender = null;

      if (cmd === 'FINISH') {
        expect(sentTo(email)).toHaveLength(1);
      } else {
        expect(sentTo(email)).toHaveLength(0);
      }
    });

    it.each(['FINISH', 'STOP', 'DELETE'] as const)('%s right at the final gate transaction', async (cmd) => {
      const { flow, email, sub } = await setupQueuedEmail();

      // Right as render finishes, acquire a real DB lock on subscriber so the gate transaction
      // starts and waits on lockReader() while our lifecycle command commits concurrently!
      const gateBlocked = deferred();
      const releaseGate = deferred();
      let locker: Promise<void> | null = null;
      let hooked = false;
      duringRender = async () => {
        if (hooked) return;
        hooked = true;
        locker = prisma.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM subscribers WHERE id = ${sub.id}::uuid FOR NO KEY UPDATE`;
          gateBlocked.resolve();
          await releaseGate.promise;
        });
        await gateBlocked.promise;
      };

      const workPromise = sender.work(fakeNow);
      await gateBlocked.promise;
      // Let render return and worker enter gate transaction (blocking on subscriber lock)
      await new Promise((r) => setTimeout(r, 40));

      if (cmd === 'DELETE') await remove(flow.id, `"${flow.revision}"`).expect(200);
      else await turnOff(flow.id, flow.revision, cmd).expect(200);

      releaseGate.resolve();
      await Promise.all([locker ?? Promise.resolve(), workPromise]);
      duringRender = null;

      if (cmd === 'FINISH') {
        expect(sentTo(email)).toHaveLength(1);
      } else {
        expect(sentTo(email)).toHaveLength(0);
      }
    });

    it.each(['FINISH', 'STOP', 'DELETE'] as const)('%s while email is already handed over (SENDING) records ACCEPTED normally', async (cmd) => {
      const { flow, email } = await setupQueuedEmail();

      let hooked = false;
      duringSend = async () => {
        if (hooked) return;
        hooked = true;
        if (cmd === 'DELETE') await remove(flow.id, `"${flow.revision}"`).expect(200);
        else await turnOff(flow.id, flow.revision, cmd).expect(200);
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
  });

  // ── 6. DELETE hides from all ordinary reads/writes, keeps history, and supports undo ──

  it('DELETE soft-deletes with If-Match, hides from ordinary reads/writes, keeps history, and undo restores cleanly', async () => {
    const flow = await createAndActivate('Delete me');
    const readerEmail = at('del-reader');
    await subscribe(readerEmail);
    await drainWorkers(fakeNow);
    expect(sentTo(readerEmail)).toHaveLength(1);

    // Invalid If-Match headers rejected
    await remove(flow.id, undefined).expect(400);
    await remove(flow.id, '*').expect(400);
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
        id, publication_id, automation_id, step_id, execution_id, subscriber_id,
        state, next_attempt_at, created_at, updated_at
      )
      SELECT gen_random_uuid(), ${pub}::uuid, ${flow.id}::uuid, ${stepId}, x.id, r.subscriber_id,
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
    await prisma.$executeRaw`ANALYZE subscribers, automation_enrollments, automation_step_executions`;
    await prisma.$executeRaw`
      INSERT INTO automation_deliveries (
        id, publication_id, automation_id, step_id, execution_id, subscriber_id,
        state, next_attempt_at, created_at, updated_at
      )
      SELECT gen_random_uuid(), ${pub}::uuid, ${flow.id}::uuid, ${stepId}, x.id, r.subscriber_id,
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
