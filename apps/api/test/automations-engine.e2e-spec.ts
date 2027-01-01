import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { AutomationAdmissionService } from '../src/automations/automation-admission.service.js';
import { AutomationExecutionService } from '../src/automations/automation-execution.service.js';
import { lockAutomationRegistryExclusive } from '../src/automations/automation-registry-lock.js';
import type { WorkflowGraph, WorkflowStep } from '../src/automations/workflow.schemas.js';
import type { Env } from '../src/config/env.js';
import { EmailEventsService } from '../src/email/email-events.service.js';
import { Prisma, type AutomationBatchKind } from '../src/generated/prisma/client.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';
import { emailHashSql } from '../src/subscribers/do-not-send.js';

const runId = `eng${Date.now().toString(36)}`;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const origin = process.env.WEB_ORIGIN ?? 'http://localhost:3000';
const T0 = new Date('2026-05-04T10:00:00Z'); // a Monday
const later = (ms: number, from = T0) => new Date(from.getTime() + ms);

type Pub = { id: string; slug: string };
type Flow = { automationId: string; versionId: string; generationId: string };
/** What a process that died in the middle had done. */
type Internals = {
  claim: (now: Date) => Promise<{ id: string; currentStepId: string | null }[]>;
  run: (claim: object, clock: () => Date) => Promise<void>;
  step: (tx: Prisma.TransactionClient, claim: object, keepLease: boolean, clock: () => Date) => Promise<object | null>;
  claimSignals: (token: string, now: Date) => Promise<{ id: string }[]>;
  admitSignal: (signal: object, token: string, now: Date) => Promise<void>;
};

const wait = (id: string, next: string | null, rest: Partial<Extract<WorkflowStep, { type: 'WAIT' }>> = {}): WorkflowStep => ({
  id,
  type: 'WAIT',
  amount: 1,
  unit: 'DAY',
  ...rest,
  next,
});
const tagStep = (id: string, tagId: string, next: string | null): WorkflowStep => ({ id, type: 'ADD_TAG', tagId, next });
const email = (id: string, next: string | null): WorkflowStep => ({ id, type: 'EMAIL', emailRevisionId: randomUUID(), next });

describe('Automation admission and engine (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let config: ConfigService<Env, true>;
  let cookie = '';
  let pub: Pub;
  let other: Pub;
  let people = 0;
  let switches = { AUTOMATIONS_ADMISSION_ENABLED: true, AUTOMATIONS_DISPATCH_ENABLED: false };

  const clock = () => T0;
  const admission = () => new AutomationAdmissionService(prisma, config, clock);
  const engine = () => new AutomationExecutionService(prisma, config, clock);
  const inside = (worker: object) => worker as unknown as Internals;

  const call = (method: 'get' | 'post' | 'delete', path: string, body?: object, publication = pub) =>
    request(app.getHttpServer())
      [method](`/v1/publications/${publication.id}${path}`)
      .set('Cookie', cookie)
      .set('Origin', origin)
      .send(body);

  const mkPub = async (suffix: string): Promise<Pub> => {
    const { body } = await request(app.getHttpServer())
      .post('/v1/publications')
      .set('Cookie', cookie)
      .set('Origin', origin)
      .send({ name: `${runId} ${suffix}`, slug: `${runId}-${suffix}` })
      .expect(201);
    return { id: body.id as string, slug: body.slug as string };
  };

  const reader = (data: Partial<Prisma.SubscriberUncheckedCreateInput> = {}) =>
    prisma.subscriber.create({
      data: { publicationId: pub.id, email: `reader-${++people}@${runId}.test`, source: 'WEBSITE', ...data },
    });

  /** An automation that is on, published straight to the database. */
  const flow = async (steps: WorkflowStep[], graph: Partial<WorkflowGraph> = {}, publicationId = pub.id): Promise<Flow> => {
    const full = {
      schemaVersion: 1,
      trigger: { type: 'SIGNUP' },
      audience: { type: 'EVERYONE' },
      reEntry: 'ONCE',
      first: steps[0]?.id ?? null,
      steps,
      ...graph,
    } as unknown as Prisma.InputJsonObject;
    const { id: automationId } = await prisma.automation.create({
      data: { publicationId, name: `Flow ${++people}`, state: 'ON', draftGraph: full },
    });
    return { automationId, ...(await publish(automationId, full, 1, publicationId)) };
  };
  const publish = async (automationId: string, graph: Prisma.InputJsonObject, number: number, publicationId = pub.id) => {
    const { id: versionId } = await prisma.automationVersion.create({
      data: { publicationId, automationId, number, schemaVersion: 1, sourceRevision: number, graph, triggerType: 'SIGNUP' },
    });
    await prisma.automation.update({ where: { id: automationId }, data: { liveVersionId: versionId } });
    const { id: generationId } = await prisma.automationActivationGeneration.create({
      data: { publicationId, automationId, generation: number, versionId, triggerType: 'SIGNUP', openedAt: T0 },
    });
    return { versionId, generationId };
  };

  const signal = (f: Flow, subscriberId: string, data: Partial<Prisma.AutomationSignalUncheckedCreateInput> = {}) =>
    prisma.automationSignal.create({
      data: {
        publicationId: pub.id,
        ...f,
        generation: 1,
        sourceKind: 'SIGNUP',
        eventKey: `event:${randomUUID()}`,
        subscriberId,
        consentEpoch: 0,
        occurredAt: T0,
        availableAt: T0,
        ...data,
      },
    });
  const signalOf = (id: string) => prisma.automationSignal.findUniqueOrThrow({ where: { id } });

  const batch = async (f: Flow, readers: { id: string }[], kind: AutomationBatchKind = 'BACKFILL_30D') => {
    const { id } = await prisma.automationBatch.create({
      data: { publicationId: pub.id, ...f, generation: 1, actorId: randomUUID(), kind, totalCount: readers.length },
    });
    await prisma.automationBatchMember.createMany({
      data: readers.map((r) => ({ batchId: id, publicationId: pub.id, subscriberId: r.id, consentEpoch: 0 })),
    });
    return id;
  };
  const batchCounts = async (batchId: string) => {
    const rows = await prisma.automationBatchMember.groupBy({ by: ['status', 'skipReason'], where: { batchId }, _count: true });
    return Object.fromEntries(rows.map((r) => [r.skipReason ?? r.status, r._count]));
  };

  /** A reader who just entered `f`. */
  const enter = async (f: Flow, subscriberId: string, occurredAt = T0) => {
    const s = await signal(f, subscriberId, { occurredAt });
    await admission().runPass(T0);
    return (await signalOf(s.id)).enrollmentId!;
  };
  const run = (id: string) => prisma.automationEnrollment.findUniqueOrThrow({ where: { id }, include: { steps: { orderBy: { id: 'asc' } } } });
  const tag = () => prisma.tag.create({ data: { publicationId: pub.id, name: `tag ${++people}` } });
  const segment = (data: Partial<Prisma.SegmentUncheckedCreateInput> = {}) =>
    prisma.segment.create({ data: { publicationId: pub.id, name: `segment ${++people}`, type: 'MANUAL', ...data } });
  const join = (segmentId: string, subscriberId: string) =>
    prisma.segmentMember.create({ data: { publicationId: pub.id, segmentId, subscriberId } });
  const doNotSend = (address: string) => prisma.$executeRaw`
    INSERT INTO do_not_send (publication_id, email_hash, reason)
    VALUES (${pub.id}::uuid, ${emailHashSql(Prisma.sql`${pub.id}::uuid`, Prisma.sql`${address}`)}, 'SUPPRESSED')`;
  const status = (id: string, to: 'ACTIVE' | 'UNSUBSCRIBED') => prisma.subscriber.update({ where: { id }, data: { status: to } });

  const pause = (ms = 300) => new Promise((resolve) => setTimeout(resolve, ms));
  /** Runs `work` while another transaction holds what `lock` locked. Fails if it can't finish meanwhile. */
  const whileLocked = async (lock: Prisma.Sql, work: () => Promise<void>) =>
    prisma.$transaction(async (tx) => {
      await tx.$queryRaw(lock);
      const finished = await Promise.race([work().then(() => true), pause(2000).then(() => false)]);
      expect(finished).toBe(true);
    });
  /** The next transaction stops right before it commits. */
  const pauseBeforeCommit = () => {
    const ready = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const real = prisma.$transaction.bind(prisma);
    const spy = vi.spyOn(prisma, '$transaction').mockImplementationOnce(((
      fn: (tx: Prisma.TransactionClient) => Promise<unknown>,
      options?: object,
    ) =>
      real(async (tx) => {
        const result = await fn(tx);
        ready.resolve();
        await release.promise;
        return result;
      }, options)) as unknown as typeof prisma.$transaction);
    return { ready: ready.promise, release: () => (spy.mockRestore(), release.resolve()) };
  };
  /** Lets `tick` work, as outside tests. Only for workers made here: the app's own stay idle. */
  const live = { get: (key: string) => (key === 'NODE_ENV' ? 'development' : config.get(key as 'NODE_ENV')) } as unknown as typeof config;

  beforeAll(async () => {
    const builder = Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true });
    app = setupApp((await builder.compile()).createNestApplication({ bodyParser: false }));
    await app.init();
    prisma = app.get(PrismaService);
    config = app.get(ConfigService);
    const real = config.get.bind(config) as (key: string, options?: object) => unknown;
    vi.spyOn(config, 'get').mockImplementation(((key: string, options?: object) =>
      key in switches ? switches[key as keyof typeof switches] : real(key, options)) as typeof config.get);

    const res = await request(app.getHttpServer())
      .post('/v1/auth/signup')
      .send({ email: `owner@${runId}.test`, password: 'a-long-enough-password', name: 'Owner' })
      .expect(201);
    cookie = (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('mb_access='))!.split(';')[0];
    pub = await mkPub('alpha');
    other = await mkPub('beta');
  });

  beforeEach(async () => {
    switches = { AUTOMATIONS_ADMISSION_ENABLED: true, AUTOMATIONS_DISPATCH_ENABLED: false };
    const publicationId = { in: [pub.id, other.id] };
    await prisma.automation.deleteMany({ where: { publicationId } });
    await prisma.subscriber.deleteMany({ where: { publicationId } });
    await prisma.doNotSend.deleteMany({ where: { publicationId } });
    await prisma.publication.updateMany({ where: { id: publicationId }, data: { timezone: 'UTC', deletedAt: null } });
  });

  afterAll(async () => {
    if (!app) return;
    await prisma.publication.deleteMany({ where: { slug: { startsWith: runId } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${runId}.test` } } });
    await app.close();
  });

  describe('admission', () => {
    it('enters an eligible reader once, at the first step', async () => {
      const f = await flow([wait('w', null)]);
      const { id } = await reader();
      const s = await signal(f, id);
      expect(await admission().runPass(T0)).toBe(1);
      const saved = await signalOf(s.id);
      expect(saved).toMatchObject({ status: 'ADMITTED', skipReason: null, processedAt: T0, leaseToken: null });
      expect(await run(saved.enrollmentId!)).toMatchObject({
        ...f,
        subscriberId: id,
        status: 'RUNNING',
        currentStepId: 'w',
        entryKind: 'SIGNAL',
        nextRunAt: T0,
      });
      expect(await admission().runPass(T0)).toBe(0);
    });

    it('skips a signal and a batch member for the same reasons', async () => {
      const everyone = await flow([wait('w', null)]);
      const audience = await segment();
      const narrow = await flow([wait('w', null)], { audience: { type: 'SEGMENT', segmentId: audience.id } });
      const closed = await flow([wait('w', null)]);
      await prisma.automationActivationGeneration.update({ where: { id: closed.generationId }, data: { closedAt: T0 } });
      const canceled = await flow([wait('w', null)]);
      await prisma.automationActivationGeneration.update({ where: { id: canceled.generationId }, data: { closedAt: T0, canceled: true } });
      const deleted = await flow([wait('w', null)]);
      await prisma.automation.update({ where: { id: deleted.automationId }, data: { deletedAt: T0 } });

      const gone = await reader({ status: 'UNSUBSCRIBED' });
      const back = await reader({ automationConsentEpoch: 1 });
      const blocked = await reader();
      await doNotSend(blocked.email);
      const member = await reader();
      await join(audience.id, member.id);
      const plain = await reader();

      const cases: [Flow, string, string | null][] = [
        [everyone, gone.id, 'subscriber_not_active'],
        [everyone, back.id, 'consent_changed'],
        [everyone, blocked.id, 'do_not_send'],
        [narrow, plain.id, 'not_in_segment'],
        [narrow, member.id, null],
        [closed, plain.id, 'generation_closed'],
        [canceled, plain.id, 'generation_canceled'],
        [deleted, plain.id, 'automation_deleted'],
      ];
      for (const [f, id, skipReason] of cases) {
        const s = await signal(f, id);
        await admission().runPass(T0);
        expect(await signalOf(s.id)).toMatchObject({ status: skipReason ? 'SKIPPED' : 'ADMITTED', skipReason });
      }
      await prisma.automationEnrollment.deleteMany({ where: { publicationId: pub.id } });
      for (const [f, id, skipReason] of cases) {
        const b = await batch(f, [{ id }]);
        await admission().runPass(T0);
        expect(await batchCounts(b)).toEqual({ [skipReason ?? 'ENROLLED']: 1 });
        expect(await prisma.automationBatch.findFirstOrThrow({ where: { id: b } })).toMatchObject({ status: 'COMPLETED', completedAt: T0 });
      }

      await prisma.publication.update({ where: { id: pub.id }, data: { deletedAt: T0 } });
      const s = await signal(everyone, plain.id);
      await admission().runPass(T0);
      expect(await signalOf(s.id)).toMatchObject({ status: 'SKIPPED', skipReason: 'publication_deleted' });
    });

    it('ONCE looks at every version and finished runs, and EVERY_TIME only skips overlaps', async () => {
      const once = await flow([wait('w', null)]);
      const { id } = await reader();
      const first = await enter(once, id);
      await prisma.automationEnrollment.update({ where: { id: first }, data: { status: 'COMPLETED', endedAt: T0, nextRunAt: null } });
      await prisma.automationActivationGeneration.update({ where: { id: once.generationId }, data: { closedAt: T0 } });
      const version = await prisma.automationVersion.findUniqueOrThrow({ where: { id: once.versionId } });
      const second = await publish(once.automationId, version.graph as Prisma.InputJsonObject, 2);
      const again = await signal({ ...once, ...second }, id, { generation: 2 });
      await admission().runPass(T0);
      expect(await signalOf(again.id)).toMatchObject({ status: 'SKIPPED', skipReason: 'already_enrolled' });

      const every = await flow([wait('w', null)], { reEntry: 'EVERY_TIME' });
      const running = await enter(every, id);
      const overlap = await signal(every, id);
      await admission().runPass(T0);
      expect(await signalOf(overlap.id)).toMatchObject({ status: 'SKIPPED', skipReason: 'already_inside' });
      await engine().runPass(T0);
      await engine().runPass(later(DAY));
      expect((await run(running)).status).toBe('COMPLETED');
      expect((await run(await enter(every, id, later(DAY)))).status).toBe('RUNNING');

      // By hand, nobody who was ever inside is added again.
      const manual = await batch(every, [{ id }, await reader()], 'MANUAL_ADD');
      await admission().runPass(T0);
      expect(await batchCounts(manual)).toEqual({ already_enrolled: 1, ENROLLED: 1 });
    });

    it('never enters the same event twice, even after its run ended', async () => {
      const f = await flow([], { reEntry: 'EVERY_TIME' });
      const { id } = await reader();
      await signal(f, id, { eventKey: `signup:${id}` });
      await admission().runPass(T0);
      await engine().runPass(T0);
      expect(await prisma.automationEnrollment.findFirst({ where: f })).toMatchObject({ status: 'COMPLETED' });

      const b = await batch(f, [{ id }]);
      await admission().runPass(T0);
      expect(await batchCounts(b)).toEqual({ duplicate_event: 1 });
      expect(await prisma.automationEnrollment.count({ where: f })).toBe(1);
    });

    it.each([
      ['ONCE', 'already_enrolled'],
      ['EVERY_TIME', 'already_inside'],
    ] as const)('%s: many signals for one reader in several workers give one run', async (reEntry, skipReason) => {
      const f = await flow([wait('w', null)], { reEntry });
      const { id } = await reader();
      const signals = await Promise.all(Array.from({ length: 8 }, () => signal(f, id)));
      // Each worker holds its own signals before any of them is decided.
      const workers = await Promise.all(
        signals.map(async (s) => {
          const token = randomUUID();
          await prisma.automationSignal.update({
            where: { id: s.id },
            data: { leaseToken: token, leasedUntil: later(MINUTE), attempts: 1 },
          });
          return { s: { ...s, attempts: 1 }, token };
        }),
      );
      await Promise.all(workers.map(({ s, token }) => inside(admission()).admitSignal(s, token, T0)));
      const results = await Promise.all(signals.map((s) => signalOf(s.id)));
      expect(results.filter((s) => s.status === 'ADMITTED')).toHaveLength(1);
      expect(results.filter((s) => s.skipReason === skipReason)).toHaveLength(7);
      expect(await prisma.automationEnrollment.count({ where: f })).toBe(1);
    });

    it('shares signals between workers, and takes over an expired lease with the old worker fenced', async () => {
      const f = await flow([wait('w', null)]);
      const readers = await Promise.all(Array.from({ length: 80 }, () => reader()));
      await Promise.all(readers.map((r) => signal(f, r.id)));
      const counts = await Promise.all([admission().runPass(T0), admission().runPass(T0), admission().runPass(T0)]);
      expect(counts.reduce((a, b) => a + b)).toBe(80);
      expect(await prisma.automationSignal.count({ where: { ...f, status: 'ADMITTED', attempts: 1 } })).toBe(80);
      expect(await prisma.automationEnrollment.count({ where: f })).toBe(80);

      const s = await signal(f, (await reader()).id);
      const dead = admission();
      const token = randomUUID();
      const [claimed] = await inside(dead).claimSignals(token, T0);
      expect(claimed.id).toBe(s.id);
      expect(await admission().runPass(later(MINUTE))).toBe(0);
      const [taken] = await inside(admission()).claimSignals(randomUUID(), later(3 * MINUTE));
      expect(taken.id).toBe(s.id);
      await inside(dead).admitSignal(claimed, token, later(3 * MINUTE));
      expect(await signalOf(s.id)).toMatchObject({ status: 'PENDING', attempts: 2, enrollmentId: null });
      expect(await prisma.automationEnrollment.count({ where: f })).toBe(80);
      await admission().runPass(later(6 * MINUTE));
      expect((await signalOf(s.id)).status).toBe('ADMITTED');
    });

    it('retries a failing signal with growing waits, then reports it failed', async () => {
      const f = await flow([wait('w', null)]);
      const s = await signal(f, (await reader()).id);
      const worker = admission();
      vi.spyOn(worker as unknown as { admit: () => Promise<never> }, 'admit').mockRejectedValue(new Error('database trouble'));
      let now = T0;
      for (let attempt = 1; attempt <= 4; attempt += 1) {
        expect(await worker.runPass(now)).toBe(1);
        expect(await signalOf(s.id)).toMatchObject({ status: 'PENDING', attempts: attempt, error: 'Error: database trouble' });
        expect(await worker.runPass(now)).toBe(0);
        now = later(HOUR, now);
      }
      await worker.runPass(now);
      expect(await signalOf(s.id)).toMatchObject({ status: 'FAILED', processedAt: now, enrollmentId: null });
    });

    it('drops a signup that left and came back before admission', async () => {
      const f = await flow([wait('w', null)]);
      const { id } = await reader();
      const s = await signal(f, id);
      const b = await batch(f, [{ id }]);
      await status(id, 'UNSUBSCRIBED');
      await status(id, 'ACTIVE');
      await admission().runPass(T0);
      expect(await signalOf(s.id)).toMatchObject({ status: 'SKIPPED', skipReason: 'consent_changed' });
      expect(await batchCounts(b)).toEqual({ consent_changed: 1 });
    });

    it('waits for an unsubscribe in progress and then skips the reader', async () => {
      const f = await flow([wait('w', null)]);
      const { id } = await reader();
      const s = await signal(f, id);
      let pass!: Promise<number>;
      await prisma.$transaction(async (tx) => {
        await tx.subscriber.update({ where: { id }, data: { status: 'UNSUBSCRIBED' } });
        pass = admission().runPass(T0);
        await new Promise((r) => setTimeout(r, 200));
        expect((await signalOf(s.id)).status).toBe('PENDING');
      });
      await pass;
      expect(await signalOf(s.id)).toMatchObject({ status: 'SKIPPED', skipReason: 'subscriber_not_active' });
    });

    it('waits for a change that closes the generation, and then skips the reader', async () => {
      const f = await flow([wait('w', null)]);
      const { id } = await reader();
      const s = await signal(f, id);
      let pass!: Promise<number>;
      await prisma.$transaction(async (tx) => {
        await lockAutomationRegistryExclusive(tx, pub.id);
        await tx.automationActivationGeneration.update({ where: { id: f.generationId }, data: { closedAt: T0 } });
        pass = admission().runPass(T0);
        await new Promise((r) => setTimeout(r, 200));
        expect((await signalOf(s.id)).status).toBe('PENDING');
      });
      await pass;
      expect(await signalOf(s.id)).toMatchObject({ status: 'SKIPPED', skipReason: 'generation_closed' });
    });

    it('finishes a batch over a crash and concurrent workers, with counts that add up and one completion', async () => {
      const f = await flow([wait('w', null)]);
      const readers = await Promise.all(Array.from({ length: 330 }, (_, i) => reader(i < 30 ? { status: 'UNSUBSCRIBED' } : {})));
      const b = await batch(f, readers);

      // The process dies just before its first chunk commits, then after one that did.
      const real = prisma.$transaction.bind(prisma);
      const crash = vi.spyOn(prisma, '$transaction').mockImplementationOnce(((fn: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
        real(async (tx) => {
          await fn(tx);
          throw new Error('crash');
        })) as unknown as typeof prisma.$transaction);
      crash.mockRejectedValueOnce(new Error('dead'));
      expect(await admission().runPass(T0)).toBe(0);
      crash.mockRestore();
      expect(await batchCounts(b)).toEqual({ PENDING: 330 });
      expect(await prisma.automationEnrollment.count({ where: f })).toBe(0);
      expect(await admission().runPass(T0)).toBe(100);
      expect(await prisma.automationBatch.findFirstOrThrow({ where: { id: b } })).toMatchObject({ status: 'PROCESSING', completedAt: null });

      const [gone] = await prisma.automationBatchMember.findMany({ where: { batchId: b, status: 'PENDING' }, take: 1 });
      await prisma.subscriber.delete({ where: { id: gone.subscriberId } });

      const drain = async (now: Date) => {
        const worker = admission();
        for (let i = 0; i < 6; i += 1) await worker.runPass(now);
      };
      await Promise.all([drain(later(1)), drain(later(2)), drain(later(3))]);
      const done = await prisma.automationBatch.findFirstOrThrow({ where: { id: b } });
      expect(done.status).toBe('COMPLETED');
      await drain(later(HOUR));
      expect((await prisma.automationBatch.findFirstOrThrow({ where: { id: b } })).completedAt).toEqual(done.completedAt);

      const counts = await batchCounts(b);
      expect(Object.values(counts).reduce((x, y) => x + y)).toBe(329);
      expect(await prisma.automationEnrollment.count({ where: f })).toBe(counts.ENROLLED);
      expect(counts.subscriber_not_active + counts.ENROLLED).toBe(329);
    });

    it('EVERY_TIME judges an overlap by when the event happened, however late it is processed', async () => {
      const f = await flow([wait('w', null)], { reEntry: 'EVERY_TIME' });
      const end = later(DAY);
      const cases: [string, Date, string | null][] = [
        ['before the event that started the run', later(-3 * HOUR), null],
        ['while that event waited for admission', later(-HOUR), 'already_inside'],
        ['during the run', later(HOUR), 'already_inside'],
        ['just before the end', later(-1, end), 'already_inside'],
        ['at the end', end, null],
      ];
      for (const [name, occurredAt, skipReason] of cases) {
        const { id } = await reader();
        const first = await enter(f, id, later(-2 * HOUR));
        await engine().runPass(T0);
        await engine().runPass(end);
        expect(await run(first)).toMatchObject({ status: 'COMPLETED', endedAt: end });
        const s = await signal(f, id, { occurredAt });
        await admission().runPass(later(HOUR, end));
        expect(await signalOf(s.id), name).toMatchObject({ status: skipReason ? 'SKIPPED' : 'ADMITTED', skipReason });
      }

      // First tried during the run, and again after it.
      const { id } = await reader();
      await enter(f, id);
      await engine().runPass(T0);
      const s = await signal(f, id, { occurredAt: later(HOUR), availableAt: later(HOUR) });
      const worker = admission();
      vi.spyOn(worker as unknown as { admit: () => Promise<never> }, 'admit').mockRejectedValueOnce(new Error('database trouble'));
      await worker.runPass(later(HOUR));
      await engine().runPass(end);
      await worker.runPass(later(HOUR, end));
      expect(await signalOf(s.id)).toMatchObject({ status: 'SKIPPED', skipReason: 'already_inside', attempts: 2 });
    });

    it('fails a batch member that always fails, and finishes the others and later batches', async () => {
      const f = await flow([wait('w', null)]);
      const [bad, ...good] = await Promise.all(Array.from({ length: 5 }, () => reader()));
      const b = await batch(f, [bad, ...good]);
      const next = await batch(f, [await reader()]);
      const worker = admission();
      const target = worker as unknown as { admit: (...args: unknown[]) => Promise<unknown> };
      const real = target.admit.bind(worker);
      vi.spyOn(target, 'admit').mockImplementation((...args) =>
        (args[3] as { id: string }[]).some(({ id }) => id === bad.id) ? Promise.reject(new Error('broken')) : real(...args),
      );
      await worker.runPass(T0);
      await worker.runPass(T0);
      expect(await batchCounts(next)).toEqual({ ENROLLED: 1 }); // doesn't wait for the first batch
      for (let i = 1; i <= 5; i += 1) for (let n = 0; n < 6; n += 1) await worker.runPass(later(i * HOUR));
      expect(await batchCounts(b)).toEqual({ ENROLLED: 4, admission_error: 1 });
      expect(await prisma.automationBatchMember.findFirst({ where: { batchId: b, subscriberId: bad.id } })).toMatchObject({ status: 'FAILED' });
      expect(await prisma.automationBatch.findFirst({ where: { id: b } })).toMatchObject({
        status: 'COMPLETED',
        failureSummary: 'Some readers couldn’t be added because of an error.',
      });
    });

    it('lets no reader in while their publication is being deleted', async () => {
      const doomed = await mkPub(`racing-${++people}`);
      const f = await flow([wait('w', null)], {}, doomed.id);
      const s = await signal(f, (await reader({ publicationId: doomed.id })).id, { publicationId: doomed.id });
      const commit = pauseBeforeCommit();
      const pass = admission().runPass(T0);
      await commit.ready;
      const deleting = call('delete', '', undefined, doomed).then((res) => res.status);
      await pause();
      commit.release();
      await pass;
      expect(await deleting).toBe(204);
      expect(await run((await signalOf(s.id)).enrollmentId!)).toMatchObject({ status: 'EXITED', reason: 'publication_deleted' });
    });

    it('records a failed chunk without a deadlock while a suppression import runs', async () => {
      const f = await flow([wait('w', null)]);
      const pair = (await Promise.all([reader(), reader()])).toSorted((a, b) => (a.id < b.id ? -1 : 1));
      const b = await batch(f, pair);
      const worker = admission();
      vi.spyOn(worker as unknown as { admit: () => Promise<never> }, 'admit').mockRejectedValue(new Error('broken'));
      let passes!: Promise<PromiseSettledResult<number>[]>;
      // What an import does: the publication first, then readers in the order of the file.
      const importing = prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM publications WHERE id = ${pub.id}::uuid FOR NO KEY UPDATE`;
        const failed = Promise.withResolvers<void>();
        const target = worker as unknown as { failMembers: (...args: unknown[]) => Promise<void> };
        const real = target.failMembers.bind(worker);
        vi.spyOn(target, 'failMembers').mockImplementation(async (...args) => {
          await tx.subscriber.update({ where: { id: pair[1].id }, data: { status: 'SUPPRESSED' } });
          failed.resolve();
          await real(...args);
        });
        passes = Promise.allSettled([worker.runPass(T0)]);
        await failed.promise;
        await pause();
        await tx.subscriber.update({ where: { id: pair[0].id }, data: { status: 'SUPPRESSED' } });
      });
      await importing;
      expect(await passes).toEqual([{ status: 'fulfilled', value: 2 }]);
      expect(await prisma.automationBatchMember.count({ where: { batchId: b, attempts: 1 } })).toBe(2);
    });

    it('works past signals and batch members whose rows are locked', async () => {
      const f = await flow([wait('w', null)]);
      const [locked, free] = [await signal(f, (await reader()).id), await signal(f, (await reader()).id)];
      await whileLocked(Prisma.sql`SELECT id FROM automation_signals WHERE id = ${locked.id}::uuid FOR UPDATE`, async () => {
        expect(await admission().runPass(T0)).toBe(1);
      });
      expect([(await signalOf(locked.id)).status, (await signalOf(free.id)).status]).toEqual(['PENDING', 'ADMITTED']);
      await admission().runPass(T0);

      const [busy, other] = [await reader(), await reader()];
      const b = await batch(f, [busy, other]);
      await whileLocked(Prisma.sql`SELECT id FROM subscribers WHERE id = ${busy.id}::uuid FOR UPDATE`, async () => {
        expect(await admission().runPass(T0)).toBe(1);
      });
      expect(await batchCounts(b)).toEqual({ PENDING: 1, ENROLLED: 1 });
    });

    it('stops a batch when its generation closes', async () => {
      const f = await flow([wait('w', null)]);
      const b = await batch(f, await Promise.all(Array.from({ length: 150 }, () => reader())));
      await admission().runPass(T0);
      await prisma.automationActivationGeneration.update({ where: { id: f.generationId }, data: { closedAt: T0 } });
      await admission().runPass(T0);
      expect(await batchCounts(b)).toEqual({ ENROLLED: 100, generation_closed: 50 });
    });

    it('takes turns between publications', async () => {
      const [mine, theirs] = [await flow([wait('w', null)]), await flow([wait('w', null)], {}, other.id)];
      await Promise.all(
        Array.from({ length: 60 }, async () => signal(mine, (await reader()).id, { availableAt: later(-HOUR) })),
      );
      const quiet = await signal(theirs, (await reader({ publicationId: other.id })).id, { publicationId: other.id });
      expect(await admission().runPass(T0)).toBe(50);
      expect((await signalOf(quiet.id)).status).toBe('ADMITTED');
      while (await admission().runPass(T0));

      await engine().runPass(T0);
      expect((await run((await signalOf(quiet.id)).enrollmentId!)).steps).toHaveLength(1);
    });
  });

  describe('steps', () => {
    it('waits, adds a tag, decides and completes, saving each outcome once', async () => {
      const t = await tag();
      const f = await flow([
        wait('w', 't'),
        tagStep('t', t.id, 'c'),
        { id: 'c', type: 'CHECK', rule: { type: 'PAID' }, yes: 'end', no: null },
        { id: 'end', type: 'END' },
      ]);
      const paid = await reader({ tier: 'PAID' });
      const free = await reader();
      const [a, b] = [await enter(f, paid.id), await enter(f, free.id)];
      await engine().runPass(T0);
      expect(await run(a)).toMatchObject({
        status: 'RUNNING',
        currentStepId: 'w',
        nextRunAt: later(DAY),
        steps: [{ stepId: 'w', state: 'WAITING', startedAt: T0, dueAt: later(DAY) }],
      });
      expect(await engine().runPass(later(DAY - 1))).toBe(0);
      expect(await prisma.subscriberTag.count({ where: { tagId: t.id } })).toBe(0);

      const end = later(DAY + 5 * MINUTE);
      expect(await engine().runPass(end)).toBe(2);
      expect(await prisma.subscriberTag.count({ where: { tagId: t.id } })).toBe(2);
      expect(await run(a)).toMatchObject({
        status: 'COMPLETED',
        reason: 'completed',
        endedAt: end,
        currentStepId: null,
        nextRunAt: null,
        steps: [
          { stepId: 'w', state: 'COMPLETED', startedAt: T0, dueAt: later(DAY), completedAt: end },
          { stepId: 't', state: 'COMPLETED' },
          { stepId: 'c', state: 'COMPLETED', decision: 'yes' },
          { stepId: 'end', state: 'COMPLETED' },
        ],
      });
      const other = await run(b);
      expect(other.status).toBe('COMPLETED');
      expect(other.steps.map((s) => [s.stepId, s.decision])).toEqual([['w', null], ['t', null], ['c', 'no']]);
    });

    it('checks one plan, and a segment, as they are at the step', async () => {
      const [mine, another] = await Promise.all(
        ['A', 'B'].map((name) => prisma.paidPlan.create({ data: { publicationId: pub.id, name, monthlyCents: 500 } })),
      );
      const seg = await segment();
      const plan = await flow([{ id: 'c', type: 'CHECK', rule: { type: 'PAID', planId: mine.id }, yes: null, no: null }]);
      const member = await flow([wait('w', 'c'), { id: 'c', type: 'CHECK', rule: { type: 'IN_SEGMENT', segmentId: seg.id }, yes: null, no: null }]);
      const subscription = (subscriberId: string, planId: string, state: 'ACTIVE' | 'CANCELED') =>
        prisma.readerSubscription.create({
          data: {
            publicationId: pub.id,
            subscriberId,
            planId,
            planName: 'Plan',
            stripeAccountId: `acct_${runId}`,
            stripeCustomerId: `cus_${runId}`,
            stripeSubscriptionId: `sub_${randomUUID()}`,
            billingPeriod: 'MONTHLY',
            priceCents: 500,
            currency: 'USD',
            status: state,
            checkedAt: T0,
            nextCheckAt: null,
          },
        });
      const [has, had, elsewhere] = await Promise.all([reader({ tier: 'PAID' }), reader(), reader({ tier: 'PAID' })]);
      await subscription(has.id, mine.id, 'ACTIVE');
      await subscription(had.id, mine.id, 'CANCELED');
      await subscription(elsewhere.id, another.id, 'ACTIVE');
      const runs = [await enter(plan, has.id), await enter(plan, had.id), await enter(plan, elsewhere.id)];
      const [joins, never] = [await enter(member, has.id), await enter(member, had.id)];
      await engine().runPass(T0);
      expect(await Promise.all(runs.map(async (id) => (await run(id)).steps[0].decision))).toEqual(['yes', 'no', 'no']);

      await join(seg.id, has.id); // during the wait
      await engine().runPass(later(DAY));
      expect((await run(joins)).steps[1].decision).toBe('yes');
      expect((await run(never)).steps[1].decision).toBe('no');
    });

    it('holds a check whose plan or segment is missing or not calculated, instead of choosing "no"', async () => {
      const seg = await segment({ type: 'DYNAMIC', rules: { match: 'all', conditions: [{ field: 'status', operator: 'is', value: 'ACTIVE' }], groups: [] } });
      const check = (rule: Extract<WorkflowStep, { type: 'CHECK' }>['rule']): WorkflowStep[] => [{ id: 'c', type: 'CHECK', rule, yes: null, no: null }];
      const { id } = await reader();
      const waiting = await enter(await flow(check({ type: 'IN_SEGMENT', segmentId: seg.id })), id);
      const noSegment = await enter(await flow(check({ type: 'IN_SEGMENT', segmentId: randomUUID() })), id);
      const noPlan = await enter(await flow(check({ type: 'PAID', planId: randomUUID() })), id);
      await engine().runPass(T0);
      expect(await run(waiting)).toMatchObject({ status: 'RUNNING', holdReason: 'segment_not_ready', heldAt: T0, steps: [{ state: 'HELD', decision: null }] });
      expect(await run(noSegment)).toMatchObject({ status: 'RUNNING', holdReason: 'segment_not_found' });
      expect(await run(noPlan)).toMatchObject({ status: 'RUNNING', holdReason: 'plan_not_found' });

      await prisma.segment.update({ where: { publicationId: pub.id, id: seg.id }, data: { calculatedAt: T0 } });
      expect(await engine().runPass(later(59 * MINUTE))).toBe(0);
      await engine().runPass(later(HOUR));
      expect(await run(waiting)).toMatchObject({ status: 'COMPLETED', holdReason: null, steps: [{ state: 'COMPLETED', decision: 'no', failureCode: null }] });
      expect(await run(noPlan)).toMatchObject({ holdReason: 'plan_not_found', heldAt: T0 });
    });

    it('holds a check whose segment or plan is deleted while it is read', async () => {
      const { id: subscriberId } = await reader();
      const seg = await segment();
      await join(seg.id, subscriberId);
      const plan = await prisma.paidPlan.create({ data: { publicationId: pub.id, name: 'Gone', monthlyCents: 500 } });
      for (const [rule, table, remove, holdReason] of [
        [
          { type: 'IN_SEGMENT', segmentId: seg.id },
          Prisma.sql`segment_members`,
          (tx: Prisma.TransactionClient) => tx.segment.delete({ where: { publicationId: pub.id, id: seg.id } }),
          'segment_not_found',
        ],
        [
          { type: 'PAID', planId: plan.id },
          Prisma.sql`reader_subscriptions`,
          (tx: Prisma.TransactionClient) => tx.paidPlan.delete({ where: { id: plan.id } }),
          'plan_not_found',
        ],
      ] as const) {
        const id = await enter(await flow([{ id: 'c', type: 'CHECK', rule, yes: null, no: null }]), subscriberId);
        let pass!: Promise<number>;
        await prisma.$transaction(async (tx) => {
          // Whoever reads the parent first now waits here for the second read.
          await tx.$executeRaw`LOCK TABLE ${table} IN ACCESS EXCLUSIVE MODE`;
          pass = engine().runPass(T0);
          await pause();
          await remove(tx);
        });
        await pass;
        expect(await run(id)).toMatchObject({ status: 'RUNNING', holdReason, steps: [{ state: 'HELD', decision: null }] });
      }
    });

    it('records when a step starts, not when the pass did', async () => {
      const id = await enter(await flow([tagStep('t', (await tag()).id, null)]), (await reader()).id);
      const [passStart, stepStart] = [new Date('2026-05-05T08:59:59.900Z'), new Date('2026-05-05T09:00:00.100Z')];
      const times = [passStart];
      await new AutomationExecutionService(prisma, config, () => times.shift() ?? stepStart).runPass();
      expect(await run(id)).toMatchObject({ steps: [{ startedAt: stepStart, completedAt: stepStart }] });
    });

    it('ends a run when its last step is done, so an event during that step is an overlap', async () => {
      const t = await tag();
      const f = await flow([tagStep('t', t.id, null)], { reEntry: 'EVERY_TIME' });
      const { id: subscriberId } = await reader();
      const id = await enter(f, subscriberId);
      let now = T0;
      let pass!: Promise<number>;
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM tags WHERE id = ${t.id}::uuid FOR UPDATE`;
        pass = new AutomationExecutionService(prisma, config, () => now).runPass();
        await pause();
        now = later(2 * MINUTE);
      });
      await pass;
      expect(await run(id)).toMatchObject({ status: 'COMPLETED', endedAt: now, steps: [{ startedAt: T0, completedAt: now }] });
      const s = await signal(f, subscriberId, { occurredAt: later(MINUTE) });
      await admission().runPass(now);
      expect(await signalOf(s.id)).toMatchObject({ status: 'SKIPPED', skipReason: 'already_inside' });
    });

    it('fails a run whose tag is gone', async () => {
      const t = await tag();
      const id = await enter(await flow([tagStep('t', t.id, null)]), (await reader()).id);
      await prisma.tag.delete({ where: { id: t.id } });
      await engine().runPass(T0);
      expect(await run(id)).toMatchObject({ status: 'FAILED', reason: 'tag_not_found', steps: [{ state: 'FAILED', failureCode: 'tag_not_found' }] });
    });

    it('keeps waits right over daylight saving and weekends, and calculates each once', async () => {
      await prisma.publication.update({ where: { id: pub.id }, data: { timezone: 'America/New_York' } });
      const { id } = await reader();
      const due = async (steps: WorkflowStep[], from: Date) => {
        const f = await flow(steps);
        const s = await signal(f, id, { availableAt: from });
        await admission().runPass(from);
        await engine().runPass(from);
        const enrollmentId = (await signalOf(s.id)).enrollmentId!;
        return { enrollmentId, dueAt: (await run(enrollmentId)).steps[0].dueAt };
      };
      // Clocks go forward on 8 March 2026: the same local time is one hour earlier in UTC.
      const spring = new Date('2026-03-07T15:00:00Z');
      expect((await due([wait('w', null)], spring)).dueAt).toEqual(new Date('2026-03-08T14:00:00Z'));
      expect((await due([wait('w', null, { amount: 24, unit: 'HOUR' })], spring)).dueAt).toEqual(new Date('2026-03-08T15:00:00Z'));
      // 02:30 doesn't exist that day.
      expect((await due([wait('w', null, { localTime: '02:30' })], spring)).dueAt).toEqual(new Date('2026-03-08T07:00:00Z'));
      // Saturday moves to Monday.
      const friday = new Date('2026-05-08T14:00:00Z');
      const moved = await due([wait('w', null, { skipWeekends: true })], friday);
      const monday = new Date('2026-05-11T14:00:00Z');
      expect(moved.dueAt).toEqual(monday);

      await prisma.publication.update({ where: { id: pub.id }, data: { timezone: 'Asia/Tokyo' } });
      await engine().runPass(later(-1, monday));
      expect(await run(moved.enrollmentId)).toMatchObject({ status: 'RUNNING', steps: [{ dueAt: monday, state: 'WAITING' }] });
      await engine().runPass(monday);
      expect(await run(moved.enrollmentId)).toMatchObject({ status: 'COMPLETED', steps: [{ metadata: { timeZone: 'America/New_York', timeZoneSource: 'publication' } }] });
    });

    it('takes a long run in turns of ten steps', async () => {
      const t = await tag();
      const steps = Array.from({ length: 12 }, (_, i) => tagStep(`t${i}`, t.id, i < 11 ? `t${i + 1}` : null));
      const id = await enter(await flow(steps), (await reader()).id);
      await engine().runPass(T0);
      expect(await run(id)).toMatchObject({ status: 'RUNNING', currentStepId: 't10', leaseToken: null, nextRunAt: T0 });
      await engine().runPass(T0);
      expect((await run(id)).status).toBe('COMPLETED');
    });
  });

  describe('mail steps and switches', () => {
    it('does nothing with admission off, and keeps the work for later', async () => {
      switches.AUTOMATIONS_ADMISSION_ENABLED = false;
      const f = await flow([wait('w', null)]);
      const { id } = await reader();
      const s = await signal(f, id);
      const b = await batch(f, [{ id }]);
      expect(await admission().runPass(T0)).toBe(0);
      expect(await signalOf(s.id)).toMatchObject({ status: 'PENDING', attempts: 0 });
      expect(await batchCounts(b)).toEqual({ PENDING: 1 });
    });

    it('moves runs with admission off, and parks them at the email while dispatch is off', async () => {
      const t = await tag();
      const id = await enter(await flow([wait('w', 't'), tagStep('t', t.id, 'e'), email('e', null)]), (await reader()).id);
      switches.AUTOMATIONS_ADMISSION_ENABLED = false;
      await engine().runPass(T0);
      await engine().runPass(later(DAY));
      expect(await run(id)).toMatchObject({
        status: 'RUNNING',
        currentStepId: 'e',
        holdReason: 'dispatch_disabled',
        nextRunAt: null,
        steps: [{ state: 'COMPLETED' }, { state: 'COMPLETED' }, { stepType: 'EMAIL', state: 'WAITING', completedAt: null }],
      });
      expect(await engine().runPass(later(30 * DAY))).toBe(0);
      expect(await prisma.automationDelivery.findFirst({ where: { execution: { enrollmentId: id } } })).toMatchObject({
        state: 'QUEUED',
        stepId: 'e',
        nextAttemptAt: later(DAY),
      });
    });

    it.each([false, true])('holds a check about an email that was not accepted (dispatch %s)', async (dispatch) => {
      switches.AUTOMATIONS_DISPATCH_ENABLED = dispatch;
      const f = await flow([{ id: 'c', type: 'CHECK', rule: { type: 'OPENED', emailStepId: 'e' }, yes: null, no: null }]);
      const id = await enter(f, (await reader()).id);
      await engine().runPass(T0);
      expect(await run(id)).toMatchObject({
        status: 'RUNNING',
        holdReason: 'engagement_check_unavailable',
        steps: [{ state: 'HELD', decision: null }],
      });
    });

    it('shows readers inside, held and finished in the list and in one automation', async () => {
      const f = await flow([{ id: 'c', type: 'CHECK', rule: { type: 'PAID' }, yes: null, no: 'e' }, email('e', null)]);
      await enter(f, (await reader({ tier: 'PAID' })).id);
      await enter(f, (await reader()).id);
      const gone = await reader();
      await enter(f, gone.id);
      await engine().runPass(T0);
      await prisma.subscriber.delete({ where: { id: gone.id } });

      const { body: one } = await call('get', `/automations/${f.automationId}`).expect(200);
      expect(one.metrics).toEqual({ inside: 1, completed: 1, held: 1, failed: 0, failures: [], unavailableReason: null });
      expect(one.attentionReason).toBe('dispatch_disabled');
      const { body: list } = await call('get', '/automations').expect(200);
      expect(list.summary.metrics.insideNow).toBe(1);
      expect(list.items[0].metrics).toMatchObject({ inside: 1, completed: 1, needsAttention: true, draining: false });
      const { body: theirs } = await call('get', '/automations', undefined, other).expect(200);
      expect(theirs.summary.metrics.insideNow).toBe(0);
    });

    it('leaves a run without consent out of the counts at once, and ends it while it is parked', async () => {
      const f = await flow([email('e', null)]);
      const { id: subscriberId } = await reader();
      const id = await enter(f, subscriberId);
      const kept = await enter(f, (await reader()).id);
      await engine().runPass(T0);
      expect(await run(id)).toMatchObject({ holdReason: 'dispatch_disabled', nextRunAt: null });
      await prisma.$executeRaw`UPDATE subscribers SET status = 'UNSUBSCRIBED' WHERE id = ${subscriberId}::uuid`;
      await prisma.$executeRaw`UPDATE subscribers SET status = 'ACTIVE' WHERE id = ${subscriberId}::uuid`;
      const { body: one } = await call('get', `/automations/${f.automationId}`).expect(200);
      expect(one.metrics).toMatchObject({ inside: 1, held: 1 });
      const { body: list } = await call('get', '/automations').expect(200);
      expect([list.summary.metrics.insideNow, list.items[0].metrics.inside]).toEqual([1, 1]);

      await engine().runPass(T0);
      expect(await run(id)).toMatchObject({ status: 'EXITED', reason: 'consent_changed', steps: [{ state: 'CANCELED' }] });
      expect((await run(kept)).status).toBe('RUNNING');
    });

    it('reads the list and its summary from one moment', async () => {
      const f = await flow([wait('w', null)]);
      const readers = await Promise.all(Array.from({ length: 5 }, () => reader()));
      await Promise.all(readers.map((r) => signal(f, r.id)));
      await admission().runPass(T0);
      let done = false;
      const changing = (async () => {
        while (!done)
          for (const state of ['COMPLETED', 'RUNNING'] as const)
            await prisma.automationEnrollment.updateMany({ where: f, data: { status: state } });
      })();
      try {
        for (let i = 0; i < 60; i += 1) {
          const { body } = await call('get', '/automations').expect(200);
          expect(body.items[0].metrics.inside).toBe(body.summary.metrics.insideNow);
        }
      } finally {
        done = true;
        await changing;
      }
    });
  });

  describe('where a wait starts', () => {
    it('counts from the entry, or from the end of the step before it, however late the worker is', async () => {
      const first = await enter(await flow([wait('w', null)]), (await reader()).id);
      await engine().runPass(later(5 * HOUR));
      expect(await run(first)).toMatchObject({ steps: [{ stepId: 'w', startedAt: T0, dueAt: later(DAY) }] });

      const t = await tag();
      const second = await enter(await flow([tagStep('t', t.id, 'w'), wait('w', null)]), (await reader()).id);
      const worker = inside(engine());
      const [claimed] = await worker.claim(T0);
      await prisma.$transaction((tx) => worker.step(tx, claimed, false, clock)); // the tag, then others get a turn
      await engine().runPass(later(5 * HOUR));
      expect(await run(second)).toMatchObject({ steps: [{ stepId: 't', completedAt: T0 }, { stepId: 'w', startedAt: T0, dueAt: later(DAY) }] });
    });
  });

  describe('workers', () => {
    it('never gives one run to two workers', async () => {
      const t = await tag();
      const f = await flow([tagStep('t', t.id, 'w'), wait('w', null)]);
      const readers = await Promise.all(Array.from({ length: 60 }, () => reader()));
      await batch(f, readers);
      await admission().runPass(T0);
      const claims = await Promise.all(Array.from({ length: 4 }, () => engine().runPass(T0)));
      expect(claims.reduce((a, b) => a + b)).toBe(60);
      const steps = await prisma.automationStepExecution.findMany({ where: { automationId: f.automationId } });
      expect(steps).toHaveLength(120);
      expect(steps.every((s) => s.attempts === 1)).toBe(true);
    });

    it('resumes after a crash between steps, once the lease expires, with the old worker fenced', async () => {
      const t = await tag();
      const f = await flow([tagStep('t', t.id, 'c'), { id: 'c', type: 'CHECK', rule: { type: 'PAID' }, yes: null, no: 'w' }, wait('w', null)]);
      const { id: subscriberId } = await reader();
      const id = await enter(f, subscriberId);

      const dead = inside(engine());
      const [claimed] = await dead.claim(T0);
      const afterTag = (await prisma.$transaction((tx) => dead.step(tx, claimed, true, clock)))!;
      expect(await run(id)).toMatchObject({ currentStepId: 'c', steps: [{ stepId: 't', state: 'COMPLETED' }] });
      // The publisher removes the tag. A second run of the step would bring it back.
      await prisma.subscriberTag.deleteMany({ where: { subscriberId } });

      expect(await engine().runPass(later(MINUTE))).toBe(0);
      expect(await engine().runPass(later(3 * MINUTE))).toBe(1);
      const before = await run(id);
      expect(before).toMatchObject({ currentStepId: 'w', status: 'RUNNING' });
      expect(before.steps.map((s) => [s.stepId, s.attempts])).toEqual([['t', 1], ['c', 1], ['w', 1]]);

      await dead.run(claimed, () => later(4 * MINUTE));
      await dead.run(afterTag, () => later(4 * MINUTE));
      expect(await run(id)).toEqual(before);
      expect(await prisma.subscriberTag.count({ where: { subscriberId } })).toBe(0);
    });

    it('adds a tag once when the transaction is lost and tried again', async () => {
      const t = await tag();
      const { id: subscriberId } = await reader();
      const id = await enter(await flow([tagStep('t', t.id, null)]), subscriberId);
      const real = prisma.$transaction.bind(prisma);
      const crash = vi.spyOn(prisma, '$transaction').mockImplementationOnce(((fn: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
        real(async (tx) => {
          await fn(tx);
          throw new Error('connection lost');
        })) as unknown as typeof prisma.$transaction);
      await engine().runPass(T0);
      crash.mockRestore();
      expect(await prisma.subscriberTag.count({ where: { subscriberId } })).toBe(0);
      expect(await run(id)).toMatchObject({ status: 'RUNNING', currentStepId: 't', attempts: 1, leaseToken: null, steps: [] });
      await engine().runPass(later(MINUTE));
      expect(await prisma.subscriberTag.count({ where: { subscriberId } })).toBe(1);
      expect(await run(id)).toMatchObject({ status: 'COMPLETED', steps: [{ attempts: 1 }] });
    });

    it('fails a run that keeps failing, without stopping the others', async () => {
      const f = await flow([wait('w', null)]);
      const [bad, good] = [await enter(f, (await reader()).id), await enter(f, (await reader()).id)];
      const worker = engine();
      const real = inside(worker).step.bind(worker);
      vi.spyOn(inside(worker), 'step').mockImplementation((tx, claim, keep, at) =>
        (claim as { id: string }).id === bad ? Promise.reject(new Error('broken')) : real(tx, claim, keep, at),
      );
      for (let i = 0; i < 5; i += 1) await worker.runPass(later(i * HOUR));
      expect(await run(bad)).toMatchObject({ status: 'FAILED', reason: 'execution_error' });
      expect(await run(good)).toMatchObject({ status: 'RUNNING', attempts: 0, steps: [{ state: 'WAITING' }] });
    });

    it('refuses a claim whose token or revision is not the current one, whatever else matches', async () => {
      const t = await tag();
      const { id: subscriberId } = await reader();
      const id = await enter(await flow([tagStep('t', t.id, null)]), subscriberId);
      const worker = engine();
      const [claimed] = await inside(worker).claim(T0);
      const untouched = async (stale: object) => {
        const before = await run(id);
        await inside(worker).run(stale, clock); // the step itself
        const failing = vi.spyOn(inside(worker), 'step').mockRejectedValue(new Error('broken'));
        await inside(worker).run(stale, clock); // what is saved after an error
        await inside(worker).run({ ...stale, attempts: 5 }, clock); // and after the last one
        failing.mockRestore();
        expect(await run(id)).toEqual(before);
        expect(await prisma.subscriberTag.count({ where: { subscriberId } })).toBe(0);
      };
      await untouched({ ...claimed, leaseToken: randomUUID() });
      await prisma.automationEnrollment.update({ where: { id }, data: { revision: { increment: 1 } } });
      await untouched(claimed);

      // Taken over after the lease ran out, at the same step.
      const [taken] = await inside(engine()).claim(later(3 * MINUTE));
      expect(taken).toMatchObject({ id, currentStepId: 't' });
      await untouched(claimed);
      await inside(engine()).run(taken, () => later(3 * MINUTE));
      expect((await run(id)).status).toBe('COMPLETED');
    });

    it('works past runs whose rows are locked', async () => {
      const f = await flow([email('e', null)]);
      const [locked, free] = [await enter(f, (await reader()).id), await enter(f, (await reader()).id)];
      const lock = Prisma.sql`SELECT id FROM automation_enrollments WHERE id = ${locked}::uuid FOR UPDATE`;
      await whileLocked(lock, async () => expect(await engine().runPass(T0)).toBe(1));
      expect([(await run(locked)).holdReason, (await run(free)).holdReason]).toEqual([null, 'dispatch_disabled']);
    });

    it('gives up on a run without a deadlock while its reader is being deleted', async () => {
      const f = await flow([wait('w', null)]);
      const { id: subscriberId } = await reader();
      const id = await enter(f, subscriberId);
      await engine().runPass(T0);
      const worker = engine();
      const [claimed] = await inside(worker).claim(later(DAY));
      vi.spyOn(inside(worker), 'step').mockRejectedValue(new Error('broken'));
      let ending!: Promise<PromiseSettledResult<void>[]>;
      // The order of a bulk delete: reader, steps, runs.
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM subscribers WHERE id = ${subscriberId}::uuid FOR UPDATE`;
        await tx.automationStepExecution.deleteMany({ where: { enrollmentId: id } });
        ending = Promise.allSettled([inside(worker).run({ ...claimed, attempts: 5 }, () => later(DAY))]);
        await pause();
        await tx.automationEnrollment.deleteMany({ where: { id } });
        await tx.subscriber.delete({ where: { id: subscriberId } });
      });
      expect(await ending).toEqual([{ status: 'fulfilled', value: undefined }]);
      expect(await prisma.automationEnrollment.count({ where: { id } })).toBe(0);
    });

    it('waits for the work it started when the server stops, and gives the rest back', async () => {
      const t = await tag();
      const f = await flow([tagStep('t', t.id, 'w'), wait('w', null)]);
      const readers = await Promise.all(Array.from({ length: 3 }, () => reader()));
      await Promise.all(readers.map((r) => signal(f, r.id)));
      const stopWhileBusy = async (worker: { tick: () => Promise<void>; onModuleDestroy: () => Promise<void> }) => {
        let stopped = false;
        let ticking!: Promise<void>;
        let stopping!: Promise<void>;
        await prisma.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM subscribers WHERE publication_id = ${pub.id}::uuid FOR UPDATE`;
          ticking = worker.tick();
          await pause();
          stopping = worker.onModuleDestroy().then(() => void (stopped = true));
          await pause();
          expect(stopped).toBe(false);
        });
        await Promise.all([ticking, stopping]);
      };

      await stopWhileBusy(new AutomationAdmissionService(prisma, live, clock));
      expect(await prisma.automationSignal.count({ where: { ...f, status: 'ADMITTED' } })).toBe(1);
      expect(await prisma.automationSignal.count({ where: { ...f, status: 'PENDING', attempts: 0, leaseToken: null, leasedUntil: null } })).toBe(2);
      await admission().runPass(T0);

      await stopWhileBusy(new AutomationExecutionService(prisma, live, clock));
      const runs = await prisma.automationEnrollment.findMany({ where: f, include: { steps: true } });
      // One finished the step it was in, and no further one. The others never started.
      expect(runs.map((r) => [r.currentStepId, r.steps.length]).toSorted((a, b) => Number(a[1]) - Number(b[1]))).toEqual([
        ['t', 0],
        ['t', 0],
        ['w', 1],
      ]);
      expect(runs.every((r) => r.leaseToken === null && r.leasedUntil === null && r.attempts === 0)).toBe(true);
    });

    it('gives unfinished work back when the server stops', async () => {
      const f = await flow([wait('w', null)]);
      const readers = await Promise.all(Array.from({ length: 5 }, () => reader()));
      await Promise.all(readers.map((r) => signal(f, r.id)));
      const admitting = admission();
      const first = admitting.runPass(T0);
      await admitting.onModuleDestroy();
      await first;
      expect(await prisma.automationSignal.count({ where: { ...f, status: 'PENDING', attempts: 0, leaseToken: null } })).toBe(
        5 - (await prisma.automationEnrollment.count({ where: f })),
      );
      await admission().runPass(T0);

      const working = engine();
      const pass = working.runPass(T0);
      await working.onModuleDestroy();
      await pass;
      expect(await prisma.automationEnrollment.count({ where: { ...f, leaseToken: { not: null } } })).toBe(0);
      await engine().runPass(T0);
      expect(await prisma.automationStepExecution.count({ where: { automationId: f.automationId, state: 'WAITING' } })).toBe(5);
    });
  });

  describe('ending runs early', () => {
    const waiting = async () => {
      const f = await flow([wait('w', null)]);
      const sub = await reader();
      const id = await enter(f, sub.id);
      await engine().runPass(T0);
      return { id, sub };
    };
    const ended = (reason: string) => ({
      status: 'EXITED',
      reason,
      currentStepId: null,
      nextRunAt: null,
      leaseToken: null,
      steps: [{ stepId: 'w', state: 'CANCELED' }],
    });

    it('ends at once on unsubscribe, bounce, complaint, suppression and bulk unsubscribe', async () => {
      const link = await waiting();
      const { body } = await call('post', `/subscribers/${link.sub.id}/unsubscribe-link`).expect(200);
      await request(app.getHttpServer())
        .post('/v1/public/unsubscribe')
        .send({ token: new URL(body.url as string).searchParams.get('token') })
        .expect(204);
      expect(await run(link.id)).toMatchObject(ended('unsubscribed'));

      for (const [event, reason] of [
        [{ eventType: 'Bounce', bounce: { bounceType: 'Permanent' } }, 'bounced'],
        [{ eventType: 'Complaint' }, 'complained'],
      ] as const) {
        const hit = await waiting();
        const messageId = `msg-${randomUUID()}`;
        await prisma.welcomeEmail.create({ data: { subscriberId: hit.sub.id, publicationId: pub.id, status: 'SENT', messageId } });
        await app.get(EmailEventsService).record({ mail: { messageId }, ...event });
        expect(await run(hit.id)).toMatchObject(ended(reason));
      }

      const imported = await waiting();
      const csv = {
        csv: `email,status\n${imported.sub.email},suppressed`,
        format: 'generic',
        mode: 'suppression',
        mapping: { email: 0, status: 1 },
      };
      const { body: preview } = await call('post', '/subscriber-transfers/preview', csv).expect(200);
      await call('post', `/subscriber-transfers/${preview.id}/commit`, { ...csv, confirmed: true }).expect(200);
      expect(await run(imported.id)).toMatchObject(ended('suppressed'));

      const [bulk, untouched] = [await waiting(), await waiting()];
      const seg = await segment();
      await join(seg.id, bulk.sub.id);
      await call('post', `/segments/${seg.id}/bulk`, { action: 'unsubscribe', confirmed: true }).expect(200);
      expect(await run(bulk.id)).toMatchObject(ended('unsubscribed'));
      expect((await run(untouched.id)).status).toBe('RUNNING');
    });

    it('never revives a run after leaving and coming back during a wait', async () => {
      const { id, sub } = await waiting();
      await status(sub.id, 'UNSUBSCRIBED'); // past the API, so only the epoch tells
      await status(sub.id, 'ACTIVE');
      await engine().runPass(later(DAY));
      expect(await run(id)).toMatchObject(ended('consent_changed'));
    });

    it('lets a new event in when the old run had lost its consent', async () => {
      const f = await flow([wait('w', null)], { reEntry: 'EVERY_TIME' });
      const { id } = await reader();
      const old = await enter(f, id);
      await status(id, 'UNSUBSCRIBED');
      await status(id, 'ACTIVE');
      const s = await signal(f, id, { consentEpoch: 1 });
      await admission().runPass(T0);
      expect((await signalOf(s.id)).status).toBe('ADMITTED');
      expect(await run(old)).toMatchObject({ status: 'EXITED', reason: 'consent_changed' });
    });

    it('fences a worker that holds the run while the reader leaves', async () => {
      const t = await tag();
      const { id: subscriberId } = await reader();
      const id = await enter(await flow([tagStep('t', t.id, null)]), subscriberId);
      const worker = inside(engine());
      const [claimed] = await worker.claim(T0);
      const seg = await segment();
      await join(seg.id, subscriberId);
      await call('post', `/segments/${seg.id}/bulk`, { action: 'unsubscribe', confirmed: true }).expect(200);
      await worker.run(claimed, clock);
      expect(await run(id)).toMatchObject({ status: 'EXITED', reason: 'unsubscribed', steps: [] });
      expect(await prisma.subscriberTag.count({ where: { subscriberId } })).toBe(0);
    });

    it('rechecks do-not-send, the generation and the automation before a step', async () => {
      const [listed, canceled, deleted, closed] = [await waiting(), await waiting(), await waiting(), await waiting()];
      await doNotSend(listed.sub.email);
      const generation = async (id: string) => (await run(id)).generationId;
      await prisma.automationActivationGeneration.update({ where: { id: await generation(canceled.id) }, data: { closedAt: T0, canceled: true } });
      await prisma.automation.update({ where: { id: (await run(deleted.id)).automationId }, data: { deletedAt: T0 } });
      await prisma.automationActivationGeneration.update({ where: { id: await generation(closed.id) }, data: { closedAt: T0 } });
      await engine().runPass(later(DAY));
      expect(await run(listed.id)).toMatchObject(ended('do_not_send'));
      expect(await run(canceled.id)).toMatchObject({ ...ended('generation_canceled'), status: 'REMOVED' });
      expect(await run(deleted.id)).toMatchObject({ ...ended('automation_deleted'), status: 'REMOVED' });
      // Closed to new readers only: who is inside finishes.
      expect((await run(closed.id)).status).toBe('COMPLETED');
    });

    it('cancels a step that was saved just before its publication was deleted', async () => {
      const doomed = await mkPub(`stepping-${++people}`);
      const f = await flow([wait('w', null)], {}, doomed.id);
      const s = await signal(f, (await reader({ publicationId: doomed.id })).id, { publicationId: doomed.id });
      await admission().runPass(T0);
      const worker = inside(engine());
      const [claimed] = await worker.claim(T0);
      const commit = pauseBeforeCommit();
      const stepping = worker.run(claimed, clock);
      await commit.ready;
      const deleting = call('delete', '', undefined, doomed).then((res) => res.status);
      await pause();
      commit.release();
      await stepping;
      expect(await deleting).toBe(204);
      expect(await run((await signalOf(s.id)).enrollmentId!)).toMatchObject(ended('publication_deleted'));
    });

    it('leaves nothing behind after deleting one reader, a segment of readers, or a publication', async () => {
      const [single, bulk] = [await waiting(), await waiting()];
      const left = async (enrollmentId: string) => [
        await prisma.automationEnrollment.count({ where: { id: enrollmentId } }),
        await prisma.automationStepExecution.count({ where: { enrollmentId } }),
        await prisma.automationSignal.count({ where: { enrollmentId } }),
      ];
      expect(await left(single.id)).toEqual([1, 1, 1]);
      await prisma.subscriber.delete({ where: { id: single.sub.id } });
      expect(await left(single.id)).toEqual([0, 0, 0]);

      const seg = await segment();
      await join(seg.id, bulk.sub.id);
      await call('post', `/segments/${seg.id}/bulk`, { action: 'delete', confirmed: true }).expect(200);
      expect(await left(bulk.id)).toEqual([0, 0, 0]);

      const doomed = await mkPub(`doomed-${++people}`);
      const f = await flow([wait('w', null)], {}, doomed.id);
      const sub = await reader({ publicationId: doomed.id });
      const s = await signal(f, sub.id, { publicationId: doomed.id });
      await admission().runPass(T0);
      await engine().runPass(T0);
      const id = (await signalOf(s.id)).enrollmentId!;
      await call('delete', '', undefined, doomed).expect(204);
      expect(await run(id)).toMatchObject(ended('publication_deleted'));
      await prisma.publication.delete({ where: { id: doomed.id } });
      expect(await left(id)).toEqual([0, 0, 0]);
    });
  });
});
