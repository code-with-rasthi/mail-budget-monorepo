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
import { AutomationExecutionService } from '../src/automations/automation-execution.service.js';
import { AutomationReadinessService } from '../src/automations/automation-readiness.service.js';
import { AutomationSendingService } from '../src/automations/automation-sending.service.js';
import type { WorkflowGraph, WorkflowStep } from '../src/automations/workflow.schemas.js';
import type { Env } from '../src/config/env.js';
import { editorModule } from '../src/documents/editor-source.js';
import { EmailConfig } from '../src/email/email.config.js';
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
  const reader = () => prisma.subscriber.create({ data: { publicationId: pub.id, email: at(`reader-${++people}`), source: 'WEBSITE' } });

  /** What SES reports about an email, with the tag it was sent with. */
  const report = (type: What, email: { messageId: string; tag?: string }, when: Date, { link = LINK, received = when, bounce = 'Permanent' } = {}) => {
    const timestamp = when.toISOString();
    const event: SesEvent = {
      eventType: type,
      mail: { messageId: email.messageId, timestamp: T0.toISOString(), tags: email.tag ? { automation_delivery: [email.tag] } : {} },
      delivery: { timestamp },
      open: { timestamp },
      click: { timestamp, link },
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
    app = setupApp((await builder.compile()).createNestApplication());
    await app.init();
    prisma = app.get(PrismaService);
    config = app.get(ConfigService);
    mailbox = app.get(MailTransport) as InMemoryMailTransport;
    mail = app.get(PublicationMailService);
    events = app.get(EmailEventsService);
    const real = config.get.bind(config) as (key: string, options?: object) => unknown;
    vi.spyOn(config, 'get').mockImplementation(((key: string, options?: object) =>
      key === 'AUTOMATIONS_DISPATCH_ENABLED' || key === 'AUTOMATIONS_ADMISSION_ENABLED' ? true : real(key, options)) as typeof config.get);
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
    await prisma.automation.deleteMany({ where: { publicationId: pub.id } });
    await prisma.subscriber.deleteMany({ where: { publicationId: pub.id } });
    await prisma.emailSettings.update({ where: { publicationId: pub.id }, data: { trackOpens: true, trackClicks: true } });
  });
  afterAll(async () => {
    if (!app) return;
    await prisma.publication.deleteMany({ where: { slug: { startsWith: runId } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${runId}.test` } } });
    await app.close();
  });

  describe('provider events', () => {
    it('sends every email with the tag that its events carry', async () => {
      const { email } = await sent();
      expect(mailbox.mails[0].headers['X-SES-MESSAGE-TAGS']).toBe(`automation_delivery=${email.tag}`);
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
      expect(mailbox.mails).toHaveLength(1);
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

    it('stops the reader’s emails at once when the early event is a bounce', async () => {
      const x = await entered();
      early(['Bounce'], async () => (await delivery(x.id)).id);
      await drain(T0);
      expect(await delivery(x.id)).toMatchObject({ state: 'ACCEPTED', bouncedAt: later(MINUTE), unmatchedEvents: [] });
      expect(await run(x.id)).toMatchObject({ status: 'EXITED', reason: 'bounced' });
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
      const asked = mailbox.mails.length;
      await drain(later(3 * DAY));
      expect(mailbox.mails).toHaveLength(asked);
      expect(await run(x.id)).toMatchObject({ status: 'FAILED', reason: 'send_unknown', currentStepId: null });
    });

    it('finds the email by the header when SES doesn’t turn it into a tag', async () => {
      const x = await entered();
      vi.spyOn(mailbox, 'send').mockRejectedValueOnce(new DOMException('Too slow', 'TimeoutError'));
      await drain(T0);
      const { id } = await delivery(x.id);
      await events.record({ eventType: 'Send', mail: { messageId: 'ses-id', headers: [{ name: 'x-ses-message-tags', value: `automation_delivery=${id}` }] } }, T0);
      expect(await delivery(x.id)).toMatchObject({ state: 'ACCEPTED', messageId: 'ses-id' });
    });

    it('never sends a queued email again once an event shows that it went out', async () => {
      const x = await entered();
      mailbox.failNext(new MailProviderError({ provider: 'ses', status: 429 }));
      await drain(T0);
      const { id: tag } = await delivery(x.id);
      await report('Delivery', { messageId: 'ses-id', tag }, later(SECOND));
      await drain(later(MINUTE));
      expect(mailbox.mails).toHaveLength(0);
      expect(await delivery(x.id)).toMatchObject({ state: 'ACCEPTED', messageId: 'ses-id', deliveredAt: later(SECOND), unmatchedEvents: [] });
      expect(await run(x.id)).toMatchObject({ status: 'FAILED', reason: 'send_unknown' });
    });

    it('drops what was never matched after a week', async () => {
      const x = await entered();
      await engine().runPass(T0);
      const { id: tag } = await delivery(x.id);
      await report('Open', { messageId: 'ses-id', tag }, T0);
      const run7 = sender() as unknown as { keepUp: (now: Date) => Promise<void> };
      await run7.keepUp(later(6 * DAY));
      expect((await delivery(x.id)).unmatchedEvents).toHaveLength(1);
      await run7.keepUp(later(8 * DAY));
      expect((await delivery(x.id)).unmatchedEvents).toHaveLength(0);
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
});
