import { INestApplication, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InMemoryMailTransport, MailConnectionError, MailMessageError, MailProviderError, MailTimeoutError, MailTransport } from '@nestjs/mail';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { AutomationAdmissionService } from '../src/automations/automation-admission.service.js';
import { AutomationExecutionService } from '../src/automations/automation-execution.service.js';
import { lockAutomationRegistryExclusive } from '../src/automations/automation-registry-lock.js';
import { AutomationReadinessService } from '../src/automations/automation-readiness.service.js';
import { AutomationSendingService } from '../src/automations/automation-sending.service.js';
import type { WorkflowGraph, WorkflowStep } from '../src/automations/workflow.schemas.js';
import type { Env } from '../src/config/env.js';
import { editorModule } from '../src/documents/editor-source.js';
import { EmailConfig } from '../src/email/email.config.js';
import { EmailEventsService } from '../src/email/email-events.service.js';
import { NewsletterRenderer, RenderError, type WelcomeRenderInput } from '../src/email/newsletter-renderer.js';
import { NewslettersService } from '../src/email/newsletters.service.js';
import { PublicationMailService } from '../src/email/publication-mail.service.js';
import { SenderDomainsService } from '../src/email/sender-domains.service.js';
import { Prisma } from '../src/generated/prisma/client.js';
import { lockPublication } from '../src/members/members.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { PublinnPlansService } from '../src/publinn-plans/publinn-plans.service.js';
import { setupApp } from '../src/setup.js';
import { emailHashSql } from '../src/subscribers/do-not-send.js';
import { UnsubscribeTokens } from '../src/subscribers/unsubscribe-tokens.js';
import type { NewsletterDesign } from '../src/templates/template-design.js';

const runId = `snd${Date.now().toString(36)}`;
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const origin = process.env.WEB_ORIGIN ?? 'http://localhost:3000';
const T0 = new Date('2026-05-04T10:00:00Z');
const later = (ms: number, from = T0) => new Date(from.getTime() + ms);

const { renderWelcomeEmail } = await editorModule<{
  renderWelcomeEmail: (
    saved: WelcomeRenderInput['welcome'],
    publication: WelcomeRenderInput['publication'],
    baseUrl: string,
  ) => { html: string; subject: string; preheader: string };
}>('content/welcome-email.ts');
// The web app runs in another process, so its route is replaced here, by the same function that route calls.
let duringRender: ((input: WelcomeRenderInput) => Promise<unknown>) | null = null;
const renderer = {
  render: (input: { post: { title: string } }) =>
    Promise.resolve({ html: `<p>${input.post.title}</p><a href="{{unsubscribe_url}}">Unsubscribe</a>`, subject: 'Newsletter', preheader: '' }),
  renderWelcome: async (input: WelcomeRenderInput) => {
    await duringRender?.(input);
    return renderWelcomeEmail(input.welcome, input.publication, input.baseUrl);
  },
};

type Pub = { id: string; slug: string };
type Flow = { automationId: string; versionId: string; generationId: string };
type Internals = {
  claim: (now: Date) => Promise<{ id: string } | undefined>;
  process: (job: object, clock: () => Date) => Promise<void>;
  hold: (job: object, reason: string, now: Date) => Promise<void>;
  handOver: () => Promise<void>;
  settle: (...args: unknown[]) => Promise<void>;
};

describe('Automation emails (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let config: ConfigService<Env, true>;
  let mailbox: InMemoryMailTransport;
  let mail: PublicationMailService;
  let cookie = '';
  let pub: Pub;
  let other: Pub;
  let people = 0;
  let dispatch = true;

  const at = (name: string) => `${name}@${runId}.test`;
  const engine = () => new AutomationExecutionService(prisma, config, () => T0);
  const sender = (settings = config, clock = () => T0) =>
    new AutomationSendingService(prisma, settings, mail, app.get(AutomationReadinessService), clock);
  const inside = (worker: object) => worker as unknown as Internals;
  /** Lets `tick` work, as outside tests. Only for workers made here: the app's own stay idle. */
  const live = { get: (key: string) => (key === 'NODE_ENV' ? 'development' : config.get(key as 'NODE_ENV')) } as unknown as typeof config;
  const pause = (ms = 300) => new Promise((resolve) => setTimeout(resolve, ms));
  const mails = () => mailbox.mails.filter((m) => m.to[0].address.endsWith(`@${runId}.test`));
  const sentTo = (address: string) => mailbox.filter({ to: address });
  /** Runs everything that is due at `now`, as the workers would. */
  const drain = async (now: Date, worker = sender()) => {
    for (let busy = true; busy; ) {
      while (await engine().runPass(now));
      busy = false;
      while (await worker.work(now)) busy = true;
    }
  };

  const call = (method: 'get' | 'post' | 'put' | 'delete', path: string, body?: object, publication = pub) =>
    request(app.getHttpServer())
      [method](`/v1/publications/${publication.id}${path}`)
      .set('Cookie', cookie)
      .set('Origin', origin)
      .set('Idempotency-Key', randomUUID())
      .send(body);

  const mkPub = async (suffix: string): Promise<Pub> => {
    const { body } = await request(app.getHttpServer())
      .post('/v1/publications')
      .set('Cookie', cookie)
      .set('Origin', origin)
      .send({ name: `${runId} ${suffix}`, slug: `${runId}-${suffix}` })
      .expect(201);
    const made = { id: body.id as string, slug: body.slug as string };
    const address = { street: '18 Test Lane', city: 'Melbourne', region: 'VIC', postalCode: '3175', country: 'Australia' };
    await call('put', '/mailing-address', { address }, made).expect(200);
    return made;
  };
  const reader = (data: Partial<Prisma.SubscriberUncheckedCreateInput> = {}) =>
    prisma.subscriber.create({
      data: { publicationId: pub.id, email: at(`reader-${++people}`), name: 'Ada Lovelace', source: 'WEBSITE', ...data },
    });

  /** The welcome starter, or a part of it, published straight to the database, so that it can start at T0. */
  const flow = async (steps?: (own: WorkflowStep[]) => WorkflowStep[], publication = pub, change?: (design: NewsletterDesign) => void): Promise<Flow> => {
    let { body } = await call('post', '/automations', { name: 'Welcome', starterKey: 'welcome-new-readers' }, publication).expect(201);
    if (change) {
      const { body: email } = await call('get', `/automations/${body.id}/emails/email_1`, undefined, publication).expect(200);
      change(email.design);
      await call('put', `/automations/${body.id}/emails/email_1`, { expectedRevision: 1, design: email.design }, publication).expect(200);
      ({ body } = await call('get', `/automations/${body.id}`, undefined, publication).expect(200));
    }
    const draft = body.graph as WorkflowGraph;
    const own = steps ? steps(draft.steps) : draft.steps;
    const graph = { ...draft, steps: own, first: own[0].id } as unknown as Prisma.InputJsonObject;
    const automationId = body.id as string;
    const common = { publicationId: publication.id, automationId, triggerType: 'SIGNUP' as const };
    const { id: versionId } = await prisma.automationVersion.create({ data: { ...common, number: 1, schemaVersion: 1, sourceRevision: 1, graph } });
    await prisma.automation.update({ where: { id: automationId }, data: { state: 'ON', liveVersionId: versionId } });
    const { id: generationId } = await prisma.automationActivationGeneration.create({
      data: { ...common, generation: 1, versionId, openedAt: T0 },
    });
    return { automationId, versionId, generationId };
  };
  const oneEmail = (publication = pub, change?: (design: NewsletterDesign) => void) =>
    flow(([first]) => [{ ...first, next: null } as WorkflowStep], publication, change);
  const text = (html: string) => ({ type: 'BodyText', props: { id: `text-${++people}`, style: {}, html } }) as NewsletterDesign['body']['content'][number];

  const enter = async (f: Flow, { id: subscriberId, publicationId }: { id: string; publicationId: string }, nextRunAt = T0) => {
    const { id } = await prisma.automationEnrollment.create({
      data: {
        publicationId,
        ...f,
        generation: 1,
        subscriberId,
        consentEpoch: 0,
        eventKey: `event:${randomUUID()}`,
        entryKind: 'SIGNAL',
        occurredAt: T0,
        currentStepId: 'email_1',
        nextRunAt,
      },
    });
    return id;
  };
  /** One reader whose email is queued. */
  const queued = async (change?: (design: NewsletterDesign) => void, data?: Partial<Prisma.SubscriberUncheckedCreateInput>) => {
    const f = await oneEmail(pub, change);
    const sub = await reader(data);
    const id = await enter(f, sub);
    await engine().runPass(T0);
    return { f, sub, id };
  };
  const run = (id: string) => prisma.automationEnrollment.findUniqueOrThrow({ where: { id }, include: { steps: { orderBy: { id: 'asc' } } } });
  const delivery = (enrollmentId: string) => prisma.automationDelivery.findFirstOrThrow({ where: { execution: { enrollmentId } }, orderBy: { id: 'desc' } });
  const paused = (message: string | null) => vi.spyOn(app.get(PublinnPlansService), 'emailsPaused').mockResolvedValue(message);
  const refuse = (status: number) => mailbox.failNext(new MailProviderError({ provider: 'ses', status }));

  beforeAll(async () => {
    const builder = Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .overrideProvider(NewsletterRenderer)
      .useValue(renderer);
    app = setupApp((await builder.compile()).createNestApplication({ bodyParser: false }));
    await app.init();
    prisma = app.get(PrismaService);
    config = app.get(ConfigService);
    mailbox = app.get(MailTransport) as InMemoryMailTransport;
    mail = app.get(PublicationMailService);
    const real = config.get.bind(config) as (key: string, options?: object) => unknown;
    vi.spyOn(config, 'get').mockImplementation(((key: string, options?: object) =>
      key === 'AUTOMATIONS_DISPATCH_ENABLED' ? dispatch : key === 'AUTOMATIONS_ADMISSION_ENABLED' ? true : real(key, options)) as typeof config.get);
    const res = await request(app.getHttpServer())
      .post('/v1/auth/signup')
      .send({ email: at('owner'), password: 'a-long-enough-password', name: 'Owner' })
      .expect(201);
    cookie = (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('mb_access='))!.split(';')[0];
    pub = await mkPub('alpha');
    other = await mkPub('beta');
  });

  const clean = async () => {
    const publicationId = { in: [pub.id, other.id] };
    await prisma.automation.deleteMany({ where: { publicationId } });
    await prisma.subscriber.deleteMany({ where: { publicationId } });
    await prisma.doNotSend.deleteMany({ where: { publicationId } });
  };
  beforeEach(async () => {
    dispatch = true;
    duringRender = null;
    mailbox.clear();
    await clean();
  });
  afterEach(() => {
    vi.spyOn(app.get(PublinnPlansService), 'emailsPaused').mockRestore();
  });

  afterAll(async () => {
    if (!app) return;
    await prisma.publication.deleteMany({ where: { slug: { startsWith: runId } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${runId}.test` } } });
    await app.close();
  });

  describe('sending', () => {
    it('sends the welcome starter on days 0, 2 and 5, each email once', async () => {
      const f = await flow();
      const sub = await reader();
      await prisma.automationSignal.create({
        data: {
          publicationId: pub.id,
          ...f,
          generation: 1,
          sourceKind: 'SIGNUP',
          eventKey: `signup:${sub.id}`,
          subscriberId: sub.id,
          consentEpoch: 0,
          occurredAt: T0,
          availableAt: T0,
        },
      });
      await new AutomationAdmissionService(prisma, config, () => T0).runPass(T0);
      const { id } = await prisma.automationEnrollment.findFirstOrThrow({ where: f });
      const sentOn: number[] = [];
      for (let hours = 0; hours <= 6 * 24; hours += 12) {
        const before = mails().length;
        await drain(later(hours * HOUR));
        await drain(later(hours * HOUR));
        for (let n = before; n < mails().length; n += 1) sentOn.push(hours / 24);
      }
      expect(sentOn).toEqual([0, 2, 5]);

      const revisions = await prisma.automationEmailRevision.findMany({ where: { automationId: f.automationId }, orderBy: { stepId: 'asc' } });
      expect(mails().map((m) => m.subject)).toEqual(revisions.map((r) => r.subject.replace('{{first_name}}', 'Ada')));
      const { newsletterDomain } = app.get(EmailConfig);
      for (const m of mails()) {
        expect(m.to[0].address).toBe(sub.email);
        expect(m.from).toMatchObject({ name: `${runId} alpha`, address: `${pub.slug}@${newsletterDomain}` });
        expect(m.message.replyTo).toMatchObject([{ address: at('owner') }]);
        expect(m.html).toContain('Hi Ada');
        expect(m.html).toContain('18 Test Lane');
        expect(m.html).not.toMatch(/\{\{|%7B%7B/i);
        expect(m.html).toMatch(/href="http[^"]+\/unsubscribe\?token=[^"]+"/);
        expect(m.headers['List-Unsubscribe']).toMatch(/^<http.+\/v1\/public\/unsubscribe\/one-click\?token=.+>$/);
        expect(m.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
      }
      expect(await run(id)).toMatchObject({ status: 'COMPLETED', reason: 'completed', endedAt: later(5 * DAY) });
      const deliveries = await prisma.automationDelivery.findMany({ where: { subscriberId: sub.id }, orderBy: { acceptedAt: 'asc' } });
      expect(deliveries.map((d) => [d.state, d.stepId, d.emailRevisionId, d.attempts, d.acceptedAt])).toEqual(
        [0, 2, 5].map((day, i) => ['ACCEPTED', `email_${i + 1}`, revisions[i].id, 1, later(day * DAY)]),
      );
      expect(new Set(deliveries.map((d) => d.messageId)).size).toBe(3);

      const url = new URL(/^<(.+)>$/.exec(mails()[0].headers['List-Unsubscribe'])![1]);
      await request(app.getHttpServer()).post(`${url.pathname}${url.search}`).type('form').send('List-Unsubscribe=One-Click').expect(200);
      expect((await prisma.subscriber.findUniqueOrThrow({ where: { id: sub.id } })).status).toBe('UNSUBSCRIBED');
    });

    it('saves the provider id, the time and the next position together, and the tracking of that moment', async () => {
      await prisma.emailSettings.update({ where: { publicationId: pub.id }, data: { trackOpens: false } });
      const id = await enter(await flow(), await reader());
      await drain(T0);
      await prisma.emailSettings.update({ where: { publicationId: pub.id }, data: { trackOpens: true } });
      expect(await run(id)).toMatchObject({
        status: 'RUNNING',
        currentStepId: 'wait_1',
        holdReason: null,
        steps: [{ stepId: 'email_1', state: 'COMPLETED', dueAt: T0, completedAt: T0 }, { stepId: 'wait_1', state: 'WAITING', dueAt: later(2 * DAY) }],
      });
      expect(await delivery(id)).toMatchObject({
        state: 'ACCEPTED',
        messageId: expect.any(String),
        claimedAt: T0,
        acceptedAt: T0,
        trackOpens: false,
        trackClicks: true,
      });
    });

    it('sends each email once with several workers', async () => {
      const f = await oneEmail();
      const readers = await Promise.all(Array.from({ length: 12 }, () => reader()));
      await Promise.all(readers.map((r) => enter(f, r)));
      while (await engine().runPass(T0));
      const workers = Array.from({ length: 4 }, () => sender());
      // A pass can find a row locked by another worker's claim, so everyone looks until all is done.
      // An email that failed is due later, so it shows below instead of looping for ever.
      while (await prisma.automationDelivery.count({ where: { publicationId: pub.id, state: 'QUEUED', nextAttemptAt: { lte: T0 } } }))
        await Promise.all(workers.map((w) => w.work(T0)));
      expect(mails().map((m) => m.to[0].address).toSorted()).toEqual(readers.map((r) => r.email).toSorted());
      expect(await prisma.automationDelivery.count({ where: { publicationId: pub.id, state: 'ACCEPTED', attempts: 1 } })).toBe(12);
    });

    it('takes turns between publications', async () => {
      const [mine, theirs] = [await oneEmail(), await oneEmail(other)];
      for (let i = 0; i < 4; i += 1) await enter(mine, await reader());
      await engine().runPass(T0);
      await enter(theirs, await reader({ publicationId: other.id, email: at('theirs') }), later(MINUTE));
      await engine().runPass(later(MINUTE));
      const worker = sender();
      await worker.work(later(MINUTE));
      await worker.work(later(MINUTE));
      expect(sentTo(at('theirs'))).toHaveLength(1);
      expect(mails()).toHaveLength(2);
    });

    it('shares the pace with newsletters, which keep going', async () => {
      const block = { type: 'BodyText', props: { id: 'p', name: 'Text', style: {}, html: '<p>Hello</p>' } };
      const { body: post } = await call('post', '/posts', { title: 'Issue', body: { root: { props: {} }, content: [block] } }).expect(201);
      const readers = await Promise.all(Array.from({ length: 6 }, () => reader()));
      const { body: send } = await call('post', `/posts/${post.id}/send`, { version: post.version, audience: 'EVERYONE' }).expect(200);
      await prisma.emailSend.update({ where: { id: send.id }, data: { scheduledAt: new Date(Date.now() - 1000) } });
      const f = await oneEmail();
      for (const r of readers) await enter(f, r);
      while (await engine().runPass(T0));

      const started = Date.now();
      const automation = (async () => {
        const worker = sender();
        while (await worker.work(T0));
      })();
      while (await app.get(NewslettersService).work());
      await automation;
      const kinds = mails().map((m) => (m.subject === 'Newsletter' ? 'N' : 'A')).join('');
      expect(kinds.replaceAll('A', '')).toHaveLength(6);
      expect(kinds.replaceAll('N', '')).toHaveLength(6);
      expect(kinds).not.toMatch(/N{4}|A{4}/); // side by side, not one after the other
      expect(Date.now() - started).toBeGreaterThanOrEqual(10 * 100); // ten a second for both together
    });
  });

  describe('one email at most', () => {
    it('a worker that lost its claim sends nothing', async () => {
      const { sub, id } = await queued();
      const [slow, fast] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
      const waits = [slow.promise, fast.promise];
      duringRender = () => waits.shift()!;
      const first = sender().work(T0);
      await pause();
      const second = sender().work(later(3 * MINUTE)); // the first one's lease is over
      await pause();
      slow.resolve();
      await first;
      expect(sentTo(sub.email)).toHaveLength(0);
      fast.resolve();
      await second;
      expect(sentTo(sub.email)).toHaveLength(1);
      expect(await delivery(id)).toMatchObject({ state: 'ACCEPTED', attempts: 2 });
      expect((await run(id)).status).toBe('COMPLETED');
    });

    it('a crash before the handover is tried again', async () => {
      const { sub, id } = await queued();
      expect(await inside(sender()).claim(T0)).toBeDefined();
      expect(await sender().work(later(MINUTE))).toBe(false);
      await drain(later(3 * MINUTE));
      expect(sentTo(sub.email)).toHaveLength(1);
      expect(await delivery(id)).toMatchObject({ state: 'ACCEPTED', attempts: 2 });
    });

    it('gives up when the server keeps stopping', async () => {
      const { sub, id } = await queued();
      for (let i = 0; i < 5; i += 1) await inside(sender()).claim(later(i * HOUR));
      await drain(later(6 * HOUR));
      expect(sentTo(sub.email)).toHaveLength(0);
      expect(await run(id)).toMatchObject({ status: 'FAILED', reason: 'execution_error' });
    });

    const unknown = { status: 'FAILED', reason: 'send_unknown', currentStepId: null, nextRunAt: null };

    it('a crash after the handover is unknown, and never sent again', async () => {
      const { id } = await queued();
      const dying = sender();
      vi.spyOn(inside(dying), 'handOver').mockResolvedValue();
      await dying.work(T0);
      expect(await delivery(id)).toMatchObject({ state: 'SENDING', claimedAt: T0 });
      await drain(later(MINUTE));
      expect((await delivery(id)).state).toBe('SENDING'); // it may still be busy
      await drain(later(3 * MINUTE));
      await drain(later(30 * DAY));
      expect(mails()).toHaveLength(0);
      expect(await delivery(id)).toMatchObject({ state: 'UNKNOWN', error: 'The server stopped while sending.' });
      expect(await run(id)).toMatchObject({ ...unknown, steps: [{ state: 'FAILED', failureCode: 'send_unknown' }] });
    });

    it('a crash after the provider took it, before that was saved, never sends it twice', async () => {
      const { sub, id } = await queued();
      const dying = sender();
      vi.spyOn(inside(dying), 'settle').mockRejectedValue(new Error('connection lost'));
      await dying.work(T0);
      expect(sentTo(sub.email)).toHaveLength(1);
      await drain(later(3 * MINUTE));
      await drain(later(30 * DAY));
      expect(sentTo(sub.email)).toHaveLength(1);
      expect((await delivery(id)).state).toBe('UNKNOWN');
      expect(await run(id)).toMatchObject(unknown);
    });

    it('saves an accepted email after a short database problem', async () => {
      const { sub, id } = await queued();
      const worker = sender();
      vi.spyOn(inside(worker), 'settle').mockRejectedValueOnce(new Error('connection lost'));
      await worker.work(T0);
      expect(sentTo(sub.email)).toHaveLength(1);
      expect((await delivery(id)).state).toBe('ACCEPTED');
      expect((await run(id)).status).toBe('COMPLETED');
    });

    it('an unclear answer stops the run where everyone can see it', async () => {
      const id = await enter(await flow(), await reader());
      const { automationId } = await run(id);
      mailbox.failNext(new MailTimeoutError('request', 30_000));
      await drain(T0);
      await drain(later(30 * DAY));
      expect(mails()).toHaveLength(0);
      expect(await delivery(id)).toMatchObject({ state: 'UNKNOWN', error: 'MailTimeoutError: No clear answer from the provider.', messageId: null });
      expect(await run(id)).toMatchObject(unknown);
      const { body } = await call('get', `/automations/${automationId}`).expect(200);
      expect(body.metrics).toMatchObject({ inside: 0, failed: 1, failures: [{ reason: 'send_unknown', count: 1 }] });
    });

    it('records an email that is accepted after it was called unknown, without reviving the run', async () => {
      const { sub, id } = await queued();
      const answer = Promise.withResolvers<void>();
      const send = mailbox.send.bind(mailbox);
      const slow = vi.spyOn(mailbox, 'send').mockImplementationOnce(async (message) => {
        await answer.promise;
        return send(message);
      });
      const working = sender().work(T0);
      await vi.waitFor(async () => expect((await delivery(id)).state).toBe('SENDING'));
      await sender().work(later(3 * MINUTE));
      expect((await delivery(id)).state).toBe('UNKNOWN');
      answer.resolve();
      await working;
      slow.mockRestore();
      expect(sentTo(sub.email)).toHaveLength(1);
      expect(await delivery(id)).toMatchObject({ state: 'ACCEPTED', messageId: expect.any(String), error: null });
      expect(await run(id)).toMatchObject(unknown);
    });

    it.each<[string, () => unknown]>([
      ['a server error', () => new MailProviderError({ provider: 'ses', status: 503, providerCode: 'ServiceUnavailable' })],
      ['an abort', () => new DOMException('This operation was aborted', 'AbortError')],
      ['an error we don’t know', () => new Error('socket hang up')],
      ['a lost connection', () => new MailConnectionError('reset', { permanent: false, cause: { cause: { code: 'ECONNRESET', syscall: 'read' } } })],
      ['a route lost while connected', () => new MailConnectionError('gone', { permanent: false, cause: { cause: { code: 'EHOSTUNREACH', syscall: 'read' } } })],
    ])('never repeats an accepted email that was answered with %s', async (_, error) => {
      const { sub, id } = await queued();
      const send = mailbox.send.bind(mailbox);
      const spy = vi.spyOn(mailbox, 'send').mockImplementationOnce(async (message) => {
        await send(message);
        throw error();
      });
      await drain(T0);
      spy.mockRestore();
      await drain(later(DAY));
      expect(sentTo(sub.email)).toHaveLength(1);
      expect((await delivery(id)).state).toBe('UNKNOWN');
      expect(await run(id)).toMatchObject(unknown);
    });

    it.each<[string, () => unknown]>([
      ['refused connection', () => new MailConnectionError('refused', { permanent: false, cause: { cause: { code: 'ECONNREFUSED' } } })],
      ['unreachable host', () => new MailConnectionError('no route', { permanent: false, cause: { cause: { code: 'EHOSTUNREACH', syscall: 'connect' } } })],
      ['missing credentials', () => Object.assign(new Error('Could not load credentials'), { name: 'CredentialsProviderError' })],
      ['throttling', () => new MailProviderError({ provider: 'ses', status: 400, providerCode: 'LimitExceededException', permanent: false })],
    ])('sends later after a failure before anything was handed over: %s', async (_, error) => {
      const { sub, id } = await queued();
      mailbox.failNext(error());
      await drain(T0);
      expect((await delivery(id)).state).toBe('QUEUED');
      await drain(later(HOUR));
      expect(sentTo(sub.email)).toHaveLength(1);
    });

    /** Runs `then` right after the gate has turned the email SENDING. */
    const afterGate = (id: string, then: () => unknown) => {
      const real = prisma.$transaction.bind(prisma) as (...args: unknown[]) => Promise<unknown>;
      const spy = vi.spyOn(prisma, '$transaction').mockImplementation((async (...args: unknown[]) => {
        const result = await real(...args);
        if ((await delivery(id)).state === 'SENDING') {
          spy.mockRestore();
          await then();
        }
        return result;
      }) as unknown as typeof prisma.$transaction);
    };

    it('does nothing personal after the gate, and sends nothing once the handover is late', async () => {
      const { sub, id } = await queued();
      const states: string[] = [];
      const tokens = app.get(UnsubscribeTokens);
      const sign = tokens.sign.bind(tokens);
      const signing = vi.spyOn(tokens, 'sign').mockImplementation(async (who) => {
        states.push((await delivery(id)).state);
        return sign(who);
      });
      let now = T0;
      afterGate(id, () => (now = later(MINUTE)));
      await sender(config, () => now).work();
      expect(states).toEqual(['QUEUED']);
      expect(mails()).toHaveLength(0);
      expect(await delivery(id)).toMatchObject({ state: 'QUEUED', attempts: 0, claimedAt: null, leaseToken: null, emailRevisionId: null });
      expect(await run(id)).toMatchObject({ status: 'RUNNING', currentStepId: 'email_1' });
      await drain(now);
      signing.mockRestore();
      expect(sentTo(sub.email)).toHaveLength(1);
    });

    it.each([undefined, ''])('calls an email unknown when SES accepts it without an id (%o)', async (providerMessageId) => {
      const mode = vi.spyOn(app.get(EmailConfig), 'mode', 'get').mockReturnValue('ses');
      const { sub, id } = await queued();
      const answer = vi.spyOn(mailbox, 'send').mockResolvedValueOnce({ accepted: [sub.email], providerMessageId });
      await drain(T0);
      await drain(later(DAY));
      answer.mockRestore();
      mode.mockRestore();
      expect(mails()).toHaveLength(0); // asked once
      expect(await delivery(id)).toMatchObject({ state: 'UNKNOWN', messageId: null, attempts: 1 });
      expect(await run(id)).toMatchObject({ status: 'FAILED', reason: 'send_unknown' });
    });

    it('sends nothing when a worker wakes up after its email was called unknown and the reader left', async () => {
      const { sub, id } = await queued();
      let now = T0;
      afterGate(id, async () => {
        now = later(HOUR);
        await sender().work(now); // sweeps
        await prisma.subscriber.update({ where: { id: sub.id }, data: { status: 'UNSUBSCRIBED' } });
      });
      await sender(config, () => now).work();
      expect(mails()).toHaveLength(0);
      expect(await delivery(id)).toMatchObject({ state: 'FAILED', error: 'Stalled before the handover. Nothing was sent.' });
      expect((await run(id)).status).toBe('FAILED');
    });

    it('uses the reader’s address and name of the moment it leaves', async () => {
      const { sub } = await queued();
      const turn = vi.spyOn(mail, 'turn').mockImplementationOnce(async () => {
        await prisma.subscriber.update({ where: { id: sub.id }, data: { email: at('moved'), name: 'Grace Hopper' } });
      });
      await drain(T0);
      turn.mockRestore();
      expect(sentTo(sub.email)).toHaveLength(0);
      expect(sentTo(at('moved'))[0].html).toContain('Hi Grace');
    });

    it('keeps the reader’s address out of what is stored and logged', async () => {
      const logged: string[] = [];
      const spies = (['warn', 'error'] as const).map((level) =>
        vi.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(' '))),
      );
      const errors: ((address: string) => unknown)[] = [
        (a) => new MailProviderError({ provider: 'ses', status: 400, providerCode: 'MessageRejected', detail: `Email address is not verified: ${a}` }),
        (a) => new MailProviderError({ provider: 'ses', status: 429, providerCode: `Slow-${a}`, detail: a }),
        (a) => new MailProviderError({ provider: 'ses', status: 403, detail: a }),
        (a) => new MailConnectionError(`lost ${a}`, { permanent: false }),
        (a) => new MailMessageError('to', `"${a}" is wrong`),
        (a) => new Error(`about ${a}`),
      ];
      const stored: (string | null)[] = [];
      for (const [i, error] of errors.entries()) {
        const x = await queued();
        mailbox.failNext(error(x.sub.email));
        await drain(T0);
        stored.push((await delivery(x.id)).error);
        if (i === 0) expect(stored[0]).toBe('MessageRejected: The provider refused the email.');
        await clean();
      }
      const broken = await queued();
      const failing = vi.spyOn(mail, 'turn').mockRejectedValueOnce(new Error(`turn ${broken.sub.email}`));
      await drain(T0);
      failing.mockRestore();
      stored.push((await delivery(broken.id)).error);
      spies.forEach((spy) => spy.mockRestore());
      expect(stored.every(Boolean)).toBe(true);
      expect(logged.length).toBeGreaterThanOrEqual(errors.length);
      expect([...stored, ...logged].filter((line) => line!.includes('@'))).toEqual([]);
    });

    it('tries again when the provider certainly refused, a few times', async () => {
      const { sub, id } = await queued();
      refuse(429);
      await drain(T0);
      expect(await delivery(id)).toMatchObject({ state: 'QUEUED', attempts: 1, nextAttemptAt: later(15 * SECOND), claimedAt: null });
      await drain(later(14 * SECOND));
      expect(sentTo(sub.email)).toHaveLength(0);
      await drain(later(15 * SECOND));
      expect(sentTo(sub.email)).toHaveLength(1);
      expect(await delivery(id)).toMatchObject({ state: 'ACCEPTED', attempts: 2, error: null });

      const unlucky = await queued();
      for (let i = 0; i < 5; i += 1) {
        refuse(429);
        await drain(later(i * HOUR));
      }
      expect(sentTo(unlucky.sub.email)).toHaveLength(0);
      expect(await delivery(unlucky.id)).toMatchObject({ state: 'FAILED', attempts: 5 });
      expect(await run(unlucky.id)).toMatchObject({ status: 'FAILED', reason: 'send_failed' });

      const refused = await queued();
      refuse(400);
      await drain(T0);
      expect(await delivery(refused.id)).toMatchObject({ state: 'FAILED', attempts: 1 });
      expect(await run(refused.id)).toMatchObject({ status: 'FAILED', reason: 'send_rejected' });
    });
  });

  describe('changes while an email is being prepared', () => {
    it.each<[string, (x: { f: Flow; sub: { id: string; email: string } }) => Promise<unknown>, object]>([
      ['unsubscribed', ({ sub }) => prisma.subscriber.update({ where: { id: sub.id }, data: { status: 'UNSUBSCRIBED' } }), { status: 'EXITED', reason: 'unsubscribed' }],
      [
        'left and came back',
        async ({ sub }) => {
          await prisma.subscriber.update({ where: { id: sub.id }, data: { status: 'UNSUBSCRIBED' } });
          await prisma.subscriber.update({ where: { id: sub.id }, data: { status: 'ACTIVE' } });
        },
        { status: 'EXITED', reason: 'consent_changed' },
      ],
      [
        'bounced',
        async ({ sub }) => {
          const messageId = `msg-${randomUUID()}`;
          await prisma.welcomeEmail.create({ data: { subscriberId: sub.id, publicationId: pub.id, status: 'SENT', messageId } });
          await app.get(EmailEventsService).record({ mail: { messageId }, eventType: 'Bounce', bounce: { bounceType: 'Permanent' } });
        },
        { status: 'EXITED', reason: 'bounced' },
      ],
      [
        'put on the do-not-send list',
        ({ sub }) => prisma.$executeRaw`
          INSERT INTO do_not_send (publication_id, email_hash, reason)
          VALUES (${pub.id}::uuid, ${emailHashSql(Prisma.sql`${pub.id}::uuid`, Prisma.sql`${sub.email}`)}, 'SUPPRESSED')`,
        { status: 'EXITED', reason: 'do_not_send' },
      ],
      [
        'the generation is stopped',
        ({ f }) => prisma.automationActivationGeneration.update({ where: { id: f.generationId }, data: { closedAt: T0, canceled: true } }),
        { status: 'REMOVED', reason: 'generation_canceled' },
      ],
      ['the automation is deleted', ({ f }) => prisma.automation.update({ where: { id: f.automationId }, data: { deletedAt: T0 } }), { status: 'REMOVED', reason: 'automation_deleted' }],
    ])('sends nothing: %s', async (_, change, end) => {
      const x = await queued();
      duringRender = () => ((duringRender = null), change(x));
      await drain(T0);
      expect(sentTo(x.sub.email)).toHaveLength(0);
      expect(await run(x.id)).toMatchObject({ ...end, steps: [{ state: 'CANCELED' }] });
      expect(await delivery(x.id)).toMatchObject({ state: 'CANCELED', leaseToken: null });
    });

    it('sends nothing when the generation is stopped while the gate is open', async () => {
      const x = await queued();
      let working!: Promise<boolean>;
      const ready = Promise.withResolvers<void>();
      const go = Promise.withResolvers<void>();
      const turn = vi.spyOn(mail, 'turn').mockImplementationOnce(() => (ready.resolve(), go.promise));
      working = sender().work(T0);
      await ready.promise;
      await prisma.$transaction(async (tx) => {
        await lockAutomationRegistryExclusive(tx, pub.id);
        await tx.automationActivationGeneration.update({ where: { id: x.f.generationId }, data: { closedAt: T0, canceled: true } });
        go.resolve();
        await pause();
      });
      await working;
      turn.mockRestore();
      expect(mails()).toHaveLength(0);
      expect(await run(x.id)).toMatchObject({ status: 'REMOVED', reason: 'generation_canceled' });
    });

    it('keeps the tracking settings as they are until the email is sending', async () => {
      const x = await queued();
      const tracking = (trackOpens: boolean) => prisma.emailSettings.update({ where: { publicationId: pub.id }, data: { trackOpens } });
      const senderFor = mail.senderFor.bind(mail);
      let changed: Promise<string> | undefined;
      const spy = vi.spyOn(mail, 'turn').mockImplementationOnce(async () => {
        vi.spyOn(mail, 'senderFor').mockImplementationOnce(async (...args) => {
          changed = tracking(false).then(async () => (await delivery(x.id)).state);
          await pause();
          return senderFor(...args);
        });
      });
      try {
        await sender().work(T0);
        expect(await changed).not.toBe('QUEUED'); // it had to wait for the gate
        expect(await delivery(x.id)).toMatchObject({ state: 'ACCEPTED', trackOpens: true });
      } finally {
        spy.mockRestore();
        vi.spyOn(mail, 'senderFor').mockRestore();
        await tracking(true);
      }
    });

    it('sends nothing: the reader or the publication is deleted', async () => {
      const x = await queued();
      duringRender = () => ((duringRender = null), prisma.subscriber.delete({ where: { id: x.sub.id } }));
      await drain(T0);
      expect(mails()).toHaveLength(0);
      expect(await prisma.automationDelivery.count({ where: { publicationId: pub.id } })).toBe(0);

      const doomed = await mkPub(`doomed-${++people}`);
      const id = await enter(await oneEmail(doomed), await reader({ publicationId: doomed.id }));
      await engine().runPass(T0);
      duringRender = () => ((duringRender = null), call('delete', '', undefined, doomed).expect(204).then());
      await drain(T0);
      expect(mails()).toHaveLength(0);
      expect(await run(id)).toMatchObject({ status: 'EXITED', reason: 'publication_deleted' });
      expect((await delivery(id)).state).toBe('CANCELED');
    });

    it('sends what is right when it leaves: content, sender and address', async () => {
      const x = await queued();
      const version = await prisma.automationVersion.findUniqueOrThrow({ where: { id: x.f.versionId } });
      const old = await prisma.automationEmailRevision.findFirstOrThrow({ where: { automationId: x.f.automationId, stepId: 'email_1' } });
      const design = structuredClone(old.design) as { email: { root: { props: { subject: string } } } };
      design.email.root.props.subject = 'A better subject';
      const next = await prisma.automationEmailRevision.create({
        data: {
          publicationId: pub.id,
          automationId: x.f.automationId,
          stepId: 'email_1',
          revision: old.revision + 1,
          subject: 'A better subject',
          preheader: old.preheader,
          design: design as unknown as Prisma.InputJsonObject,
        },
      });
      const changes = [
        async () => {
          // Published versions never change, so the run is moved to another one.
          const steps = (version.graph as unknown as WorkflowGraph).steps.map((s) => ({ ...s, emailRevisionId: next.id }));
          const graph = { ...(version.graph as object), steps } as unknown as Prisma.InputJsonObject;
          const { id: versionId } = await prisma.automationVersion.create({
            data: { publicationId: pub.id, automationId: x.f.automationId, number: 2, schemaVersion: 1, sourceRevision: 2, graph, triggerType: 'SIGNUP' },
          });
          await prisma.automationEnrollment.update({ where: { id: x.id }, data: { versionId } });
        },
        () => prisma.emailSettings.update({ where: { publicationId: pub.id }, data: { fromName: 'New name' } }),
        () => prisma.emailSettings.update({ where: { publicationId: pub.id }, data: { mailingAddress: '1 Other Road' } }),
      ];
      const { fromName, mailingAddress } = await prisma.emailSettings.findUniqueOrThrow({ where: { publicationId: pub.id } });
      const turn = vi.spyOn(mail, 'turn').mockImplementation(async () => {
        await changes.shift()?.();
      });
      try {
        await drain(T0);
      } finally {
        turn.mockRestore();
        await prisma.emailSettings.update({ where: { publicationId: pub.id }, data: { fromName, mailingAddress } });
      }
      expect(changes).toHaveLength(0);
      const [only, ...more] = sentTo(x.sub.email);
      expect(more).toHaveLength(0);
      expect(only.subject).toBe('A better subject');
      expect(only.from.name).toBe('New name');
      expect(only.html).toContain('1 Other Road');
      expect(await delivery(x.id)).toMatchObject({ state: 'ACCEPTED', emailRevisionId: next.id, attempts: 1 });
      expect((await run(x.id)).steps[0].resolvedEmailRevisionId).toBe(next.id);
    });

    it('renders with the website’s address, and again when it gets its own domain', async () => {
      const x = await queued();
      const siteUrls: string[] = [];
      duringRender = async (input) => siteUrls.push(input.siteUrl);
      const hostname = `www.${runId}.test`;
      const turn = vi.spyOn(mail, 'turn').mockImplementationOnce(async () => {
        await prisma.domain.create({ data: { publicationId: pub.id, hostname, purpose: 'WEBSITE', status: 'VERIFIED', verifiedAt: new Date() } });
      });
      try {
        await drain(T0);
      } finally {
        turn.mockRestore();
        await prisma.domain.deleteMany({ where: { hostname } });
      }
      expect(siteUrls).toEqual([`https://${pub.slug}.${config.get('SITE_DOMAIN')}`, `https://${hostname}`]);
      expect(sentTo(x.sub.email)).toHaveLength(1);
    });

    it('cancels an email that was refused for now while its reader left', async () => {
      const x = await queued();
      const failing = vi.spyOn(mailbox, 'send').mockImplementationOnce(async () => {
        await prisma.subscriber.update({ where: { id: x.sub.id }, data: { status: 'UNSUBSCRIBED' } });
        await engine().runPass(T0); // ends the run
        throw new MailProviderError({ provider: 'ses', status: 429 });
      });
      await drain(T0);
      failing.mockRestore();
      const ended = await run(x.id);
      expect(ended).toMatchObject({ status: 'EXITED', reason: 'unsubscribed' });
      await drain(later(HOUR));
      expect(mails()).toHaveLength(0);
      expect(await run(x.id)).toEqual(ended);
      expect((await delivery(x.id)).state).toBe('CANCELED');
    });
  });

  describe('content', () => {
    it('gives the unsubscribe token to no other site', async () => {
      const leaks = [
        'https://other.test/?ref={{unsubscribe_url}}',
        'https://other.test/?ref=%7B%7Bunsubscribe_url%7D%7D',
        'https://other.test/?ref={{unsub{{x}}scribe_url}}',
        'https://other.test/?ref={{unsub{{unsubscribe_url}}scribe_url}}',
        'https://other.test/?name={{first_name}}',
      ];
      const { sub } = await queued(
        (design) => design.body.content.push(text(`<p>${leaks.map((url) => `<a href="${url}">x</a>`).join(' ')} {{unsubscribe_url}}</p>`)),
        { name: '{{unsubscribe_url}}' },
      );
      await drain(T0);
      const [{ html, message }] = sentTo(sub.email);
      const links = [...html!.matchAll(/href="([^"]*)"/g)].map(([, href]) => href);
      expect(links.filter((href) => href.startsWith('https://other.test/'))).toHaveLength(leaks.length);
      expect(links.filter((href) => href.includes('token='))).toHaveLength(1);
      expect(html!.split('token=')).toHaveLength(2);
      expect(message.text!.split('token=')).toHaveLength(2);
    });

    it('fills in a placeholder that is split by markup, also in the text part', async () => {
      const { sub } = await queued((design) => design.body.content.push(text('<p>Split {{first_<b>name</b>}} and {<i>{first_name}</i>} and {{comp<b>any</b>}}.</p>')));
      await drain(T0);
      const [{ html, message }] = sentTo(sub.email);
      expect(message.text).toContain('Split Ada and Ada and .');
      expect(`${html} ${message.text}`).not.toContain('{{');
    });

    it('holds an email whose mailing address is only there for readers without a name', async () => {
      const x = await queued((design) => {
        design.email.root.props.layoutVersion = 2;
        design.email.content = [
          design.email.content.find((b) => b.type === 'EmailArticleBody')!,
          { type: 'EmailUnsubscribe', props: { id: 'stop', style: {} } } as NewsletterDesign['email']['content'][number],
        ];
        design.body.content.push(text('<p>{{first_name|18 Test Lane, Melbourne, VIC, 3175, Australia}}</p>'));
      });
      const { mailingAddress } = await prisma.emailSettings.findUniqueOrThrow({ where: { publicationId: pub.id } });
      const address = (value: string | null) => prisma.emailSettings.update({ where: { publicationId: pub.id }, data: { mailingAddress: value } });
      try {
        await address('18 Test Lane, Melbourne, VIC, 3175, Australia');
        await drain(T0);
        expect(mails()).toHaveLength(0);
        expect(await run(x.id)).toMatchObject({ status: 'RUNNING', holdReason: 'address_not_in_email' });
      } finally {
        await address(mailingAddress);
      }
    });

    it('holds an email whose hand-typed mailing address is out of date', async () => {
      const { mailingAddress } = await prisma.emailSettings.findUniqueOrThrow({ where: { publicationId: pub.id } });
      const address = (value: string | null) => prisma.emailSettings.update({ where: { publicationId: pub.id }, data: { mailingAddress: value } });
      const x = await queued((design) => {
        design.email.root.props.layoutVersion = 2;
        design.email.content = [
          design.email.content.find((b) => b.type === 'EmailArticleBody')!,
          { type: 'EmailUnsubscribe', props: { id: 'stop', style: {} } } as NewsletterDesign['email']['content'][number],
        ];
        design.body.content.push(text('<p>7 Typed Street</p>'));
      });
      try {
        await address('8 New Street');
        await drain(T0);
        expect(mails()).toHaveLength(0);
        expect(await run(x.id)).toMatchObject({ status: 'RUNNING', holdReason: 'address_not_in_email', heldAt: T0 });
        const good = await queued();
        await drain(T0);
        expect((await run(good.id)).status).toBe('COMPLETED');
        await address('7 Typed Street');
        await drain(later(10 * MINUTE));
        expect(sentTo(x.sub.email)).toHaveLength(1);
      } finally {
        await address(mailingAddress);
      }
    });
  });

  describe('waits', () => {
    it('count from when the email was accepted, however late the worker is', async () => {
      const id = await enter(await flow(), await reader());
      await engine().runPass(T0);
      await sender().work(later(MINUTE));
      await engine().runPass(later(5 * HOUR));
      expect(await run(id)).toMatchObject({
        currentStepId: 'wait_1',
        nextRunAt: later(2 * DAY + MINUTE),
        steps: [{ completedAt: later(MINUTE) }, { stepId: 'wait_1', startedAt: later(MINUTE), dueAt: later(2 * DAY + MINUTE) }],
      });
    });

    it('count from when the provider answered, not from when that could be saved', async () => {
      const id = await enter(await flow(), await reader());
      await engine().runPass(T0);
      let now = T0;
      const worker = sender(config, () => now);
      const settle = inside(worker).settle.bind(worker);
      vi.spyOn(inside(worker), 'settle').mockImplementationOnce(() => ((now = later(MINUTE)), Promise.reject(new Error('connection lost')))).mockImplementation(settle);
      await worker.work();
      expect((await delivery(id)).acceptedAt).toEqual(T0);
    });
  });

  describe('holds', () => {
    it('holds only the content that can’t be rendered', async () => {
      const bad = await oneEmail(pub, (design) => (design.email.root.props.subject = 'Broken'));
      const held = [await enter(bad, await reader()), await enter(bad, await reader())];
      await engine().runPass(T0);
      const fine = await queued();
      let tries = 0;
      duringRender = (input) => (input.welcome.subject === 'Broken' ? ((tries += 1), Promise.reject(new Error('Renderer answered 500'))) : Promise.resolve());
      await drain(T0);
      expect(tries).toBe(1);
      expect((await run(fine.id)).status).toBe('COMPLETED');
      for (const id of held) expect(await run(id)).toMatchObject({ status: 'RUNNING', holdReason: 'render_unavailable' });
      await drain(later(73 * HOUR));
      expect(await run(held[0])).toMatchObject({ status: 'FAILED', reason: 'hold_expired' });
    });

    it('lets a worker that lost its claim hold nothing', async () => {
      const [x, y] = [await queued(), await queued()];
      const stale = (await inside(sender()).claim(T0))!;
      const taken = (await inside(sender()).claim(later(3 * MINUTE)))!;
      expect(taken.id).toBe(stale.id);
      const before = [await run(x.id), await run(y.id), await delivery(x.id), await delivery(y.id)];
      await inside(sender()).hold(stale, 'emails_paused', later(3 * MINUTE));
      expect([await run(x.id), await run(y.id), await delivery(x.id), await delivery(y.id)]).toEqual(before);
    });

    it('holds all emails of a publication while its plan is paused, and sends them once after', async () => {
      const f = await flow();
      const ids = [await enter(f, await reader()), await enter(f, await reader()), await enter(f, await reader())];
      paused('Emails are paused');
      await drain(T0);
      for (const id of ids) expect(await run(id)).toMatchObject({ status: 'RUNNING', holdReason: 'emails_paused', heldAt: T0 });
      const { body } = await call('get', `/automations/${f.automationId}`).expect(200);
      expect(body).toMatchObject({ attentionReason: 'emails_paused', metrics: { inside: 3, held: 3 } });
      await drain(later(4 * MINUTE)); // not looked at yet
      await drain(later(DAY));
      expect(mails()).toHaveLength(0);
      expect(await delivery(ids[0])).toMatchObject({ state: 'QUEUED', attempts: 0 });

      paused(null);
      await drain(later(DAY + 10 * MINUTE));
      await drain(later(DAY + 10 * MINUTE));
      expect(mails()).toHaveLength(3);
      // The wait starts when the email really left.
      for (const id of ids)
        expect(await run(id)).toMatchObject({ currentStepId: 'wait_1', holdReason: null, heldAt: null, nextRunAt: later(3 * DAY + 10 * MINUTE) });
    });

    it('sees a pause that starts while the email is being prepared', async () => {
      const x = await queued();
      duringRender = () => ((duringRender = null), Promise.resolve(paused('Emails are paused')));
      await drain(T0);
      expect(mails()).toHaveLength(0);
      expect(await run(x.id)).toMatchObject({ holdReason: 'emails_paused' });
    });

    it('fails an email that was held for 72 hours since it was first due, and only that one', async () => {
      const f = await oneEmail();
      const old = await enter(f, await reader());
      const young = await enter(f, await reader(), later(DAY));
      paused('Emails are paused');
      await drain(T0);
      for (let hours = 1; hours < 72; hours += 1) await drain(later(hours * HOUR));
      expect(await run(old)).toMatchObject({ status: 'RUNNING', holdReason: 'emails_paused', heldAt: T0 });
      await drain(later(72 * HOUR + 10 * SECOND));
      expect(await run(old)).toMatchObject({ status: 'FAILED', reason: 'hold_expired', steps: [{ state: 'FAILED', failureCode: 'hold_expired' }] });
      expect(await delivery(old)).toMatchObject({ state: 'FAILED', error: 'Held for 72 hours: emails_paused' });
      expect(await run(young)).toMatchObject({ status: 'RUNNING', heldAt: later(DAY) });
      paused(null);
      await drain(later(73 * HOUR));
      expect(mails()).toHaveLength(1);
      expect((await run(young)).status).toBe('COMPLETED');
    });

    it('parks what is queued when dispatch is turned off, and that time never makes an email expire', async () => {
      const x = await queued();
      const y = await queued();
      paused('Emails are paused');
      await drain(T0);
      paused(null);
      const worker = sender();
      duringRender = () => ((duringRender = null), Promise.resolve((dispatch = false)));
      await drain(later(DAY), worker);
      expect(mails()).toHaveLength(0);
      for (const { id } of [x, y]) expect(await run(id)).toMatchObject({ status: 'RUNNING', holdReason: 'dispatch_disabled', heldAt: later(DAY) });
      await drain(later(20 * DAY), worker);
      expect(mails()).toHaveLength(0);

      dispatch = true;
      paused('Emails are paused');
      await drain(later(30 * DAY), worker);
      expect(await run(x.id)).toMatchObject({ holdReason: 'emails_paused', heldAt: later(30 * DAY) });
      paused(null);
      await drain(later(31 * DAY), worker);
      expect(mails()).toHaveLength(2);
      expect((await run(y.id)).status).toBe('COMPLETED');
    });

    it('waits for a missing address, the renderer and the provider account, without using up attempts', async () => {
      const x = await queued();
      const { mailingAddress } = await prisma.emailSettings.findUniqueOrThrow({ where: { publicationId: pub.id } });
      const address = (value: string | null) => prisma.emailSettings.update({ where: { publicationId: pub.id }, data: { mailingAddress: value } });
      await address('');
      await drain(T0);
      expect(await run(x.id)).toMatchObject({ holdReason: 'mailing_address_required' });
      await address(mailingAddress);
      const none = vi.spyOn(app.get(SenderDomainsService), 'senderFor').mockResolvedValue({ name: '', address: '', replyTo: null, own: false });
      await drain(later(10 * MINUTE));
      none.mockRestore();
      expect(await run(x.id)).toMatchObject({ holdReason: 'sender_required' });
      duringRender = () => Promise.reject(new Error('Renderer answered 503'));
      await drain(later(20 * MINUTE));
      expect(await run(x.id)).toMatchObject({ holdReason: 'render_unavailable' });
      duringRender = null;
      refuse(403);
      await drain(later(30 * MINUTE));
      expect(await run(x.id)).toMatchObject({ holdReason: 'provider_unavailable', heldAt: T0 });
      expect(await delivery(x.id)).toMatchObject({ state: 'QUEUED', attempts: 0 });
      await drain(later(40 * MINUTE));
      expect(sentTo(x.sub.email)).toHaveLength(1);
      expect((await delivery(x.id)).attempts).toBe(1);
    });

    it('fails an email that can’t be rendered, and goes on with the rest', async () => {
      const bad = await queued();
      const good = await queued();
      duringRender = () => ((duringRender = null), Promise.reject(new RenderError('A broken block')));
      await drain(T0);
      expect(await run(bad.id)).toMatchObject({ status: 'FAILED', reason: 'cannot_render' });
      expect((await run(good.id)).status).toBe('COMPLETED');
    });

    it('leaves other publications alone', async () => {
      const mine = await queued();
      const theirs = await enter(await oneEmail(other), await reader({ publicationId: other.id }));
      await engine().runPass(T0);
      const plans = app.get(PublinnPlansService);
      vi.spyOn(plans, 'emailsPaused').mockImplementation((id) => Promise.resolve(id === pub.id ? 'Paused' : null));
      await drain(T0);
      expect((await run(mine.id)).holdReason).toBe('emails_paused');
      expect((await run(theirs)).status).toBe('COMPLETED');
    });

    it('doesn’t count the time dispatch was off for a run that was parked by another process', async () => {
      const worker = sender();
      await worker.work(later(30 * DAY));
      dispatch = false;
      const { id } = await queued();
      expect(await run(id)).toMatchObject({ holdReason: 'dispatch_disabled', heldAt: T0 });
      dispatch = true;
      paused('Emails are paused');
      await worker.work(later(30 * DAY));
      expect(await run(id)).toMatchObject({ status: 'RUNNING', holdReason: 'emails_paused', heldAt: later(30 * DAY) });
    });

    it('holds without a deadlock while a reader is removed in bulk', async () => {
      const [kept, gone] = [await queued(), await queued()];
      const worker = inside(sender());
      const job = (await worker.claim(T0))!;
      expect((await delivery(kept.id)).id).toBe(job.id);
      let holding!: Promise<PromiseSettledResult<void>[]>;
      // The order of a bulk delete: publication, readers, emails, steps, runs.
      await prisma.$transaction(async (tx) => {
        await lockPublication(tx, pub.id);
        await tx.$queryRaw`SELECT id FROM subscribers WHERE id = ${gone.sub.id}::uuid FOR UPDATE`;
        await tx.automationDelivery.deleteMany({ where: { subscriberId: gone.sub.id } });
        holding = Promise.allSettled([worker.hold(job, 'emails_paused', T0)]);
        await pause();
        await tx.automationStepExecution.deleteMany({ where: { enrollmentId: gone.id } });
        await tx.automationEnrollment.deleteMany({ where: { id: gone.id } });
      });
      expect(await holding).toEqual([{ status: 'fulfilled', value: undefined }]);
      expect(await run(kept.id)).toMatchObject({ holdReason: 'emails_paused' });
    });
  });

  it('refuses a delivery whose reader, step or run belong to someone else', async () => {
    const [x, y] = [await queued(), await queued()];
    const { id, executionId } = await delivery(x.id);
    await prisma.automationDelivery.delete({ where: { executionId: (await delivery(y.id)).executionId } });
    const theirs = await reader({ publicationId: other.id });
    const change = (data: Prisma.AutomationDeliveryUncheckedUpdateInput) => prisma.automationDelivery.update({ where: { id }, data });
    await expect(change({ subscriberId: y.sub.id })).rejects.toThrow(/[Ff]oreign key/);
    await expect(change({ executionId: (await run(y.id)).steps[0].id })).rejects.toThrow(/[Ff]oreign key/);
    await expect(change({ stepId: 'email_2' })).rejects.toThrow(/[Ff]oreign key/);
    await expect(change({ publicationId: other.id, subscriberId: theirs.id })).rejects.toThrow(/[Ff]oreign key/);
    expect((await delivery(x.id)).executionId).toBe(executionId);
  });

  describe('stopping and deleting', () => {
    it('finishes the email being sent when the server stops, and gives back the one being prepared', async () => {
      const x = await queued();
      const y = await queued();
      const answer = Promise.withResolvers<void>();
      const send = mailbox.send.bind(mailbox);
      const slow = vi.spyOn(mailbox, 'send').mockImplementationOnce(async (message) => {
        await answer.promise;
        return send(message);
      });
      const worker = sender(live);
      const ticking = worker.tick();
      await vi.waitFor(async () => expect((await delivery(x.id)).state).toBe('SENDING'));
      let stopped = false;
      const stopping = worker.onModuleDestroy().then(() => void (stopped = true));
      await pause();
      expect(stopped).toBe(false);
      answer.resolve();
      await Promise.all([ticking, stopping]);
      slow.mockRestore();
      expect((await delivery(x.id)).state).toBe('ACCEPTED');
      expect(await delivery(y.id)).toMatchObject({ state: 'QUEUED', attempts: 0, leaseToken: null });

      const preparing = Promise.withResolvers<void>();
      const reached = Promise.withResolvers<void>();
      duringRender = () => (reached.resolve(), preparing.promise);
      const next = sender(live);
      const tick = next.tick();
      await reached.promise;
      const stop = next.onModuleDestroy();
      preparing.resolve();
      await Promise.all([tick, stop]);
      expect(mails()).toHaveLength(1);
      expect(await delivery(y.id)).toMatchObject({ state: 'QUEUED', attempts: 0, leaseToken: null, leasedUntil: null });
    });

    it('leaves no email behind after deleting one reader, a segment of readers, or a publication', async () => {
      const [single, bulk] = [await queued(), await queued()];
      const left = (automationId: string) => prisma.automationDelivery.count({ where: { automationId } });
      expect([await left(single.f.automationId), await left(bulk.f.automationId)]).toEqual([1, 1]);
      await prisma.subscriber.delete({ where: { id: single.sub.id } });
      const { id: segmentId } = await prisma.segment.create({ data: { publicationId: pub.id, name: `delete ${++people}`, type: 'MANUAL' } });
      await prisma.segmentMember.create({ data: { publicationId: pub.id, segmentId, subscriberId: bulk.sub.id } });
      await call('post', `/segments/${segmentId}/bulk`, { action: 'delete', confirmed: true }).expect(200);
      expect([await left(single.f.automationId), await left(bulk.f.automationId)]).toEqual([0, 0]);

      const doomed = await mkPub(`gone-${++people}`);
      const f = await oneEmail(doomed);
      const id = await enter(f, await reader({ publicationId: doomed.id }));
      await engine().runPass(T0);
      await call('delete', '', undefined, doomed).expect(204);
      expect((await delivery(id)).state).toBe('CANCELED');
      await prisma.publication.delete({ where: { id: doomed.id } });
      expect(await left(f.automationId)).toBe(0);
    });
  });
});
