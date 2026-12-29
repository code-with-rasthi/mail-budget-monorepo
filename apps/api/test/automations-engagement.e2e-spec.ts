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
import { MAX_CLICK_CHAIN_DEPTH } from '../src/automations/automation-engagement-triggers.js';
import { AutomationExecutionService } from '../src/automations/automation-execution.service.js';
import { AutomationReadinessService } from '../src/automations/automation-readiness.service.js';
import { AutomationScanService } from '../src/automations/automation-scan.service.js';
import { AutomationSendingService } from '../src/automations/automation-sending.service.js';
import { AUTOMATIONS_CLOCK, ENABLED_TRIGGERS } from '../src/automations/automations.service.js';
import type { TriggerType, WorkflowGraph, WorkflowTrigger } from '../src/automations/workflow.schemas.js';
import type { Env } from '../src/config/env.js';
import { editorModule } from '../src/documents/editor-source.js';
import { EmailConfig } from '../src/email/email.config.js';
import { EmailEventsService, type SesEvent } from '../src/email/email-events.service.js';
import { NewsletterRenderer, type WelcomeRenderInput } from '../src/email/newsletter-renderer.js';
import { PublicationMailService } from '../src/email/publication-mail.service.js';
import { Prisma } from '../src/generated/prisma/client.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';
import { emailHashSql } from '../src/subscribers/do-not-send.js';

const runId = `auto5c${Date.now().toString(36)}`;
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const origin = process.env.WEB_ORIGIN ?? 'http://localhost:3000';
const BASE_NOW = new Date('2026-06-15T12:00:00.000Z');
const atOffset = (ms: number, from = BASE_NOW) => new Date(from.getTime() + ms);
const LINK_A = 'https://site.test/offer-a';
const LINK_B = 'https://site.test/offer-b';

const { renderWelcomeEmail } = await editorModule<{
  renderWelcomeEmail: (
    saved: WelcomeRenderInput['welcome'],
    publication: WelcomeRenderInput['publication'],
    baseUrl: string,
  ) => { html: string; subject: string; preheader: string };
}>('content/welcome-email.ts');
const renderer = {
  renderWelcome: (input: WelcomeRenderInput) =>
    Promise.resolve(renderWelcomeEmail(input.welcome, input.publication, input.baseUrl)),
};

const ALL_5C_TRIGGERS = new Set<TriggerType>([
  'SIGNUP',
  'LINK_CLICKED',
  'QUIET',
  'SPECIAL_DATE',
  'FREE_OPEN_THRESHOLD',
]);

describe('Automations slice 5c: LINK_CLICKED, QUIET, SPECIAL_DATE, FREE_OPEN_THRESHOLD & scans (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let config: ConfigService<Env, true>;
  let realConfigGet: (key: string, options?: object) => unknown;
  let mailbox: InMemoryMailTransport;
  let mail: PublicationMailService;
  let events: EmailEventsService;
  let readiness: AutomationReadinessService;
  let now = new Date(BASE_NOW);
  let cookie = '';
  let pubA = '';
  let pubB = '';
  let people = 0;

  const at = (name: string) => `${name}@${runId}.test`;
  const admission = (clock = () => now) => new AutomationAdmissionService(prisma, config, clock);
  const engine = (clock = () => now) => new AutomationExecutionService(prisma, config, clock);
  const sender = (clock = () => now) => new AutomationSendingService(prisma, config, mail, readiness, clock);
  const scanner = (clock = () => now) => new AutomationScanService(prisma, config, readiness, clock);

  const call = (
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    body?: object,
    publicationId = pubA,
  ) =>
    request(app.getHttpServer())
      [method](`/v1/publications/${publicationId}${path}`)
      .set('Cookie', cookie)
      .set('Origin', origin)
      .set('Idempotency-Key', randomUUID())
      .send(body);

  const drainEngine = async (atTime = now) => {
    for (let busy = true; busy; ) {
      busy = false;
      while (await admission(() => atTime).runPass(atTime)) busy = true;
      while (await engine(() => atTime).runPass(atTime)) busy = true;
      while (await sender(() => atTime).work(atTime)) busy = true;
    }
  };

  const drainScans = async (atTime = now, opts?: { chunkSize?: number; chunksPerPass?: number }) => {
    let passes = 0;
    const worker = scanner(() => atTime);
    while (await worker.runPass(atTime, opts)) passes += 1;
    return passes;
  };

  const makeReader = (
    publicationId = pubA,
    overrides: Partial<Prisma.SubscriberUncheckedCreateInput> = {},
  ) =>
    prisma.subscriber.create({
      data: {
        publicationId,
        email: at(`reader-${++people}`),
        source: 'WEBSITE',
        subscribedAt: atOffset(-60 * DAY),
        createdAt: atOffset(-60 * DAY),
        ...overrides,
      },
    });

  const makeNewsletter = async (
    publicationId: string,
    opts: {
      postId?: string | null;
      trackOpens?: boolean;
      trackClicks?: boolean;
      opensIncomplete?: boolean;
      sentAt?: Date;
      subscribers?: { id: string; messageId?: string | null; sentAt?: Date | null; openedAt?: Date | null; lastOpenedAt?: Date | null }[];
    } = {},
  ) => {
    const send = await prisma.emailSend.create({
      data: {
        publicationId,
        postId: opts.postId ?? null,
        subject: `Issue ${randomUUID().slice(0, 8)}`,
        audience: 'EVERYONE',
        status: 'SENT',
        sentCount: opts.subscribers?.length ?? 1,
        trackOpens: opts.trackOpens ?? true,
        trackClicks: opts.trackClicks ?? true,
        opensIncomplete: opts.opensIncomplete ?? false,
        startedAt: opts.sentAt ?? now,
        completedAt: opts.sentAt ?? now,
      },
    });
    const deliveries: { subscriberId: string; messageId: string | null }[] = [];
    for (const sub of opts.subscribers ?? []) {
      const messageId = sub.messageId === undefined ? `nl-${randomUUID()}` : sub.messageId;
      await prisma.emailDelivery.create({
        data: {
          sendId: send.id,
          subscriberId: sub.id,
          messageId,
          sentAt: sub.sentAt === undefined ? (opts.sentAt ?? now) : sub.sentAt,
          openedAt: sub.openedAt ?? null,
          lastOpenedAt: sub.lastOpenedAt ?? null,
        },
      });
      deliveries.push({ subscriberId: sub.id, messageId });
    }
    return { send, deliveries };
  };

  /** Creates a minimal live ON automation with one TAG or EMAIL step and an open generation at `openedAt`. */
  const activateAutomation = async (
    publicationId: string,
    trigger: WorkflowTrigger,
    opts: {
      name?: string;
      reEntry?: 'ONCE' | 'EVERY_TIME';
      audience?: WorkflowGraph['audience'];
      withEmail?: boolean;
      openedAt?: Date;
    } = {},
  ) => {
    const openedAt = opts.openedAt ?? now;
    const tag = await prisma.tag.create({
      data: { publicationId, name: `tag-${randomUUID().slice(0, 8)}` },
    });
    const { body: created } = await call(
      'post',
      '/automations',
      { name: opts.name ?? `Auto ${trigger.type}`, ...(opts.withEmail ? { starterKey: 'celebrate-one-year' } : {}) },
      publicationId,
    ).expect(201);
    const automationId = created.id as string;
    let graph: WorkflowGraph;
    if (opts.withEmail) {
      const emailStep = (created.graph as WorkflowGraph).steps.find((s) => s.type === 'EMAIL')!;
      graph = {
        schemaVersion: 1,
        trigger,
        audience: opts.audience ?? { type: 'EVERYONE' },
        reEntry: opts.reEntry ?? 'ONCE',
        first: emailStep.id,
        steps: [
          { ...emailStep, next: 'end_1' },
          { id: 'end_1', type: 'END' },
        ],
      };
    } else {
      graph = {
        schemaVersion: 1,
        trigger,
        audience: opts.audience ?? { type: 'EVERYONE' },
        reEntry: opts.reEntry ?? 'ONCE',
        first: 'tag_1',
        steps: [
          { id: 'tag_1', type: 'ADD_TAG', tagId: tag.id, next: 'end_1' },
          { id: 'end_1', type: 'END' },
        ],
      };
    }
    const triggerResourceId =
      trigger.type === 'LINK_CLICKED' ? (trigger.sendId ?? trigger.postId ?? null) : null;
    const version = await prisma.automationVersion.create({
      data: {
        publicationId,
        automationId,
        number: 1,
        schemaVersion: 1,
        sourceRevision: 1,
        graph: graph as unknown as Prisma.InputJsonObject,
        triggerType: trigger.type,
        triggerResourceId,
      },
    });
    await prisma.automation.update({
      where: { id: automationId },
      data: {
        state: 'ON',
        draftGraph: graph as unknown as Prisma.InputJsonObject,
        liveVersionId: version.id,
        firstActivatedAt: openedAt,
        lastActivatedAt: openedAt,
      },
    });
    const gen = await prisma.automationActivationGeneration.create({
      data: {
        publicationId,
        automationId,
        generation: 1,
        versionId: version.id,
        triggerType: trigger.type,
        triggerResourceId,
        openedAt,
      },
    });
    return { automationId, versionId: version.id, generationId: gen.id, tagId: tag.id };
  };

  const reportSes = (
    eventType: 'Open' | 'Click' | 'Delivery' | 'Bounce' | 'Complaint',
    messageId: string,
    occurredAt: Date,
    opts: { link?: string; tag?: string; receivedAt?: Date; sentAt?: Date } = {},
  ) => {
    const ts = occurredAt.toISOString();
    const event: SesEvent = {
      eventType,
      mail: {
        messageId,
        timestamp: (opts.sentAt ?? occurredAt).toISOString(),
        tags: opts.tag ? { automation_delivery: [opts.tag] } : {},
      },
      delivery: { timestamp: ts },
      open: { timestamp: ts },
      click: { timestamp: ts, link: opts.link ?? LINK_A },
      bounce: { timestamp: ts, bounceType: 'Permanent' },
      complaint: { timestamp: ts },
    };
    return events.record(event, opts.receivedAt ?? occurredAt);
  };

  beforeAll(async () => {
    const builder = Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .overrideProvider(NewsletterRenderer)
      .useValue(renderer)
      .overrideProvider(ENABLED_TRIGGERS)
      .useValue(ALL_5C_TRIGGERS)
      .overrideProvider(AUTOMATIONS_CLOCK)
      .useValue(() => now);
    app = setupApp((await builder.compile()).createNestApplication());
    await app.init();
    prisma = app.get(PrismaService);
    config = app.get(ConfigService);
    mailbox = app.get(MailTransport) as InMemoryMailTransport;
    mail = app.get(PublicationMailService);
    events = app.get(EmailEventsService);
    readiness = app.get(AutomationReadinessService);
    realConfigGet = config.get.bind(config) as (key: string, options?: object) => unknown;

    vi.spyOn(config, 'get').mockImplementation(((key: string, options?: object) =>
      key === 'AUTOMATIONS_ADMISSION_ENABLED' || key === 'AUTOMATIONS_DISPATCH_ENABLED'
        ? true
        : realConfigGet(key, options)) as typeof config.get);

    const signup = await request(app.getHttpServer())
      .post('/v1/auth/signup')
      .send({ email: at('owner'), password: 'a-long-enough-password', name: 'Owner' })
      .expect(201);
    cookie = (signup.headers['set-cookie'] as unknown as string[])
      .find((c) => c.startsWith('mb_access='))!
      .split(';')[0];

    const createPub = async (slug: string, timezone = 'UTC') => {
      const { body } = await request(app.getHttpServer())
        .post('/v1/publications')
        .set('Cookie', cookie)
        .set('Origin', origin)
        .send({ name: `${runId} ${slug}`, slug: `${runId}-${slug}`, timezone })
        .expect(201);
      await call(
        'put',
        '/mailing-address',
        { address: { street: '18 Test Lane', city: 'Melbourne', region: 'VIC', postalCode: '3175', country: 'Australia' } },
        body.id,
      ).expect(200);
      return body.id as string;
    };

    pubA = await createPub('alpha', 'UTC');
    pubB = await createPub('beta', 'UTC');
  });

  beforeEach(async () => {
    now = new Date(BASE_NOW);
    mailbox.clear();
    vi.restoreAllMocks();
    vi.spyOn(config, 'get').mockImplementation(((key: string, options?: object) =>
      key === 'AUTOMATIONS_ADMISSION_ENABLED' || key === 'AUTOMATIONS_DISPATCH_ENABLED'
        ? true
        : realConfigGet(key, options)) as typeof config.get);
    for (const publicationId of [pubA, pubB]) {
      await prisma.automation.deleteMany({ where: { publicationId } });
      await prisma.emailSend.deleteMany({ where: { publicationId } });
      await prisma.post.deleteMany({ where: { publicationId } });
      await prisma.segment.deleteMany({ where: { publicationId } });
      await prisma.tag.deleteMany({ where: { publicationId } });
      await prisma.doNotSend.deleteMany({ where: { publicationId } });
      await prisma.subscriber.deleteMany({ where: { publicationId } });
      await prisma.automationPublicationTracking.deleteMany({ where: { publicationId } });
      await prisma.publication.update({ where: { id: publicationId }, data: { timezone: 'UTC' } });
      await prisma.emailSettings.update({
        where: { publicationId },
        data: { trackOpens: true, trackClicks: true },
      });
      // Reset tracking epoch after ensuring trackOpens is true.
      await prisma.automationPublicationTracking.deleteMany({ where: { publicationId } });
    }
  });

  afterAll(async () => {
    if (!app) return;
    await prisma.publication.deleteMany({ where: { slug: { startsWith: runId } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${runId}.test` } } });
    await app.close();
  });

  describe('readiness and trigger catalog', () => {
    it('reports honest capabilities, single SPECIAL_DATE source, and tracking requirements at preflight', async () => {
      const cat = await call('get', '/automations/catalog').expect(200);
      expect(cat.body.capabilities.websiteClicks).toBe(false);
      expect(cat.body.capabilities.readerTimezone).toBe(false);
      expect(cat.body.specialDateOccasions).toEqual(['SIGNUP_ANNIVERSARY']);
      for (const type of ['LINK_CLICKED', 'QUIET', 'SPECIAL_DATE', 'FREE_OPEN_THRESHOLD']) {
        expect(cat.body.triggers.find((t: { type: string }) => t.type === type)).toMatchObject({
          available: true,
          unavailableReason: null,
        });
      }

      // Under SES without an events queue, tracking-dependent triggers are honestly unavailable in catalog.
      vi.spyOn(config, 'get').mockImplementation(((key: string, options?: object) => {
        if (key === 'NODE_ENV') return 'production';
        if (key === 'SES_CONFIGURATION_SET') return 'prod-set';
        if (key === 'EMAIL_EVENTS_QUEUE_URL') return undefined;
        return realConfigGet(key, options);
      }) as typeof config.get);
      const sesCat = await call('get', '/automations/catalog').expect(200);
      for (const type of ['LINK_CLICKED', 'QUIET', 'FREE_OPEN_THRESHOLD']) {
        expect(sesCat.body.triggers.find((t: { type: string }) => t.type === type)).toMatchObject({
          available: false,
          unavailableReason: 'tracking_unavailable',
        });
      }
      expect(sesCat.body.triggers.find((t: { type: string }) => t.type === 'SPECIAL_DATE')).toMatchObject({
        available: true,
        unavailableReason: null,
      });

      // Restore test mode for preflight checks.
      vi.restoreAllMocks();

      const tag = await prisma.tag.create({ data: { publicationId: pubA, name: 'ready-tag' } });
      const makeDraft = async (trigger: WorkflowTrigger) => {
        const { body } = await call('post', '/automations', { name: `Check ${trigger.type}` }).expect(201);
        const graph: WorkflowGraph = {
          schemaVersion: 1,
          trigger,
          audience: { type: 'EVERYONE' },
          reEntry: 'ONCE',
          first: 'tag_1',
          steps: [
            { id: 'tag_1', type: 'ADD_TAG', tagId: tag.id, next: 'end_1' },
            { id: 'end_1', type: 'END' },
          ],
        };
        await call('put', `/automations/${body.id}/draft`, { expectedRevision: 1, graph }).expect(200);
        return body.id as string;
      };

      const clickId = await makeDraft({ type: 'LINK_CLICKED', url: LINK_A });
      const quietId = await makeDraft({ type: 'QUIET', days: 30 });
      const freeId = await makeDraft({ type: 'FREE_OPEN_THRESHOLD', count: 5 });
      const annivId = await makeDraft({ type: 'SPECIAL_DATE', occasion: 'SIGNUP_ANNIVERSARY' });

      // Turn tracking off: LINK_CLICKED needs click tracking, QUIET & FREE_OPEN_THRESHOLD need open tracking, SPECIAL_DATE needs neither.
      await prisma.emailSettings.update({
        where: { publicationId: pubA },
        data: { trackOpens: false, trackClicks: false },
      });
      const preflight = (id: string) =>
        call('post', `/automations/${id}/preflight`, { expectedRevision: 2, intent: 'ACTIVATE' }).expect(200);

      expect((await preflight(clickId)).body.issues).toMatchObject([{ code: 'click_tracking_off', path: 'trigger' }]);
      expect((await preflight(quietId)).body.issues).toMatchObject([{ code: 'open_tracking_off', path: 'trigger' }]);
      expect((await preflight(freeId)).body.issues).toMatchObject([{ code: 'open_tracking_off', path: 'trigger' }]);
      expect((await preflight(annivId)).body).toMatchObject({ ready: true, issues: [] });

      // Turn tracking back on, simulate SES without events queue: all three report tracking_unavailable.
      await prisma.emailSettings.update({
        where: { publicationId: pubA },
        data: { trackOpens: true, trackClicks: true },
      });
      const mailConfig = app.get(EmailConfig);
      vi.spyOn(mailConfig, 'mode', 'get').mockReturnValue('ses');
      expect((await preflight(clickId)).body.issues).toMatchObject([{ code: 'tracking_unavailable', path: 'trigger' }]);
      expect((await preflight(quietId)).body.issues).toMatchObject([{ code: 'tracking_unavailable', path: 'trigger' }]);
      expect((await preflight(freeId)).body.issues).toMatchObject([{ code: 'tracking_unavailable', path: 'trigger' }]);
      expect((await preflight(annivId)).body).toMatchObject({ ready: true, issues: [] });

      // Non-supported SPECIAL_DATE occasion rejected with 400.
      const { body: bad } = await call('post', '/automations', { name: 'Bad date' }).expect(201);
      await call('put', `/automations/${bad.id}/draft`, {
        expectedRevision: 1,
        graph: {
          schemaVersion: 1,
          trigger: { type: 'SPECIAL_DATE', occasion: 'BIRTHDAY' },
          audience: { type: 'EVERYONE' },
          reEntry: 'ONCE',
          first: null,
          steps: [],
        },
      }).expect(400);
    });
  });

  describe('LINK_CLICKED', () => {
    it('matches any link, specific link, send scope and post scope; dedupes per delivery and link; ignores system links and pre-activation clicks', async () => {
      const sub = await makeReader(pubA);
      const post1 = await prisma.post.create({
        data: { publicationId: pubA, title: 'Post 1', slug: `p1-${randomUUID().slice(0, 8)}`, body: {} },
      });
      const post2 = await prisma.post.create({
        data: { publicationId: pubA, title: 'Post 2', slug: `p2-${randomUUID().slice(0, 8)}`, body: {} },
      });
      const nl1 = await makeNewsletter(pubA, { postId: post1.id, subscribers: [{ id: sub.id }] });
      const nl2 = await makeNewsletter(pubA, { postId: post2.id, subscribers: [{ id: sub.id }] });
      const unaccepted = await makeNewsletter(pubA, {
        subscribers: [{ id: sub.id, sentAt: null }],
      });

      const anyLink = await activateAutomation(pubA, { type: 'LINK_CLICKED', url: null }, { reEntry: 'EVERY_TIME' });
      const onlyLinkA = await activateAutomation(pubA, { type: 'LINK_CLICKED', url: LINK_A });
      const onlySend1 = await activateAutomation(pubA, { type: 'LINK_CLICKED', url: null, sendId: nl1.send.id });
      const onlyPost2 = await activateAutomation(pubA, { type: 'LINK_CLICKED', url: null, postId: post2.id });

      // Click BEFORE activation: ignored.
      await reportSes('Click', nl2.deliveries[0].messageId!, atOffset(-MINUTE), { link: LINK_A });
      expect(await prisma.automationSignal.count({ where: { publicationId: pubA } })).toBe(0);

      // System links (unsubscribe, preferences, confirmation), unknown messageId, and unaccepted delivery: ignored.
      for (const badLink of [
        'https://site.test/unsubscribe?t=1',
        'https://site.test/preferences',
        'https://site.test/confirm?token=abc',
        'https://site.test/v1/public/automation-confirmations',
      ]) {
        await reportSes('Click', nl1.deliveries[0].messageId!, atOffset(MINUTE), { link: badLink });
      }
      await reportSes('Click', 'unknown-test-message', atOffset(MINUTE), { link: LINK_A });
      await reportSes('Click', unaccepted.deliveries[0].messageId!, atOffset(MINUTE), { link: LINK_A });
      expect(await prisma.automationSignal.count({ where: { publicationId: pubA } })).toBe(0);

      // Real click on LINK_A in nl1 (post1): matches anyLink, onlyLinkA, onlySend1; NOT onlyPost2.
      await reportSes('Click', nl1.deliveries[0].messageId!, atOffset(2 * MINUTE), { link: LINK_A });
      // Duplicate and out-of-order click on the same delivery+link: still ONE signal per automation.
      await reportSes('Click', nl1.deliveries[0].messageId!, atOffset(5 * MINUTE), { link: LINK_A });
      await reportSes('Click', nl1.deliveries[0].messageId!, atOffset(1 * MINUTE), { link: LINK_A });

      const afterFirst = await prisma.automationSignal.findMany({
        where: { publicationId: pubA },
        orderBy: { createdAt: 'asc' },
      });
      expect(afterFirst.map((s) => s.automationId).toSorted()).toEqual(
        [anyLink.automationId, onlyLinkA.automationId, onlySend1.automationId].toSorted(),
      );

      // Clicking a DIFFERENT link (LINK_B) on the SAME delivery creates a second signal for anyLink & onlySend1.
      await reportSes('Click', nl1.deliveries[0].messageId!, atOffset(6 * MINUTE), { link: LINK_B });
      expect(await prisma.automationSignal.count({ where: { automationId: anyLink.automationId } })).toBe(2);
      expect(await prisma.automationSignal.count({ where: { automationId: onlyLinkA.automationId } })).toBe(1);
      expect(await prisma.automationSignal.count({ where: { automationId: onlySend1.automationId } })).toBe(2);

      // Clicking LINK_B on nl2 (post2): matches anyLink and onlyPost2.
      await reportSes('Click', nl2.deliveries[0].messageId!, atOffset(7 * MINUTE), { link: LINK_B });
      expect(await prisma.automationSignal.count({ where: { automationId: onlyPost2.automationId } })).toBe(1);

      await drainEngine(atOffset(8 * MINUTE));
      expect(await prisma.subscriberTag.count({ where: { subscriberId: sub.id, tagId: onlyLinkA.tagId } })).toBe(1);
      expect(await prisma.subscriberTag.count({ where: { subscriberId: sub.id, tagId: onlyPost2.tagId } })).toBe(1);
    });

    it('prevents self-trigger loops, indirect cycles, and enforces the causal chain depth cap across automation emails', async () => {
      const sub = await makeReader(pubA);
      // Create a chain of 5 automations: A -> B -> C -> D -> E, all sending an email.
      // A is triggered by LINK_A; B..E by LINK_CLICKED (any link).
      // Also check A -> A self-trigger and A -> B -> A indirect cycle.
      const autoA = await activateAutomation(pubA, { type: 'LINK_CLICKED', url: LINK_A }, { name: 'A', withEmail: true, reEntry: 'EVERY_TIME' });
      const autoB = await activateAutomation(pubA, { type: 'LINK_CLICKED', url: LINK_B }, { name: 'B', withEmail: true, reEntry: 'EVERY_TIME' });
      const autoC = await activateAutomation(pubA, { type: 'LINK_CLICKED', url: 'https://site.test/c' }, { name: 'C', withEmail: true, reEntry: 'EVERY_TIME' });
      const autoD = await activateAutomation(pubA, { type: 'LINK_CLICKED', url: 'https://site.test/d' }, { name: 'D', withEmail: true, reEntry: 'EVERY_TIME' });
      const autoE = await activateAutomation(pubA, { type: 'LINK_CLICKED', url: 'https://site.test/e' }, { name: 'E', withEmail: true, reEntry: 'EVERY_TIME' });

      // Start depth-0 enrollment in A via newsletter click on LINK_A.
      const nl = await makeNewsletter(pubA, { subscribers: [{ id: sub.id }] });
      await reportSes('Click', nl.deliveries[0].messageId!, atOffset(MINUTE), { link: LINK_A });
      await drainEngine(atOffset(2 * MINUTE));

      const deliveryOf = (automationId: string) =>
        prisma.automationDelivery.findFirstOrThrow({
          where: { automationId, subscriberId: sub.id, state: 'ACCEPTED' },
        });

      const delA = await deliveryOf(autoA.automationId);
      // Self-trigger: clicking LINK_A inside A's own email MUST NOT create a second signal for A!
      await reportSes('Click', delA.messageId!, atOffset(3 * MINUTE), { link: LINK_A, tag: delA.id });
      expect(await prisma.automationSignal.count({ where: { automationId: autoA.automationId } })).toBe(1);

      // Hop 1: A -> B (depth 1)
      await reportSes('Click', delA.messageId!, atOffset(4 * MINUTE), { link: LINK_B, tag: delA.id });
      await drainEngine(atOffset(5 * MINUTE));
      const delB = await deliveryOf(autoB.automationId);

      // Indirect loop: clicking LINK_A inside B's email MUST NOT re-trigger A!
      await reportSes('Click', delB.messageId!, atOffset(6 * MINUTE), { link: LINK_A, tag: delB.id });
      expect(await prisma.automationSignal.count({ where: { automationId: autoA.automationId } })).toBe(1);

      // Hop 2: B -> C (depth 2)
      await reportSes('Click', delB.messageId!, atOffset(7 * MINUTE), { link: 'https://site.test/c', tag: delB.id });
      await drainEngine(atOffset(8 * MINUTE));
      const delC = await deliveryOf(autoC.automationId);

      // Hop 3: C -> D (depth 3 == MAX_CLICK_CHAIN_DEPTH)
      await reportSes('Click', delC.messageId!, atOffset(9 * MINUTE), { link: 'https://site.test/d', tag: delC.id });
      await drainEngine(atOffset(10 * MINUTE));
      const delD = await deliveryOf(autoD.automationId);
      expect(MAX_CLICK_CHAIN_DEPTH).toBe(3);

      // Hop 4: D -> E (depth 4 > MAX_CLICK_CHAIN_DEPTH): BLOCKED!
      await reportSes('Click', delD.messageId!, atOffset(11 * MINUTE), { link: 'https://site.test/e', tag: delD.id });
      await drainEngine(atOffset(12 * MINUTE));
      expect(await prisma.automationSignal.count({ where: { automationId: autoE.automationId } })).toBe(0);
    });

    it('rechecks consent, do-not-send, segment eligibility and closed generation at admission', async () => {
      const seg = await prisma.segment.create({
        data: { publicationId: pubA, name: 'VIP', type: 'MANUAL' },
      });
      const unsub = await makeReader(pubA);
      const resub = await makeReader(pubA);
      const blocked = await makeReader(pubA);
      const outside = await makeReader(pubA);
      const inside = await makeReader(pubA);
      await prisma.segmentMember.createMany({
        data: [unsub, resub, blocked, inside].map((s) => ({
          publicationId: pubA,
          segmentId: seg.id,
          subscriberId: s.id,
        })),
      });
      const auto = await activateAutomation(
        pubA,
        { type: 'LINK_CLICKED', url: LINK_A },
        { audience: { type: 'SEGMENT', segmentId: seg.id } },
      );
      const nl = await makeNewsletter(pubA, {
        subscribers: [unsub, resub, blocked, outside, inside].map((s) => ({ id: s.id })),
      });

      for (const d of nl.deliveries) {
        await reportSes('Click', d.messageId!, atOffset(MINUTE), { link: LINK_A });
      }

      // Mutate eligibility BEFORE admission runs.
      await prisma.subscriber.update({ where: { id: unsub.id }, data: { status: 'UNSUBSCRIBED' } });
      await prisma.subscriber.update({ where: { id: resub.id }, data: { status: 'UNSUBSCRIBED' } });
      await prisma.subscriber.update({ where: { id: resub.id }, data: { status: 'ACTIVE' } });
      await prisma.$executeRaw`
        INSERT INTO do_not_send (publication_id, email_hash, reason)
        VALUES (${pubA}::uuid, ${emailHashSql(Prisma.sql`${pubA}::uuid`, Prisma.sql`${blocked.email}`)}, 'UNSUBSCRIBED'::"SubscriberStatus")
      `;

      await drainEngine(atOffset(2 * MINUTE));
      const signals = await prisma.automationSignal.findMany({ where: { automationId: auto.automationId } });
      const bySub = new Map(signals.map((s) => [s.subscriberId, s]));
      expect(bySub.get(unsub.id)).toMatchObject({ status: 'SKIPPED', skipReason: 'subscriber_not_active' });
      expect(bySub.get(resub.id)).toMatchObject({ status: 'SKIPPED', skipReason: 'consent_changed' });
      expect(bySub.get(blocked.id)).toMatchObject({ status: 'SKIPPED', skipReason: 'do_not_send' });
      expect(bySub.get(outside.id)).toMatchObject({ status: 'SKIPPED', skipReason: 'not_in_segment' });
      expect(bySub.get(inside.id)).toMatchObject({ status: 'ADMITTED', skipReason: null });
    });

    it('fires LINK_CLICKED for early buffered automation clicks on settle and skips sendId-scoped triggers for automation emails', async () => {
      const sub = await makeReader(pubA);
      const nl = await makeNewsletter(pubA, { subscribers: [{ id: sub.id }] });
      const senderAuto = await activateAutomation(pubA, { type: 'SIGNUP' }, { withEmail: true });
      const unscopedClick = await activateAutomation(pubA, { type: 'LINK_CLICKED', url: LINK_A });
      const sendScopedClick = await activateAutomation(pubA, {
        type: 'LINK_CLICKED',
        url: LINK_A,
        sendId: nl.send.id,
      });

      // Seed an enrollment and a SENDING delivery (messageId not saved yet).
      const run = await prisma.automationEnrollment.create({
        data: {
          publicationId: pubA,
          automationId: senderAuto.automationId,
          versionId: senderAuto.versionId,
          generationId: senderAuto.generationId,
          generation: 1,
          subscriberId: sub.id,
          consentEpoch: 0,
          eventKey: `signup:${sub.id}`,
          entryKind: 'SIGNAL',
          occurredAt: BASE_NOW,
          enteredAt: BASE_NOW,
          currentStepId: 'email_1',
          nextRunAt: null,
        },
      });
      const stepExec = await prisma.automationStepExecution.create({
        data: {
          publicationId: pubA,
          automationId: senderAuto.automationId,
          enrollmentId: run.id,
          stepId: 'email_1',
          stepType: 'EMAIL',
          resolvedVersionId: senderAuto.versionId,
          state: 'WAITING',
        },
      });
      const del = await prisma.automationDelivery.create({
        data: {
          publicationId: pubA,
          automationId: senderAuto.automationId,
          stepId: 'email_1',
          enrollmentId: run.id,
          executionId: stepExec.id,
          subscriberId: sub.id,
          state: 'UNKNOWN',
          nextAttemptAt: BASE_NOW,
          trackOpens: true,
          trackClicks: true,
        },
      });

      // Event arrives with delivery tag, proving acceptance and carrying a click on LINK_A.
      await reportSes('Click', `early-${randomUUID()}`, atOffset(2 * MINUTE), {
        link: LINK_A,
        tag: del.id,
        sentAt: BASE_NOW,
      });

      expect(await prisma.automationSignal.count({ where: { automationId: unscopedClick.automationId } })).toBe(1);
      expect(await prisma.automationSignal.count({ where: { automationId: sendScopedClick.automationId } })).toBe(0);
    });
  });

  describe('FREE_OPEN_THRESHOLD', () => {
    it('fires once on 5th distinct post-activation open while free, ignores repeats, pre-activation opens, paid opens and handles concurrent 4th+5th opens', async () => {
      const sub = await makeReader(pubA, { tier: 'FREE' });
      const paidUpgrader = await makeReader(pubA, { tier: 'FREE' });

      // Pre-activation history: 6 newsletters opened BEFORE activation (atOffset(-10*DAY) .. -5*DAY).
      const preSends = await Promise.all(
        Array.from({ length: 6 }, (_, i) =>
          makeNewsletter(pubA, {
            sentAt: atOffset(-(12 - i) * DAY),
            subscribers: [{ id: sub.id }],
          }),
        ),
      );
      for (const [i, nl] of preSends.entries()) {
        await reportSes('Open', nl.deliveries[0].messageId!, atOffset(-(10 - i) * DAY));
      }

      // Activate FREE_OPEN_THRESHOLD (count: 5) at BASE_NOW.
      const auto = await activateAutomation(
        pubA,
        { type: 'FREE_OPEN_THRESHOLD', count: 5 },
        { reEntry: 'EVERY_TIME', openedAt: BASE_NOW },
      );

      // Repeat open of a pre-activation email AFTER activation must NOT count!
      await reportSes('Open', preSends[0].deliveries[0].messageId!, atOffset(MINUTE));
      expect(await prisma.automationFreeOpen.count({ where: { subscriberId: sub.id } })).toBe(0);

      // Create 6 post-activation newsletters and 1 automation delivery for sub.
      const postSends = await Promise.all(
        Array.from({ length: 6 }, () =>
          makeNewsletter(pubA, { subscribers: [{ id: sub.id }, { id: paidUpgrader.id }] }),
        ),
      );

      // Open #1 (plus repeat opens of #1, including out-of-order): counts once!
      await reportSes('Open', postSends[0].deliveries[0].messageId!, atOffset(10 * MINUTE));
      await reportSes('Open', postSends[0].deliveries[0].messageId!, atOffset(20 * MINUTE));
      await reportSes('Open', postSends[0].deliveries[0].messageId!, atOffset(5 * MINUTE));

      // Open #2 while FREE.
      await reportSes('Open', postSends[1].deliveries[0].messageId!, atOffset(11 * MINUTE));

      // Upgrade to PAID temporarily, open #3 -> MUST NOT count!
      await prisma.subscriber.update({ where: { id: sub.id }, data: { tier: 'PAID' } });
      await reportSes('Open', postSends[2].deliveries[0].messageId!, atOffset(12 * MINUTE));
      expect(await prisma.automationFreeOpen.count({ where: { subscriberId: sub.id } })).toBe(2);

      // Downgrade back to FREE, open #4 -> count = 3 (still < 5).
      await prisma.subscriber.update({ where: { id: sub.id }, data: { tier: 'FREE' } });
      await reportSes('Open', postSends[3].deliveries[0].messageId!, atOffset(13 * MINUTE));
      expect(await prisma.automationSignal.count({ where: { automationId: auto.automationId } })).toBe(0);

      // Deterministic race: open #5 and #6 concurrently (taking distinct count 3 -> 4 -> 5)!
      await Promise.all([
        reportSes('Open', postSends[4].deliveries[0].messageId!, atOffset(14 * MINUTE)),
        reportSes('Open', postSends[5].deliveries[0].messageId!, atOffset(15 * MINUTE)),
      ]);
      expect(await prisma.automationSignal.count({ where: { automationId: auto.automationId, subscriberId: sub.id } })).toBe(1);

      // Another distinct automation email open after crossing: crossing is recorded ONCE per reader and threshold!
      const extraSend = await makeNewsletter(pubA, { subscribers: [{ id: sub.id }] });
      await reportSes('Open', extraSend.deliveries[0].messageId!, atOffset(25 * MINUTE));
      expect(await prisma.automationSignal.count({ where: { automationId: auto.automationId, subscriberId: sub.id } })).toBe(1);

      // paidUpgrader opens 5 distinct newsletters while FREE -> signal written, then upgrades to PAID BEFORE admission.
      for (let i = 0; i < 5; i += 1) {
        await reportSes('Open', postSends[i].deliveries[1].messageId!, atOffset((30 + i) * MINUTE));
      }
      await prisma.subscriber.update({ where: { id: paidUpgrader.id }, data: { tier: 'PAID' } });

      await drainEngine(atOffset(40 * MINUTE));
      const subSig = await prisma.automationSignal.findFirstOrThrow({
        where: { automationId: auto.automationId, subscriberId: sub.id },
      });
      const upgSig = await prisma.automationSignal.findFirstOrThrow({
        where: { automationId: auto.automationId, subscriberId: paidUpgrader.id },
      });
      expect(subSig.status).toBe('ADMITTED');
      expect(upgSig).toMatchObject({ status: 'SKIPPED', skipReason: 'subscriber_not_free' });
    });

    it('counts mixed newsletter + automation email opens and cleans up automation_free_opens on bulk segment delete', async () => {
      const sub = await makeReader(pubA, { tier: 'FREE' });
      const bulkSub = await makeReader(pubA, { tier: 'FREE' });
      const freeAuto = await activateAutomation(pubA, { type: 'FREE_OPEN_THRESHOLD', count: 5 });
      const welcomeAuto = await activateAutomation(pubA, { type: 'SIGNUP' }, { withEmail: true });

      // 4 newsletter opens for sub, 1 for bulkSub.
      const nls = await Promise.all(
        Array.from({ length: 4 }, () => makeNewsletter(pubA, { subscribers: [{ id: sub.id }, { id: bulkSub.id }] })),
      );
      for (let i = 0; i < 4; i += 1) {
        await reportSes('Open', nls[i].deliveries[0].messageId!, atOffset((i + 1) * MINUTE));
      }
      await reportSes('Open', nls[0].deliveries[1].messageId!, atOffset(MINUTE));
      expect(await prisma.automationSignal.count({ where: { automationId: freeAuto.automationId } })).toBe(0);
      expect(await prisma.automationFreeOpen.count({ where: { subscriberId: bulkSub.id } })).toBe(1);

      // 5th distinct open comes from an accepted automation email!
      await prisma.automationSignal.create({
        data: {
          publicationId: pubA,
          automationId: welcomeAuto.automationId,
          versionId: welcomeAuto.versionId,
          generationId: welcomeAuto.generationId,
          generation: 1,
          sourceKind: 'SIGNUP',
          eventKey: `signup:${sub.id}`,
          subscriberId: sub.id,
          consentEpoch: 0,
          occurredAt: BASE_NOW,
          availableAt: BASE_NOW,
        },
      });
      await drainEngine(atOffset(5 * MINUTE));
      const del = await prisma.automationDelivery.findFirstOrThrow({
        where: { automationId: welcomeAuto.automationId, subscriberId: sub.id, state: 'ACCEPTED' },
      });
      await reportSes('Open', del.messageId!, atOffset(6 * MINUTE), { tag: del.id });
      // Repeat open of the same automation email does not double count.
      await reportSes('Open', del.messageId!, atOffset(7 * MINUTE), { tag: del.id });
      expect(await prisma.automationSignal.count({ where: { automationId: freeAuto.automationId, subscriberId: sub.id } })).toBe(1);

      // Bulk delete cleans up automation_free_opens cleanly.
      const seg = await prisma.segment.create({
        data: { publicationId: pubA, name: 'DeleteMe', type: 'MANUAL' },
      });
      await prisma.segmentMember.create({
        data: { publicationId: pubA, segmentId: seg.id, subscriberId: bulkSub.id },
      });
      await call('post', `/segments/${seg.id}/bulk`, { action: 'delete', confirmed: true }).expect(200);
      expect(await prisma.automationFreeOpen.count({ where: { subscriberId: bulkSub.id } })).toBe(0);
    });
  });

  describe('QUIET', () => {
    it('scans active readers with full observable period + trackable delivery, respects episodes and resets on real open', async () => {
      const quietReader = await makeReader(pubA, { subscribedAt: atOffset(-45 * DAY) });
      const newReader = await makeReader(pubA, { subscribedAt: atOffset(-10 * DAY) });
      const noMailReader = await makeReader(pubA, { subscribedAt: atOffset(-45 * DAY) });
      const openerReader = await makeReader(pubA, { subscribedAt: atOffset(-45 * DAY) });
      const untrackedReader = await makeReader(pubA, { subscribedAt: atOffset(-45 * DAY) });
      const unsubReader = await makeReader(pubA, { subscribedAt: atOffset(-45 * DAY), status: 'UNSUBSCRIBED' });

      // Trackable delivery 10 days ago for quietReader, newReader, openerReader, unsubReader.
      const tracked = await makeNewsletter(pubA, {
        sentAt: atOffset(-10 * DAY),
        trackOpens: true,
        subscribers: [
          { id: quietReader.id },
          { id: newReader.id },
          { id: openerReader.id, openedAt: atOffset(-5 * DAY), lastOpenedAt: atOffset(-5 * DAY) },
          { id: unsubReader.id },
        ],
      });
      // Untracked delivery 10 days ago for untrackedReader (plus trackable 20 days ago -> gap in window!).
      await makeNewsletter(pubA, {
        sentAt: atOffset(-20 * DAY),
        trackOpens: true,
        subscribers: [{ id: untrackedReader.id }],
      });
      await makeNewsletter(pubA, {
        sentAt: atOffset(-10 * DAY),
        trackOpens: false,
        subscribers: [{ id: untrackedReader.id }],
      });
      expect(noMailReader.id).toBeTruthy();

      const auto = await activateAutomation(pubA, { type: 'QUIET', days: 30 }, { reEntry: 'EVERY_TIME' });

      // Day 0 scan: ONLY quietReader matches!
      await drainScans(BASE_NOW);
      let signals = await prisma.automationSignal.findMany({ where: { automationId: auto.automationId } });
      expect(signals.map((s) => s.subscriberId)).toEqual([quietReader.id]);

      // Admit and complete Episode 1.
      await drainEngine(BASE_NOW);

      // Day +1 and Day +2 scans: still SAME quiet episode -> NO second signal!
      await drainScans(atOffset(1 * DAY));
      await drainScans(atOffset(2 * DAY));
      expect(await prisma.automationSignal.count({ where: { automationId: auto.automationId } })).toBe(1);

      // Delayed historical open from BEFORE the quiet signal (-12 days) does NOT start a new episode!
      await reportSes('Open', tracked.deliveries[0].messageId!, atOffset(-12 * DAY), {
        receivedAt: atOffset(3 * DAY),
      });
      await drainScans(atOffset(3 * DAY));
      expect(await prisma.automationSignal.count({ where: { automationId: auto.automationId } })).toBe(1);

      // Real open AFTER the quiet signal (at Day +5) starts a new episode!
      const nl2 = await makeNewsletter(pubA, {
        sentAt: atOffset(4 * DAY),
        subscribers: [{ id: quietReader.id }],
      });
      await reportSes('Open', nl2.deliveries[0].messageId!, atOffset(5 * DAY));

      // Send another trackable email at Day +20 (unopened).
      await makeNewsletter(pubA, {
        sentAt: atOffset(20 * DAY),
        subscribers: [{ id: quietReader.id }],
      });

      // Day +34 (29 days since Day +5 open): NOT quiet yet.
      await drainScans(atOffset(34 * DAY));
      expect(await prisma.automationSignal.count({ where: { automationId: auto.automationId } })).toBe(1);

      // Day +35 (30 full days since Day +5 open): NEW quiet episode fires!
      await drainScans(atOffset(35 * DAY));
      signals = await prisma.automationSignal.findMany({
        where: { automationId: auto.automationId, subscriberId: quietReader.id },
        orderBy: { occurredAt: 'asc' },
      });
      expect(signals).toHaveLength(2);
      expect(signals[0].eventKey).not.toBe(signals[1].eventKey);
    });

    it('never counts periods with tracking off or interrupted as silence', async () => {
      const sub = await makeReader(pubA, { subscribedAt: atOffset(-60 * DAY) });
      await makeNewsletter(pubA, {
        sentAt: atOffset(-10 * DAY),
        trackOpens: true,
        subscribers: [{ id: sub.id }],
      });
      const auto = await activateAutomation(pubA, { type: 'QUIET', days: 30 });

      // Toggle trackOpens OFF then ON before the scan (interrupts open tracking!).
      await prisma.emailSettings.update({ where: { publicationId: pubA }, data: { trackOpens: false } });
      await prisma.emailSettings.update({ where: { publicationId: pubA }, data: { trackOpens: true } });

      // New trackable delivery after re-enabling tracking.
      await makeNewsletter(pubA, {
        sentAt: atOffset(5 * DAY),
        trackOpens: true,
        subscribers: [{ id: sub.id }],
      });

      // Scan on Day 0 (initializes observable_since = BASE_NOW because open_tracking_epoch > 0) and Day +29: NOT quiet!
      await drainScans(BASE_NOW);
      await drainScans(atOffset(29 * DAY));
      expect(await prisma.automationSignal.count({ where: { automationId: auto.automationId } })).toBe(0);

      // Day +30: full 30-day clean observable period since BASE_NOW with trackable delivery on Day +5 -> NOW quiet!
      await drainScans(atOffset(30 * DAY));
      expect(await prisma.automationSignal.count({ where: { automationId: auto.automationId } })).toBe(1);
    });

    it('excludes readers with opens_incomplete deliveries and readers who opened during a multi-day downtime gap', async () => {
      const gapOpener = await makeReader(pubA, { subscribedAt: atOffset(-45 * DAY) });
      const incompleteReader = await makeReader(pubA, { subscribedAt: atOffset(-45 * DAY) });
      const trulyQuiet = await makeReader(pubA, { subscribedAt: atOffset(-45 * DAY) });

      const nl = await makeNewsletter(pubA, {
        sentAt: atOffset(-10 * DAY),
        trackOpens: true,
        subscribers: [{ id: gapOpener.id }, { id: trulyQuiet.id }],
      });
      await makeNewsletter(pubA, {
        sentAt: atOffset(-10 * DAY),
        trackOpens: true,
        opensIncomplete: true,
        subscribers: [{ id: incompleteReader.id }],
      });

      const auto = await activateAutomation(pubA, { type: 'QUIET', days: 30 }, { openedAt: BASE_NOW });
      // Complete Day -1 watermark so Day 0..Day 4 are missed during downtime.
      await prisma.automationTriggerScan.create({
        data: {
          generationId: auto.generationId,
          publicationId: pubA,
          automationId: auto.automationId,
          triggerType: 'QUIET',
          watermarkDate: '2026-06-14',
          observableSince: new Date(0),
          nextRunAt: BASE_NOW,
        },
      });
      // Reader opens on Day +2 while the worker is down.
      await reportSes('Open', nl.deliveries[0].messageId!, atOffset(2 * DAY));

      // Worker wakes up on Day +4 and catches up June 15..19: only trulyQuiet fires (once).
      await drainScans(atOffset(4 * DAY));
      const signals = await prisma.automationSignal.findMany({ where: { automationId: auto.automationId } });
      expect(signals.map((s) => s.subscriberId)).toEqual([trulyQuiet.id]);
    });
  });

  describe('SPECIAL_DATE', () => {
    it('fires on first signup anniversary by publication timezone and clamps Feb 29 to Feb 28 in non-leap years', async () => {
      await prisma.publication.update({
        where: { id: pubA },
        data: { timezone: 'America/Los_Angeles' },
      });

      // Signed up 2024-02-29 14:00 PST (22:00Z) -> first anniversary is 2025-02-28 in America/Los_Angeles!
      const leapReader = await makeReader(pubA, {
        subscribedAt: new Date('2024-02-29T22:00:00.000Z'),
      });
      // Signed up 2024-03-01 02:00Z = 2024-02-29 18:00 PST -> ALSO 2024-02-29 local -> first anniversary 2025-02-28!
      const tzEdgeReader = await makeReader(pubA, {
        subscribedAt: new Date('2024-03-01T02:00:00.000Z'),
      });
      // Signed up 2024-03-01 08:00Z = 2024-03-01 00:00 PST -> first anniversary is 2025-03-01!
      const mar1Reader = await makeReader(pubA, {
        subscribedAt: new Date('2024-03-01T08:00:00.000Z'),
      });
      // Signed up 2 years earlier (2023-02-28) -> 2nd anniversary, MUST NOT fire!
      const twoYearReader = await makeReader(pubA, {
        subscribedAt: new Date('2023-02-28T20:00:00.000Z'),
      });
      // Past anniversary (2024-02-27 -> 2025-02-27, before activation on 2025-02-28) -> MUST NOT fire!
      const pastReader = await makeReader(pubA, {
        subscribedAt: new Date('2024-02-27T20:00:00.000Z'),
      });

      const feb28LaMorning = new Date('2025-02-28T16:00:00.000Z'); // 08:00 PST on 2025-02-28
      const auto = await activateAutomation(
        pubA,
        { type: 'SPECIAL_DATE', occasion: 'SIGNUP_ANNIVERSARY' },
        { openedAt: feb28LaMorning },
      );

      // Scan on 2025-02-28 PST: leapReader & tzEdgeReader fire once; mar1, twoYear, past do NOT.
      await drainScans(feb28LaMorning);
      const feb28Signals = await prisma.automationSignal.findMany({ where: { automationId: auto.automationId } });
      expect(feb28Signals.map((s) => s.subscriberId).toSorted()).toEqual([leapReader.id, tzEdgeReader.id].toSorted());
      expect(twoYearReader.id).toBeTruthy();
      expect(pastReader.id).toBeTruthy();

      // Still 2025-02-28 in LA at 2025-03-01T07:59:59Z (23:59:59 PST): mar1Reader must NOT fire yet!
      await drainScans(new Date('2025-03-01T07:59:59.000Z'));
      expect(await prisma.automationSignal.count({ where: { automationId: auto.automationId } })).toBe(2);

      // At 2025-03-01T08:00:00Z (00:00:00 PST on 2025-03-01): mar1Reader fires!
      await drainScans(new Date('2025-03-01T08:00:00.000Z'));
      const allSignals = await prisma.automationSignal.findMany({ where: { automationId: auto.automationId } });
      expect(allSignals.map((s) => s.subscriberId).toSorted()).toEqual(
        [leapReader.id, tzEdgeReader.id, mar1Reader.id].toSorted(),
      );

      // Repeat scan on same day is harmless (0 new signals).
      await drainScans(new Date('2025-03-01T15:00:00.000Z'));
      expect(await prisma.automationSignal.count({ where: { automationId: auto.automationId } })).toBe(3);

      // Next year (2026-02-28): leapReader's 2nd anniversary MUST NOT fire!
      await prisma.automationTriggerScan.update({
        where: { generationId: auto.generationId },
        data: { watermarkDate: '2026-02-27', nextRunAt: new Date('2026-02-28T08:00:00.000Z') },
      });
      await drainScans(new Date('2026-02-28T16:00:00.000Z'));
      expect(await prisma.automationSignal.count({ where: { automationId: auto.automationId } })).toBe(3);

      // Invalid publication timezone falls back to UTC cleanly.
      await prisma.publication.update({ where: { id: pubB }, data: { timezone: 'Invalid/Zone' } });
      const utcReader = await makeReader(pubB, { subscribedAt: new Date('2025-06-15T00:30:00.000Z') });
      const utcAuto = await activateAutomation(
        pubB,
        { type: 'SPECIAL_DATE', occasion: 'SIGNUP_ANNIVERSARY' },
        { openedAt: BASE_NOW },
      );
      await drainScans(BASE_NOW);
      const utcSignals = await prisma.automationSignal.findMany({ where: { automationId: utcAuto.automationId } });
      expect(utcSignals.map((s) => s.subscriberId)).toEqual([utcReader.id]);
      expect(utcSignals[0].context).toMatchObject({ timeZone: 'UTC', localDate: '2026-06-15' });
    });
  });

  describe('scans: multi-day gap, multi-worker concurrency, crash/resume, tenant isolation and 50,000-reader benchmark', () => {
    it('catches up across a multi-day downtime gap in chunks, handles two concurrent workers, and resumes safely after a crash', async () => {
      // Seed 6 readers whose first anniversaries fall on consecutive days (June 16..20) + 3 on June 16 for chunking.
      const day16Readers = await Promise.all(
        Array.from({ length: 5 }, () => makeReader(pubA, { subscribedAt: new Date('2025-06-16T10:00:00.000Z') })),
      );
      const day18Reader = await makeReader(pubA, { subscribedAt: new Date('2025-06-18T10:00:00.000Z') });
      const day20Reader = await makeReader(pubA, { subscribedAt: new Date('2025-06-20T10:00:00.000Z') });

      const auto = await activateAutomation(
        pubA,
        { type: 'SPECIAL_DATE', occasion: 'SIGNUP_ANNIVERSARY' },
        { openedAt: new Date('2026-06-15T12:00:00.000Z') },
      );

      // Complete Day 15 normally.
      await drainScans(new Date('2026-06-15T12:00:00.000Z'));
      let scanState = await prisma.automationTriggerScan.findUniqueOrThrow({
        where: { generationId: auto.generationId },
      });
      expect(scanState.watermarkDate).toBe('2026-06-15');

      // Simulate 5 days of downtime -> wake up on June 20!
      const wakeUp = new Date('2026-06-20T14:00:00.000Z');
      // Process ONLY 1 chunk of 2 readers on Day 16, then simulate a worker crash with a stuck lease!
      const worker1 = scanner(() => wakeUp);
      await worker1.runPass(wakeUp, { chunkSize: 2, chunksPerPass: 1 });
      scanState = await prisma.automationTriggerScan.findUniqueOrThrow({
        where: { generationId: auto.generationId },
      });
      expect(scanState.activeDate).toBe('2026-06-16');
      expect(scanState.cursorSubscriberId).toBeTruthy();
      expect(await prisma.automationSignal.count({ where: { automationId: auto.automationId } })).toBe(2);

      // Simulate crash: leave a live lease that expires at wakeUp + 2 min.
      await prisma.automationTriggerScan.update({
        where: { generationId: auto.generationId },
        data: { leaseToken: randomUUID(), leasedUntil: atOffset(2 * MINUTE, wakeUp) },
      });
      // While lease is active, another worker skips it (0 work done).
      expect(await scanner(() => atOffset(MINUTE, wakeUp)).runPass(atOffset(MINUTE, wakeUp), { chunkSize: 2 })).toBe(0);

      // After lease expiry, two workers race concurrently to finish catch-up across June 16..20!
      const afterExpiry = atOffset(3 * MINUTE, wakeUp);
      const wA = scanner(() => afterExpiry);
      const wB = scanner(() => afterExpiry);
      for (let i = 0; i < 20; i += 1) {
        const [a, b] = await Promise.all([
          wA.runPass(afterExpiry, { chunkSize: 2, chunksPerPass: 1 }),
          wB.runPass(afterExpiry, { chunkSize: 2, chunksPerPass: 1 }),
        ]);
        if (a === 0 && b === 0) break;
      }

      const finalScan = await prisma.automationTriggerScan.findUniqueOrThrow({
        where: { generationId: auto.generationId },
      });
      expect(finalScan.watermarkDate).toBe('2026-06-20');
      expect(finalScan.activeDate).toBeNull();
      expect(finalScan.cursorSubscriberId).toBeNull();

      const allSignals = await prisma.automationSignal.findMany({ where: { automationId: auto.automationId } });
      expect(allSignals.map((s) => s.subscriberId).toSorted()).toEqual(
        [...day16Readers.map((r) => r.id), day18Reader.id, day20Reader.id].toSorted(),
      );
    });

    it('enforces strict tenant isolation across all four engagement triggers', async () => {
      const subA = await makeReader(pubA, { subscribedAt: new Date('2025-06-15T10:00:00.000Z') });
      const subB = await makeReader(pubB, { subscribedAt: new Date('2025-06-15T10:00:00.000Z') });

      const clickA = await activateAutomation(pubA, { type: 'LINK_CLICKED', url: LINK_A });
      const freeA = await activateAutomation(pubA, { type: 'FREE_OPEN_THRESHOLD', count: 1 });
      const quietA = await activateAutomation(pubA, { type: 'QUIET', days: 30 });
      const annivA = await activateAutomation(pubA, { type: 'SPECIAL_DATE', occasion: 'SIGNUP_ANNIVERSARY' });

      // Activity happens ONLY in pubB!
      const nlB = await makeNewsletter(pubB, {
        sentAt: atOffset(-10 * DAY),
        subscribers: [{ id: subB.id }],
      });
      await reportSes('Click', nlB.deliveries[0].messageId!, atOffset(MINUTE), { link: LINK_A });
      await reportSes('Open', nlB.deliveries[0].messageId!, atOffset(2 * MINUTE));
      await drainScans(BASE_NOW);

      // pubA automations must receive ZERO signals for subB (only annivA matches subA in pubA).
      expect(await prisma.automationSignal.count({ where: { automationId: clickA.automationId } })).toBe(0);
      expect(await prisma.automationSignal.count({ where: { automationId: freeA.automationId } })).toBe(0);
      expect(await prisma.automationSignal.count({ where: { automationId: quietA.automationId } })).toBe(0);
      const annivSigs = await prisma.automationSignal.findMany({ where: { automationId: annivA.automationId } });
      expect(annivSigs.map((s) => s.subscriberId)).toEqual([subA.id]);
    });

    it('scans 50,000 readers in bounded chunks without loading them into memory', async () => {
      const COUNT = 50_000;
      const OPENED_COUNT = 500;
      const EXPECTED_QUIET = COUNT - OPENED_COUNT;
      const subDate = atOffset(-45 * DAY);
      const sendDate = atOffset(-10 * DAY);
      const recentOpenDate = atOffset(-5 * DAY);

      const send = await prisma.emailSend.create({
        data: {
          publicationId: pubA,
          subject: '50k benchmark issue',
          audience: 'EVERYONE',
          status: 'SENT',
          sentCount: COUNT,
          trackOpens: true,
          trackClicks: true,
          startedAt: sendDate,
          completedAt: sendDate,
        },
      });

      // Fast two-step set-based seed directly inside PostgreSQL (avoids same-statement FK slowdown).
      const prefix = randomUUID().slice(0, 8);
      await prisma.$executeRaw`
        INSERT INTO subscribers (
          id, publication_id, email, status, tier, source, subscribed_at, created_at, updated_at
        )
        SELECT
          (${prefix} || '-0000-7000-8000-' || lpad(to_hex(g), 12, '0'))::uuid,
          ${pubA}::uuid,
          'bench-' || g::text || '@' || ${runId}::text || '.test',
          'ACTIVE'::"SubscriberStatus",
          'FREE'::"SubscriberTier",
          'WEBSITE'::"SubscriberSource",
          ${subDate}::timestamptz,
          ${subDate}::timestamptz,
          ${subDate}::timestamptz
        FROM generate_series(1, ${COUNT}) AS g
      `;
      await prisma.$executeRaw`
        INSERT INTO email_deliveries (send_id, subscriber_id, sent_at, opened_at, last_opened_at, created_at)
        SELECT
          ${send.id}::uuid,
          (${prefix} || '-0000-7000-8000-' || lpad(to_hex(g), 12, '0'))::uuid,
          ${sendDate}::timestamptz,
          CASE WHEN g <= ${OPENED_COUNT} THEN ${recentOpenDate}::timestamptz ELSE NULL END,
          CASE WHEN g <= ${OPENED_COUNT} THEN ${recentOpenDate}::timestamptz ELSE NULL END,
          ${sendDate}::timestamptz
        FROM generate_series(1, ${COUNT}) AS g
      `;

      const auto = await activateAutomation(pubA, { type: 'QUIET', days: 30 });

      try {
        const start = performance.now();
        const passes = await drainScans(BASE_NOW);
        const elapsedMs = Math.round(performance.now() - start);
        console.info(`[5c benchmark] 50,000-reader QUIET scan finished in ${elapsedMs}ms (${passes} passes)`);

        const signalCount = await prisma.automationSignal.count({
          where: { publicationId: pubA, automationId: auto.automationId },
        });
        expect(signalCount).toBe(EXPECTED_QUIET);
        expect(passes).toBeGreaterThanOrEqual(5); // 50,000 / (1,000 * 10 chunks/pass) = 5+ passes

        const scanState = await prisma.automationTriggerScan.findUniqueOrThrow({
          where: { generationId: auto.generationId },
        });
        expect(scanState.watermarkDate).toBe('2026-06-15');
        expect(scanState.activeDate).toBeNull();
        expect(scanState.cursorSubscriberId).toBeNull();

        // Re-scanning the same day does 0 work and creates 0 duplicates.
        expect(await scanner(() => BASE_NOW).runPass(BASE_NOW)).toBe(0);
        expect(
          await prisma.automationSignal.count({
            where: { publicationId: pubA, automationId: auto.automationId },
          }),
        ).toBe(EXPECTED_QUIET);
      } finally {
        // Set-based cleanup avoids slow row-by-row FK cascades in afterAll.
        await prisma.$executeRaw`DELETE FROM automation_signals WHERE publication_id = ${pubA}::uuid`;
        await prisma.$executeRaw`DELETE FROM email_deliveries WHERE send_id = ${send.id}::uuid`;
        await prisma.$executeRaw`DELETE FROM subscribers WHERE publication_id = ${pubA}::uuid`;
      }
    }, 120_000);
  });
});
