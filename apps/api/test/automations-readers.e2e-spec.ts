import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InMemoryMailTransport, MailProviderError, MailTransport } from '@nestjs/mail';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { AutomationAdmissionService } from '../src/automations/automation-admission.service.js';
import { recentSignups } from '../src/automations/automation-audience.js';
import { AutomationExecutionService } from '../src/automations/automation-execution.service.js';
import { AutomationSendingService } from '../src/automations/automation-sending.service.js';
import { AUTOMATIONS_CLOCK } from '../src/automations/automations.service.js';
import type { WorkflowGraph, WorkflowStep } from '../src/automations/workflow.schemas.js';
import type { Env } from '../src/config/env.js';
import { editorModule } from '../src/documents/editor-source.js';
import { NewsletterRenderer, type WelcomeRenderInput } from '../src/email/newsletter-renderer.js';
import { PublicationMailService } from '../src/email/publication-mail.service.js';
import { Prisma } from '../src/generated/prisma/client.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';
import { emailHashSql } from '../src/subscribers/do-not-send.js';

const runId = `rdr${Date.now().toString(36)}`;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const origin = process.env.WEB_ORIGIN ?? 'http://localhost:3000';
const T0 = new Date('2026-05-04T10:00:00Z'); // a Monday
const later = (ms: number, from = T0) => new Date(from.getTime() + ms);

const { renderWelcomeEmail } = await editorModule<{
  renderWelcomeEmail: (
    saved: WelcomeRenderInput['welcome'],
    publication: WelcomeRenderInput['publication'],
    baseUrl: string,
  ) => { html: string; subject: string; preheader: string };
}>('content/welcome-email.ts');
const renderer = {
  render: () => Promise.reject(new Error('Not used here')),
  renderWelcome: (input: WelcomeRenderInput) => Promise.resolve(renderWelcomeEmail(input.welcome, input.publication, input.baseUrl)),
};

type User = 'OWNER' | 'EDITOR' | 'OTHER';
type Method = 'get' | 'post' | 'put' | 'delete';
type Flow = { automationId: string; versionId: string; generationId: string };

describe('Readers of an automation: add, send next, take out (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let admission: AutomationAdmissionService;
  let engine: AutomationExecutionService;
  let sender: AutomationSendingService;
  let mail: PublicationMailService;
  let mailbox: InMemoryMailTransport;
  const users = {} as Record<User, { id: string; cookie: string }>;
  let pub = '';
  let other = '';
  let now = T0;
  let dispatch = true;
  let people = 0;

  const call = (method: Method, path: string, body?: object, opts: { user?: User; key?: string; ifMatch?: string; publicationId?: string } = {}) => {
    const req = request(app.getHttpServer())
      [method](`/v1/publications/${opts.publicationId ?? pub}${path}`)
      .set('Cookie', users[opts.user ?? 'EDITOR'].cookie)
      .set('Origin', origin)
      .set('Idempotency-Key', opts.key ?? randomUUID());
    if (opts.ifMatch) req.set('If-Match', opts.ifMatch);
    return req.send(body);
  };
  /** Sends the request now, where supertest would wait for `await`. */
  const start = <T>(req: PromiseLike<T>) => Promise.resolve(req);

  const reader = (data: Partial<Prisma.SubscriberUncheckedCreateInput> = {}) =>
    prisma.subscriber.create({
      data: { publicationId: pub, email: `reader-${++people}@${runId}.test`, name: 'Ada', source: 'WEBSITE', ...data },
    });
  const readers = async (count: number) => {
    const rows = Array.from({ length: count }, () => ({
      publicationId: pub, email: `reader-${++people}@${runId}.test`, source: 'WEBSITE' as const,
    }));
    return prisma.subscriber.createManyAndReturn({ data: rows, select: { id: true } });
  };
  const segment = async (members: { id: string }[] = [], data: Partial<Prisma.SegmentUncheckedCreateInput> = {}) => {
    const { id } = await prisma.segment.create({ data: { publicationId: pub, name: `segment ${++people}`, type: 'MANUAL', ...data } });
    await join(id, members);
    return id;
  };
  const join = (segmentId: string, members: { id: string }[]) =>
    prisma.segmentMember.createMany({ data: members.map(({ id: subscriberId }) => ({ publicationId: pub, segmentId, subscriberId })) });

  /** The welcome starter (days 0, 2 and 5), or `steps` made of it, published straight to the database. */
  const flow = async (steps?: (own: WorkflowStep[]) => WorkflowStep[], change: Partial<WorkflowGraph> = {}): Promise<Flow> => {
    const { body } = await call('post', '/automations', { name: 'Welcome', starterKey: 'welcome-new-readers' }).expect(201);
    const draft = body.graph as WorkflowGraph;
    const own = steps ? steps(draft.steps) : draft.steps;
    const graph = { ...draft, steps: own, first: own[0].id, ...change } as unknown as Prisma.InputJsonObject;
    const automationId = body.id as string;
    await prisma.automation.update({ where: { id: automationId }, data: { state: 'ON' } });
    return { automationId, ...(await publish(automationId, graph, 1)) };
  };
  const publish = async (automationId: string, graph: Prisma.InputJsonObject, number: number) => {
    const common = { publicationId: pub, automationId, triggerType: (graph as unknown as WorkflowGraph).trigger.type };
    const { id: versionId } = await prisma.automationVersion.create({ data: { ...common, number, schemaVersion: 1, sourceRevision: number, graph } });
    await prisma.automation.update({ where: { id: automationId }, data: { liveVersionId: versionId } });
    await prisma.automationActivationGeneration.updateMany({ where: { automationId, closedAt: null }, data: { closedAt: now } });
    const { id: generationId } = await prisma.automationActivationGeneration.create({ data: { ...common, generation: number, versionId, openedAt: now } });
    return { versionId, generationId };
  };
  const signupSignal = (f: Flow, sub: { id: string; createdAt: Date }) =>
    prisma.automationSignal.create({
      data: {
        publicationId: pub, ...f, generation: 1, subscriberId: sub.id, consentEpoch: 0,
        sourceKind: 'SIGNUP', eventKey: `signup:${sub.id}`, occurredAt: sub.createdAt, availableAt: now,
      },
    });
  const bulk = async (action: 'unsubscribe' | 'delete', members: { id: string }[]) => {
    const res = await call('post', `/segments/${await segment(members)}/bulk`, { action, confirmed: true }, { user: 'OWNER' });
    expect(res.body).toEqual({ count: members.length });
  };
  const wait = (id: string, next: string | null, amount = 2) =>
    ({ id, type: 'WAIT', amount, unit: 'DAY', next }) as WorkflowStep;
  const next = (step: WorkflowStep, to: string | null) => ({ ...step, next: to }) as WorkflowStep;
  const automation = (f: Flow) => prisma.automation.findUniqueOrThrow({ where: { id: f.automationId } });

  /** A reader inside `f`, at its first step. */
  const enter = async (f: Flow, sub?: { id: string }) => {
    const subscriberId = (sub ?? (await reader())).id;
    const { id } = await prisma.automationEnrollment.create({
      data: {
        publicationId: pub, ...f, generation: 1, subscriberId, consentEpoch: 0, eventKey: `event:${randomUUID()}`,
        entryKind: 'SIGNAL', occurredAt: now, enteredAt: now,
        currentStepId: ((await prisma.automationVersion.findUniqueOrThrow({ where: { id: f.versionId } })).graph as unknown as WorkflowGraph).first,
        nextRunAt: now,
      },
    });
    return id;
  };
  const run = (id: string) =>
    prisma.automationEnrollment.findUniqueOrThrow({
      where: { id },
      include: { steps: { orderBy: { id: 'asc' } }, deliveries: { orderBy: { id: 'asc' } }, subscriber: true },
    });
  /** Everything that is due now, as the workers would do it. */
  const drain = async () => {
    for (let busy = true; busy; ) {
      busy = false;
      while (await admission.runPass(now)) busy = true;
      while (await engine.runPass(now)) busy = true;
      while (await sender.work(now)) busy = true;
    }
  };

  const preview = (f: Flow, source: object, opts = {}) => call('post', `/automations/${f.automationId}/readers/preview`, source, opts);
  const add = async (f: Flow, selectionId: string, opts: { key?: string; user?: User; revision?: number } = {}) =>
    call('post', `/automations/${f.automationId}/readers`, { selectionId, expectedRevision: opts.revision ?? (await automation(f)).revision }, opts);
  const operation = async (f: Flow, id: string) => (await call('get', `/automations/${f.automationId}/operations/${id}`).expect(200)).body;
  const sendNext = async (f: Flow, id: string, step: string, opts: { key?: string; revision?: number; user?: User } = {}) =>
    call(
      'post', `/automations/${f.automationId}/readers/${id}/send-next`,
      { expectedEnrollmentRevision: opts.revision ?? (await run(id)).revision, expectedStepId: step }, opts,
    );
  const takeOut = async (f: Flow, id: string, opts: { key?: string; revision?: number; user?: User } = {}) =>
    call('delete', `/automations/${f.automationId}/readers/${id}`, undefined, { ifMatch: `"${opts.revision ?? (await run(id)).revision}"`, ...opts });
  const turnOff = async (f: Flow, mode: 'STOP' | 'FINISH') =>
    call('post', `/automations/${f.automationId}/turn-off`, { mode, expectedRevision: (await automation(f)).revision });

  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  /** The next transaction stops right before it commits, holding its locks. */
  const pauseBeforeCommit = () => {
    const ready = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const real = prisma.$transaction.bind(prisma);
    const spy = vi.spyOn(prisma, '$transaction').mockImplementationOnce(((fn: (tx: Prisma.TransactionClient) => Promise<unknown>, options?: object) =>
      real(async (tx) => {
        const result = await fn(tx);
        ready.resolve();
        await release.promise;
        return result;
      }, options)) as unknown as typeof prisma.$transaction);
    return { ready: ready.promise, release: () => (spy.mockRestore(), release.resolve()) };
  };
  /** Until another connection waits for a lock. */
  const someoneWaits = async () => {
    for (let tries = 0; tries < 500; tries += 1) {
      const [{ count }] = await prisma.$queryRaw<{ count: number }[]>`
        SELECT count(*)::int AS count FROM pg_stat_activity
        WHERE datname = current_database() AND pid <> pg_backend_pid() AND wait_event_type = 'Lock'`;
      if (count) return;
      await pause(5);
    }
    throw new Error('Nobody waited for a lock');
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .overrideProvider(AUTOMATIONS_CLOCK)
      .useValue(() => now)
      .overrideProvider(NewsletterRenderer)
      .useValue(renderer)
      .compile();
    app = setupApp(moduleRef.createNestApplication({ bodyParser: false }));
    await app.init();
    prisma = app.get(PrismaService);
    admission = app.get(AutomationAdmissionService);
    engine = app.get(AutomationExecutionService);
    sender = app.get(AutomationSendingService);
    mail = app.get(PublicationMailService);
    mailbox = app.get(MailTransport) as InMemoryMailTransport;
    const config = app.get<ConfigService<Env, true>>(ConfigService);
    const real = config.get.bind(config) as (key: string, options?: object) => unknown;
    vi.spyOn(config, 'get').mockImplementation(((key: string, options?: object) =>
      key === 'AUTOMATIONS_DISPATCH_ENABLED' ? dispatch : key === 'AUTOMATIONS_ADMISSION_ENABLED' ? true : real(key, options)) as typeof config.get);

    for (const user of ['OWNER', 'EDITOR', 'OTHER'] as const) {
      const res = await request(app.getHttpServer())
        .post('/v1/auth/signup')
        .send({ email: `${user.toLowerCase()}@${runId}.test`, password: 'a-long-enough-password', name: user })
        .expect(201);
      const cookie = (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('mb_access='))!.split(';')[0];
      users[user] = { id: res.body.id, cookie };
    }
    const mkPub = async (user: User, suffix: string) => {
      const { body } = await request(app.getHttpServer())
        .post('/v1/publications')
        .set('Cookie', users[user].cookie)
        .set('Origin', origin)
        .send({ name: `${runId} ${suffix}`, slug: `${runId}-${suffix}` })
        .expect(201);
      const address = { street: '18 Test Lane', city: 'Melbourne', region: 'VIC', postalCode: '3175', country: 'Australia' };
      await call('put', '/mailing-address', { address }, { user, publicationId: body.id }).expect(200);
      return body.id as string;
    };
    pub = await mkPub('OWNER', 'alpha');
    other = await mkPub('OTHER', 'beta');
    await prisma.publicationMember.create({ data: { publicationId: pub, userId: users.EDITOR.id, role: 'EDITOR' } });
  });

  const clean = async () => {
    const where = { publicationId: { in: [pub, other] } };
    // In sets: a cascade goes row by row.
    await prisma.automationDelivery.deleteMany({ where });
    await prisma.automationStepExecution.deleteMany({ where });
    await prisma.automationEnrollment.deleteMany({ where });
    await prisma.automationBatchMember.deleteMany({ where });
    await prisma.automation.deleteMany({ where });
    await prisma.segment.deleteMany({ where });
    await prisma.subscriber.deleteMany({ where });
    await prisma.doNotSend.deleteMany({ where });
  };
  beforeEach(async () => {
    now = T0;
    dispatch = true;
    mailbox.clear();
    await clean();
  }, 60_000); // after the test with 50,000 readers
  afterAll(async () => {
    if (!app) return;
    await clean();
    await prisma.publication.deleteMany({ where: { slug: { startsWith: runId } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${runId}.test` } } });
    await app.close();
  }, 60_000);

  describe('adding readers', () => {
    it('shows 320 chosen, 48 skipped and 272 entering, and then adds exactly those at the first step', async () => {
      const f = await flow();
      const everyone = await readers(320);
      for (const sub of everyone.slice(0, 48)) await enter(f, sub);
      const chosen = await segment(everyone);

      const { body: shown } = await preview(f, { segmentId: chosen }).expect(200);
      expect(shown).toEqual({
        revision: (await automation(f)).revision,
        chosen: 320, skipped: 48, entering: 272, skippedByReason: { already_enrolled: 48 },
        selectionId: expect.any(String),
        expiresAt: later(15 * MINUTE).toISOString(),
      });
      expect(await prisma.automationEnrollment.count({ where: { automationId: f.automationId } })).toBe(48);

      const { body: added } = await (await add(f, shown.selectionId));
      expect(added).toEqual({
        operationId: expect.any(String), automationId: f.automationId, revision: shown.revision,
        chosen: 320, skipped: 48, entering: 272, skippedByReason: { already_enrolled: 48 },
      });
      expect(await operation(f, added.operationId)).toMatchObject({
        kind: 'MANUAL_ADD', status: 'PENDING', total: 272, pending: 272, excludedAtActivation: { already_enrolled: 48 }, createdAt: T0.toISOString(),
      });
      while (await admission.runPass(now));
      expect(await operation(f, added.operationId)).toMatchObject({ status: 'COMPLETED', enrolled: 272, skipped: 0, pending: 0 });
      const entered = await prisma.automationEnrollment.findMany({ where: { automationId: f.automationId, entryKind: 'MANUAL_ADD' } });
      expect(entered).toHaveLength(272);
      expect(new Set(entered.map((e) => `${e.versionId} ${e.generationId} ${e.currentStepId} ${e.enteredAt.toISOString()}`))).toEqual(
        new Set([`${f.versionId} ${f.generationId} email_1 ${T0.toISOString()}`]),
      );
    });

    it('adds one reader, who gets the first email today', async () => {
      const f = await flow();
      const sub = await reader();
      const { body: shown } = await preview(f, { subscriberId: sub.id }).expect(200);
      expect(shown).toMatchObject({ chosen: 1, entering: 1, skipped: 0, skippedByReason: {} });
      expect((await add(f, shown.selectionId)).status).toBe(202);
      await drain();
      expect(mailbox.filter({ to: sub.email })).toHaveLength(1);
      expect(await preview(f, { subscriberId: sub.id }).then((r) => r.body)).toMatchObject({
        entering: 0, skippedByReason: { already_enrolled: 1 }, selectionId: null, expiresAt: null,
      });
    });

    it.each(['COMPLETED', 'REMOVED'] as const)('reserves signup for a manual run that was %s', async (status) => {
      const f = await flow(status === 'COMPLETED' ? ([one]) => [next(one, null)] : undefined, { reEntry: 'EVERY_TIME' });
      const sub = await reader({ createdAt: later(-DAY) });
      const shown = await preview(f, { subscriberId: sub.id }).expect(200);
      expect((await add(f, shown.body.selectionId)).status).toBe(202);
      await drain();
      const manual = await prisma.automationEnrollment.findFirstOrThrow({ where: { automationId: f.automationId } });
      if (status === 'REMOVED') expect((await takeOut(f, manual.id)).status).toBe(200);

      const recent = await recentSignups(prisma, pub, null, later(-30 * DAY), now, { automationId: f.automationId, reEntry: 'EVERY_TIME' });
      const signal = await signupSignal(f, sub);
      // A backfill that had already frozen this reader must also skip the signup.
      const { id: batchId } = await prisma.automationBatch.create({
        data: { publicationId: pub, ...f, generation: 1, actorId: users.EDITOR.id, kind: 'BACKFILL_30D', totalCount: 1 },
      });
      await prisma.automationBatchMember.create({ data: { batchId, publicationId: pub, subscriberId: sub.id, consentEpoch: 0 } });
      await drain();
      expect(await prisma.automationSignal.findUnique({ where: { id: signal.id } })).toMatchObject({ status: 'SKIPPED', skipReason: 'duplicate_event' });
      expect(await operation(f, batchId)).toMatchObject({ enrolled: 0, skippedByReason: { duplicate_event: 1 } });
      expect(recent.eligible).toBe(0);
      expect(await run(manual.id)).toMatchObject({ eventKey: `signup:${sub.id}`, entryKind: 'MANUAL_ADD', status });
      expect(mailbox.filter({ to: sub.email })).toHaveLength(1);
    });

    it.each(['SIGNAL', 'BACKFILL_30D'] as const)('skips a manual batch when %s admits the signup first', async (kind) => {
      const f = await flow(([one]) => [next(one, null)], { reEntry: 'EVERY_TIME' });
      const sub = await reader({ createdAt: later(-DAY) });
      const shown = await preview(f, { subscriberId: sub.id }).expect(200);
      if (kind === 'SIGNAL') await signupSignal(f, sub);
      else {
        const { id: batchId } = await prisma.automationBatch.create({
          data: { publicationId: pub, ...f, generation: 1, actorId: users.EDITOR.id, kind, totalCount: 1, createdAt: later(-MINUTE) },
        });
        await prisma.automationBatchMember.create({ data: { batchId, publicationId: pub, subscriberId: sub.id, consentEpoch: 0 } });
      }
      expect((await add(f, shown.body.selectionId)).status).toBe(202);
      await drain();
      expect(await prisma.automationEnrollment.findMany({ where: { automationId: f.automationId } })).toMatchObject([
        { entryKind: kind, eventKey: `signup:${sub.id}`, status: 'COMPLETED' },
      ]);
      expect(mailbox.filter({ to: sub.email })).toHaveLength(1);
    });

    it('requires an invoice for a payment-problem automation at preview and confirmation', async () => {
      const f = await flow(undefined, { trigger: { type: 'PAYMENT_PROBLEM' } });
      const sub = await reader();
      const { revision, liveVersionId } = await automation(f);
      const { id: selectionId } = await prisma.automationReaderSelection.create({
        data: { publicationId: pub, automationId: f.automationId, versionId: liveVersionId!, actorId: users.EDITOR.id, subscriberId: sub.id, digest: '0'.repeat(64), expiresAt: later(MINUTE) },
      });
      const error = { status: 409, body: { code: 'manual_add_requires_payment_problem', message: expect.stringContaining('invoice') } };
      expect(await preview(f, { subscriberId: sub.id })).toMatchObject(error);
      expect(await add(f, selectionId, { revision })).toMatchObject(error);
      expect(await prisma.automationBatch.count({ where: { automationId: f.automationId } })).toBe(0);
    });

    it('warns about full paid content when free readers can enter a starts-paying automation by hand', async () => {
      const f = await flow(undefined, { trigger: { type: 'STARTS_PAYING', planId: null } });
      const { graph } = await prisma.automationVersion.findUniqueOrThrow({ where: { id: f.versionId } });
      const workflow = graph as unknown as WorkflowGraph;
      const first = workflow.steps.find((step) => step.id === workflow.first);
      if (first?.type !== 'EMAIL') throw new Error('Expected an email first');
      const { design, subject, preheader } = await prisma.automationEmailRevision.findUniqueOrThrow({
        where: { id: first.emailRevisionId! },
      });
      const { id } = await prisma.automationEmailRevision.create({
        data: {
          publicationId: pub, automationId: f.automationId, stepId: first.id, revision: 2,
          design: design as Prisma.InputJsonObject, subject, preheader, source: { variant: 'FULL', paidPost: true },
        },
      });
      first.emailRevisionId = id;
      await publish(f.automationId, workflow as unknown as Prisma.InputJsonObject, 2);
      const paid = await reader({ tier: 'PAID' });
      const free = await reader();
      const ineligible = await reader({ status: 'UNSUBSCRIBED' });
      const withoutFree = await segment([paid, ineligible]);
      expect((await preview(f, { segmentId: withoutFree }).expect(200)).body.warnings ?? []).toEqual([]);
      const shown = await preview(f, { segmentId: await segment([paid, free, ineligible]) }).expect(200);
      expect(shown.body).toMatchObject({ entering: 2, warnings: [{ code: 'paid_content_for_free_readers', stepId: first.id }] });
      expect((await add(f, shown.body.selectionId)).status).toBe(202);
      await drain();
      expect(await prisma.automationSignal.count({ where: { publicationId: pub } })).toBe(0);
    });

    it('adds readers to a form automation without making proofs or signals', async () => {
      const f = await flow(undefined, { trigger: { type: 'FORM_SUBMITTED', formId: randomUUID() } });
      const sub = await reader();
      const { body } = await preview(f, { subscriberId: sub.id }).expect(200);
      expect((await add(f, body.selectionId)).status).toBe(202);
      await admission.runPass(now);
      expect(await prisma.automationEnrollment.findFirst({ where: { automationId: f.automationId } })).toMatchObject({
        entryKind: 'MANUAL_ADD', subscriberId: sub.id,
      });
      expect(await prisma.automationFormProof.count({ where: { publicationId: pub } })).toBe(0);
      expect(await prisma.automationSignal.count({ where: { publicationId: pub } })).toBe(0);
    });

    it('says why readers are skipped, with the reasons and order of the admission', async () => {
      const [good, gone, blocked, outside, before] = [await reader(), await reader({ status: 'UNSUBSCRIBED' }), await reader(), await reader(), await reader()];
      const audience = await segment([good, gone, blocked, before]);
      // Once inside is enough, whatever the automation's own rule says.
      const f = await flow(undefined, { audience: { type: 'SEGMENT', segmentId: audience }, reEntry: 'EVERY_TIME' });
      await prisma.$executeRaw`
        INSERT INTO do_not_send (publication_id, email_hash, reason)
        VALUES (${pub}::uuid, ${emailHashSql(Prisma.sql`${pub}::uuid`, Prisma.sql`${blocked.email}`)}, 'SUPPRESSED')`;
      await prisma.automationEnrollment.update({ where: { id: await enter(f, before) }, data: { status: 'COMPLETED', endedAt: T0, nextRunAt: null } });
      const everyone = [good, gone, blocked, outside, before];
      const reasons = { subscriber_not_active: 1, do_not_send: 1, not_in_segment: 1, already_enrolled: 1 };
      expect((await preview(f, { segmentId: await segment(everyone) }).expect(200)).body).toMatchObject({
        chosen: 5, entering: 1, skipped: 4, skippedByReason: reasons,
      });

      const { id: batchId } = await prisma.automationBatch.create({
        data: { publicationId: pub, ...f, generation: 1, actorId: users.EDITOR.id, kind: 'MANUAL_ADD', totalCount: 5 },
      });
      await prisma.automationBatchMember.createMany({ data: everyone.map((s) => ({ batchId, publicationId: pub, subscriberId: s.id, consentEpoch: 0 })) });
      await admission.runPass(now);
      expect(await operation(f, batchId)).toMatchObject({ enrolled: 1, skippedByReason: reasons });
    });

    it('refuses a segment that changed since the preview, with the new numbers', async () => {
      const f = await flow();
      const [a, b, c] = await readers(3);
      const chosen = await segment([a, b]);
      const { body: shown } = await preview(f, { segmentId: chosen }).expect(200);

      await join(chosen, [c]);
      const grown = await add(f, shown.selectionId);
      expect(grown).toMatchObject({ status: 409, body: { code: 'preflight_stale', details: { chosen: 3, entering: 3, skipped: 0 } } });
      // One in, one out: the same number, but other readers.
      await prisma.segmentMember.deleteMany({ where: { segmentId: chosen, subscriberId: a.id } });
      expect(await add(f, shown.selectionId)).toMatchObject({ status: 409, body: { code: 'preflight_stale', details: { entering: 2 } } });
      expect(await prisma.automationBatch.count({ where: { publicationId: pub } })).toBe(0);
      expect(await prisma.automationBatchMember.count({ where: { publicationId: pub } })).toBe(0);

      const { body: fresh } = await preview(f, { segmentId: chosen }).expect(200);
      expect((await add(f, fresh.selectionId)).status).toBe(202);
    });

    it('refuses readers who left, also when they came back', async () => {
      const f = await flow();
      const subs = await readers(2);
      const { body: shown } = await preview(f, { segmentId: await segment(subs) }).expect(200);
      await prisma.subscriber.update({ where: { id: subs[0].id }, data: { status: 'UNSUBSCRIBED' } });
      expect(await add(f, shown.selectionId)).toMatchObject({
        status: 409, body: { code: 'preflight_stale', details: { entering: 1, skippedByReason: { subscriber_not_active: 1 } } },
      });
      await prisma.subscriber.update({ where: { id: subs[0].id }, data: { status: 'ACTIVE' } });
      expect(await add(f, shown.selectionId)).toMatchObject({ status: 409, body: { code: 'preflight_stale', details: { entering: 2 } } });
    });

    it('ties a selection to its person, time, version and one use', async () => {
      const f = await flow();
      const sub = await reader();
      const choose = async () => (await preview(f, { subscriberId: sub.id }).expect(200)).body.selectionId as string;

      expect(await add(f, await choose(), { user: 'OWNER' })).toMatchObject({ status: 404, body: { code: 'selection_not_found' } });
      expect(await add(await flow(), await choose())).toMatchObject({ status: 404, body: { code: 'selection_not_found' } });
      expect(await add(f, await choose(), { revision: 99 })).toMatchObject({ status: 409, body: { code: 'version_conflict' } });

      const old = await choose();
      now = later(15 * MINUTE);
      expect(await add(f, old)).toMatchObject({ status: 409, body: { code: 'preflight_stale' } });
      const current = await choose();
      expect(await prisma.automationReaderSelection.count({ where: { id: old } })).toBe(0);

      const { graph } = await prisma.automationVersion.findUniqueOrThrow({ where: { id: f.versionId } });
      await publish(f.automationId, graph as Prisma.InputJsonObject, 2);
      expect(await add(f, current)).toMatchObject({ status: 409, body: { code: 'preflight_stale' } });

      const used = await choose();
      const key = randomUUID();
      // A double click: both at once, and again later.
      const [one, two] = await Promise.all([add(f, used, { key }), add(f, used, { key })]);
      expect([one.status, two.status]).toEqual([202, 202]);
      expect(two.body).toEqual(one.body);
      expect((await add(f, used, { key })).body).toEqual(one.body);
      expect(await add(f, used, { key, revision: 99 })).toMatchObject({ status: 409, body: { code: 'idempotency_mismatch' } });
      expect(await add(f, used)).toMatchObject({ status: 404, body: { code: 'selection_not_found' } });
      expect(await prisma.automationBatch.count({ where: { publicationId: pub } })).toBe(1);
    });

    it('uses a selection once when two tabs confirm it at the same time', async () => {
      const f = await flow();
      const { body: shown } = await preview(f, { segmentId: await segment(await readers(3)) }).expect(200);
      const first = pauseBeforeCommit();
      const one = start(add(f, shown.selectionId));
      await first.ready;
      const two = start(add(f, shown.selectionId));
      await someoneWaits();
      first.release();
      expect((await one).status).toBe(202);
      expect((await two).body.code).toBe('selection_not_found');
      expect(await prisma.automationBatch.count({ where: { publicationId: pub } })).toBe(1);
    });

    it('checks the source: one reader or one segment, calculated, and of this publication', async () => {
      const f = await flow();
      const sub = await reader();
      const theirs = await prisma.subscriber.create({ data: { publicationId: other, email: `them@${runId}.test` } });
      const theirSegment = await prisma.segment.create({ data: { publicationId: other, name: 'Theirs', type: 'MANUAL' } });
      for (const body of [{}, { subscriberId: sub.id, segmentId: randomUUID() }, { subscriberId: 'x' }, { subscriberId: sub.id, email: 'a@b.c' }])
        await preview(f, body).expect(400);
      expect((await preview(f, { subscriberId: theirs.id }).expect(404)).body.code).toBe('subscriber_not_found');
      expect((await preview(f, { segmentId: theirSegment.id }).expect(404)).body.code).toBe('segment_not_found');
      const fresh = await segment([], { type: 'DYNAMIC', rules: { match: 'all', conditions: [{ field: 'status', operator: 'is', value: 'ACTIVE' }], groups: [] } });
      expect((await preview(f, { segmentId: fresh }).expect(409)).body.code).toBe('segment_not_ready');

      const { body: shown } = await preview(f, { subscriberId: sub.id }).expect(200);
      const theirPath = { user: 'OTHER', publicationId: other } as const;
      await call('post', `/automations/${f.automationId}/readers/preview`, { subscriberId: theirs.id }, theirPath).expect(404);
      await call('post', `/automations/${f.automationId}/readers`, { selectionId: shown.selectionId, expectedRevision: 1 }, theirPath).expect(404);
      await preview(f, { subscriberId: sub.id }, { user: 'OTHER' }).expect(404);
    });

    it('works only while the automation is on, and turning it off stops the rest of the batch', async () => {
      for (const [mode, reason] of [['FINISH', 'generation_closed'], ['STOP', 'generation_canceled'], ['DELETE', 'automation_deleted']] as const) {
        const f = await flow();
        const { body: shown } = await preview(f, { segmentId: await segment(await readers(150)) }).expect(200);
        const { body: kept } = await preview(f, { subscriberId: (await reader()).id }).expect(200);
        const { operationId } = (await add(f, shown.selectionId)).body;
        await admission.runPass(now); // the first 100
        if (mode === 'DELETE')
          await call('delete', `/automations/${f.automationId}`, undefined, { ifMatch: `${(await automation(f)).revision}` }).expect(200);
        else expect((await turnOff(f, mode)).status).toBe(200);
        while (await admission.runPass(now));
        const left = await prisma.automationBatchMember.groupBy({ by: ['skipReason'], where: { batchId: operationId }, _count: true, orderBy: { skipReason: 'asc' } });
        expect(left).toEqual([{ skipReason: reason, _count: 50 }, { skipReason: null, _count: 100 }]);
        expect(await add(f, kept.selectionId)).toMatchObject(
          mode === 'DELETE' ? { status: 404, body: { code: 'automation_not_found' } } : { status: 409, body: { code: 'not_on' } },
        );
        if (mode !== 'DELETE') expect((await preview(f, { subscriberId: (await reader()).id }).expect(409)).body.code).toBe('not_on');
      }
    });

    it('is either before or after a turn-off at the same moment', async () => {
      const f = await flow();
      const { body: shown } = await preview(f, { segmentId: await segment(await readers(3)) }).expect(200);
      const adding = pauseBeforeCommit();
      const added = start(add(f, shown.selectionId));
      await adding.ready;
      const off = start(turnOff(f, 'STOP'));
      await someoneWaits();
      adding.release();
      expect((await added).status).toBe(202);
      expect((await off).status).toBe(200);
      while (await admission.runPass(now));
      expect(await prisma.automationEnrollment.count({ where: { publicationId: pub } })).toBe(0);

      const g = await flow();
      const { body: again } = await preview(g, { subscriberId: (await reader()).id }).expect(200);
      const stopping = pauseBeforeCommit();
      const stopped = start(turnOff(g, 'FINISH'));
      await stopping.ready;
      const late = start(add(g, again.selectionId, { revision: 1 }));
      await someoneWaits();
      stopping.release();
      expect((await stopped).status).toBe(200);
      expect(await late).toMatchObject({ status: 409, body: { code: 'not_on' } });
    });

    it('leaves out readers who unsubscribe or are deleted between the confirmation and their turn', async () => {
      const f = await flow();
      const [a, b, c] = await readers(3);
      const { body: shown } = await preview(f, { segmentId: await segment([a, b, c]) }).expect(200);
      const { operationId } = (await add(f, shown.selectionId)).body;
      await bulk('unsubscribe', [a]);
      await bulk('delete', [b]);
      while (await admission.runPass(now));
      expect(await operation(f, operationId)).toMatchObject({
        status: 'COMPLETED', total: 3, enrolled: 1, skippedByReason: { subscriber_not_active: 1, subscriber_deleted: 1 },
      });
    });

    it('forgets a selection with its reader or segment', async () => {
      const f = await flow();
      const sub = await reader();
      const chosen = await segment([sub]);
      const { body: bySegment } = await preview(f, { segmentId: chosen }).expect(200);
      const { body: byReader } = await preview(f, { subscriberId: sub.id }).expect(200);
      await prisma.segment.delete({ where: { id: chosen } });
      await prisma.subscriber.delete({ where: { id: sub.id } });
      for (const { selectionId } of [bySegment, byReader]) expect((await add(f, selectionId)).body.code).toBe('selection_not_found');
    });

    it('skips the selection being confirmed when another preview cleans up expired selections', async () => {
      const f = await flow();
      const sub = await reader();
      const { body: shown } = await preview(f, { subscriberId: sub.id }).expect(200);
      const other = await reader();
      const { body: expired } = await preview(f, { subscriberId: other.id }).expect(200);
      let adding!: ReturnType<typeof add>;
      await prisma.$transaction(async (tx) => {
        // The batch insert waits here, after the selection was read and before creating any members.
        await tx.$queryRaw`SELECT id FROM automation_activation_generations WHERE id = ${f.generationId}::uuid FOR UPDATE`;
        adding = start(add(f, shown.selectionId, { revision: shown.revision }));
        await someoneWaits();
        now = later(15 * MINUTE);
        expect((await preview(f, { subscriberId: other.id })).status).toBe(200);
        expect(await prisma.automationReaderSelection.count({ where: { id: expired.selectionId } })).toBe(0);
      });
      expect((await adding).status).toBe(202);
    });

    it('finishes confirmation when segment deletion waits on the selection', async () => {
      const f = await flow();
      const chosen = await segment([await reader()]);
      const { body: shown } = await preview(f, { segmentId: chosen }).expect(200);
      const confirming = pauseBeforeCommit();
      const added = start(add(f, shown.selectionId, { revision: shown.revision }));
      await confirming.ready;
      let deleting: Promise<unknown> | undefined;
      try {
        deleting = start(prisma.segment.delete({ where: { id: chosen } }));
        await someoneWaits();
      } finally {
        confirming.release();
        await deleting;
      }
      const result = await added;
      expect(result.status).toBe(202);
      while (await admission.runPass(now));
      expect(await operation(f, result.body.operationId)).toMatchObject({ status: 'COMPLETED', enrolled: 1 });
    });

    it.each(['subscriber', 'segment'] as const)('answers not found when preview waits for a deleted %s', async (source) => {
      const f = await flow();
      const sub = await reader();
      const chosen = await segment([sub]);
      const deletion = pauseBeforeCommit();
      const deleting = source === 'subscriber'
        ? bulk('delete', [sub])
        : prisma.$transaction((tx) => tx.segment.delete({ where: { id: chosen } }));
      await deletion.ready;
      const pending = start(preview(f, source === 'subscriber' ? { subscriberId: sub.id } : { segmentId: chosen }));
      try {
        await someoneWaits();
      } finally {
        deletion.release();
        await deleting;
      }
      expect(await pending).toMatchObject({ status: 404, body: { code: `${source}_not_found` } });
      expect(await prisma.automationReaderSelection.count({ where: { automationId: f.automationId } })).toBe(0);
    });

    it('refuses someone who lost their role while the request waited', async () => {
      const f = await flow();
      const source = { subscriberId: (await reader()).id };
      const { body: shown } = await preview(f, source).expect(200);
      const id = await enter(f);
      const { revision } = await run(id);
      const where = { publicationId_userId: { publicationId: pub, userId: users.EDITOR.id } };
      for (const request of [
        () => preview(f, source),
        () => add(f, shown.selectionId, { revision: 1 }),
        () => sendNext(f, id, 'email_2', { revision }),
        () => takeOut(f, id, { revision }),
      ]) {
        let waiting!: Promise<{ status: number }>;
        await prisma.$transaction(async (tx) => {
          await tx.publicationMember.update({ where, data: { role: 'WRITER' } });
          waiting = start(request());
          await someoneWaits();
        });
        expect((await waiting).status).toBe(403);
        await prisma.publicationMember.update({ where, data: { role: 'EDITOR' } });
      }
      expect(await prisma.automationBatch.count({ where: { publicationId: pub } })).toBe(0);
      expect((await run(id)).revision).toBe(revision);
    });

    it('adds a segment of 50,000 readers', async () => {
      const f = await flow();
      const chosen = await segment();
      await prisma.$executeRaw`
        WITH made AS (
          INSERT INTO subscribers (id, publication_id, email, source, updated_at)
          SELECT gen_random_uuid(), ${pub}::uuid, 'many-' || g || '@' || ${runId} || '.test', 'WEBSITE'::"SubscriberSource", now()
          FROM generate_series(1, 50000) g
          RETURNING id
        )
        INSERT INTO segment_members (publication_id, segment_id, subscriber_id) SELECT ${pub}::uuid, ${chosen}::uuid, id FROM made`;
      await prisma.$executeRaw`ANALYZE subscribers, segment_members`;
      const timed = async <T>(work: () => Promise<T>) => {
        const from = performance.now();
        return { result: await work(), ms: Math.round(performance.now() - from) };
      };
      const shown = await timed(() => start(preview(f, { segmentId: chosen }).expect(200)));
      expect(shown.result.body).toMatchObject({ chosen: 50_000, entering: 50_000 });
      const added = await timed(() => add(f, shown.result.body.selectionId));
      expect(added.result.status).toBe(202);
      const admitted = await timed(async () => {
        while (await admission.runPass(now));
      });
      expect(await operation(f, added.result.body.operationId)).toMatchObject({ status: 'COMPLETED', enrolled: 50_000 });
      console.info(`[50k readers by hand] preview=${shown.ms}ms, confirm=${added.ms}ms, entering=${admitted.ms}ms`);
    }, 180_000);
  });

  describe('sending the next email now', () => {
    /** A reader who got email 1 and waits for email 2. */
    const waiting = async (steps?: (own: WorkflowStep[]) => WorkflowStep[]) => {
      const f = await flow(steps);
      const id = await enter(f);
      await drain();
      expect(mailbox.mails).toHaveLength(1);
      return { f, id, email: (await run(id)).subscriber.email };
    };
    const subjects = (address: string) => mailbox.filter({ to: address }).length;

    it('sends it once, and counts the next wait from then', async () => {
      const { f, id, email } = await waiting();
      now = later(DAY);
      const { revision } = await run(id);
      const res = await sendNext(f, id, 'email_2');
      expect(res).toMatchObject({ status: 200, body: { enrollmentId: id, stepId: 'email_2', revision: revision + 1, dueAt: now.toISOString() } });
      const ended = (await run(id)).steps.find((s) => s.stepType === 'WAIT')!;
      expect(ended).toMatchObject({
        state: 'COMPLETED', startedAt: T0, dueAt: now, completedAt: now,
        metadata: expect.objectContaining({ endedByHand: true, plannedDueAt: later(2 * DAY).toISOString() }),
      });
      await drain();
      expect(subjects(email)).toBe(2);
      // The original day 2 brings no second copy, and the three days count from day 1.
      now = later(2 * DAY);
      await drain();
      expect(subjects(email)).toBe(2);
      now = later(4 * DAY - 1);
      await drain();
      expect(subjects(email)).toBe(2);
      now = later(4 * DAY);
      await drain();
      expect(subjects(email)).toBe(3);
      expect(await run(id)).toMatchObject({ status: 'COMPLETED' });
    });

    it('counts the next wait from the real send, when that comes later', async () => {
      const { f, id, email } = await waiting();
      expect((await sendNext(f, id, 'email_2')).status).toBe(200);
      dispatch = false;
      await drain();
      expect(await run(id)).toMatchObject({ currentStepId: 'email_2', holdReason: 'dispatch_disabled' });
      now = later(DAY);
      dispatch = true;
      await drain();
      expect(subjects(email)).toBe(2);
      expect((await run(id)).steps.at(-1)).toMatchObject({ stepType: 'WAIT', startedAt: later(DAY), dueAt: later(4 * DAY) });
    });

    it('skips several waits, also ones that have not started', async () => {
      const { f, id, email } = await waiting(([one, , two]) => [next(one, 'w1'), wait('w1', 'w2'), wait('w2', two.id), next(two, null)]);
      now = later(DAY);
      expect((await sendNext(f, id, 'email_2')).status).toBe(200);
      const steps = (await run(id)).steps.filter((s) => s.stepType === 'WAIT');
      expect(steps.map((s) => [s.stepId, s.state, s.dueAt])).toEqual([['w1', 'COMPLETED', now], ['w2', 'COMPLETED', now]]);
      await drain();
      expect(subjects(email)).toBe(2);
      expect((await run(id)).status).toBe('COMPLETED');
    });

    it('works when the first step is a wait that no worker has looked at', async () => {
      const f = await flow(([one]) => [wait('w', one.id), next(one, null)]);
      const id = await enter(f);
      now = later(MINUTE);
      expect((await sendNext(f, id, 'email_1')).status).toBe(200);
      expect((await run(id)).steps).toMatchObject([{ stepId: 'w', startedAt: T0, dueAt: now }]);
      await drain();
      expect((await run(id)).status).toBe('COMPLETED');
      expect(mailbox.mails).toHaveLength(1);
    });

    it.each([false, true])('keeps an overdue wait’s original end (recorded: %s)', async (recorded) => {
      const f = await flow(([one]) => [wait('w', one.id), next(one, null)]);
      const id = await enter(f);
      if (recorded) await engine.runPass(now);
      now = later(3 * DAY);
      expect((await sendNext(f, id, 'email_1')).status).toBe(200);
      expect((await run(id)).steps).toMatchObject([{
        stepId: 'w', startedAt: T0, dueAt: later(2 * DAY), completedAt: now,
        metadata: expect.objectContaining({ endedByHand: true, plannedDueAt: later(2 * DAY).toISOString() }),
      }]);
    });

    it('never jumps over a check or a tag, and refuses when no email is next', async () => {
      const tag = await prisma.tag.create({ data: { publicationId: pub, name: `tag ${++people}` } });
      const check = { id: 'c', type: 'CHECK', rule: { type: 'PAID', planId: randomUUID() }, yes: 'email_2', no: 'email_2' } as unknown as WorkflowStep;
      const adding = { id: 't', type: 'ADD_TAG', tagId: tag.id, next: 'email_2' } as unknown as WorkflowStep;
      const cases: [(own: WorkflowStep[]) => WorkflowStep[], string, object][] = [
        [([one, , two]) => [next(one, 'w'), wait('w', 'c'), check, next(two, null)], 'next_email_unclear', { stepId: 'c' }],
        [([one, , two]) => [next(one, 'w'), wait('w', 't'), adding, next(two, null)], 'next_email_unclear', { stepId: 't' }],
        [([one, , two]) => [next(one, 'c'), check, next(two, null)], 'next_email_unclear', { stepId: 'c' }], // held: the plan is gone
        [([one]) => [next(one, 'w'), wait('w', null)], 'no_next_email', {}],
        [([one]) => [next(one, 'w'), wait('w', 'end'), { id: 'end', type: 'END' }], 'no_next_email', {}],
      ];
      for (const [steps, code, details] of cases) {
        const f = await flow(steps);
        const id = await enter(f);
        await drain();
        const before = await run(id);
        const res = await sendNext(f, id, 'email_2');
        expect(res).toMatchObject({ status: 409, body: { code } });
        expect(res.body.details ?? {}).toEqual(details);
        expect(await run(id)).toEqual(before);
      }
    });

    it('refuses an email that is already due, another email, and an old revision', async () => {
      const f = await flow();
      const id = await enter(f);
      expect((await sendNext(f, id, 'email_1')).body.code).toBe('email_already_due'); // not looked at yet
      await engine.runPass(now);
      expect((await sendNext(f, id, 'email_1')).body.code).toBe('email_already_due'); // queued
      await drain();
      expect(await sendNext(f, id, 'email_3')).toMatchObject({ status: 409, body: { code: 'next_email_changed', details: { nextEmailStepId: 'email_2' } } });
      const { revision } = await run(id);
      expect(await sendNext(f, id, 'email_2', { revision: revision - 1 })).toMatchObject({
        status: 409, body: { code: 'version_conflict', details: { currentRevision: revision } },
      });
      expect(await sendNext(f, randomUUID(), 'email_2', { revision: 1 })).toMatchObject({ status: 404, body: { code: 'enrollment_not_found' } });
      expect(await sendNext(await flow(), id, 'email_2')).toMatchObject({ status: 404 });
      await call('post', `/automations/${f.automationId}/readers/${id}/send-next`, { expectedEnrollmentRevision: revision, expectedStepId: 'email_2' }, {
        user: 'OTHER', publicationId: other,
      }).expect(404);
      expect(mailbox.mails).toHaveLength(1);
    });

    it('sends one email for a double click, with one key or two', async () => {
      const { f, id, email } = await waiting();
      const { revision } = await run(id);
      const key = randomUUID();
      const [a, b] = await Promise.all([sendNext(f, id, 'email_2', { key, revision }), sendNext(f, id, 'email_2', { key, revision })]);
      expect([a.status, b.status]).toEqual([200, 200]);
      expect(b.body).toEqual(a.body);
      expect((await sendNext(f, id, 'email_2', { revision })).body.code).toBe('version_conflict');
      expect((await sendNext(f, id, 'email_2')).body.code).toBe('email_already_due');
      await drain();
      expect(subjects(email)).toBe(2);
      expect((await sendNext(f, id, 'email_2', { key, revision })).body).toEqual(a.body);
      await drain();
      expect(subjects(email)).toBe(2);
    });

    it('makes one delivery for simultaneous send-next requests with different keys', async () => {
      const { f, id } = await waiting();
      const { revision } = await run(id);
      const transport = vi.spyOn(mailbox, 'send');
      try {
        const firstCommit = pauseBeforeCommit();
        const first = start(sendNext(f, id, 'email_2', { key: randomUUID(), revision }));
        await firstCommit.ready;
        const second = start(sendNext(f, id, 'email_2', { key: randomUUID(), revision }));
        try {
          await someoneWaits();
        } finally {
          firstCommit.release();
        }
        const results = await Promise.all([first, second]);
        expect(results.map(({ status }) => status).sort((a, b) => a - b)).toEqual([200, 409]);
        expect(results.find(({ status }) => status === 409)?.body.code).toBe('version_conflict');
        await drain();
        expect((await run(id)).deliveries.filter((delivery) => delivery.stepId === 'email_2')).toMatchObject([{ state: 'ACCEPTED' }]);
        expect(transport).toHaveBeenCalledTimes(1);
      } finally {
        transport.mockRestore();
      }
    });

    it.each(['claimed', 'rendering', 'in flight'] as const)('refuses send next while the sender has the email %s', async (phase) => {
      const f = await flow();
      const id = await enter(f);
      await engine.runPass(now);
      const reached = Promise.withResolvers<void>();
      const resume = Promise.withResolvers<void>();
      const internals = sender as unknown as { process: (...args: unknown[]) => Promise<void> };
      const block = <Args extends unknown[], Result>(real: (...args: Args) => Promise<Result>) => async (...args: Args) => {
        reached.resolve();
        await resume.promise;
        return real(...args);
      };
      const process = internals.process.bind(sender);
      const render = mail.render.bind(mail);
      const send = mailbox.send.bind(mailbox);
      const transport = vi.spyOn(mailbox, 'send');
      const barrier = phase === 'claimed'
        ? vi.spyOn(internals, 'process').mockImplementationOnce(block(process))
        : phase === 'rendering'
          ? vi.spyOn(mail, 'render').mockImplementationOnce(block(render))
          : transport.mockImplementationOnce(block(send));
      const working = sender.work(now);
      try {
        await reached.promise;
        expect(await sendNext(f, id, 'email_1')).toMatchObject({ status: 409, body: { code: 'email_already_due' } });
        expect((await run(id)).deliveries).toMatchObject([{ state: phase === 'in flight' ? 'SENDING' : 'QUEUED', leaseToken: expect.any(String) }]);
      } finally {
        resume.resolve();
        await working;
        const calls = transport.mock.calls.length;
        barrier.mockRestore();
        transport.mockRestore();
        expect(calls).toBe(1);
      }
      await drain();
      expect((await run(id)).deliveries).toMatchObject([{ state: 'ACCEPTED' }]);
    });

    it('sends once when the wait ends at the same moment, whoever is first', async () => {
      const first = await waiting();
      const { revision } = await run(first.id);
      now = later(2 * DAY);
      // The worker has claimed the run and is about to save the end of the wait.
      const claimed = Promise.withResolvers<void>();
      const go = Promise.withResolvers<void>();
      const internals = engine as unknown as { run: (...args: unknown[]) => Promise<void> };
      const real = internals.run.bind(engine);
      const spy = vi.spyOn(internals, 'run').mockImplementationOnce(async (...args) => {
        claimed.resolve();
        await go.promise;
        return real(...args);
      });
      const pass = engine.runPass(now);
      await claimed.promise;
      expect((await sendNext(first.f, first.id, 'email_2', { revision })).body.code).toBe('version_conflict');
      expect((await sendNext(first.f, first.id, 'email_2')).body.code).toBe('busy');
      go.resolve();
      await pass;
      spy.mockRestore();
      await drain();
      expect(subjects(first.email)).toBe(2);

      now = T0;
      mailbox.clear();
      const second = await waiting();
      now = later(2 * DAY);
      const command = pauseBeforeCommit();
      const sent = start(sendNext(second.f, second.id, 'email_2'));
      await command.ready;
      expect(await engine.runPass(now)).toBe(0); // passes over the locked run
      command.release();
      expect((await sent).status).toBe(200);
      await drain();
      expect(subjects(second.email)).toBe(2);
    });

    it('answers a check about the wait from the time it really lasted', async () => {
      const steps = ([one, , two]: WorkflowStep[]) => [
        next(one, 'w'), wait('w', two.id), next(two, 'c'),
        { id: 'c', type: 'CHECK', rule: { type: 'OPENED', emailStepId: one.id, waitStepId: 'w' }, yes: null, no: null } as unknown as WorkflowStep,
      ];
      for (const [openedAt, decision] of [[later(DAY - MINUTE), 'yes'], [later(DAY + MINUTE), 'no']] as const) {
        now = T0;
        mailbox.clear();
        const { f, id } = await waiting(steps);
        const [sent] = (await run(id)).deliveries;
        await prisma.automationDelivery.update({ where: { id: sent.id }, data: { trackOpens: true } });
        await prisma.automationObservation.create({
          data: { publicationId: pub, deliveryId: sent.id, kind: 'OPENED', linkKey: '', occurredAt: openedAt, receivedAt: openedAt },
        });
        now = later(DAY);
        expect((await sendNext(f, id, 'email_2')).status).toBe(200);
        now = later(DAY + 2 * MINUTE);
        await drain();
        expect((await run(id)).steps.find((s) => s.stepId === 'c')).toMatchObject({ state: 'COMPLETED', decision });
      }
    });

    it('works while the automation finishes, but not while it is paused, deleted or without the reader', async () => {
      const finishing = await waiting();
      expect((await turnOff(finishing.f, 'FINISH')).status).toBe(200);
      expect((await sendNext(finishing.f, finishing.id, 'email_2')).status).toBe(200);
      await drain();
      expect(subjects(finishing.email)).toBe(2);
      const off = await turnOff(finishing.f, 'STOP');
      expect((await sendNext(finishing.f, finishing.id, 'email_3')).body.code).toBe('automation_paused');
      await call('post', `/automations/${finishing.f.automationId}/undo`, { expectedRevision: off.body.revision, token: off.body.undo.token }).expect(200);
      expect((await sendNext(finishing.f, finishing.id, 'email_3')).status).toBe(200);
      await drain();
      expect(subjects(finishing.email)).toBe(3);

      mailbox.clear();
      const left = await waiting();
      const { revision } = await run(left.id);
      // An unsubscribe that commits first. The reader's row makes the command wait.
      let command!: Promise<{ body: { code: string } }>;
      await prisma.$transaction(async (tx) => {
        await tx.subscriber.update({ where: { id: (await run(left.id)).subscriberId }, data: { status: 'UNSUBSCRIBED' } });
        command = start(sendNext(left.f, left.id, 'email_2', { revision }));
        await someoneWaits();
      });
      expect((await command).body.code).toBe('reader_not_inside');
      await call('delete', `/automations/${left.f.automationId}`, undefined, { ifMatch: `${(await automation(left.f)).revision}` }).expect(200);
      expect(await sendNext(left.f, left.id, 'email_2')).toMatchObject({ status: 404, body: { code: 'automation_not_found' } });
      await drain();
      expect(subjects(left.email)).toBe(1);
    });
  });

  describe('taking a reader out', () => {
    it('ends that run only, and keeps the reader, the history and other runs', async () => {
      const [f, g] = [await flow(), await flow()];
      const sub = await reader();
      const [id, elsewhere, neighbour] = [await enter(f, sub), await enter(g, sub), await enter(f)];
      await drain();
      now = later(DAY);
      const { revision } = await run(id);
      const key = randomUUID();
      const [one, two] = await Promise.all([takeOut(f, id, { key, revision }), takeOut(f, id, { key, revision })]);
      expect(one).toMatchObject({
        status: 200, body: { enrollmentId: id, status: 'REMOVED', revision: revision + 1, endedAt: now.toISOString(), emailBeingSent: false },
      });
      expect(two.body).toEqual(one.body);

      const ended = await run(id);
      expect(ended).toMatchObject({
        status: 'REMOVED', reason: 'taken_out', endedAt: now, revision: revision + 1, currentStepId: null, nextRunAt: null,
        deliveries: [{ state: 'ACCEPTED' }], subscriber: { status: 'ACTIVE' },
      });
      expect(ended.steps.map((s) => s.state)).toEqual(['COMPLETED', 'CANCELED']);
      expect((await takeOut(f, id)).body.code).toBe('reader_not_inside');
      expect((await run(elsewhere)).status).toBe('RUNNING');
      expect((await run(neighbour)).status).toBe('RUNNING');
      now = later(9 * DAY);
      await drain();
      expect((await run(id)).deliveries).toHaveLength(1);
      expect((await preview(f, { subscriberId: sub.id }).expect(200)).body.skippedByReason).toEqual({ already_enrolled: 1 });
    });

    it('is a way out for held runs, and for the last reader of an automation that finishes', async () => {
      for (const rule of [{ type: 'PAID', planId: randomUUID() }, { type: 'IN_SEGMENT', segmentId: randomUUID() }, { type: 'OPENED', emailStepId: 'email_1' }]) {
        const f = await flow(([one]) => [next(one, 'w'), wait('w', 'c'), { id: 'c', type: 'CHECK', rule, yes: null, no: null } as unknown as WorkflowStep]);
        const id = await enter(f);
        await drain();
        await prisma.automationDelivery.updateMany({ where: { enrollmentId: id }, data: { trackOpens: false } });
        now = later(2 * DAY, now);
        await drain();
        expect((await run(id)).holdReason).toBe({ PAID: 'plan_not_found', IN_SEGMENT: 'segment_not_found', OPENED: 'open_tracking_off' }[rule.type]);
        expect((await turnOff(f, 'FINISH')).status).toBe(200);
        expect((await takeOut(f, id)).status).toBe(200);
        expect(await run(id)).toMatchObject({ status: 'REMOVED', reason: 'taken_out', holdReason: null, heldAt: null });
        expect(await prisma.automationActivationGeneration.findUniqueOrThrow({ where: { id: f.generationId } })).toMatchObject({ draining: false });
      }
    });

    it('sends nothing when the email was ready but not handed over', async () => {
      const f = await flow();
      const id = await enter(f);
      await engine.runPass(now);
      const ready = Promise.withResolvers<void>();
      const go = Promise.withResolvers<void>();
      const turn = vi.spyOn(mail, 'turn').mockImplementationOnce(() => (ready.resolve(), go.promise));
      const working = sender.work(now);
      await ready.promise;
      expect((await takeOut(f, id)).body.emailBeingSent).toBe(false);
      go.resolve();
      await working;
      turn.mockRestore();
      await drain();
      expect(mailbox.mails).toHaveLength(0);
      expect(await run(id)).toMatchObject({ status: 'REMOVED', deliveries: [{ state: 'CANCELED', attempts: 1 }] });
    });

    it('records an email that was already on its way, and sends no more', async () => {
      for (const refused of [null, 429, 403]) {
        mailbox.clear();
        const f = await flow();
        const id = await enter(f);
        await engine.runPass(now);
        const handed = Promise.withResolvers<void>();
        const go = Promise.withResolvers<void>();
        const real = mail.send.bind(mail);
        const spy = vi.spyOn(mail, 'send').mockImplementationOnce(async (...args) => {
          handed.resolve();
          await go.promise;
          return real(...args);
        });
        if (refused) mailbox.failNext(new MailProviderError({ provider: 'ses', status: refused }));
        const working = sender.work(now);
        await handed.promise;
        expect(await takeOut(f, id)).toMatchObject({ status: 200, body: { emailBeingSent: true } });
        go.resolve();
        await working;
        spy.mockRestore();
        expect((await run(id)).deliveries).toMatchObject([{ state: refused ? 'CANCELED' : 'ACCEPTED' }]);
        now = later(9 * DAY, now);
        await drain();
        expect(mailbox.mails).toHaveLength(refused ? 0 : 1);
        expect(await run(id)).toMatchObject({
          status: 'REMOVED', reason: 'taken_out', deliveries: [{ state: refused ? 'CANCELED' : 'ACCEPTED' }],
        });
      }
    });

    it('is either before or after a step of the engine', async () => {
      const f = await flow();
      const early = await enter(f);
      const internals = engine as unknown as { claim: (at: Date) => Promise<object[]>; run: (claim: object, clock: () => Date) => Promise<void> };
      const [claim] = await internals.claim(now);
      expect((await takeOut(f, early)).status).toBe(200); // the worker has it, but did nothing yet
      await internals.run(claim, () => now);
      expect(await run(early)).toMatchObject({ status: 'REMOVED', steps: [], deliveries: [] });

      const late = await enter(f);
      const [second] = await internals.claim(now);
      const { revision } = await run(late);
      const step = pauseBeforeCommit();
      const working = internals.run(second, () => now);
      await step.ready;
      const out = start(takeOut(f, late, { revision }));
      await someoneWaits();
      step.release();
      await working;
      expect((await out).body.code).toBe('version_conflict'); // the step came first
      expect((await takeOut(f, late)).status).toBe(200);
      await drain();
      expect(mailbox.mails).toHaveLength(0);
      expect(await run(late)).toMatchObject({ status: 'REMOVED', deliveries: [{ state: 'CANCELED' }] });
    });

    it.each([false, true])('refuses reader commands after cancellation is final (sweep recorded: %s)', async (canceled) => {
      const f = await flow(([one]) => [wait('w', one.id), next(one, null)]);
      const id = await enter(f);
      expect((await turnOff(f, 'STOP')).status).toBe(200);
      now = later(30_000);
      if (canceled) await prisma.automationActivationGeneration.update({
        where: { id: f.generationId }, data: { canceled: true, pendingCancelUntil: null },
      });
      expect(await sendNext(f, id, 'email_1')).toMatchObject({ status: 409, body: { code: 'reader_not_inside' } });
      expect(await takeOut(f, id)).toMatchObject({ status: 409, body: { code: 'reader_not_inside' } });
      expect((await run(id)).status).toBe('RUNNING');
    });

    it('cancels a late handoff after take-out without touching the provider', async () => {
      const f = await flow();
      const id = await enter(f);
      await engine.runPass(now);
      const real = prisma.$transaction.bind(prisma) as (...args: unknown[]) => Promise<unknown>;
      const spy = vi.spyOn(prisma, '$transaction').mockImplementation((async (...args: unknown[]) => {
        const result = await real(...args);
        if ((await run(id)).deliveries[0].state === 'SENDING') {
          spy.mockRestore();
          expect((await takeOut(f, id)).status).toBe(200);
          now = later(MINUTE);
        }
        return result;
      }) as unknown as typeof prisma.$transaction);
      await sender.work();
      expect(await run(id)).toMatchObject({ status: 'REMOVED', deliveries: [{ state: 'CANCELED', leaseToken: null }] });
      expect(mailbox.mails).toHaveLength(0);
    });

    it('stays out when a turn-off is undone', async () => {
      const f = await flow();
      const [out, stays] = [await enter(f), await enter(f)];
      await drain();
      const off = await turnOff(f, 'STOP');
      now = later(MINUTE / 4);
      expect((await takeOut(f, out)).status).toBe(200);
      const { body } = await call('post', `/automations/${f.automationId}/undo`, { expectedRevision: off.body.revision, token: off.body.undo.token }).expect(200);
      expect(body.restored.activeRunsResumed).toBe(1);
      expect(body.notRestored.endedDuringWindowRuns).toBe(1);
      now = later(2 * DAY);
      await drain();
      expect((await run(out)).deliveries).toHaveLength(1);
      expect((await run(stays)).deliveries).toHaveLength(2);
    });

    it('keeps the first reason when the reader leaves at the same time', async () => {
      const f = await flow();
      const id = await enter(f);
      const { revision, subscriber } = await run(id);
      const own = await segment([subscriber]);
      const leaving = () => call('post', `/segments/${own}/bulk`, { action: 'unsubscribe', confirmed: true }, { user: 'OWNER' });
      const unsubscribe = pauseBeforeCommit();
      const left = start(leaving());
      await unsubscribe.ready;
      const out = start(takeOut(f, id, { revision }));
      await someoneWaits();
      unsubscribe.release();
      expect((await left).status).toBeLessThan(300);
      expect((await out).body.code).toBe('reader_not_inside');
      expect(await run(id)).toMatchObject({ status: 'EXITED', reason: 'unsubscribed' });

      const second = await enter(f);
      const secondReader = (await run(second)).subscriberId;
      const taking = pauseBeforeCommit();
      const taken = start(takeOut(f, second));
      await taking.ready;
      const deleted = start(bulk('delete', [{ id: secondReader }]));
      await someoneWaits();
      taking.release();
      expect((await taken).status).toBe(200);
      await deleted;
      expect(await prisma.automationEnrollment.count({ where: { id: second } })).toBe(0);
    });

    it('needs the current revision, the right automation and the right publication', async () => {
      const f = await flow();
      const id = await enter(f);
      const { revision } = await run(id);
      await call('delete', `/automations/${f.automationId}/readers/${id}`).expect(400);
      expect(await takeOut(f, id, { revision: revision + 1 })).toMatchObject({ status: 409, body: { code: 'version_conflict', details: { currentRevision: revision } } });
      expect((await takeOut(await flow(), id)).body.code).toBe('enrollment_not_found');
      await call('delete', `/automations/${f.automationId}/readers/${id}`, undefined, { user: 'OTHER', publicationId: other, ifMatch: `${revision}` }).expect(404);
      expect((await run(id)).status).toBe('RUNNING');
    });
  });
});
