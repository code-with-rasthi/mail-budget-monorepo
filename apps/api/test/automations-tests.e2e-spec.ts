import { INestApplication } from '@nestjs/common';
import { InMemoryMailTransport, Mailer, MailProviderError, MailTimeoutError, MailTransport } from '@nestjs/mail';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { AutomationDraftsService } from '../src/automations/automation-drafts.service.js';
import { AutomationEmailChecksService } from '../src/automations/automation-email-checks.service.js';
import { AutomationReadinessService } from '../src/automations/automation-readiness.service.js';
import { AutomationTestsService } from '../src/automations/automation-tests.service.js';
import { AUTOMATIONS_CLOCK } from '../src/automations/automations.service.js';
import type { WorkflowGraph, WorkflowStep } from '../src/automations/workflow.schemas.js';
import { editorModule } from '../src/documents/editor-source.js';
import { EmailConfig } from '../src/email/email.config.js';
import { EmailEventsService } from '../src/email/email-events.service.js';
import { NewsletterRenderer, RenderError, type WelcomeRenderInput } from '../src/email/newsletter-renderer.js';
import { PublicationMailService } from '../src/email/publication-mail.service.js';
import { lockPublication } from '../src/members/members.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';

const runId = `tst${Date.now().toString(36)}`;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const origin = process.env.WEB_ORIGIN ?? 'http://localhost:3000';
const T0 = new Date('2026-05-04T10:00:00Z');
const later = (ms: number) => new Date(T0.getTime() + ms);
const at = (name: string) => `${name}@${runId}.test`;

const { renderWelcomeEmail } = await editorModule<{
  renderWelcomeEmail: (
    saved: WelcomeRenderInput['welcome'],
    publication: WelcomeRenderInput['publication'],
    baseUrl: string,
  ) => { html: string; subject: string; preheader: string };
}>('content/welcome-email.ts');
let duringRender: (() => unknown) | null = null;
const renderer = {
  render: async () => ({ html: '<p>Hello</p>', subject: 'Test post', preheader: '' }),
  renderWelcome: async (input: WelcomeRenderInput) => {
    await duringRender?.();
    return renderWelcomeEmail(input.welcome, input.publication, input.baseUrl);
  },
};

type Flow = { id: string; revision: number; graph: WorkflowGraph };
type Job = { id: string; leaseToken: string };
type Internals = {
  claim: (now: Date) => Promise<Job | undefined>;
  process: (job: Job, clock: () => Date) => Promise<void>;
  gate: (tx: unknown, job: Job, message: object, clock: () => Date) => Promise<object | null>;
  settle: (job: Job, messageId: string, phase: string, result: object, clock: () => Date) => Promise<void>;
};

describe('Automation test emails (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let mailbox: InMemoryMailTransport;
  let now = T0;
  let pub = '';
  let other = '';
  let owner = { id: '', cookie: '' };
  let editor = { id: '', cookie: '' };

  const call = (method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string, body?: object, { cookie = owner.cookie, publication = pub, key = randomUUID() as string } = {}) =>
    request(app.getHttpServer())
      [method](`/v1/publications/${publication}${path}`)
      .set('Cookie', cookie)
      .set('Origin', origin)
      .set('Idempotency-Key', key)
      .send(body);
  const worker = (config = app.get(EmailConfig)) =>
    new AutomationTestsService(
      prisma,
      config,
      app.get(Mailer),
      app.get(PublicationMailService),
      app.get(AutomationDraftsService),
      app.get(AutomationEmailChecksService),
      app.get(AutomationReadinessService),
      () => now,
    );
  const inside = (service: AutomationTestsService) => service as unknown as Internals;
  /** Sends everything that is due at `time`. */
  const drain = async (time = T0, service = worker()) => {
    now = time;
    while (await service.work(time));
  };
  const sent = () => mailbox.mails.map((m) => ({ to: m.to[0].address, subject: m.subject }));

  const flow = async (change?: (steps: WorkflowStep[]) => WorkflowStep[], publication = pub): Promise<Flow> => {
    const { body } = await call('post', '/automations', { name: 'Welcome', starterKey: 'welcome-new-readers' }, { publication }).expect(201);
    if (!change) return body as Flow;
    const steps = change(body.graph.steps);
    const res = await call('put', `/automations/${body.id}/draft`, { expectedRevision: 1, graph: { ...body.graph, steps, first: steps[0].id } }, { publication }).expect(200);
    return res.body as Flow;
  };
  /** Only the first email of the starter. */
  const oneEmail = () => flow(([first]) => [{ ...first, next: null } as WorkflowStep]);
  const setSubject = (f: Flow, stepId: string, subject: string, expectedRevision = f.revision) =>
    call('put', `/automations/${f.id}/emails/${stepId}`, { expectedRevision, subject });
  const subjects = async (f: Flow) =>
    (await prisma.automationEmailRevision.findMany({ where: { automationId: f.id }, orderBy: { stepId: 'asc' } })).map(
      (r) => `[Test] ${r.subject.replace(/\{\{first_name\}\}/g, 'Olive')}`,
    );

  const start = (f: Flow, to = [at('owner')], timing = 'NOW', options = {}) =>
    call('post', `/automations/${f.id}/tests`, { expectedRevision: f.revision, to, timing }, options);
  const started = async (f: Flow, to?: string[], timing?: string) => (await start(f, to, timing).expect(202)).body.testRunId as string;
  const progress = async (f: Flow, id: string) => (await call('get', `/automations/${f.id}/tests/${id}`).expect(200)).body;
  const messages = (testRunId: string) => prisma.automationTestMessage.findMany({ where: { runId: testRunId }, orderBy: { position: 'asc' } });
  const outcomes = async (id: string) => (await messages(id)).map((m) => (m.failure ? `${m.state} ${m.failure}` : m.state));
  const used = (n: number, email = at('someone'), createdAt = T0) =>
    prisma.testEmail.createMany({ data: Array.from({ length: n }, () => ({ publicationId: pub, email, createdAt })) });

  const waitForBlocked = (query: string, count = 1) => vi.waitFor(async () => {
    const [waiting] = await prisma.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n
      FROM pg_stat_activity
      WHERE datname = current_database() AND pid <> pg_backend_pid()
        AND query LIKE ${query} AND wait_event_type = 'Lock'`;
    expect(waiting.n).toBe(count);
  }, { timeout: 1500 });

  const signUp = async (name: string) => {
    const res = await request(app.getHttpServer())
      .post('/v1/auth/signup')
      .send({ email: at(name), password: 'a-long-enough-password', name: name === 'owner' ? 'Olive Owner' : name })
      .expect(201);
    return { id: res.body.id as string, cookie: (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('mb_access='))!.split(';')[0] };
  };
  const mkPub = async (suffix: string) => {
    const { body } = await request(app.getHttpServer())
      .post('/v1/publications')
      .set('Cookie', owner.cookie)
      .set('Origin', origin)
      .send({ name: `${runId} ${suffix}`, slug: `${runId}-${suffix}` })
      .expect(201);
    const address = { street: '18 Test Lane', city: 'Melbourne', region: 'VIC', postalCode: '3175', country: 'Australia' };
    await call('put', '/mailing-address', { address }, { publication: body.id }).expect(200);
    return body.id as string;
  };

  beforeAll(async () => {
    const builder = Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .overrideProvider(NewsletterRenderer)
      .useValue(renderer)
      .overrideProvider(AUTOMATIONS_CLOCK)
      .useValue(() => now);
    app = setupApp((await builder.compile()).createNestApplication({ bodyParser: false }));
    await app.init();
    prisma = app.get(PrismaService);
    mailbox = app.get(MailTransport) as InMemoryMailTransport;
    owner = await signUp('owner');
    editor = await signUp('editor');
    pub = await mkPub('alpha');
    other = await mkPub('beta');
  });

  beforeEach(async () => {
    now = T0;
    duringRender = null;
    const publicationId = { in: [pub, other] };
    await prisma.automation.deleteMany({ where: { publicationId } });
    await prisma.subscriber.deleteMany({ where: { publicationId } });
    await prisma.doNotSend.deleteMany({ where: { publicationId } });
    await prisma.testEmail.deleteMany({ where: { publicationId } });
    await prisma.publicationMember.upsert({
      where: { publicationId_userId: { publicationId: pub, userId: editor.id } },
      create: { publicationId: pub, userId: editor.id, role: 'EDITOR' },
      update: { role: 'EDITOR' },
    });
    await prisma.user.updateMany({ where: { id: { in: [owner.id, editor.id] } }, data: { emailVerifiedAt: T0 } });
    mailbox.clear();
  });

  afterEach(() => vi.restoreAllMocks());

  afterAll(async () => {
    if (!app) return;
    await prisma.publication.deleteMany({ where: { slug: { startsWith: runId } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${runId}.test` } } });
    await app.close();
  });

  describe('starting', () => {
    it('sends every email of a draft now, in order, to each address on its own', async () => {
      const f = await flow();
      const { body } = await start(f, [at('Friend'), at('owner')]).expect(202);
      expect(body).toEqual({ testRunId: expect.any(String), messageCount: 6, estimatedLastSendAt: T0.toISOString() });
      expect(mailbox.mails).toHaveLength(0);
      await drain();

      const own = await subjects(f);
      expect(sent().map((m) => m.to)).toEqual([1, 2, 3].flatMap(() => [at('friend'), at('owner')]));
      expect(sent().filter((m) => m.to === at('owner')).map((m) => m.subject)).toEqual(own);
      for (const mail of mailbox.mails) {
        expect(mail.html).toContain('/unsubscribe?test=1');
        expect(mail.html).not.toContain('token=');
        expect(mail.html).not.toContain('{{');
        expect(mail.headers['List-Unsubscribe']).toBeUndefined();
      }
      expect(await progress(f, body.testRunId)).toMatchObject({ timing: 'NOW', finished: true, messageCount: 6, sent: 6, waiting: 0, notSent: 0 });
    });

    it('waits as readers would, also when the server restarts', async () => {
      const f = await flow();
      const { body } = await start(f, undefined, 'REAL_WAITS').expect(202);
      expect(body.estimatedLastSendAt).toBe(later(5 * DAY).toISOString());
      const sentOn: number[] = [];
      for (let hours = 0; hours <= 6 * 24; hours += 12) {
        const before = mailbox.mails.length;
        await drain(later(hours * HOUR)); // a new worker each time
        for (let n = before; n < mailbox.mails.length; n += 1) sentOn.push(hours / 24);
      }
      expect(sentOn).toEqual([0, 2, 5]);
      const view = await progress(f, body.testRunId);
      expect(view.messages.map((m: { dueAt: string }) => m.dueAt)).toEqual([T0, later(2 * DAY), later(5 * DAY)].map((d) => d.toISOString()));
      expect(view.finishedAt).toBe(later(5 * DAY).toISOString());
    });

    it('sends each email of both branches once, timed along its own path', async () => {
      const f = await flow(([e1, w1, e2, w2, e3]) => [
        { ...e1, next: 'check' } as WorkflowStep,
        { id: 'check', type: 'CHECK', rule: { type: 'PAID' }, yes: w1.id, no: w2.id },
        w1,
        { ...e2, next: null } as WorkflowStep,
        w2,
        { ...e3, next: null } as WorkflowStep,
      ]);
      const now1 = await started(f);
      const real = await started(f, undefined, 'REAL_WAITS');
      const due = async (id: string) => (await messages(id)).map((m) => [m.stepId, (m.dueAt.getTime() - T0.getTime()) / DAY]);
      expect(await due(now1)).toEqual([['email_1', 0], ['email_2', 0], ['email_3', 0]]);
      expect(await due(real)).toEqual([['email_1', 0], ['email_2', 2], ['email_3', 3]]);
    });

    it('keeps the emails it started with', async () => {
      const f = await flow();
      const before = await subjects(f);
      const id = await started(f, undefined, 'REAL_WAITS');
      await drain();
      await setSubject(f, 'email_2', 'Changed since').expect(200);
      await drain(later(2 * DAY));
      expect(sent().map((m) => m.subject)).toEqual(before.slice(0, 2));
      expect((await progress(f, id)).messages[1].subject).not.toBe('Changed since');
    });

    it('refuses an email that isn’t ready with its step, and an old revision', async () => {
      const f = await flow();
      const { body: saved } = await setSubject(f, 'email_3', '').expect(200);
      const edited = { ...f, revision: saved.revision as number };
      const { body } = await start(edited).expect(422);
      expect(body.code).toBe('email_not_ready');
      expect(body.details.issues).toEqual([expect.objectContaining({ code: 'subject_required', stepId: 'email_3' })]);
      expect((await start(f).expect(409)).body.code).toBe('version_conflict');

      const empty = await flow(([first]) => [{ ...first, emailRevisionId: null, next: null } as WorkflowStep]);
      expect((await start(empty).expect(422)).body.details.issues).toEqual([expect.objectContaining({ code: 'email_required', stepId: 'email_1' })]);
      const none = await flow((steps) => [{ ...steps[1], next: null } as WorkflowStep]);
      expect((await start(none).expect(422)).body.code).toBe('no_emails');
      expect(await prisma.automationTestRun.count({ where: { publicationId: pub } })).toBe(0);
    });

    it('ignores what is unfinished outside the emails', async () => {
      const f = await flow((steps) => steps);
      const graph = { ...f.graph, audience: { type: 'SEGMENT', segmentId: null }, trigger: { type: 'SEGMENT_JOINED', segmentId: null } };
      const { body } = await call('put', `/automations/${f.id}/draft`, { expectedRevision: f.revision, graph }).expect(200);
      await start(body as Flow).expect(202);
    });

    it('checks the addresses', async () => {
      const f = await oneEmail();
      const many = Array.from({ length: 6 }, (_, i) => at(`a${i}`));
      for (const to of [[], many, ['nope'], [at('x'), at('X')]]) await start(f, to).expect(400);
      await start(f, undefined, 'LATER').expect(400);
      await prisma.subscriber.create({ data: { publicationId: pub, email: at('bounced'), status: 'BOUNCED' } });
      expect((await start(f, [at('owner'), at('bounced')]).expect(409)).body.code).toBe('address_blocked');
    });

    it('answers a repeated request with the same test, even at the same time or after an edit', async () => {
      const f = await oneEmail();
      const key = randomUUID();
      expect((await start(f, undefined, 'NOW', { key: 'with space' }).expect(400)).body.code).toBe('idempotency_key_required');
      const both = await Promise.all([start(f, undefined, 'NOW', { key }), start(f, undefined, 'NOW', { key })]);
      expect(both.map((r) => r.status)).toEqual([202, 202]);
      expect(both[0].body).toEqual(both[1].body);
      await setSubject(f, 'email_1', '').expect(200);
      expect((await start(f, undefined, 'NOW', { key }).expect(202)).body).toEqual(both[0].body);
      expect((await start(f, [at('friend')], 'NOW', { key }).expect(409)).body.code).toBe('idempotency_mismatch');
      await drain();
      expect(mailbox.mails).toHaveLength(1);
    });

    it('checks the role again after the slow part', async () => {
      const f = await oneEmail();
      duringRender = () => prisma.publicationMember.update({ where: { publicationId_userId: { publicationId: pub, userId: editor.id } }, data: { role: 'WRITER' } });
      await start(f, [at('friend')], 'NOW', { cookie: editor.cookie }).expect(403);
      expect(await prisma.automationTestRun.count({ where: { publicationId: pub } })).toBe(0);
    });

    it.each([null, 'missing'])('reports an invalid first step (%s) as a draft issue', async (first) => {
      const f = await oneEmail();
      const { body } = await call('put', `/automations/${f.id}/draft`, {
        expectedRevision: f.revision, graph: { ...f.graph, first },
      }).expect(200);
      const rejected = await start(body as Flow).expect(422);
      expect(rejected.body).toMatchObject({
        code: 'email_not_ready',
        details: { issues: [expect.objectContaining({ path: 'first', code: first ? 'undefined_step_reference' : 'empty_workflow' })] },
      });
    });

    it('treats an unverified account address like any other recipient at start and at dispatch', async () => {
      const f = await oneEmail();
      const where = { id: owner.id };
      const id = await started(f);
      await prisma.user.update({ where, data: { emailVerifiedAt: null } });
      await used(20, at('owner'));
      expect((await start(f).expect(429)).body.code).toBe('too_many_tests');
      await drain();
      expect(await outcomes(id)).toEqual(['FAILED too_many_tests']);
      expect(mailbox.mails).toHaveLength(0);
    });

    it('checks the role again after waiting for the publication lock', async () => {
      const f = await oneEmail();
      let reply!: PromiseLike<{ status: number }>;
      try {
        await prisma.$transaction(async (tx) => {
          await lockPublication(tx, pub);
          reply = start(f, [at('friend')], 'NOW', { cookie: editor.cookie }).then((res) => res);
          await waitForBlocked('SELECT id FROM publications WHERE id = %FOR NO KEY UPDATE');
          await tx.publicationMember.update({
            where: { publicationId_userId: { publicationId: pub, userId: editor.id } },
            data: { role: 'WRITER' },
          });
        });
      } finally {
        await reply;
      }
      expect((await reply).status).toBe(403);
      expect(await prisma.automationTestRun.count({ where: { publicationId: pub } })).toBe(0);
    });

    it.each(['start', 'replay'])('returns busy for a blocked %s and accepts the same key after the lock is released', async (operation) => {
      const f = await oneEmail();
      const key = randomUUID();
      const send = () => start(f, undefined, 'NOW', { key });
      const original = operation === 'replay' ? (await send().expect(202)).body : null;
      const response = await prisma.$transaction(async (tx) => {
        await lockPublication(tx, pub);
        return await send().timeout(6_000);
      }, { timeout: 8_000 });
      expect(response.status).toBe(409);
      expect(response.body.code).toBe('busy');
      expect(await prisma.automationTestRun.count({ where: { publicationId: pub } })).toBe(original ? 1 : 0);
      const retry = await send().expect(202);
      if (original) expect(retry.body).toEqual(original);
      expect(await prisma.automationTestRun.count({ where: { publicationId: pub } })).toBe(1);
    });

    it('replays the stored answer after email sending is turned off', async () => {
      const f = await oneEmail();
      const key = randomUUID();
      const { body } = await start(f, undefined, 'NOW', { key }).expect(202);
      const off = worker({ mode: 'off' } as EmailConfig);
      const member = { publicationId: pub, userId: owner.id, role: 'OWNER' as const };
      const input = { expectedRevision: f.revision, to: [at('owner')], timing: 'NOW' as const };
      await expect(off.start(member, f.id, key, input)).resolves.toEqual(body);
      await expect(off.start(member, f.id, key, { ...input, to: [at('friend')] })).rejects.toMatchObject({ status: 409 });
    });

    it('is unavailable without email sending', async () => {
      const f = await oneEmail();
      const id = await started(f);
      const off = worker({ mode: 'off' } as EmailConfig);
      await expect(off.start({ publicationId: pub, userId: owner.id, role: 'OWNER' }, f.id, 'k', { expectedRevision: f.revision, to: [at('owner')], timing: 'NOW' })).rejects.toMatchObject({ status: 503 });
      expect(await off.work(T0)).toBe(false);
      expect(await outcomes(id)).toEqual(['QUEUED']);
    });
  });

  describe('limits', () => {
    const friends = Array.from({ length: 5 }, (_, i) => at(`friend${i}`));

    it.each(['too_many_tests', 'address_blocked'])(
      'keeps a formerly unverified recipient subject to %s after verification',
      async (failure) => {
        const f = await oneEmail();
        const where = { id: owner.id };
        const email = at('owner');
        await prisma.user.update({ where, data: { emailVerifiedAt: null } });
        const id = await started(f);
        if (failure === 'too_many_tests') {
          await used(20, email);
        } else {
          await prisma.subscriber.create({ data: { publicationId: pub, email, status: 'SUPPRESSED' } });
        }
        await prisma.user.update({ where, data: { emailVerifiedAt: T0 } });
        await drain();
        expect(await outcomes(id)).toEqual([`FAILED ${failure}`]);
        expect(mailbox.mails).toHaveLength(0);
      },
    );

    it('counts all planned emails to other people before it starts', async () => {
      const f = await flow();
      await used(16);
      expect((await start(f, friends).expect(429)).body.code).toBe('too_many_tests');
      // Two and five days later the hour is free again, and your own address never counts.
      await start(f, friends, 'REAL_WAITS').expect(202);
      await start(f).expect(202);

      const long = await flow((steps) => steps);
      await prisma.testEmail.deleteMany({ where: { publicationId: pub } });
      await used(18, friends[0]);
      expect((await start(long, [friends[0]]).expect(429)).body.code).toBe('too_many_tests');
      await start(long, [friends[0]], 'REAL_WAITS').expect(202);
    });

    it('checks the limit again for every email', async () => {
      const f = await flow();
      const id = await started(f, [at('friend'), at('owner')]);
      const one = worker();
      await one.work(T0);
      expect(await prisma.testEmail.count({ where: { publicationId: pub, email: at('friend') } })).toBe(1);
      await used(29); // the hour is full now
      await drain(T0, one);
      expect(await outcomes(id)).toEqual(['ACCEPTED', 'ACCEPTED', 'FAILED too_many_tests', 'ACCEPTED', 'FAILED too_many_tests', 'ACCEPTED']);
      expect((await progress(f, id)).messages[2].failure).toEqual({ code: 'too_many_tests', message: expect.stringContaining('Too many test emails') });
    });

    it('two tests at once share one limit', async () => {
      const f = await oneEmail();
      const ids = [await started(f, [at('a')]), await started(f, [at('b')])];
      await used(29);
      await Promise.all([worker().work(T0), worker().work(T0)]);
      expect((await Promise.all(ids.map(outcomes))).flat().toSorted()).toEqual(['ACCEPTED', 'FAILED too_many_tests']);
    });

    it('shares the last daily slot with a newsletter test from another publication', async () => {
      now = new Date();
      const f = await oneEmail();
      const address = at('shared');
      const id = await started(f, [address]);
      const { body: post } = await call('post', '/posts', { title: 'Test newsletter' }, { publication: other }).expect(201);
      await used(19, address, now);
      const jobs: PromiseLike<unknown>[] = [];
      let newsletterStatus: number | undefined;
      try {
        await prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'test-email:' + address}, 0))`;
          jobs.push(worker().work(now));
          jobs.push(call('post', `/posts/${post.id}/test-emails`, { to: [address.toUpperCase()] }, { publication: other })
            .then((res) => { newsletterStatus = res.status; }));
          await waitForBlocked('%pg_advisory_xact_lock(hashtextextended(%', 2);
        });
      } finally {
        await Promise.all(jobs);
      }
      const [automation] = await outcomes(id);
      expect(new Set([automation === 'ACCEPTED' ? 200 : 429, newsletterStatus])).toEqual(new Set([200, 429]));
      if (automation !== 'ACCEPTED') expect(automation).toBe('FAILED too_many_tests');
      expect(await prisma.testEmail.count({ where: { email: address } })).toBe(20);
      expect(mailbox.mails).toHaveLength(1);
    });

    it('waits for an in-flight bounce before allowing a test to be sent', async () => {
      const f = await oneEmail();
      const reader = await prisma.subscriber.create({ data: { publicationId: pub, email: at('friend') } });
      const id = await started(f, [reader.email]);
      let work: Promise<boolean> | undefined;
      try {
        await prisma.$transaction(async (tx) => {
          await tx.subscriber.update({ where: { id: reader.id }, data: { status: 'BOUNCED' } });
          work = worker().work(T0);
          await waitForBlocked('%FROM subscribers%FOR NO KEY UPDATE%');
        });
      } finally {
        await work;
      }
      expect(await outcomes(id)).toEqual(['FAILED address_blocked']);
      expect(mailbox.mails).toHaveLength(0);
    });

    it('leaves out an address that was blocked meanwhile', async () => {
      const f = await flow();
      const id = await started(f, [at('friend')], 'REAL_WAITS');
      await drain();
      const reader = await prisma.subscriber.create({ data: { publicationId: pub, email: at('friend'), status: 'COMPLAINED' } });
      await drain(later(2 * DAY));
      await prisma.subscriber.delete({ where: { id: reader.id } });
      await prisma.doNotSend.deleteMany({ where: { publicationId: pub } });
      await drain(later(5 * DAY));
      expect(await outcomes(id)).toEqual(['ACCEPTED', 'FAILED address_blocked', 'ACCEPTED']);
    });
  });

  describe('workers', () => {
    it('send every email once, whoever claims it', async () => {
      const f = await flow();
      const ids = [await started(f), await started(f), await started(f, [at('friend'), at('owner')])];
      const workers = [worker(), worker(), worker()];
      for (let round = 0; round < 20; round += 1) await Promise.all(workers.map((w) => w.work(T0)));
      expect(mailbox.mails).toHaveLength(12);
      expect((await Promise.all(ids.map(outcomes))).flat()).toEqual(Array(12).fill('ACCEPTED'));
    });

    it('start again after a crash before the handoff', async () => {
      const f = await oneEmail();
      await started(f);
      expect(await inside(worker()).claim(T0)).toBeDefined();
      expect(await worker().work(later(MINUTE))).toBe(false); // still leased
      await drain(later(2 * MINUTE));
      expect(mailbox.mails).toHaveLength(1);
    });

    it('never repeat an email after a crash during the handoff', async () => {
      const f = await flow();
      const id = await started(f);
      const crashed = inside(worker());
      const job = (await crashed.claim(T0))!;
      const [first] = await messages(id);
      expect(await prisma.$transaction((tx) => crashed.gate(tx, job, first, () => T0))).not.toBeNull();
      expect((await progress(f, id)).messages[0].state).toBe('SENDING');
      await drain(later(3 * MINUTE));
      expect(await outcomes(id)).toEqual(['UNKNOWN send_unknown', 'ACCEPTED', 'ACCEPTED']);
      expect(sent().map((m) => m.subject)).toEqual((await subjects(f)).slice(1));
    });

    it('a worker that lost its claim sends nothing', async () => {
      const f = await oneEmail();
      const id = await started(f);
      const slow = inside(worker());
      const job = (await slow.claim(T0))!;
      await inside(worker()).claim(later(2 * MINUTE));
      const [message] = await messages(id);
      expect(await prisma.$transaction((tx) => slow.gate(tx, job, message, () => later(2 * MINUTE)))).toBeNull();
      expect(await outcomes(id)).toEqual(['QUEUED']);
    });

    it('record an answer that came after the claim ran out', async () => {
      const f = await flow();
      const id = await started(f);
      const slow = vi.spyOn(app.get(Mailer), 'send').mockImplementationOnce(async () => {
        await worker().work(later(3 * MINUTE)); // calls the first unknown and sends the second
        expect(await outcomes(id)).toEqual(['UNKNOWN send_unknown', 'ACCEPTED', 'QUEUED']);
        return { messageId: 'late' } as Awaited<ReturnType<Mailer['send']>>;
      });
      await worker().work(T0);
      slow.mockRestore();
      expect(await outcomes(id)).toEqual(['ACCEPTED', 'ACCEPTED', 'QUEUED']);
    });

    it.each([30_000, 3 * MINUTE])('fails a known non-send after a %i ms handoff delay', async (delay) => {
      const f = await oneEmail();
      const id = await started(f);
      const service = worker();
      const internals = inside(service);
      const gate = internals.gate.bind(internals);
      vi.spyOn(internals, 'gate').mockImplementation(async (...args) => {
        const result = await gate(...args);
        now = later(delay);
        return result;
      });
      await service.work();
      expect(mailbox.mails).toHaveLength(0);
      expect(await outcomes(id)).toEqual(['FAILED not_prepared']);
      await drain(now);
      expect(await outcomes(id)).toEqual(['FAILED not_prepared']);
      expect(mailbox.mails).toHaveLength(0);
      expect((await progress(f, id)).finished).toBe(true);
    });

    it('settles a recovered non-send without advancing the replacement worker’s run', async () => {
      const f = await flow();
      const id = await started(f);
      const stale = worker();
      const internals = inside(stale);
      const gate = internals.gate.bind(internals);
      const settle = internals.settle.bind(internals);
      const replacement = worker();
      const run = () => prisma.automationTestRun.findUniqueOrThrow({ where: { id } });
      let recovered: string[] | undefined;
      let replacementJob: Job | undefined;
      let replacementRun: Awaited<ReturnType<typeof run>> | undefined;
      vi.spyOn(internals, 'gate').mockImplementation(async (...args) => {
        const result = await gate(...args);
        now = later(3 * MINUTE);
        return result;
      });
      vi.spyOn(internals, 'settle').mockImplementation(async (...args) => {
        await replacement.work();
        recovered = await outcomes(id);
        replacementJob = await inside(replacement).claim(now);
        replacementRun = await run();
        return settle(...args);
      });
      await stale.work();
      expect(recovered).toEqual(['UNKNOWN send_unknown', 'ACCEPTED', 'QUEUED']);
      expect(replacementJob).toMatchObject({ id, leaseToken: expect.any(String) });
      expect(replacementRun?.leaseToken).toBe(replacementJob!.leaseToken);
      expect(await run()).toEqual(replacementRun);
      expect(await outcomes(id)).toEqual(['FAILED not_prepared', 'ACCEPTED', 'QUEUED']);
      await inside(replacement).process(replacementJob!, () => now);
      await drain(now);
      expect(await outcomes(id)).toEqual(['FAILED not_prepared', 'ACCEPTED', 'ACCEPTED']);
      expect(sent().map((m) => m.subject)).toEqual((await subjects(f)).slice(1));
    });

    it('cannot recover a SENDING message from a newer lease', async () => {
      const f = await oneEmail();
      const id = await started(f);
      const old = inside(worker());
      const stale = (await old.claim(T0))!;
      const fresh = inside(worker());
      const time = later(2 * MINUTE);
      const job = (await fresh.claim(time))!;
      const [message] = await messages(id);
      expect(await prisma.$transaction((tx) => fresh.gate(tx, job, message, () => time))).not.toBeNull();
      await old.process(stale, () => time);
      expect(await outcomes(id)).toEqual(['SENDING']);
    });

    it('cannot fail a queued message when a render finishes after its lease', async () => {
      const f = await oneEmail();
      const id = await started(f);
      let replacement: Job | undefined;
      duringRender = async () => {
        now = later(2 * MINUTE);
        replacement = await inside(worker()).claim(now);
        throw new RenderError('late');
      };
      await worker().work();
      expect(replacement).toMatchObject({ id, leaseToken: expect.any(String) });
      expect(await prisma.automationTestRun.findUniqueOrThrow({ where: { id } })).toMatchObject({
        leaseToken: replacement!.leaseToken, leasedUntil: later(4 * MINUTE),
      });
      expect(await outcomes(id)).toEqual(['QUEUED']);
    });

    it('records UNKNOWN when SES returns without its own message ID', async () => {
      const id = await started(await oneEmail());
      const ses = worker({ mode: 'ses', webOrigin: origin } as EmailConfig);
      vi.spyOn(app.get(Mailer), 'send').mockResolvedValueOnce({ messageId: 'local-only' } as Awaited<ReturnType<Mailer['send']>>);
      await ses.work(T0);
      expect(await outcomes(id)).toEqual(['UNKNOWN send_unknown']);
    });

    it('takes one turn in each publication before returning to the first', async () => {
      const [first, second] = [pub, other].toSorted();
      const a = await flow(undefined, first);
      const b = await flow(undefined, second);
      const { body: firstRun } = await start(a, undefined, 'NOW', { publication: first }).expect(202);
      now = later(1000);
      const { body: secondRun } = await start(b, undefined, 'NOW', { publication: second }).expect(202);
      const service = worker();
      await service.work(T0);
      await service.work(now);
      expect(await outcomes(firstRun.testRunId)).toEqual(['ACCEPTED', 'QUEUED', 'QUEUED']);
      expect(await outcomes(secondRun.testRunId)).toEqual(['ACCEPTED', 'QUEUED', 'QUEUED']);
    });

    it('moves on when preparation or transport stalls and records a late provider answer', async () => {
      const a = await started(await oneEmail());
      now = later(1);
      const b = await started(await oneEmail());
      const timeout = AbortSignal.timeout.bind(AbortSignal);
      const deadline = vi.spyOn(AbortSignal, 'timeout');
      const prepareTimeout = new AbortController();
      const rendering = Promise.withResolvers<void>();
      deadline.mockReturnValueOnce(prepareTimeout.signal);
      duringRender = () => {
        rendering.resolve();
        return new Promise<never>(() => {});
      };
      const service = worker();
      const prepare = service.work(T0);
      await rendering.promise;
      prepareTimeout.abort();
      await prepare;
      expect(await outcomes(a)).toEqual(['QUEUED']);

      duringRender = null;
      const sendTimeout = new AbortController();
      const handingOver = Promise.withResolvers<void>();
      const answer = Promise.withResolvers<Awaited<ReturnType<Mailer['send']>>>();
      // Let healthy preparation finish on its usual deadline. Abort only the stalled transport.
      deadline.mockImplementationOnce(timeout).mockReturnValueOnce(sendTimeout.signal);
      vi.spyOn(app.get(Mailer), 'send').mockImplementationOnce(() => {
        handingOver.resolve();
        return answer.promise;
      });
      const send = service.work(now);
      await handingOver.promise;
      sendTimeout.abort();
      await send;
      expect(await outcomes(b)).toEqual(['UNKNOWN send_unknown']);
      answer.resolve({ messageId: 'late' } as Awaited<ReturnType<Mailer['send']>>);
      await vi.waitFor(async () => expect(await outcomes(b)).toEqual(['ACCEPTED']));
      await service.work(later(MINUTE));
      expect(await outcomes(a)).toEqual(['ACCEPTED']);
    });

    it('never send again without a clear answer, and hide the provider’s words', async () => {
      const f = await flow();
      const id = await started(f, [at('ses')]);
      const service = worker();
      mailbox.failNext(new MailTimeoutError('request', 1000, 'secret'));
      await service.work(T0);
      mailbox.failNext(new MailProviderError({ provider: 'ses', status: 500 }));
      await service.work(T0);
      mailbox.failNext(new MailProviderError({ provider: 'ses', status: 400 }));
      await service.work(T0);
      await drain(later(DAY));
      expect(mailbox.mails).toHaveLength(0);
      expect(await outcomes(id)).toEqual(['UNKNOWN send_unknown', 'UNKNOWN send_unknown', 'FAILED send_failed']);
      const view = await progress(f, id);
      expect(view).toMatchObject({ finished: true, sent: 0, notSent: 3 });
      const failures = view.messages.map(({ failure }: { failure: unknown }) => failure);
      expect(failures).toEqual([
        { code: 'send_unknown', message: expect.any(String) },
        { code: 'send_unknown', message: expect.any(String) },
        { code: 'send_failed', message: expect.any(String) },
      ]);
      expect(JSON.stringify(failures)).not.toMatch(/secret|ses/i);
    });

    it('try again when the web app is down, and give up in the end', async () => {
      const f = await flow();
      const id = await started(f);
      duringRender = () => {
        throw new Error('down');
      };
      await drain();
      expect(await outcomes(id)).toEqual(['QUEUED', 'QUEUED', 'QUEUED']);
      duringRender = null;
      await worker().work(later(MINUTE));
      duringRender = () => {
        throw new RenderError('broken');
      };
      await worker().work(later(MINUTE));
      duringRender = () => {
        throw new Error('down');
      };
      for (let minute = 1; minute <= 12; minute += 1) await drain(later(minute * MINUTE));
      expect(await outcomes(id)).toEqual(['ACCEPTED', 'FAILED cannot_render', 'FAILED not_prepared']);
      expect((await progress(f, id)).finished).toBe(true);
    });
  });

  describe('who sees it, and what stops it', () => {
    it('only shows a test to the person who started it', async () => {
      const f = await oneEmail();
      const id = await started(f);
      const path = `/automations/${f.id}/tests/${id}`;
      expect((await call('get', path, undefined, { cookie: editor.cookie }).expect(404)).body.code).toBe('test_not_found');
      await call('get', path, undefined, { publication: other }).expect(404);
      await call('get', `/automations/${(await oneEmail()).id}/tests/${id}`).expect(404);
      await call('get', `/automations/${f.id}/tests/${randomUUID()}`).expect(404);
      await call('post', `/automations/${f.id}/tests`, { expectedRevision: f.revision, to: [at('owner')], timing: 'NOW' }, { publication: other }).expect(404);
      await call('get', path).expect(200);
    });

    it('deleting the automation stops it for good, also after undo', async () => {
      const f = await flow();
      const id = await started(f, undefined, 'REAL_WAITS');
      await drain();
      const { body } = await request(app.getHttpServer())
        .delete(`/v1/publications/${pub}/automations/${f.id}`)
        .set({ Cookie: owner.cookie, Origin: origin, 'Idempotency-Key': randomUUID(), 'If-Match': `"${f.revision}"` })
        .expect(200);
      await call('get', `/automations/${f.id}/tests/${id}`).expect(404);
      await call('post', `/automations/${f.id}/undo`, { expectedRevision: body.revision, token: body.undo.token }).expect(200);
      await drain(later(5 * DAY));
      expect(mailbox.mails).toHaveLength(1);
      expect(await outcomes(id)).toEqual(['ACCEPTED', 'CANCELED automation_deleted', 'CANCELED automation_deleted']);
    });

    it('turning the automation off doesn’t stop it', async () => {
      const f = await flow();
      const { body: check } = await call('post', `/automations/${f.id}/preflight`, { expectedRevision: f.revision, intent: 'ACTIVATE' }).expect(200);
      const { body: on } = await call('post', `/automations/${f.id}/activate`, {
        expectedRevision: f.revision,
        confirmationId: check.confirmationId,
        audience: 'FUTURE',
      }).expect(200);
      const id = await started(on as Flow, undefined, 'REAL_WAITS');
      await drain();
      await call('post', `/automations/${f.id}/turn-off`, { expectedRevision: on.revision, mode: 'STOP' }).expect(200);
      await drain(later(2 * DAY));
      await drain(later(5 * DAY));
      expect(await outcomes(id)).toEqual(['ACCEPTED', 'ACCEPTED', 'ACCEPTED']);
    });

    it('stops when the requester loses access', async () => {
      const f = await flow();
      const begin = async () => (await start(f, [at('editor')], 'REAL_WAITS', { cookie: editor.cookie }).expect(202)).body.testRunId as string;
      const member = { publicationId_userId: { publicationId: pub, userId: editor.id } };
      const demoted = await begin();
      await prisma.publicationMember.update({ where: member, data: { role: 'WRITER' } });
      await drain();
      expect(await outcomes(demoted)).toEqual(Array(3).fill('CANCELED access_lost'));

      await prisma.publicationMember.update({ where: member, data: { role: 'EDITOR' } });
      const removed = await begin();
      await call('delete', `/members/${editor.id}`).expect(204);
      await drain(later(9 * DAY));
      expect(await prisma.automationTestRun.count({ where: { id: removed } })).toBe(0);
      expect(mailbox.mails).toHaveLength(0);
    });

    it('stops when the publication is deleted', async () => {
      const f = await flow();
      const id = await started(f);
      await prisma.publication.update({ where: { id: pub }, data: { deletedAt: T0 } });
      await drain();
      await prisma.publication.update({ where: { id: pub }, data: { deletedAt: null } });
      expect(mailbox.mails).toHaveLength(0);
      expect(await outcomes(id)).toEqual(Array(3).fill('CANCELED access_lost'));
    });

    it('closes an in-flight message as unknown on deletion, then accepts a late answer', async () => {
      const f = await flow();
      const id = await started(f);
      vi.spyOn(app.get(Mailer), 'send').mockImplementationOnce(async () => {
        await call('delete', `/automations/${f.id}`).set('If-Match', `"${f.revision}"`).expect(200);
        expect(await outcomes(id)).toEqual(['UNKNOWN send_unknown', 'CANCELED automation_deleted', 'CANCELED automation_deleted']);
        return { messageId: 'late' } as Awaited<ReturnType<Mailer['send']>>;
      });
      await worker().work(T0);
      expect(await outcomes(id)).toEqual(['ACCEPTED', 'CANCELED automation_deleted', 'CANCELED automation_deleted']);
    });

    it('ends future tests of a deleted publication and expires old tests while email is off', async () => {
      const waiting = await started(await flow(), undefined, 'REAL_WAITS');
      const finished = await started(await oneEmail());
      await drain();
      const off = worker({ mode: 'off' } as EmailConfig);
      await prisma.publication.update({ where: { id: pub }, data: { deletedAt: T0 } });
      try {
        expect(await off.work(later(MINUTE))).toBe(false);
        expect(await outcomes(waiting)).toEqual(['ACCEPTED', 'CANCELED access_lost', 'CANCELED access_lost']);
        await off.work(later(7 * DAY + MINUTE));
        expect(await messages(finished)).toHaveLength(0);
      } finally {
        await prisma.publication.update({ where: { id: pub }, data: { deletedAt: null } });
      }
    });

    it('is forgotten a week after it finished', async () => {
      const f = await oneEmail();
      const id = await started(f);
      await drain();
      await drain(later(7 * DAY));
      await call('get', `/automations/${f.id}/tests/${id}`).expect(200);
      await drain(later(7 * DAY + MINUTE));
      await call('get', `/automations/${f.id}/tests/${id}`).expect(404);
      expect(await prisma.automationTestMessage.count({ where: { runId: id } })).toBe(0);
    });
  });

  it('rejects a run or frozen revision from another publication, automation or email step', async () => {
    const original = await started(await flow());
    const sibling = await started(await oneEmail());
    const f = await flow(undefined, other);
    const { body } = await start(f, undefined, 'NOW', { publication: other }).expect(202);
    const [message, differentStep] = await messages(original);
    const [differentAutomation] = await messages(sibling);
    const [differentPublication] = await messages(body.testRunId as string);
    const fk = { code: 'P2010', meta: expect.objectContaining({ driverAdapterError: expect.objectContaining({
      cause: expect.objectContaining({ originalCode: '23503' }),
    }) }) };
    for (const otherMessage of [differentAutomation, differentPublication]) {
      await expect(prisma.$executeRaw`
        UPDATE automation_test_messages SET run_id = ${otherMessage.runId}::uuid, position = 99
        WHERE id = ${message.id}::uuid`).rejects.toMatchObject(fk);
    }
    for (const otherMessage of [differentStep, differentAutomation, differentPublication]) {
      await expect(prisma.$executeRaw`
        UPDATE automation_test_messages SET email_revision_id = ${otherMessage.emailRevisionId}::uuid
        WHERE id = ${message.id}::uuid`).rejects.toMatchObject(fk);
    }
  });

  it('leaves readers, runs and numbers alone, also when a test is opened, clicked or bounces', async () => {
    const tag = await prisma.tag.create({ data: { publicationId: pub, name: `${runId} tag` } });
    const f = await flow(([first, ...rest]) => [
      { ...first, next: 'tag' } as WorkflowStep,
      { id: 'tag', type: 'ADD_TAG', tagId: tag.id, next: rest[0].id },
      ...rest,
    ]);
    // The address is also a reader's, whose name must not be used.
    const reader = await prisma.subscriber.create({ data: { publicationId: pub, email: at('friend'), name: 'Zelda Reader' } });
    const snapshot = async () => {
      const where = { publicationId: pub };
      return {
        reader: await prisma.subscriber.findUniqueOrThrow({ where: { id: reader.id }, include: { tags: true } }),
        automation: await prisma.automation.findUniqueOrThrow({ where: { id: f.id } }),
        list: (await call('get', '/automations').expect(200)).body,
        summary: (await call('get', '/subscribers/summary').expect(200)).body,
        rows: [
          await prisma.automationSignal.count({ where }),
          await prisma.automationEnrollment.count({ where }),
          await prisma.automationStepExecution.count({ where }),
          await prisma.automationDelivery.count({ where }),
          await prisma.automationObservation.count({ where: { delivery: where } }),
          await prisma.automationClick.count({ where: { delivery: where } }),
          await prisma.automationUnmatchedEvent.count({ where: { delivery: where } }),
          await prisma.emailSend.count({ where }),
          await prisma.emailEvent.count({ where: { send: where } }),
          await prisma.doNotSend.count({ where }),
        ],
      };
    };
    const before = await snapshot();
    const send = vi.spyOn(app.get(Mailer), 'send');
    await started(f, [at('friend')]);
    await drain();
    expect(mailbox.mails).toHaveLength(3);
    expect(JSON.stringify(mailbox.mails.map((m) => [m.subject, m.html]))).not.toContain('Zelda');

    const ids = await Promise.all(send.mock.results.map(async ({ value }) => ((await value) as { providerMessageId?: string; messageId: string })));
    expect(send.mock.calls.every(([options]) => !(options as { idempotencyKey?: string }).idempotencyKey)).toBe(true); // no automation_delivery tag
    send.mockRestore();
    for (const { providerMessageId, messageId } of ids)
      for (const event of [
        { eventType: 'Delivery' },
        { eventType: 'Open' },
        { eventType: 'Click', click: { link: 'https://example.com/' } },
        { eventType: 'Bounce', bounce: { bounceType: 'Permanent' } },
      ])
        await app.get(EmailEventsService).record({ ...event, mail: { messageId: providerMessageId ?? messageId } });
    expect(await snapshot()).toEqual(before);
  });
});
