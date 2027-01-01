import { INestApplication, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InMemoryMailTransport, MailProviderError, MailTransport } from '@nestjs/mail';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { AutomationAdmissionService } from '../src/automations/automation-admission.service.js';
import { AutomationDraftsService } from '../src/automations/automation-drafts.service.js';
import { AutomationExecutionService } from '../src/automations/automation-execution.service.js';
import { AutomationReadinessService } from '../src/automations/automation-readiness.service.js';
import { endPublicationRuns } from '../src/automations/automation-reconciliation.js';
import { AutomationSendingService } from '../src/automations/automation-sending.service.js';
import { recordSignupSignals } from '../src/automations/automation-signals.js';
import type { WorkflowGraph, WorkflowStep } from '../src/automations/workflow.schemas.js';
import type { Env } from '../src/config/env.js';
import { editorModule } from '../src/documents/editor-source.js';
import { EmailEventsService, type SesEvent } from '../src/email/email-events.service.js';
import { NewsletterRenderer, type WelcomeRenderInput } from '../src/email/newsletter-renderer.js';
import { PublicationMailService } from '../src/email/publication-mail.service.js';
import type { Prisma } from '../src/generated/prisma/client.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';

const runId = `evt${Date.now().toString(36)}`;
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const origin = process.env.WEB_ORIGIN ?? 'http://localhost:3000';
const T0 = new Date('2026-05-04T10:00:00Z');
const later = (ms: number, from = T0) => new Date(from.getTime() + ms);
const LINK = 'https://site.test/a?x=1&y=2';

const { renderWelcomeEmail } = await editorModule<{
  renderWelcomeEmail: (
    saved: WelcomeRenderInput['welcome'],
    publication: WelcomeRenderInput['publication'],
    baseUrl: string,
  ) => { html: string; subject: string; preheader: string };
}>('content/welcome-email.ts');
const renderer = {
  renderWelcome: (input: WelcomeRenderInput) => Promise.resolve(renderWelcomeEmail(input.welcome, input.publication, input.baseUrl)),
};

type Rule = Extract<WorkflowStep, { type: 'CHECK' }>['rule'];
type What = 'Send' | 'Delivery' | 'DeliveryDelay' | 'Open' | 'Click' | 'Bounce' | 'Complaint' | 'Reject';

describe('Automation events (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let config: ConfigService<Env, true>;
  let mailbox: InMemoryMailTransport;
  let mail: PublicationMailService;
  let events: EmailEventsService;
  let cookie = '';
  let pub: { id: string; slug: string };
  let people = 0;
  let dispatch = true;

  const at = (name: string) => `${name}@${runId}.test`;
  const engine = () => new AutomationExecutionService(prisma, config, () => T0);
  const sender = (clock = () => T0) => new AutomationSendingService(prisma, config, mail, app.get(AutomationReadinessService), clock);
  const drain = async (now: Date) => {
    for (let busy = true; busy; ) {
      while (await engine().runPass(now));
      busy = false;
      while (await sender().work(now)) busy = true;
    }
  };
  const call = (method: 'get' | 'post' | 'put' | 'patch', path: string, body?: object) =>
    request(app.getHttpServer())
      [method](`/v1/publications/${pub.id}${path}`)
      .set('Cookie', cookie)
      .set('Origin', origin)
      .set('Idempotency-Key', randomUUID())
      .send(body);
  const tracking = (input: { trackOpens?: boolean; trackClicks?: boolean }) => call('patch', '/email-settings', input).expect(200);
  const mails = () => mailbox.mails.filter((m) => m.to[0].address.endsWith(`@${runId}.test`));
  /** Long enough for a statement of another connection to get stuck on our locks. */
  const pause = () => new Promise((resolve) => setTimeout(resolve, 300));
  const reader = () => prisma.subscriber.create({ data: { publicationId: pub.id, email: at(`reader-${++people}`), source: 'WEBSITE' } });

  /** What SES reports about an email, with the tag it was sent with. */
  const report = (type: What, email: { messageId: string; tag?: string }, when: Date, { link = LINK, received = when, bounce = 'Permanent', bot = 'Unlikely' } = {}) => {
    const timestamp = when.toISOString();
    const event: SesEvent = {
      eventType: type,
      mail: { messageId: email.messageId, timestamp: T0.toISOString(), tags: email.tag ? { automation_delivery: [email.tag] } : {} },
      delivery: { timestamp },
      open: { timestamp, isBotEvent: bot },
      click: { timestamp, link, isBotEvent: bot },
      bounce: { timestamp, bounceType: bounce },
      complaint: { timestamp },
    };
    return events.record(event, received);
  };

  /** Email 1, a wait of a day, and a check that sends email 2 for yes and email 3 for no. */
  const checked = (rule: Partial<Rule> = {}, own?: (steps: WorkflowStep[]) => WorkflowStep[]) => (draft: WorkflowGraph) => {
    const [one, two, three] = draft.steps.filter((s) => s.type === 'EMAIL');
    const steps = [
      { ...one, next: 'wait' },
      { id: 'wait', type: 'WAIT', amount: 1, unit: 'DAY', next: 'check' },
      { id: 'check', type: 'CHECK', rule: { type: 'OPENED', emailStepId: one.id, ...rule }, yes: two.id, no: three.id },
      { ...two, next: null },
      { ...three, next: null },
    ] as WorkflowStep[];
    return { ...draft, first: one.id, steps: own ? own(steps) : steps };
  };
  /** A run published straight to the database, so that it can start at T0. */
  const entered = async (graph = checked()) => {
    const { body } = await call('post', '/automations', { name: 'Welcome', starterKey: 'welcome-new-readers' }).expect(201);
    const automationId = body.id as string;
    const common = { publicationId: pub.id, automationId, triggerType: 'SIGNUP' as const };
    const { id: versionId } = await prisma.automationVersion.create({
      data: { ...common, number: 1, schemaVersion: 1, sourceRevision: 1, graph: graph(body.graph as WorkflowGraph) as unknown as Prisma.InputJsonObject },
    });
    await prisma.automation.update({ where: { id: automationId }, data: { state: 'ON', liveVersionId: versionId } });
    const { id: generationId } = await prisma.automationActivationGeneration.create({ data: { ...common, generation: 1, versionId, openedAt: T0 } });
    const sub = await reader();
    const { id } = await prisma.automationEnrollment.create({
      data: {
        publicationId: pub.id, automationId, versionId, generationId, generation: 1, subscriberId: sub.id, consentEpoch: 0,
        eventKey: `event:${randomUUID()}`, entryKind: 'SIGNAL', occurredAt: T0, enteredAt: T0, currentStepId: 'email_1', nextRunAt: T0,
      },
    });
    return { id, sub, automationId };
  };
  const delivery = (enrollmentId: string, stepId = 'email_1') =>
    prisma.automationDelivery.findUniqueOrThrow({
      where: { enrollmentId_stepId: { enrollmentId, stepId } },
      include: { clicks: { orderBy: { url: 'asc' } }, observations: { orderBy: { occurredAt: 'asc' } }, unmatchedEvents: true },
    });
  /** A run whose first email was accepted at T0. */
  const sent = async (graph = checked()) => {
    const x = await entered(graph);
    await drain(T0);
    const { id: tag, messageId } = await delivery(x.id);
    return { ...x, email: { tag, messageId: messageId! } };
  };
  const run = (id: string) => prisma.automationEnrollment.findUniqueOrThrow({ where: { id }, include: { steps: { orderBy: { id: 'asc' } } } });
  const step = async (id: string, stepId = 'check') => (await run(id)).steps.find((s) => s.stepId === stepId);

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
    events = app.get(EmailEventsService);
    const real = config.get.bind(config) as (key: string, options?: object) => unknown;
    vi.spyOn(config, 'get').mockImplementation(((key: string, options?: object) =>
      key === 'AUTOMATIONS_DISPATCH_ENABLED' ? dispatch : key === 'AUTOMATIONS_ADMISSION_ENABLED' ? true : real(key, options)) as typeof config.get);
    const res = await request(app.getHttpServer())
      .post('/v1/auth/signup')
      .send({ email: at('owner'), password: 'a-long-enough-password', name: 'Owner' })
      .expect(201);
    cookie = (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('mb_access='))!.split(';')[0];
    const { body } = await request(app.getHttpServer())
      .post('/v1/publications')
      .set('Cookie', cookie)
      .set('Origin', origin)
      .send({ name: `${runId} Letters`, slug: runId })
      .expect(201);
    pub = { id: body.id, slug: body.slug };
    const address = { street: '18 Test Lane', city: 'Melbourne', region: 'VIC', postalCode: '3175', country: 'Australia' };
    await call('put', '/mailing-address', { address }).expect(200);
  });
  beforeEach(async () => {
    mailbox.clear();
    dispatch = true;
    await prisma.automation.deleteMany({ where: { publicationId: pub.id } });
    await prisma.subscriber.deleteMany({ where: { publicationId: pub.id } });
    await prisma.emailSettings.update({ where: { publicationId: pub.id }, data: { trackOpens: true, trackClicks: true } });
  });
  afterEach(() => {
    vi.spyOn(mailbox, 'send').mockRestore();
  });
  afterAll(async () => {
    if (!app) return;
    await prisma.publication.deleteMany({ where: { slug: { startsWith: runId } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${runId}.test` } } });
    await app.close();
  });

  describe('provider events', () => {
    it('sends every email with the tag that its events carry', async () => {
      const send = vi.spyOn(mailbox as MailTransport, 'send');
      const { email } = await sent();
      expect(send.mock.calls.map(([, options]) => options.idempotencyKey)).toEqual([`automation_delivery=${email.tag}`]);
    });

    it('keeps SES from tracking the unsubscribe link', async () => {
      await sent();
      expect(mails()[0].html).toMatch(/<a [^>]*ses:no-track href="[^"]+\/unsubscribe\?token=/);
    });

    it('keeps the first and last times, whatever the order and however often events come', async () => {
      const { id, email } = await sent();
      const other = 'https://site.test/b';
      const all: [What, number, string?][] = [
        ['Click', 5, LINK], ['Open', 9], ['Open', 3], ['Delivery', 2], ['Open', 6], ['Click', 4, LINK], ['Click', 8, other], ['Delivery', 1], ['Send', 0],
      ];
      for (const [type, minutes, link] of [...all, ...all.toReversed()]) await report(type, email, later(minutes * MINUTE), { link, received: later(HOUR) });
      expect(await delivery(id)).toMatchObject({
        state: 'ACCEPTED',
        deliveredAt: later(MINUTE),
        openedAt: later(3 * MINUTE),
        lastOpenedAt: later(9 * MINUTE),
        clickedAt: later(4 * MINUTE),
        bouncedAt: null,
        complainedAt: null,
        clicks: [{ url: LINK, clickedAt: later(4 * MINUTE) }, { url: other, clickedAt: later(8 * MINUTE) }],
        // Only opens: the run has no check for clicks.
        observations: [3, 6, 9].map((m) => ({ kind: 'OPENED', occurredAt: later(m * MINUTE), receivedAt: later(HOUR) })),
      });
      expect((await run(id)).status).toBe('RUNNING');
    });

    it('counts events that come at the same time once', async () => {
      const { id, email } = await sent();
      await Promise.all(Array.from({ length: 8 }, () => report('Open', email, later(MINUTE))));
      await Promise.all(Array.from({ length: 8 }, () => report('Click', email, later(MINUTE))));
      const { observations, clicks } = await delivery(id);
      expect([observations.length, clicks.length]).toEqual([1, 1]);
    });

    it('ignores links that don’t count, a transient bounce, and email that isn’t an automation’s', async () => {
      const { id, sub, email } = await sent();
      const before = await delivery(id);
      await report('Click', email, later(MINUTE), { link: 'https://site.test/unsubscribe?token=secret' });
      await report('Bounce', email, later(MINUTE), { bounce: 'Transient' });
      await report('Open', { messageId: 'someone-else' }, later(MINUTE));
      await report('Click', { messageId: 'someone-else', tag: randomUUID() }, later(MINUTE));
      await report('Click', { messageId: 'someone-else', tag: 'not-an-id' }, later(MINUTE));
      await report('Open', { messageId: 'another-id', tag: email.tag }, later(MINUTE));
      expect(await delivery(id)).toEqual(before);
      expect(await prisma.automationUnmatchedEvent.count({ where: { publicationId: pub.id } })).toBe(0);
      expect((await prisma.subscriber.findUniqueOrThrow({ where: { id: sub.id } })).status).toBe('ACTIVE');
    });

    it.each(['Bounce', 'Complaint'] as const)('stops nobody’s email for a %s that isn’t about the email of its tag', async (type) => {
      const known = await sent();
      await report(type, { messageId: 'another-id', tag: known.email.tag }, later(MINUTE));

      const unknown = await entered();
      vi.spyOn(mailbox, 'send').mockRejectedValueOnce(new DOMException('Too slow', 'TimeoutError'));
      await drain(T0);
      const { id: tag } = await delivery(unknown.id);
      const headers = [{ name: 'X-SES-MESSAGE-TAGS', value: `another_name=${tag}` }];
      const mail = { messageId: 'another-id', tags: { another_name: [tag] }, headers };
      await events.record({ eventType: type, bounce: { bounceType: 'Permanent' }, mail }, T0);
      expect(await delivery(unknown.id)).toMatchObject({ state: 'UNKNOWN' });

      // Its message id is saved while the event waits for the reader.
      let reported: Promise<unknown> = Promise.resolve();
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM subscribers WHERE id = ${unknown.sub.id}::uuid FOR UPDATE`;
        reported = report(type, { messageId: 'another-id', tag }, later(MINUTE));
        await pause();
        await tx.automationDelivery.update({ where: { id: tag }, data: { state: 'ACCEPTED', messageId: `own-${tag}`, acceptedAt: T0 } });
      });
      await reported;
      for (const { sub } of [known, unknown])
        expect((await prisma.subscriber.findUniqueOrThrow({ where: { id: sub.id } })).status).toBe('ACTIVE');
      expect(await run(known.id)).toMatchObject({ status: 'RUNNING' });
      expect(await delivery(unknown.id)).toMatchObject({ bouncedAt: null, complainedAt: null });
    });

    it('doesn’t count opens and clicks by bots, which still prove the acceptance', async () => {
      const { id, email } = await sent();
      for (const type of ['Open', 'Click'] as const) await report(type, email, later(MINUTE), { bot: 'Likely' });
      expect(await delivery(id)).toMatchObject({ openedAt: null, clickedAt: null, clicks: [], observations: [] });
      const unknown = await entered();
      vi.spyOn(mailbox, 'send').mockRejectedValueOnce(new DOMException('Too slow', 'TimeoutError'));
      await drain(T0);
      await report('Open', { messageId: 'ses-id', tag: (await delivery(unknown.id)).id }, later(MINUTE), { bot: 'Likely' });
      expect(await delivery(unknown.id)).toMatchObject({ state: 'ACCEPTED', messageId: 'ses-id', openedAt: null });
      await drain(later(DAY));
      expect(await step(id)).toMatchObject({ decision: 'no' });
    });

    it('keeps no open for a run that ends at the same time', async () => {
      const { id, email } = await sent();
      let reported: Promise<unknown> = Promise.resolve();
      await prisma.$transaction(async (tx) => {
        await endPublicationRuns(tx, pub.id, later(MINUTE));
        reported = report('Open', email, later(MINUTE));
        await Promise.race([reported, pause()]);
      });
      await reported;
      expect((await run(id)).status).toBe('EXITED');
      expect(await delivery(id)).toMatchObject({ openedAt: later(MINUTE), observations: [] });
    });

    it('deletes opens, clicks and early events with their reader, alone or in bulk', async () => {
      const [single, bulk] = [await sent(), await sent()];
      const rows = async () =>
        Promise.all([
          prisma.automationClick.count({ where: { publicationId: pub.id } }),
          prisma.automationObservation.count({ where: { publicationId: pub.id } }),
          prisma.automationUnmatchedEvent.count({ where: { publicationId: pub.id } }),
        ]);
      for (const { email } of [single, bulk]) {
        await report('Open', email, later(MINUTE));
        await report('Click', email, later(MINUTE));
        await prisma.automationUnmatchedEvent.create({
          data: { publicationId: pub.id, deliveryId: email.tag, messageId: 'early', sentAt: T0, occurredAt: T0, receivedAt: T0 },
        });
      }
      expect(await rows()).toEqual([2, 2, 2]);
      await prisma.subscriber.delete({ where: { id: single.sub.id } });
      expect(await rows()).toEqual([1, 1, 1]);
      const { id: segmentId } = await prisma.segment.create({ data: { publicationId: pub.id, name: 'Delete', type: 'MANUAL' } });
      await prisma.segmentMember.create({ data: { publicationId: pub.id, segmentId, subscriberId: bulk.sub.id } });
      await call('post', `/segments/${segmentId}/bulk`, { action: 'delete', confirmed: true }).expect(200);
      expect(await rows()).toEqual([0, 0, 0]);
    });

    it.each([
      ['Bounce', 'BOUNCED', 'bouncedAt'],
      ['Complaint', 'COMPLAINED', 'complainedAt'],
    ] as const)('stops all email to the reader after a %s', async (type, status, time) => {
      const x = await sent();
      const second = await entered();
      await prisma.automationEnrollment.update({ where: { id: second.id }, data: { subscriberId: x.sub.id } });
      for (let i = 0; i < 2; i += 1) await report(type, x.email, later(MINUTE));
      expect(await delivery(x.id)).toMatchObject({ state: 'ACCEPTED', [time]: later(MINUTE) });
      expect((await prisma.subscriber.findUniqueOrThrow({ where: { id: x.sub.id } })).status).toBe(status);
      for (const id of [x.id, second.id]) expect(await run(id)).toMatchObject({ status: 'EXITED', reason: status.toLowerCase() });
      await drain(later(3 * DAY));
      expect(mails()).toHaveLength(1);
    });
  });

  describe('interrupted tracking', () => {
    it('marks the emails that went out, not one that is still queued', async () => {
      const gone = await sent();
      const queued = await entered();
      mailbox.failNext(new MailProviderError({ provider: 'ses', status: 429 }));
      await drain(T0); // refused, after the gate had saved its settings
      await tracking({ trackOpens: false });
      await report('Open', gone.email, later(MINUTE));
      expect(await delivery(gone.id)).toMatchObject({ openedAt: null, trackOpens: true, opensIncomplete: true, clicksIncomplete: false });
      await tracking({ trackOpens: true });
      await drain(later(HOUR));
      expect(await delivery(queued.id)).toMatchObject({ state: 'ACCEPTED', trackOpens: true, opensIncomplete: false });
      await tracking({ trackClicks: false });
      expect(await delivery(queued.id)).toMatchObject({ opensIncomplete: false, clicksIncomplete: true });
    });

    it('forgets an interruption during an attempt that was refused', async () => {
      const { id } = await entered();
      vi.spyOn(mailbox, 'send').mockImplementationOnce(async () => {
        await tracking({ trackOpens: false });
        await tracking({ trackOpens: true });
        throw new MailProviderError({ provider: 'ses', status: 429 });
      });
      await drain(T0);
      expect(await delivery(id)).toMatchObject({ state: 'QUEUED', opensIncomplete: true });
      await drain(later(MINUTE));
      expect(await delivery(id)).toMatchObject({ state: 'ACCEPTED', opensIncomplete: false });
    });

    it('records nothing for an email that was sent untracked', async () => {
      await tracking({ trackOpens: false, trackClicks: false });
      const { id, email } = await sent();
      await tracking({ trackOpens: true, trackClicks: true });
      await report('Open', email, later(MINUTE));
      await report('Click', email, later(MINUTE));
      expect(await delivery(id)).toMatchObject({ trackOpens: false, trackClicks: false, openedAt: null, clickedAt: null, clicks: [], observations: [] });
    });

    it('counts an email as untracked when the server can’t receive events', async () => {
      const spy = vi.spyOn(app.get(AutomationReadinessService), 'recordsEvents', 'get').mockReturnValue(false);
      const { id } = await sent();
      spy.mockRestore();
      expect(await delivery(id)).toMatchObject({ state: 'ACCEPTED', trackOpens: false, trackClicks: false });
    });
  });

  describe('events before the message id', () => {
    /** Reports `types` while the provider is still being asked, with the id it is about to give. */
    const early = (types: What[], tagOf: () => Promise<string>, answer: 'accept' | 'timeout' = 'accept') => {
      const send = mailbox.send.bind(mailbox);
      return vi.spyOn(mailbox, 'send').mockImplementationOnce(async (message) => {
        const result = await send(message);
        const email = { messageId: message.messageId, tag: await tagOf() };
        for (const type of [...types, ...types]) await report(type, email, later(MINUTE));
        expect((await prisma.automationDelivery.findUniqueOrThrow({ where: { id: email.tag } })).state).toBe('SENDING');
        if (answer === 'timeout') throw new DOMException('Too slow', 'TimeoutError');
        return result;
      });
    };

    it('keeps them, once each, and applies them when the email is accepted', async () => {
      const x = await entered();
      let kept = 0;
      early(['Send', 'Delivery', 'Open', 'Click'], async () => (await delivery(x.id)).id);
      await engine().runPass(T0);
      const worker = sender();
      const inside = worker as unknown as { settle: (...args: unknown[]) => Promise<void> };
      const real = inside.settle.bind(worker);
      vi.spyOn(inside, 'settle').mockImplementationOnce(async (...args) => {
        kept = (await delivery(x.id)).unmatchedEvents.length;
        return real(...args);
      });
      await worker.work(T0);
      expect(kept).toBe(4);
      expect(await delivery(x.id)).toMatchObject({
        state: 'ACCEPTED',
        acceptedAt: T0,
        deliveredAt: later(MINUTE),
        openedAt: later(MINUTE),
        clicks: [{ url: LINK }],
        observations: [{ kind: 'OPENED', occurredAt: later(MINUTE) }],
        unmatchedEvents: [],
      });
    });

    it('loses none that come while the acceptance is being saved', async () => {
      const runs = [];
      for (let i = 0; i < 8; i += 1) runs.push(await entered());
      while (await engine().runPass(T0));
      const send = mailbox.send.bind(mailbox);
      const reports: Promise<unknown>[] = [];
      const spy = vi.spyOn(mailbox as MailTransport, 'send').mockImplementation(async (message, options) => {
        const tag = options.idempotencyKey!.split('=')[1];
        for (const type of ['Delivery', 'Open', 'Click'] as const) reports.push(report(type, { messageId: message.messageId, tag }, later(MINUTE)));
        return send(message);
      });
      await Promise.all([sender(), sender()].map(async (worker) => {
        while (await prisma.automationDelivery.count({ where: { publicationId: pub.id, state: 'QUEUED' } })) await worker.work(T0);
      }));
      await Promise.all(reports);
      spy.mockRestore();
      for (const { id } of runs)
        expect(await delivery(id)).toMatchObject({
          state: 'ACCEPTED', deliveredAt: later(MINUTE), openedAt: later(MINUTE), clicks: [{ url: LINK }], observations: [{}], unmatchedEvents: [],
        });
    });

    it('stops the reader’s emails at once when the early event is a bounce', async () => {
      const x = await entered();
      early(['Bounce'], async () => (await delivery(x.id)).id);
      await drain(T0);
      expect(await delivery(x.id)).toMatchObject({ state: 'ACCEPTED', bouncedAt: later(MINUTE), unmatchedEvents: [] });
      expect(await run(x.id)).toMatchObject({ status: 'EXITED', reason: 'bounced' });
    });

    it.each(['Bounce', 'Complaint'] as const)('refuses an early %s with another message id than what came before', async (type) => {
      const x = await entered();
      const send = mailbox.send.bind(mailbox);
      vi.spyOn(mailbox, 'send').mockImplementationOnce(async (message) => {
        const { id: tag } = await delivery(x.id);
        await report('Send', { messageId: message.messageId, tag }, T0);
        await report(type, { messageId: 'another-id', tag }, later(MINUTE));
        expect(await delivery(x.id)).toMatchObject({ state: 'SENDING', unmatchedEvents: [{ messageId: message.messageId }] });
        return send(message);
      });
      await drain(T0);
      expect(await delivery(x.id)).toMatchObject({ state: 'ACCEPTED', bouncedAt: null, complainedAt: null });
      expect((await prisma.subscriber.findUniqueOrThrow({ where: { id: x.sub.id } })).status).toBe('ACTIVE');
      expect((await run(x.id)).status).toBe('RUNNING');
    });

    it.each(['before', 'after'] as const)('records an unknown email as accepted when an event %s the timeout proves it, and doesn’t go on', async (when) => {
      const x = await entered();
      if (when === 'before') early(['Send'], async () => (await delivery(x.id)).id, 'timeout');
      else vi.spyOn(mailbox, 'send').mockRejectedValueOnce(new DOMException('Too slow', 'TimeoutError'));
      await drain(T0);
      const { id: tag } = await delivery(x.id);
      if (when === 'after') {
        expect(await delivery(x.id)).toMatchObject({ state: 'UNKNOWN', messageId: null });
        await report('Reject', { messageId: 'ses-id', tag }, later(HOUR));
        expect(await delivery(x.id)).toMatchObject({ state: 'UNKNOWN' });
        await report('Open', { messageId: 'ses-id', tag }, later(HOUR));
        await report('Delivery', { messageId: 'ses-id' }, later(2 * HOUR)); // by its message id from now on
      }
      const saved = await delivery(x.id);
      expect(saved).toMatchObject({ state: 'ACCEPTED', acceptedAt: T0, error: null, unmatchedEvents: [], observations: [], emailRevisionId: expect.any(String) });
      if (when === 'after') expect(saved).toMatchObject({ messageId: 'ses-id', openedAt: later(HOUR), deliveredAt: later(2 * HOUR) });
      const asked = mails().length;
      await drain(later(3 * DAY));
      expect(mails()).toHaveLength(asked);
      expect(await run(x.id)).toMatchObject({ status: 'FAILED', reason: 'send_unknown', currentStepId: null });
    });

    it('never sends a queued email again once an event shows that it went out', async () => {
      const x = await entered();
      mailbox.failNext(new MailProviderError({ provider: 'ses', status: 429 }));
      await drain(T0);
      const { id: tag } = await delivery(x.id);
      await report('Delivery', { messageId: 'ses-id', tag }, later(SECOND));
      await drain(later(MINUTE));
      expect(mails()).toHaveLength(0);
      expect(await delivery(x.id)).toMatchObject({ state: 'ACCEPTED', messageId: 'ses-id', deliveredAt: later(SECOND), unmatchedEvents: [] });
      expect(await run(x.id)).toMatchObject({ status: 'FAILED', reason: 'send_unknown' });
    });

    it.each([
      ['on', true],
      ['off', false],
    ])('doesn’t forget that a queued email went out, however late, with dispatch %s', async (_, on) => {
      const x = await entered();
      mailbox.failNext(new MailProviderError({ provider: 'ses', status: 429 }));
      await drain(T0);
      const { id: tag } = await delivery(x.id);
      await report('Delivery', { messageId: 'ses-id', tag }, later(SECOND));
      dispatch = on;
      await sender().work(later(30 * DAY));
      expect(await delivery(x.id)).toMatchObject({ state: 'ACCEPTED', messageId: 'ses-id', deliveredAt: later(SECOND), unmatchedEvents: [] });
      dispatch = true;
      await drain(later(31 * DAY));
      expect(mails()).toHaveLength(0);
      expect(await run(x.id)).toMatchObject({ status: 'FAILED', reason: 'send_unknown' });
    });

    it('settles the proof of an email whose reader left before upkeep, and keeps what another worker’s email may need', async () => {
      const [left, queued] = [await entered(), await entered()];
      while (await engine().runPass(T0));
      const refused = new MailProviderError({ provider: 'ses', status: 429 });
      mailbox.failNext(refused);
      mailbox.failNext(refused);
      while (await sender().work(T0));
      for (const { id } of [left, queued]) {
        const { id: tag } = await delivery(id);
        await report('Delivery', { messageId: `ses-${tag}`, tag }, later(SECOND));
      }
      const { body } = await call('post', `/subscribers/${left.sub.id}/unsubscribe-link`).expect(200);
      const token = new URL(body.url as string).searchParams.get('token');
      await request(app.getHttpServer()).post('/v1/public/unsubscribe').send({ token }).expect(204);
      const ended = await run(left.id);
      expect(ended).toMatchObject({ status: 'EXITED', reason: 'unsubscribed', steps: [{ state: 'CANCELED' }] });
      expect(await delivery(left.id)).toMatchObject({ state: 'CANCELED', unmatchedEvents: [{}] });
      const { id: busy } = await delivery(queued.id);
      await prisma.automationDelivery.update({ where: { id: busy }, data: { leaseToken: randomUUID(), leasedUntil: later(9 * DAY) } });

      await (sender() as unknown as { keepUp: (now: Date) => Promise<void> }).keepUp(later(8 * DAY));
      expect(await delivery(left.id)).toMatchObject({ state: 'ACCEPTED', deliveredAt: later(SECOND), error: null, unmatchedEvents: [] });
      expect(await run(left.id)).toEqual(ended);
      expect(await delivery(queued.id)).toMatchObject({ state: 'QUEUED', unmatchedEvents: [{}] });
    });

    it.each(['in order', 'reversed'])('keeps the first and last times of several early events of each kind, %s', async (order) => {
      const x = await entered();
      const all: [What, number][] = [
        ['Send', 0], ['Delivery', 1], ['Delivery', 2], ['Open', 3], ['Click', 4], ['Open', 5], ['Click', 6], ['Open', 7], ['Bounce', 8], ['Complaint', 9], ['Bounce', 10], ['Complaint', 11],
      ];
      const send = mailbox.send.bind(mailbox);
      vi.spyOn(mailbox, 'send').mockImplementationOnce(async (message) => {
        const { id: tag } = await delivery(x.id);
        for (const [type, minutes] of order === 'reversed' ? all.toReversed() : all) await report(type, { messageId: message.messageId, tag }, later(minutes * MINUTE));
        return send(message);
      });
      await drain(T0);
      expect(await delivery(x.id)).toMatchObject({
        state: 'ACCEPTED',
        deliveredAt: later(MINUTE),
        openedAt: later(3 * MINUTE),
        lastOpenedAt: later(7 * MINUTE),
        clickedAt: later(4 * MINUTE),
        bouncedAt: later(8 * MINUTE),
        complainedAt: later(9 * MINUTE),
        clicks: [{ url: LINK, clickedAt: later(4 * MINUTE) }],
        unmatchedEvents: [],
      });
    });

    it.each(['when it was sent', 'since'])('keeps only the proof of early opens and clicks with tracking off %s', async (when) => {
      const off = () => tracking({ trackOpens: false, trackClicks: false });
      const on = () => tracking({ trackOpens: true, trackClicks: true });
      const x = await entered();
      let kept: object[] = [];
      if (when !== 'since') await off();
      const send = mailbox.send.bind(mailbox);
      vi.spyOn(mailbox, 'send').mockImplementationOnce(async (message) => {
        await (when === 'since' ? off() : on());
        const email = { messageId: message.messageId, tag: (await delivery(x.id)).id };
        await report('Open', email, later(MINUTE));
        await report('Click', email, later(2 * MINUTE));
        kept = (await delivery(x.id)).unmatchedEvents;
        await on();
        return send(message);
      });
      await drain(T0);
      expect(kept).toMatchObject([{ type: null, url: null }, { type: null, url: null }]);
      expect(await delivery(x.id)).toMatchObject({ state: 'ACCEPTED', openedAt: null, clickedAt: null, clicks: [], unmatchedEvents: [] });
    });

    it('is not "no" when there were too many early events to keep', async () => {
      const x = await entered();
      const send = mailbox.send.bind(mailbox);
      vi.spyOn(mailbox, 'send').mockImplementationOnce(async (message) => {
        const { messageId } = message;
        const { id: tag } = await delivery(x.id);
        const event = { publicationId: pub.id, deliveryId: tag, messageId, type: 'DELIVERED' as const, sentAt: T0, receivedAt: T0 };
        await prisma.automationUnmatchedEvent.createMany({ data: Array.from({ length: 100 }, (_, i) => ({ ...event, occurredAt: later(i * SECOND) })) });
        await report('Delivery', { messageId, tag }, T0); // one it has
        expect(await delivery(x.id)).toMatchObject({ opensIncomplete: false, clicksIncomplete: false });
        await report('Open', { messageId, tag }, later(MINUTE));
        expect((await delivery(x.id)).unmatchedEvents).toHaveLength(100);
        return send(message);
      });
      await drain(T0);
      await drain(later(DAY));
      expect(await run(x.id)).toMatchObject({ status: 'RUNNING', holdReason: 'open_tracking_interrupted' });
      expect(await delivery(x.id)).toMatchObject({ opensIncomplete: true, clicksIncomplete: true });
    });

    it('never logs the reader’s address or link', async () => {
      const lines: string[] = [];
      const spies = (['log', 'warn', 'error'] as const).map((level) =>
        vi.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => void lines.push(args.map(String).join(' '))),
      );
      const x = await entered();
      early(['Click'], async () => (await delivery(x.id)).id, 'timeout');
      await drain(T0);
      spies.forEach((spy) => spy.mockRestore());
      expect(lines.join()).not.toMatch(new RegExp(`site\\.test|${runId}\\.test`));
    });
  });

  describe('checks for opens and clicks', () => {
    /** The check asks about the second of two waits: its window is [1 day, 2 days). */
    const second = checked({ waitStepId: 'wait_b' } as Partial<Rule>, (steps) => [
      { ...steps[0], next: 'wait' } as WorkflowStep,
      { ...steps[1], next: 'wait_b' } as WorkflowStep,
      { ...steps[1], id: 'wait_b' } as WorkflowStep,
      ...steps.slice(2),
    ]);

    it.each([
      ['before the wait', [12 * HOUR], 'no'],
      ['just before the wait', [DAY - 1], 'no'],
      ['as the wait starts', [DAY], 'yes'],
      ['during the wait', [DAY + 12 * HOUR], 'yes'],
      ['just before the wait ends', [2 * DAY - 1], 'yes'],
      ['as the wait ends', [2 * DAY], 'no'],
      ['after the wait', [2 * DAY + HOUR], 'no'],
      ['before, during and after', [12 * HOUR, DAY + HOUR, 2 * DAY + HOUR], 'yes'],
      ['before and after, not during', [12 * HOUR, 2 * DAY + HOUR], 'no'],
      ['never', [], 'no'],
    ])('open %s, looked at late', async (_, opens, decision) => {
      const { id, email } = await sent(second);
      await drain(later(DAY));
      for (const ms of opens) await report('Open', email, later(ms), { received: later(3 * DAY) });
      await drain(later(3 * DAY));
      expect(await step(id)).toMatchObject({ state: 'COMPLETED', decision });
      expect(await delivery(id, decision === 'yes' ? 'email_2' : 'email_3')).toMatchObject({ state: 'ACCEPTED' });
      expect(mails()).toHaveLength(2);
    });

    it('counts an open between the acceptance and a worker that came late to the wait', async () => {
      const x = await entered();
      await engine().runPass(T0);
      await sender().work(T0);
      const { id: tag, messageId } = await delivery(x.id);
      await report('Open', { tag, messageId: messageId! }, later(MINUTE));
      await drain(later(5 * HOUR));
      await drain(later(DAY));
      expect(await step(x.id)).toMatchObject({ decision: 'yes' });
    });

    it('records an event that arrives after the decision, without changing it', async () => {
      const { id, email } = await sent();
      await drain(later(DAY));
      const before = await run(id);
      await report('Open', email, later(HOUR), { received: later(2 * DAY) });
      await drain(later(3 * DAY));
      expect(await delivery(id)).toMatchObject({ openedAt: later(HOUR), observations: [] });
      expect((await run(id)).steps).toEqual(before.steps);
      expect(await step(id)).toMatchObject({ decision: 'no' });
      expect(mails()).toHaveLength(2);
    });

    it.each([
      ['any link', null, 'https://site.test/b', 'yes'],
      ['the chosen link', LINK, LINK, 'yes'],
      ['another link', LINK, 'https://site.test/b', 'no'],
    ])('click on %s', async (_, linkUrl, link, decision) => {
      const { id, email } = await sent(checked({ type: 'CLICKED', linkUrl } as Partial<Rule>));
      await report('Open', email, later(HOUR));
      await report('Click', email, later(HOUR), { link });
      expect((await delivery(id)).observations).toHaveLength(decision === 'yes' ? 1 : 0);
      await drain(later(DAY));
      expect(await step(id)).toMatchObject({ decision });
    });

    it('without a wait, looks from the acceptance until it is first looked at', async () => {
      const direct = checked({}, ([one, , ...rest]) => [{ ...one, next: 'check' } as WorkflowStep, ...rest]);
      for (const [at, decision] of [[SECOND, 'yes'], [-SECOND, 'no'], [HOUR, 'no']] as const) {
        const x = await entered(direct);
        await engine().runPass(T0);
        await sender().work(T0);
        const { id: tag, messageId } = await delivery(x.id);
        await report('Open', { tag, messageId: messageId! }, later(at), { received: later(DAY) });
        await engine().runPass(later(MINUTE));
        expect([at, (await step(x.id))?.decision]).toEqual([at, decision]);
      }
    });

    it('is decided for the reader’s own email, not for another run', async () => {
      const [x, y] = [await sent(), await sent()];
      await report('Open', x.email, later(HOUR));
      await drain(later(DAY));
      expect([(await step(x.id))?.decision, (await step(y.id))?.decision]).toEqual(['yes', 'no']);
    });

    it('keeps opens for a later check, and nothing once none can ask', async () => {
      const twice = checked({}, (steps) =>
        steps.flatMap((s) =>
          s.id === 'check'
            ? [{ ...s, yes: 'again', no: 'again' } as WorkflowStep, { ...s, id: 'again', rule: { type: 'OPENED', emailStepId: 'email_1', waitStepId: 'wait' } } as WorkflowStep]
            : s,
        ),
      );
      const { id, email } = await sent(twice);
      await report('Open', email, later(HOUR));
      const worker = engine() as unknown as { claim: (now: Date) => Promise<object[]>; step: (...args: unknown[]) => Promise<object> };
      const [claim] = await worker.claim(later(DAY));
      const clock = () => later(DAY);
      const next = await prisma.$transaction((tx) => worker.step(tx, claim, true, clock)); // the wait
      const last = await prisma.$transaction((tx) => worker.step(tx, next, true, clock)); // the first check
      expect((await delivery(id)).observations).toHaveLength(1);
      await prisma.$transaction((tx) => worker.step(tx, last, true, clock));
      expect(await step(id, 'again')).toMatchObject({ decision: 'yes' });
      expect((await delivery(id)).observations).toHaveLength(0);
    });

    it('forgets opens when the run ends', async () => {
      const { id, sub, email } = await sent();
      await report('Open', email, later(HOUR));
      expect((await delivery(id)).observations).toHaveLength(1);
      await report('Complaint', email, later(2 * HOUR));
      expect(await delivery(id)).toMatchObject({ observations: [], openedAt: later(HOUR) });
      expect((await prisma.subscriber.findUniqueOrThrow({ where: { id: sub.id } })).status).toBe('COMPLAINED');
    });

    it('is held, not "no", when the email was sent without tracking', async () => {
      await tracking({ trackOpens: false });
      const { id } = await sent();
      await drain(later(DAY));
      expect(await run(id)).toMatchObject({ status: 'RUNNING', currentStepId: 'check', holdReason: 'open_tracking_off', heldAt: later(DAY) });
      expect(await step(id)).toMatchObject({ state: 'HELD', decision: null });
      expect(mails()).toHaveLength(1);
    });

    it('is held when tracking was interrupted, until an open of that time shows up', async () => {
      const { id, email } = await sent();
      await tracking({ trackOpens: false });
      await tracking({ trackOpens: true });
      await drain(later(DAY));
      expect(await run(id)).toMatchObject({ holdReason: 'open_tracking_interrupted' });
      await report('Open', email, later(DAY + HOUR));
      await drain(later(DAY + 2 * HOUR));
      expect(await run(id)).toMatchObject({ holdReason: 'open_tracking_interrupted' }); // after the wait
      await report('Open', email, later(HOUR), { received: later(DAY + 2 * HOUR) });
      await drain(later(DAY + 4 * HOUR));
      expect(await step(id)).toMatchObject({ state: 'COMPLETED', decision: 'yes', failureCode: null });
    });

    it.each([['OPENED', 'open'], ['CLICKED', 'click']] as const)('is held, not "no", while this server can’t receive events: %s', async (type, what) => {
      const [seen, unseen] = [await sent(checked({ type })), await sent(checked({ type }))];
      await report(type === 'OPENED' ? 'Open' : 'Click', seen.email, later(HOUR));
      let env: Record<string, string | undefined> = { NODE_ENV: 'production', SES_CONFIGURATION_SET: 'set', EMAIL_EVENTS_QUEUE_URL: undefined };
      const get = (key: string) => (key in env ? env[key] : config.get(key as keyof Env));
      const worker = new AutomationExecutionService(prisma, { get } as unknown as ConfigService<Env, true>, () => T0);
      while (await worker.runPass(later(DAY)));
      expect(await step(seen.id)).toMatchObject({ decision: 'yes' });
      expect(await run(unseen.id)).toMatchObject({ status: 'RUNNING', holdReason: `${what}_tracking_interrupted` });
      env = { ...env, SES_CONFIGURATION_SET: undefined }; // no email at all
      while (await worker.runPass(later(DAY + 2 * HOUR)));
      expect(await run(unseen.id)).toMatchObject({ status: 'RUNNING', holdReason: `${what}_tracking_interrupted` });
      env = { ...env, SES_CONFIGURATION_SET: 'set', EMAIL_EVENTS_QUEUE_URL: 'https://sqs.test/queue' };
      while (await worker.runPass(later(DAY + 4 * HOUR)));
      expect(await step(unseen.id)).toMatchObject({ decision: 'no' });
    });

    it('is "yes" for an open before the interruption, and doesn’t mix up opens and clicks', async () => {
      const [opened, clicks] = [await sent(), await sent(checked({ type: 'CLICKED' }))];
      await report('Open', opened.email, later(HOUR));
      await tracking({ trackOpens: false });
      await drain(later(DAY));
      expect(await step(opened.id)).toMatchObject({ decision: 'yes' });
      expect(await step(clicks.id)).toMatchObject({ decision: 'no' });
      const last = await sent(checked({ type: 'CLICKED' }));
      await tracking({ trackClicks: false });
      await drain(later(DAY));
      expect(await run(last.id)).toMatchObject({ holdReason: 'click_tracking_interrupted' });
    });
  });

  it('takes a signup while a draft of the live automation is being saved', async () => {
    const { automationId } = await entered();
    const { revision } = await prisma.automation.findUniqueOrThrow({ where: { id: automationId } });
    const drafts = app.get(AutomationDraftsService) as unknown as { lock: (...args: unknown[]) => Promise<unknown> };
    const sub = await reader();
    await prisma.$transaction(async (edit) => {
      await drafts.lock(edit, pub.id, automationId, revision);
      const signals = await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL lock_timeout = '2s'`;
        return recordSignupSignals(tx, { publicationId: pub.id, subscriberId: sub.id, consentEpoch: 0, occurredAt: T0 });
      });
      expect(signals).toBe(1);
    });
  });

  it.each([
    [true, 'email_2'],
    [false, 'email_3'],
  ])('from a real signup to the right branch: opened %s, then %s', async (opened, branch) => {
    const site = (await call('post', '/website', {})).body as { revision?: number };
    if (site.revision) await call('post', '/website/publish', { revision: site.revision }).expect(200);
    const { body: draft } = await call('post', '/automations', { name: 'Welcome', starterKey: 'welcome-new-readers' }).expect(201);
    const path = `/automations/${draft.id}`;
    const { revision } = (await call('put', `${path}/draft`, { expectedRevision: 1, graph: checked()(draft.graph) }).expect(200)).body;
    const { confirmationId, ready } = (await call('post', `${path}/preflight`, { expectedRevision: revision, intent: 'ACTIVATE' }).expect(200)).body;
    expect(ready).toBe(true);
    await call('post', `${path}/activate`, { expectedRevision: revision, confirmationId, audience: 'FUTURE' }).expect(200);

    const email = at(`signup-${++people}`);
    await request(app.getHttpServer()).post(`/v1/public/sites/${pub.slug}/subscribe`).send({ email }).expect(204);
    const now = new Date();
    await new AutomationAdmissionService(prisma, config, () => now).runPass(now);
    const enrollment = await prisma.automationEnrollment.findFirstOrThrow({ where: { automationId: draft.id, subscriber: { email } } });
    expect(enrollment).toMatchObject({ entryKind: 'SIGNAL', currentStepId: 'email_1' });
    await drain(now);
    const first = mailbox.filter({ to: email });
    expect(first).toHaveLength(1);

    const { id: tag, messageId } = await delivery(enrollment.id);
    await report('Delivery', { tag, messageId: messageId! }, later(MINUTE, now));
    if (opened) await report('Open', { tag, messageId: messageId! }, later(HOUR, now));
    expect(await delivery(enrollment.id)).toMatchObject({ deliveredAt: later(MINUTE, now), openedAt: opened ? later(HOUR, now) : null });

    await drain(later(DAY - MINUTE, now));
    expect(mailbox.filter({ to: email })).toHaveLength(1);
    await drain(later(DAY + MINUTE, now));
    expect(await run(enrollment.id)).toMatchObject({ status: 'COMPLETED', steps: [{ stepId: 'email_1' }, { stepId: 'wait' }, { stepId: 'check', decision: opened ? 'yes' : 'no' }, { stepId: branch }] });
    expect(mailbox.filter({ to: email })).toHaveLength(2);
  });
});
