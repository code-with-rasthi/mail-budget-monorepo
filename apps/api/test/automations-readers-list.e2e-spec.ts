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
import { ATTENTION_REASONS, describeAttentionReason } from '../src/automations/automation-attention.js';
import { AutomationDiagnosticsService } from '../src/automations/automation-diagnostics.service.js';
import { AutomationExecutionService } from '../src/automations/automation-execution.service.js';
import { AutomationSendingService } from '../src/automations/automation-sending.service.js';
import { AUTOMATIONS_CLOCK } from '../src/automations/automations.service.js';
import type { WorkflowGraph, WorkflowStep } from '../src/automations/workflow.schemas.js';
import type { Env } from '../src/config/env.js';
import { editorModule } from '../src/documents/editor-source.js';
import { noteQueueRead } from '../src/email/email-event-reading.js';
import { EmailEventsService } from '../src/email/email-events.service.js';
import { NewsletterRenderer, type WelcomeRenderInput } from '../src/email/newsletter-renderer.js';
import { PublicationMailService } from '../src/email/publication-mail.service.js';
import { Prisma } from '../src/generated/prisma/client.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';

const runId = `r7b${Date.now().toString(36)}`;
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const origin = process.env.WEB_ORIGIN ?? 'http://localhost:3000';
const T0 = new Date('2026-05-04T10:00:00.000Z'); // Monday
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
  renderWelcome: (input: WelcomeRenderInput) =>
    Promise.resolve(renderWelcomeEmail(input.welcome, input.publication, input.baseUrl)),
};

type User = 'OWNER' | 'EDITOR' | 'WRITER' | 'OTHER';
type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
type Flow = { automationId: string; versionId: string; generationId: string };

describe('Automations slice 7b: readers list, diagnostics and operations (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let admission: AutomationAdmissionService;
  let engine: AutomationExecutionService;
  let sender: AutomationSendingService;
  let diagnostics: AutomationDiagnosticsService;
  let events: EmailEventsService;
  let mail: PublicationMailService;
  let mailbox: InMemoryMailTransport;

  const users = {} as Record<User, { id: string; cookie: string }>;
  let pub = '';
  let other = '';
  let now = T0;
  let dispatch = true;
  let admissionOn = true;
  let people = 0;

  const call = (
    method: Method,
    path: string,
    body?: object,
    opts: { user?: User; key?: string; ifMatch?: string; publicationId?: string } = {},
  ) => {
    const req = request(app.getHttpServer())
      [method](`/v1/publications/${opts.publicationId ?? pub}${path}`)
      .set('Cookie', users[opts.user ?? 'EDITOR'].cookie)
      .set('Origin', origin)
      .set('Idempotency-Key', opts.key ?? randomUUID());
    if (opts.ifMatch) req.set('If-Match', opts.ifMatch);
    return req.send(body);
  };

  const reader = (data: Partial<Prisma.SubscriberUncheckedCreateInput> = {}) =>
    prisma.subscriber.create({
      data: {
        publicationId: pub,
        email: `reader-${++people}@${runId}.test`,
        name: `Reader ${people}`,
        source: 'WEBSITE',
        subscribedAt: later(-10 * DAY),
        ...data,
      },
    });

  const drain = async () => {
    for (let busy = true; busy; ) {
      busy = false;
      while (await admission.runPass(now)) busy = true;
      while (await engine.runPass(now)) busy = true;
      while (await sender.work(now)) busy = true;
    }
  };

  const createWelcomeFlow = async (opts: {
    name?: string;
    modifySteps?: (steps: WorkflowStep[]) => WorkflowStep[];
    graphPatch?: Partial<WorkflowGraph>;
    activateViaApi?: boolean;
  } = {}): Promise<Flow & { revision: number; graph: WorkflowGraph }> => {
    const { body: created } = await call('post', '/automations', {
      name: opts.name ?? `Flow ${++people}`,
      starterKey: 'welcome-new-readers',
    }).expect(201);
    const automationId = created.id as string;
    let revision = created.revision as number;
    let graph = created.graph as WorkflowGraph;

    if (opts.modifySteps || opts.graphPatch) {
      const steps = opts.modifySteps ? opts.modifySteps(graph.steps) : graph.steps;
      const updatedGraph = { ...graph, steps, first: steps[0]?.id ?? null, ...opts.graphPatch };
      const { body: saved } = await call('put', `/automations/${automationId}/draft`, {
        expectedRevision: revision,
        graph: updatedGraph,
      }).expect(200);
      revision = saved.revision as number;
      graph = saved.graph as WorkflowGraph;
    }

    if (opts.activateViaApi !== false) {
      const { body: pre } = await call('post', `/automations/${automationId}/preflight`, {
        expectedRevision: revision,
        intent: 'ACTIVATE',
      }).expect(200);
      expect(pre.ready).toBe(true);
      const { body: act } = await call('post', `/automations/${automationId}/activate`, {
        expectedRevision: revision,
        confirmationId: pre.confirmationId,
        audience: 'FUTURE',
      }).expect(200);
      return {
        automationId,
        versionId: act.liveVersion.id as string,
        generationId: act.generation.id as string,
        revision: act.revision as number,
        graph,
      };
    }

    const { id: versionId } = await prisma.automationVersion.create({
      data: {
        publicationId: pub,
        automationId,
        number: 1,
        schemaVersion: 1,
        sourceRevision: revision,
        graph: graph as unknown as Prisma.InputJsonObject,
        triggerType: graph.trigger.type,
      },
    });
    await prisma.automation.update({
      where: { id: automationId },
      data: { state: 'ON', liveVersionId: versionId, firstActivatedAt: now, lastActivatedAt: now },
    });
    const { id: generationId } = await prisma.automationActivationGeneration.create({
      data: {
        publicationId: pub,
        automationId,
        generation: 1,
        versionId,
        triggerType: graph.trigger.type,
        openedAt: now,
      },
    });
    return { automationId, versionId, generationId, revision, graph };
  };

  const enter = async (
    f: Flow,
    sub: { id: string; automationConsentEpoch?: number },
    extra: Partial<Prisma.AutomationEnrollmentUncheckedCreateInput> = {},
  ) => {
    const version = await prisma.automationVersion.findUniqueOrThrow({
      where: { id: f.versionId },
      select: { graph: true },
    });
    const graph = version.graph as unknown as WorkflowGraph;
    return prisma.automationEnrollment.create({
      data: {
        publicationId: pub,
        automationId: f.automationId,
        versionId: f.versionId,
        generationId: f.generationId,
        generation: 1,
        subscriberId: sub.id,
        consentEpoch: sub.automationConsentEpoch ?? 0,
        eventKey: `event:${randomUUID()}`,
        entryKind: 'SIGNAL',
        occurredAt: now,
        enteredAt: now,
        currentStepId: graph.first,
        nextRunAt: now,
        ...extra,
      },
    });
  };

  const listReaders = (
    automationId: string,
    qs = '',
    opts: { user?: User; publicationId?: string } = {},
  ) => call('get', `/automations/${automationId}/readers${qs ? `?${qs}` : ''}`, undefined, opts);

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
    diagnostics = app.get(AutomationDiagnosticsService);
    events = app.get(EmailEventsService);
    mail = app.get(PublicationMailService);
    mailbox = app.get(MailTransport) as InMemoryMailTransport;

    const config = app.get<ConfigService<Env, true>>(ConfigService);
    const realGet = config.get.bind(config) as (key: string, options?: object) => unknown;
    vi.spyOn(config, 'get').mockImplementation(((key: string, options?: object) => {
      if (key === 'AUTOMATIONS_DISPATCH_ENABLED') return dispatch;
      if (key === 'AUTOMATIONS_ADMISSION_ENABLED') return admissionOn;
      return realGet(key, options);
    }) as typeof config.get);

    for (const user of ['OWNER', 'EDITOR', 'WRITER', 'OTHER'] as const) {
      const res = await request(app.getHttpServer())
        .post('/v1/auth/signup')
        .send({ email: `${user.toLowerCase()}@${runId}.test`, password: 'a-long-enough-password', name: user })
        .expect(201);
      const cookie = (res.headers['set-cookie'] as unknown as string[])
        .find((c) => c.startsWith('mb_access='))!
        .split(';')[0];
      users[user] = { id: res.body.id, cookie };
    }

    const mkPub = async (user: User, suffix: string, timezone = 'UTC') => {
      const { body } = await request(app.getHttpServer())
        .post('/v1/publications')
        .set('Cookie', users[user].cookie)
        .set('Origin', origin)
        .send({ name: `${runId} ${suffix}`, slug: `${runId}-${suffix}` })
        .expect(201);
      const address = {
        street: '18 Test Lane',
        city: 'Melbourne',
        region: 'VIC',
        postalCode: '3175',
        country: 'Australia',
      };
      await call('put', '/mailing-address', { address }, { user, publicationId: body.id }).expect(200);
      if (timezone !== 'UTC') {
        await prisma.publication.update({ where: { id: body.id }, data: { timezone } });
      }
      return body.id as string;
    };

    pub = await mkPub('OWNER', 'alpha');
    other = await mkPub('OTHER', 'beta');
    await prisma.publicationMember.createMany({
      data: [
        { publicationId: pub, userId: users.EDITOR.id, role: 'EDITOR' },
        { publicationId: pub, userId: users.WRITER.id, role: 'WRITER' },
      ],
    });
  });

  const clean = async () => {
    const where = { publicationId: { in: [pub, other] } };
    await prisma.automationUnmatchedEvent.deleteMany({ where });
    await prisma.automationObservation.deleteMany({ where });
    await prisma.automationClick.deleteMany({ where });
    await prisma.automationDelivery.deleteMany({ where });
    await prisma.automationStepExecution.deleteMany({ where });
    await prisma.automationEnrollment.deleteMany({ where });
    await prisma.automationBatchMember.deleteMany({ where });
    await prisma.automationBatch.deleteMany({ where });
    await prisma.automationSignal.deleteMany({ where });
    await prisma.automationFormProofTarget.deleteMany({ where });
    await prisma.automationFormProof.deleteMany({ where });
    await prisma.automationFormEvent.deleteMany({ where });
    await prisma.automationEngagement.deleteMany({ where });
    await prisma.automationTestMessage.deleteMany({ where });
    await prisma.automationTestRun.deleteMany({ where });
    await prisma.automation.deleteMany({ where });
    await prisma.segment.deleteMany({ where });
    await prisma.paidPlan.deleteMany({ where });
    await prisma.tag.deleteMany({ where });
    await prisma.subscriber.deleteMany({ where });
    await prisma.doNotSend.deleteMany({ where });
    await prisma.publication.update({ where: { id: pub }, data: { timezone: 'UTC' } });
    await prisma.emailSettings.update({
      where: { publicationId: pub },
      data: {
        trackOpens: true,
        trackClicks: true,
        mailingAddress: '18 Test Lane\nMelbourne, VIC 3175\nAustralia',
      },
    });
    mailbox.clear();
    now = T0;
    dispatch = true;
    admissionOn = true;
  };

  beforeEach(clean);

  afterAll(async () => {
    await clean();
    await prisma.publication.deleteMany({ where: { id: { in: [pub, other] } } });
    await prisma.user.deleteMany({ where: { id: { in: Object.values(users).map((u) => u.id) } } });
    await app.close();
  });

  describe('GET A/readers', () => {
    it('pages stably without gaps or repeats while readers enter and leave', async () => {
      const f = await createWelcomeFlow();
      const subs = [];
      for (let i = 0; i < 7; i += 1) {
        now = later(i * MINUTE);
        const s = await reader({ name: `Person ${i}`, email: `p${i}@${runId}.test` });
        subs.push(s);
        await enter(f, s, { enteredAt: now, occurredAt: now });
      }
      await drain();

      // Fetch page 1 (limit 3) -> gets newest 3: Person 6, 5, 4
      const p1 = await listReaders(f.automationId, 'limit=3').expect(200);
      expect(p1.headers['cache-control']).toBe('private, no-store');
      expect(p1.body.items.map((i: { subscriber: { name: string } }) => i.subscriber.name)).toEqual([
        'Person 6',
        'Person 5',
        'Person 4',
      ]);
      expect(p1.body.nextCursor).toEqual(expect.any(String));

      // While paging: a new reader enters (Person 7, newer than page 1),
      // Person 4 (the cursor row) is taken out, and Person 2 (on page 2) is deleted.
      now = later(20 * MINUTE);
      const newcomer = await reader({ name: 'Person 7', email: `p7@${runId}.test` });
      await enter(f, newcomer, { enteredAt: now, occurredAt: now });
      await drain();

      const cursorItem = p1.body.items[2];
      await call('delete', `/automations/${f.automationId}/readers/${cursorItem.enrollmentId}`, undefined, {
        ifMatch: `"${cursorItem.revision}"`,
      }).expect(200);
      await prisma.subscriber.delete({ where: { id: subs[2].id } });

      // Page 2 resumes strictly before cursor (Person 4): gets Person 3, 1, 0 — no duplicates, no skipped Person 3!
      const p2 = await listReaders(f.automationId, `limit=3&cursor=${encodeURIComponent(p1.body.nextCursor)}`).expect(200);
      expect(p2.body.items.map((i: { subscriber: { name: string } }) => i.subscriber.name)).toEqual([
        'Person 3',
        'Person 1',
        'Person 0',
      ]);
      expect(p2.body.nextCursor).toBeNull();
    });

    it('searches by name or email with SQL special characters treated literally', async () => {
      const f = await createWelcomeFlow();
      const sPercent = await reader({ name: '100% Real_Name \\ Slash', email: `pct+tag@${runId}.test` });
      const sQuote = await reader({ name: "O'Connor \"Quote\"", email: `o_connor@${runId}.test` });
      const sPlain = await reader({ name: 'Plain Jane', email: `plain@${runId}.test` });
      const sUnicode = await reader({ name: 'Renée Café', email: `renee@${runId}.test` });
      for (const s of [sPercent, sQuote, sPlain, sUnicode]) {
        await enter(f, s);
      }
      await drain();

      const byPercent = (await listReaders(f.automationId, `search=${encodeURIComponent('100%')}`).expect(200)).body;
      expect(byPercent.items.map((i: { subscriber: { id: string } }) => i.subscriber.id)).toEqual([sPercent.id]);

      const byUnderscore = (await listReaders(f.automationId, `search=${encodeURIComponent('real_name')}`).expect(200)).body;
      expect(byUnderscore.items.map((i: { subscriber: { id: string } }) => i.subscriber.id)).toEqual([sPercent.id]);

      const byBackslash = (await listReaders(f.automationId, `search=${encodeURIComponent('\\ Slash')}`).expect(200)).body;
      expect(byBackslash.items.map((i: { subscriber: { id: string } }) => i.subscriber.id)).toEqual([sPercent.id]);

      const byPlusEmail = (await listReaders(f.automationId, `search=${encodeURIComponent('pct+tag@')}`).expect(200)).body;
      expect(byPlusEmail.items.map((i: { subscriber: { id: string } }) => i.subscriber.id)).toEqual([sPercent.id]);

      const byQuote = (await listReaders(f.automationId, `search=${encodeURIComponent("O'Connor")}`).expect(200)).body;
      expect(byQuote.items.map((i: { subscriber: { id: string } }) => i.subscriber.id)).toEqual([sQuote.id]);

      const byUnicode = (await listReaders(f.automationId, `search=${encodeURIComponent('café')}`).expect(200)).body;
      expect(byUnicode.items.map((i: { subscriber: { id: string } }) => i.subscriber.id)).toEqual([sUnicode.id]);
    });

    it('never promises an email behind an undecided check and says a check comes first', async () => {
      const f = await createWelcomeFlow({
        modifySteps: (steps) => {
          const [e1, w1, e2, , e3] = steps;
          return [
            { ...e1, next: w1.id } as WorkflowStep,
            { ...w1, next: 'check_paid' } as WorkflowStep,
            { id: 'check_paid', type: 'CHECK', rule: { type: 'PAID', planId: null }, yes: e2.id, no: e3.id },
            { ...e2, next: null } as WorkflowStep,
            { ...e3, next: null } as WorkflowStep,
          ];
        },
      });
      const sub = await reader({ name: 'Undecided Reader' });
      await enter(f, sub);
      await drain();

      const { body } = await listReaders(f.automationId).expect(200);
      expect(body.items).toHaveLength(1);
      expect(body.items[0]).toMatchObject({
        subscriber: { id: sub.id, name: 'Undecided Reader', email: sub.email },
        currentStep: { stepId: 'wait_1', type: 'WAIT' },
        nextEmail: null,
        nextStep: { type: 'CHECK', stepId: 'check_paid', dueAt: later(2 * DAY).toISOString() },
        status: 'WAITING',
        waitingReason: 'check_comes_first',
        waitingMessage: 'A check comes first. It decides what happens next.',
        hold: null,
        allowedActions: ['TAKE_OUT'],
      });
    });

    it('computes waits with useReaderTimezone fallback and DST transitions accurately', async () => {
      // 2026-03-07 -> 2026-03-08 is US DST spring-forward in America/New_York (02:00 -> 03:00).
      await prisma.publication.update({ where: { id: pub }, data: { timezone: 'America/New_York' } });
      now = new Date('2026-03-07T15:00:00.000Z'); // 10:00 EST on Saturday
      const f = await createWelcomeFlow({
        modifySteps: (steps) => {
          const [e1, , e2] = steps;
          return [
            { ...e1, next: 'wait_dst' } as WorkflowStep,
            {
              id: 'wait_dst',
              type: 'WAIT',
              amount: 1,
              unit: 'DAY',
              localTime: '02:30',
              useReaderTimezone: true,
              next: e2.id,
            },
            { ...e2, next: null } as WorkflowStep,
          ];
        },
      });
      const sub = await reader();
      await enter(f, sub);
      await drain();

      const { body } = await listReaders(f.automationId).expect(200);
      expect(body.items).toHaveLength(1);
      // 2026-03-08 02:30 doesn't exist in America/New_York -> jumps forward to 03:00 EDT = 07:00Z.
      expect(body.items[0]).toMatchObject({
        timeZone: 'America/New_York',
        timeZoneSource: 'publication',
        nextEmail: {
          stepId: 'email_2',
          dueAt: '2026-03-08T07:00:00.000Z',
        },
        status: 'WAITING',
        allowedActions: ['SEND_NEXT', 'TAKE_OUT'],
      });

      // Changing the publication timezone afterwards does not move an already-started wait.
      await prisma.publication.update({ where: { id: pub }, data: { timezone: 'Europe/London' } });
      const { body: afterTzChange } = await listReaders(f.automationId).expect(200);
      expect(afterTzChange.items[0]).toMatchObject({
        timeZone: 'America/New_York',
        timeZoneSource: 'publication',
        nextEmail: { stepId: 'email_2', dueAt: '2026-03-08T07:00:00.000Z' },
      });

      // Now test DST fall-back repeat (2026-11-01 01:30 in America/New_York occurs twice; engine picks first = 05:30Z).
      await prisma.publication.update({ where: { id: pub }, data: { timezone: 'America/New_York' } });
      now = new Date('2026-10-31T15:00:00.000Z');
      const fFall = await createWelcomeFlow({
        modifySteps: (steps) => {
          const [e1, , e2] = steps;
          return [
            { ...e1, next: 'wait_fall' } as WorkflowStep,
            {
              id: 'wait_fall',
              type: 'WAIT',
              amount: 1,
              unit: 'DAY',
              localTime: '01:30',
              useReaderTimezone: true,
              next: e2.id,
            },
            { ...e2, next: null } as WorkflowStep,
          ];
        },
      });
      const subFall = await reader();
      await enter(fFall, subFall);
      await drain();
      const { body: fallBody } = await listReaders(fFall.automationId).expect(200);
      expect(fallBody.items[0]).toMatchObject({
        timeZone: 'America/New_York',
        timeZoneSource: 'publication',
        nextEmail: { stepId: 'email_2', dueAt: '2026-11-01T05:30:00.000Z' },
      });
    });

    it('shows exact version email and live UNSENT_AND_NEW override, and send-next accepts the listed values', async () => {
      const f = await createWelcomeFlow();
      const readerOld = await reader({ name: 'Old Version Reader' });
      await enter(f, readerOld);
      await drain(); // email_1 sent, now waiting on wait_1 for email_2

      // Verify initial subject on email_2
      const initial = (await listReaders(f.automationId).expect(200)).body.items[0];
      expect(initial.nextEmail.stepId).toBe('email_2');
      const originalSubject = initial.nextEmail.subject;
      expect(originalSubject.length).toBeGreaterThan(0);

      // Edit email_2 subject and publish with NEW_ONLY -> readerOld keeps originalSubject!
      let auto = (await call('get', `/automations/${f.automationId}`).expect(200)).body;
      const { body: savedNewOnly } = await call('put', `/automations/${f.automationId}/emails/email_2`, {
        expectedRevision: auto.revision,
        subject: 'Subject V2 New Only',
      }).expect(200);
      const { body: preNewOnly } = await call('post', `/automations/${f.automationId}/preflight`, {
        expectedRevision: savedNewOnly.revision,
        intent: 'PUBLISH_CHANGES',
      }).expect(200);
      const { body: pubNewOnly } = await call('post', `/automations/${f.automationId}/changes`, {
        expectedRevision: savedNewOnly.revision,
        confirmationId: preNewOnly.confirmationId,
        scope: 'NEW_ONLY',
      }).expect(200);

      // New reader enters on V2 (retired V1 readerOld is still included!)
      now = later(10 * MINUTE);
      const readerV2 = await reader({ name: 'V2 Reader' });
      await enter(
        {
          automationId: f.automationId,
          versionId: pubNewOnly.liveVersion.id,
          generationId: pubNewOnly.generation.id,
        },
        readerV2,
        { generation: pubNewOnly.generation.number },
      );
      await drain();

      const afterNewOnly = (await listReaders(f.automationId).expect(200)).body;
      expect(afterNewOnly.items).toHaveLength(2);
      const v2Item = afterNewOnly.items.find((i: { subscriber: { id: string } }) => i.subscriber.id === readerV2.id);
      const v1Item = afterNewOnly.items.find((i: { subscriber: { id: string } }) => i.subscriber.id === readerOld.id);
      expect(v2Item.versionNumber).toBe(2);
      expect(v2Item.nextEmail.subject).toBe('Subject V2 New Only');
      expect(v1Item.versionNumber).toBe(1);
      expect(v1Item.nextEmail.subject).toBe(originalSubject);

      // Now edit email_2 subject again and publish with UNSENT_AND_NEW -> overrides BOTH V1 and V2!
      auto = (await call('get', `/automations/${f.automationId}`).expect(200)).body;
      const { body: savedOverride } = await call('put', `/automations/${f.automationId}/emails/email_2`, {
        expectedRevision: auto.revision,
        subject: 'Subject V3 Override',
      }).expect(200);
      const { body: preOverride } = await call('post', `/automations/${f.automationId}/preflight`, {
        expectedRevision: savedOverride.revision,
        intent: 'PUBLISH_CHANGES',
      }).expect(200);
      await call('post', `/automations/${f.automationId}/changes`, {
        expectedRevision: savedOverride.revision,
        confirmationId: preOverride.confirmationId,
        scope: 'UNSENT_AND_NEW',
      }).expect(200);

      const afterOverride = (await listReaders(f.automationId).expect(200)).body;
      const v1Overridden = afterOverride.items.find(
        (i: { subscriber: { id: string } }) => i.subscriber.id === readerOld.id,
      );
      const v2Overridden = afterOverride.items.find(
        (i: { subscriber: { id: string } }) => i.subscriber.id === readerV2.id,
      );
      expect(v1Overridden.nextEmail).toMatchObject({
        stepId: 'email_2',
        emailRevisionId: savedOverride.emailRevisionId,
        subject: 'Subject V3 Override',
      });
      expect(v2Overridden.nextEmail).toMatchObject({
        stepId: 'email_2',
        emailRevisionId: savedOverride.emailRevisionId,
        subject: 'Subject V3 Override',
      });
      expect(v1Overridden.allowedActions).toEqual(['SEND_NEXT', 'TAKE_OUT']);

      // Call send-next using the EXACT revision and nextEmail.stepId returned by GET /readers!
      const { body: sentNext } = await call(
        'post',
        `/automations/${f.automationId}/readers/${v1Overridden.enrollmentId}/send-next`,
        {
          expectedEnrollmentRevision: v1Overridden.revision,
          expectedStepId: v1Overridden.nextEmail.stepId,
        },
      ).expect(200);
      expect(sentNext).toMatchObject({
        enrollmentId: v1Overridden.enrollmentId,
        stepId: v1Overridden.nextEmail.stepId,
        emailRevisionId: savedOverride.emailRevisionId,
      });

      // Right after send-next (before sender runs), email_2 is now DUE -> SEND_NEXT no longer allowed!
      const whileDue = (await listReaders(f.automationId).expect(200)).body.items.find(
        (i: { enrollmentId: string }) => i.enrollmentId === v1Overridden.enrollmentId,
      );
      expect(whileDue).toMatchObject({
        currentStep: { stepId: 'email_2', type: 'EMAIL' },
        nextEmail: { stepId: 'email_2', emailRevisionId: savedOverride.emailRevisionId, subject: 'Subject V3 Override' },
        status: 'DUE',
        waitingReason: 'email_due',
        allowedActions: ['TAKE_OUT'],
      });

      await drain();
      expect(mailbox.filter({ to: readerOld.email }).map((m) => m.subject)).toContain('Subject V3 Override');
    });

    it('promises the email behind a tag, but not to send it early', async () => {
      const tag = await prisma.tag.create({ data: { publicationId: pub, name: 'Reached day 2' } });
      const f = await createWelcomeFlow({
        modifySteps: ([e1, w1, e2]) => [
          { ...e1, next: w1.id } as WorkflowStep,
          { ...w1, next: 'tag' } as WorkflowStep,
          { id: 'tag', type: 'ADD_TAG', tagId: tag.id, next: e2.id },
          { ...e2, next: null } as WorkflowStep,
        ],
      });
      await enter(f, await reader());
      await drain();
      const [item] = (await listReaders(f.automationId).expect(200)).body.items;
      expect(item).toMatchObject({
        nextEmail: { stepId: 'email_2', dueAt: later(2 * DAY).toISOString() },
        nextStep: { type: 'EMAIL', stepId: 'email_2' },
        status: 'WAITING',
        waitingReason: 'tag_comes_first',
        allowedActions: ['TAKE_OUT'],
      });
      const { body } = await call('post', `/automations/${f.automationId}/readers/${item.enrollmentId}/send-next`, {
        expectedEnrollmentRevision: item.revision,
        expectedStepId: item.nextEmail.stepId,
      }).expect(409);
      expect(body.code).toBe('next_email_unclear');

      now = later(2 * DAY);
      await drain();
      expect(mailbox.filter({}).map((sent) => sent.subject)).toContain(item.nextEmail.subject);
    });

    it('tells a held email, an email being sent and one that is tried again apart', async () => {
      const f = await createWelcomeFlow();
      const { id } = await enter(f, await reader());
      const only = async () => (await listReaders(f.automationId).expect(200)).body.items[0];

      dispatch = false;
      await drain();
      now = later(HOUR);
      expect(await only()).toMatchObject({
        status: 'HELD',
        waitingReason: null,
        hold: { reason: 'dispatch_disabled', heldAt: T0.toISOString() },
        nextEmail: { stepId: 'email_1', dueAt: T0.toISOString() }, // when it was due, not the next look
        allowedActions: ['TAKE_OUT'],
      });

      dispatch = true;
      let during: unknown;
      const spy = vi.spyOn(mail, 'send').mockImplementationOnce(async () => {
        during = await only();
        throw new MailProviderError({ provider: 'ses', status: 429 });
      });
      const prepare = vi.spyOn(mail, 'prepare');
      let preparing: unknown;
      const real = PublicationMailService.prototype.prepare.bind(mail);
      prepare.mockImplementationOnce(async (...args) => {
        preparing = await only();
        return real(...args);
      });
      await sender.work(now);
      spy.mockRestore();
      prepare.mockRestore();
      expect(preparing).toMatchObject({ status: 'DUE', waitingReason: 'email_due' }); // the first attempt is no retry
      expect(during).toMatchObject({ status: 'SENDING', waitingReason: 'email_sending' });
      expect(await prisma.automationDelivery.findFirstOrThrow({ where: { enrollmentId: id } })).toMatchObject({ state: 'QUEUED', attempts: 1 });
      expect(await only()).toMatchObject({
        status: 'DUE',
        waitingReason: 'email_retrying',
        hold: null,
        nextEmail: { stepId: 'email_1', dueAt: new Date(now.getTime() + 15 * SECOND).toISOString() },
      });
    });

    it('pages through a search, also when many entered at the same moment', async () => {
      const f = await createWelcomeFlow();
      const wanted: string[] = [];
      for (let i = 0; i < 9; i += 1) {
        const s = await reader({ name: i % 3 ? `Match ${i}` : `Other ${i}` });
        if (i % 3) wanted.push(s.id);
        await enter(f, s);
      }
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const { body }: { body: { items: { subscriber: { id: string } }[]; nextCursor: string | null } } = await listReaders(f.automationId, `limit=2&search=match${cursor ? `&cursor=${cursor}` : ''}`).expect(200);
        seen.push(...body.items.map((i) => i.subscriber.id));
        cursor = body.nextCursor;
      } while (cursor);
      expect(seen).toHaveLength(6);
      expect(seen.toSorted()).toEqual(wanted.toSorted());
    });

    it('batch-resolves content overrides once for a whole page instead of per row', async () => {
      const f = await createWelcomeFlow();
      for (let i = 0; i < 6; i += 1) {
        const s = await reader();
        await enter(f, s);
      }
      await drain();

      const spy = vi.spyOn(prisma, '$transaction');
      let overrideQueries = 0;
      const realTx = prisma.$transaction.bind(prisma);
      spy.mockImplementationOnce(((fn: (tx: Prisma.TransactionClient) => Promise<unknown>, opts?: object) =>
        realTx(async (tx) => {
          const origFindMany = tx.automationEmailOverride.findMany.bind(tx.automationEmailOverride);
          vi.spyOn(tx.automationEmailOverride, 'findMany').mockImplementation((...args) => {
            overrideQueries += 1;
            return origFindMany(...args);
          });
          return fn(tx);
        }, opts)) as unknown as typeof prisma.$transaction);

      const { body } = await listReaders(f.automationId, 'limit=10').expect(200);
      spy.mockRestore();
      expect(body.items).toHaveLength(6);
      expect(overrideQueries).toBe(1);
    });

    it('counts distinct opened out of delivered trackable emails for this run only', async () => {
      const f = await createWelcomeFlow();
      const sub = await reader();
      const runRow = await enter(f, sub);
      await drain(); // email_1 sent

      // Deliver and open email_1 twice (repeat open must count once)
      const d1 = await prisma.automationDelivery.findFirstOrThrow({
        where: { enrollmentId: runRow.id, stepId: 'email_1' },
      });
      await events.record({ eventType: 'Delivery', mail: { messageId: d1.messageId! }, delivery: { timestamp: now.toISOString() } }, now);
      await events.record({ eventType: 'Open', mail: { messageId: d1.messageId! }, open: { timestamp: later(MINUTE).toISOString() } }, later(MINUTE));
      await events.record({ eventType: 'Open', mail: { messageId: d1.messageId! }, open: { timestamp: later(2 * MINUTE).toISOString() } }, later(2 * MINUTE));

      // Advance to email_2 (sent and delivered, NOT opened)
      now = later(2 * DAY);
      await drain();
      const d2 = await prisma.automationDelivery.findFirstOrThrow({
        where: { enrollmentId: runRow.id, stepId: 'email_2' },
      });
      await events.record({ eventType: 'Delivery', mail: { messageId: d2.messageId! }, delivery: { timestamp: now.toISOString() } }, now);

      // Add a separate completed earlier run for the same subscriber on another automation: must NOT pollute this run's counts!
      const otherFlow = await createWelcomeFlow({ name: 'Other flow' });
      const otherRun = await enter(otherFlow, sub);
      await drain();
      const otherD1 = await prisma.automationDelivery.findFirstOrThrow({
        where: { enrollmentId: otherRun.id, stepId: 'email_1' },
      });
      await events.record({ eventType: 'Delivery', mail: { messageId: otherD1.messageId! }, delivery: { timestamp: now.toISOString() } }, now);
      await events.record({ eventType: 'Open', mail: { messageId: otherD1.messageId! }, open: { timestamp: now.toISOString() } }, now);

      const { body } = await listReaders(f.automationId).expect(200);
      expect(body.items[0]).toMatchObject({ opened: 1, delivered: 2 });

      // Turning off open tracking marks prior deliveries opensIncomplete=true -> excluded from trackable counts!
      await prisma.emailSettings.update({ where: { publicationId: pub }, data: { trackOpens: false } });
      const { body: afterInterrupted } = await listReaders(f.automationId).expect(200);
      expect(afterInterrupted.items[0]).toMatchObject({ opened: 0, delivered: 0 });
    });

    it('excludes removed, deleted, unsubscribed and resubscribed readers, and matches inside-now for draining and paused generations', async () => {
      const f = await createWelcomeFlow();
      const sStay = await reader({ name: 'Stays' });
      const sRemoved = await reader({ name: 'Removed' });
      const sDeleted = await reader({ name: 'Deleted' });
      const sUnsub = await reader({ name: 'Unsubscribed' });
      const sResub = await reader({ name: 'Resubscribed' });

      const rStay = await enter(f, sStay);
      const rRemoved = await enter(f, sRemoved);
      await enter(f, sDeleted);
      await enter(f, sUnsub);
      await enter(f, sResub);
      await drain();

      // Remove sRemoved via take-out
      const removedRow = await prisma.automationEnrollment.findUniqueOrThrow({ where: { id: rRemoved.id } });
      await call('delete', `/automations/${f.automationId}/readers/${rRemoved.id}`, undefined, {
        ifMatch: `"${removedRow.revision}"`,
      }).expect(200);

      // Delete sDeleted
      await prisma.subscriber.delete({ where: { id: sDeleted.id } });

      // Unsubscribe sUnsub (raw SQL without running worker reconciliation: must be excluded immediately)
      await prisma.subscriber.update({ where: { id: sUnsub.id }, data: { status: 'UNSUBSCRIBED' } });

      // Unsubscribe and immediately reactivate sResub (consent epoch incremented -> must stay excluded!)
      await prisma.subscriber.update({ where: { id: sResub.id }, data: { status: 'UNSUBSCRIBED' } });
      await prisma.subscriber.update({ where: { id: sResub.id }, data: { status: 'ACTIVE' } });

      const checkMatchesList = async (expectedIds: string[], expectedDraining?: boolean) => {
        const [{ body: readersRes }, { body: listRes }, { body: detailRes }] = await Promise.all([
          listReaders(f.automationId).expect(200),
          call('get', '/automations').expect(200),
          call('get', `/automations/${f.automationId}`).expect(200),
        ]);
        expect(readersRes.items.map((i: { subscriber: { id: string } }) => i.subscriber.id)).toEqual(expectedIds);
        const listRow = listRes.items.find((a: { id: string }) => a.id === f.automationId);
        expect(listRow.metrics.inside).toBe(expectedIds.length);
        expect(detailRes.metrics.inside).toBe(expectedIds.length);
        if (expectedDraining !== undefined && readersRes.items.length) {
          expect(readersRes.items[0].draining).toBe(expectedDraining);
        }
      };

      await checkMatchesList([sStay.id], false);
      expect(rStay.id).toBeTruthy();

      // Turn off with FINISH -> draining generation STILL included (matches inside now = 1)
      let auto = (await call('get', `/automations/${f.automationId}`).expect(200)).body;
      await call('post', `/automations/${f.automationId}/turn-off`, {
        expectedRevision: auto.revision,
        mode: 'FINISH',
      }).expect(200);
      await checkMatchesList([sStay.id], true);

      // Turn off with STOP -> reversibly paused during 30s undo window -> EXCLUDED (matches inside now = 0)
      auto = (await call('get', `/automations/${f.automationId}`).expect(200)).body;
      const { body: stopped } = await call('post', `/automations/${f.automationId}/turn-off`, {
        expectedRevision: auto.revision,
        mode: 'STOP',
      }).expect(200);
      await checkMatchesList([]);

      // Undo STOP within 30s -> draining generation restored -> INCLUDED again (matches inside now = 1)
      await call('post', `/automations/${f.automationId}/undo`, {
        expectedRevision: stopped.revision,
        token: stopped.undo.token,
      }).expect(200);
      await checkMatchesList([sStay.id], true);
    });

    it('enforces tenant isolation (404), Contributor denial (403) and cursor validation (400)', async () => {
      const f = await createWelcomeFlow();
      await listReaders(f.automationId, '', { user: 'WRITER' }).expect(403);
      await listReaders(f.automationId, '', { user: 'OTHER', publicationId: other }).expect(404);
      await listReaders(randomUUID()).expect(404);
      await listReaders(f.automationId, 'cursor=not-valid-base64').expect(400);
      await listReaders(f.automationId, `search=${encodeURIComponent('bad\0null')}`).expect(400);
    });
  });

  describe('Owner attention diagnostics (GET /:id and GET /)', () => {
    it('explains every hold reason (including deleted plan and deleted segment) and failure reason (including send_unknown) in plain English', async () => {
      // 1. Deleted paid plan -> plan_not_found hold on CHECK step
      const plan = await prisma.paidPlan.create({
        data: { publicationId: pub, name: 'Pro', status: 'LIVE', monthlyCents: 1000, benefits: ['All'] },
      });
      const planFlow = await createWelcomeFlow({
        name: 'Plan Check Flow',
        modifySteps: (steps) => [
          { id: 'check_plan', type: 'CHECK', rule: { type: 'PAID', planId: plan.id }, yes: steps[0].id, no: null },
          { ...steps[0], next: null } as WorkflowStep,
        ],
      });
      const sPlan = await reader();
      await enter(planFlow, sPlan);
      await prisma.paidPlan.delete({ where: { id: plan.id } });
      await drain();

      const planDetail = (await call('get', `/automations/${planFlow.automationId}`).expect(200)).body;
      expect(planDetail.attentionReason).toBe('plan_not_found');
      expect(planDetail.attention).toEqual({
        reason: 'plan_not_found',
        summary: describeAttentionReason('plan_not_found').summary,
        action: describeAttentionReason('plan_not_found').action,
        items: [
          {
            kind: 'HOLD',
            code: 'plan_not_found',
            count: 1,
            ...describeAttentionReason('plan_not_found'),
          },
        ],
      });
      const planReaders = (await listReaders(planFlow.automationId).expect(200)).body;
      expect(planReaders.items[0]).toMatchObject({
        status: 'HELD',
        waitingReason: null,
        nextEmail: null,
        hold: {
          reason: 'plan_not_found',
          ...describeAttentionReason('plan_not_found'),
        },
        allowedActions: ['TAKE_OUT'],
      });

      // 2. Deleted segment -> segment_not_found hold on CHECK step
      const seg = await prisma.segment.create({
        data: { publicationId: pub, name: 'VIP', type: 'MANUAL', createdById: users.OWNER.id },
      });
      const segFlow = await createWelcomeFlow({
        name: 'Segment Check Flow',
        modifySteps: (steps) => [
          { id: 'check_seg', type: 'CHECK', rule: { type: 'IN_SEGMENT', segmentId: seg.id }, yes: steps[0].id, no: null },
          { ...steps[0], next: null } as WorkflowStep,
        ],
      });
      const sSeg = await reader();
      await enter(segFlow, sSeg);
      await prisma.segment.delete({ where: { id: seg.id } });
      await drain();

      const segDetail = (await call('get', `/automations/${segFlow.automationId}`).expect(200)).body;
      expect(segDetail.attentionReason).toBe('segment_not_found');
      expect(segDetail.attention.items[0]).toMatchObject({
        kind: 'HOLD',
        code: 'segment_not_found',
        count: 1,
        ...describeAttentionReason('segment_not_found'),
      });

      // 3. Unknown send outcome -> send_unknown failure surfaces in attention and needsAttention
      const unknownFlow = await createWelcomeFlow({ name: 'Unknown Send Flow' });
      const sUnknown = await reader();
      await enter(unknownFlow, sUnknown);
      const sendSpy = vi
        .spyOn(mail, 'send')
        .mockRejectedValueOnce(new MailProviderError({ provider: 'ses', status: 503 }));
      await drain();
      sendSpy.mockRestore();

      const unknownDetail = (await call('get', `/automations/${unknownFlow.automationId}`).expect(200)).body;
      expect(unknownDetail.attentionReason).toBe('send_unknown');
      expect(unknownDetail.attention).toEqual({
        reason: 'send_unknown',
        summary: describeAttentionReason('send_unknown').summary,
        action: describeAttentionReason('send_unknown').action,
        items: [
          {
            kind: 'FAILURE',
            code: 'send_unknown',
            count: 1,
            ...describeAttentionReason('send_unknown'),
          },
        ],
      });
      const listRes = (await call('get', '/automations').expect(200)).body;
      const unknownListRow = listRes.items.find((a: { id: string }) => a.id === unknownFlow.automationId);
      expect(unknownListRow.metrics.needsAttention).toBe(true);

      // 4. Multiple simultaneous reasons on one automation (OFF + HOLD + FAILURE) all explained in priority order
      const multiFlow = await createWelcomeFlow({ name: 'Multi Reason Flow' });
      await prisma.automation.update({
        where: { id: multiFlow.automationId },
        data: { state: 'OFF', offReason: 'form_removed' },
      });
      const sHeld = await reader();
      const sFailed = await reader();
      await enter(multiFlow, sHeld, { holdReason: 'emails_paused', heldAt: now });
      await enter(multiFlow, sFailed, { status: 'FAILED', reason: 'tag_not_found', currentStepId: null, nextRunAt: null, endedAt: now });

      const multiDetail = (await call('get', `/automations/${multiFlow.automationId}`).expect(200)).body;
      expect(multiDetail.attentionReason).toBe('form_removed');
      expect(multiDetail.attention.items.map((i: { kind: string; code: string; count: number | null }) => `${i.kind}:${i.code}:${i.count}`)).toEqual([
        'OFF:form_removed:null',
        'HOLD:emails_paused:1',
        'FAILURE:tag_not_found:1',
      ]);

      // 5. Drafts and healthy manual-off automations have null attention
      const draftRes = (await call('post', '/automations', { name: 'Clean Draft' }).expect(201)).body;
      expect(draftRes.attentionReason).toBeNull();
      expect(draftRes.attention).toBeNull();
    });

    it('explains every hold and failure reason, and forgets failures after 30 days', async () => {
      const f = await createWelcomeFlow({ name: 'Every reason' });
      const reasons = Object.keys(ATTENTION_REASONS).filter((code) => !code.startsWith('form_'));
      const failures = new Set(['send_unknown', 'send_failed', 'send_rejected', 'cannot_render', 'email_not_found', 'hold_expired', 'tag_not_found', 'step_not_found', 'execution_error']);
      for (const code of reasons)
        await enter(f, await reader(), failures.has(code)
          ? { status: 'FAILED', reason: code, currentStepId: null, nextRunAt: null, endedAt: now }
          : { holdReason: code, heldAt: now, nextRunAt: null });
      const detail = async () => (await call('get', `/automations/${f.automationId}`).expect(200)).body;
      const { attention } = await detail();
      expect(attention.items).toHaveLength(reasons.length);
      for (const code of reasons)
        expect(attention.items).toContainEqual({ kind: failures.has(code) ? 'FAILURE' : 'HOLD', code, count: 1, ...ATTENTION_REASONS[code] });

      const { body: held } = await listReaders(f.automationId, 'limit=100').expect(200);
      expect(held.items.map((i: { hold: { reason: string } }) => i.hold.reason).toSorted()).toEqual(reasons.filter((code) => !failures.has(code)).toSorted());

      await prisma.automationEnrollment.deleteMany({ where: { automationId: f.automationId, status: 'RUNNING' } });
      const flagged = async () =>
        (await call('get', '/automations').expect(200)).body.items.find((a: { id: string }) => a.id === f.automationId).metrics.needsAttention;
      now = later(30 * DAY - 1);
      expect(await flagged()).toBe(true);
      now = later(30 * DAY);
      expect(await flagged()).toBe(false);
      expect(await detail()).toMatchObject({ attention: null, attentionReason: null, metrics: { failed: failures.size } });
    });
  });

  describe('GET A/operations/:operationId (§5 check)', () => {
    it('enforces requester scoping, permissions, demotion, automation scoping, failureSummary and zero PII on MANUAL_ADD', async () => {
      const f = await createWelcomeFlow({ name: 'Manual Ops Flow' });
      const otherFlow = await createWelcomeFlow({ name: 'Second Flow' });
      const [s1, s2, s3] = await Promise.all([
        reader({ name: 'Secret Alice', email: `secret-alice@${runId}.test` }),
        reader({ name: 'Secret Bob', email: `secret-bob@${runId}.test` }),
        reader({ name: 'Secret Carol', email: `secret-carol@${runId}.test` }),
      ]);
      const seg = await prisma.segment.create({
        data: { publicationId: pub, name: 'Manual Seg', type: 'MANUAL', createdById: users.EDITOR.id },
      });
      await prisma.segmentMember.createMany({
        data: [s1, s2, s3].map((s) => ({ publicationId: pub, segmentId: seg.id, subscriberId: s.id })),
      });

      const auto = (await call('get', `/automations/${f.automationId}`).expect(200)).body;
      const { body: prev } = await call('post', `/automations/${f.automationId}/readers/preview`, {
        segmentId: seg.id,
      }).expect(200);
      const { body: added } = await call('post', `/automations/${f.automationId}/readers`, {
        expectedRevision: auto.revision,
        selectionId: prev.selectionId,
      }).expect(202);
      const opId = added.operationId as string;

      // Requester (EDITOR) reads PENDING progress with private, no-store header and no PII
      const opPending = await call('get', `/automations/${f.automationId}/operations/${opId}`).expect(200);
      expect(opPending.headers['cache-control']).toBe('private, no-store');
      expect(opPending.body).toMatchObject({
        id: opId,
        automationId: f.automationId,
        kind: 'MANUAL_ADD',
        status: 'PENDING',
        total: 3,
        pending: 3,
        processed: 0,
        enrolled: 0,
        failed: 0,
        skipped: 0,
        skippedByReason: {},
        failureSummary: null,
      });
      expect(JSON.stringify(opPending.body)).not.toContain('Secret Alice');
      expect(JSON.stringify(opPending.body)).not.toContain(`secret-alice@${runId}.test`);

      // Another member in same pub (OWNER), another publication, wrong automation -> 404; Contributor -> 403
      await call('get', `/automations/${f.automationId}/operations/${opId}`, undefined, { user: 'OWNER' }).expect(404);
      await call('get', `/automations/${f.automationId}/operations/${opId}`, undefined, {
        user: 'OTHER',
        publicationId: other,
      }).expect(404);
      await call('get', `/automations/${otherFlow.automationId}/operations/${opId}`).expect(404);
      await call('get', `/automations/${f.automationId}/operations/${opId}`, undefined, { user: 'WRITER' }).expect(403);

      // Demoting the requester revokes access to their own MANUAL_ADD operation (403)
      await call('patch', `/members/${users.EDITOR.id}`, { role: 'WRITER' }, { user: 'OWNER' }).expect(200);
      await call('get', `/automations/${f.automationId}/operations/${opId}`).expect(403);
      await call('patch', `/members/${users.EDITOR.id}`, { role: 'EDITOR' }, { user: 'OWNER' }).expect(200);

      // Simulate one member skipped (unsubscribed), one enrolled, one failed all retries -> failureSummary populated
      await prisma.subscriber.update({ where: { id: s2.id }, data: { status: 'UNSUBSCRIBED' } });
      const target = admission as unknown as { admit: (...args: unknown[]) => Promise<unknown> };
      const realAdmit = target.admit.bind(admission);
      const admitSpy = vi.spyOn(target, 'admit').mockImplementation((...args) =>
        (args[3] as { id: string }[]).some(({ id }) => id === s3.id)
          ? Promise.reject(new Error('synthetic admission failure'))
          : realAdmit(...args),
      );
      await admission.runPass(now);
      for (let i = 1; i <= 5; i += 1) {
        now = later(i * HOUR);
        for (let n = 0; n < 4; n += 1) await admission.runPass(now);
      }
      admitSpy.mockRestore();

      const opDone = (await call('get', `/automations/${f.automationId}/operations/${opId}`).expect(200)).body;
      expect(opDone).toMatchObject({
        status: 'COMPLETED',
        total: 3,
        pending: 0,
        processed: 3,
        enrolled: 1,
        skipped: 1,
        failed: 1,
        skippedByReason: { subscriber_not_active: 1 },
        failureSummary: 'Some readers couldn’t be added because of an error.',
      });
      expect(opDone.completedAt).toEqual(expect.any(String));
    });
  });

  describe('Operator diagnostics (§10 measurements)', () => {
    it('measures all seven §10 metrics accurately against hand-made fixtures with zero PII and zero test runs', async () => {
      // Take a baseline snapshot so the test never assumes an empty database.
      now = new Date('2026-06-15T12:00:00.000Z');
      const base = await diagnostics.snapshot(now);

      const f = await createWelcomeFlow({ name: 'Diagnostics Flow' });
      const subDueSignal = await reader({ name: 'PII-Check-Signal', email: `pii-signal@${runId}.test` });
      const subFailedSignal = await reader();
      const subSuppressedSignal = await reader();
      const subDueRun = await reader();
      const subQueuedDelivery = await reader();
      const subSendingDelivery = await reader();
      const subUnknownDelivery = await reader();
      const subSuppressedRun = await reader();
      const subHeldDispatch = await reader();
      const subHeldPlan = await reader();
      const subBatchPending = await reader();
      const subBatchFailed = await reader();
      const subBatchSkipped = await reader();

      // 1. Signals: 1 due (90s old), 1 failed, 1 skipped due to do_not_send
      await prisma.automationSignal.createMany({
        data: [
          {
            publicationId: pub,
            automationId: f.automationId,
            versionId: f.versionId,
            generationId: f.generationId,
            generation: 1,
            sourceKind: 'SIGNUP',
            eventKey: `diag:due:${randomUUID()}`,
            subscriberId: subDueSignal.id,
            consentEpoch: 0,
            occurredAt: new Date(now.getTime() - 90 * SECOND),
            availableAt: new Date(now.getTime() - 90 * SECOND),
            status: 'PENDING',
          },
          {
            publicationId: pub,
            automationId: f.automationId,
            versionId: f.versionId,
            generationId: f.generationId,
            generation: 1,
            sourceKind: 'SIGNUP',
            eventKey: `diag:fail:${randomUUID()}`,
            subscriberId: subFailedSignal.id,
            consentEpoch: 0,
            occurredAt: now,
            availableAt: now,
            status: 'FAILED',
            error: 'boom',
          },
          {
            publicationId: pub,
            automationId: f.automationId,
            versionId: f.versionId,
            generationId: f.generationId,
            generation: 1,
            sourceKind: 'SIGNUP',
            eventKey: `diag:supp:${randomUUID()}`,
            subscriberId: subSuppressedSignal.id,
            consentEpoch: 0,
            occurredAt: now,
            availableAt: now,
            status: 'SKIPPED',
            skipReason: 'do_not_send',
          },
        ],
      });

      // 2. Batch with 1 pending (120s old), 1 failed, 1 skipped (consent_changed) + failureSummary
      const batchRow = await prisma.automationBatch.create({
        data: {
          publicationId: pub,
          automationId: f.automationId,
          versionId: f.versionId,
          generationId: f.generationId,
          generation: 1,
          actorId: users.OWNER.id,
          kind: 'MANUAL_ADD',
          status: 'PROCESSING',
          totalCount: 3,
          failureSummary: 'Some readers couldn’t be added because of an error.',
          createdAt: new Date(now.getTime() - 120 * SECOND),
        },
      });
      await prisma.automationBatchMember.createMany({
        data: [
          { publicationId: pub, batchId: batchRow.id, subscriberId: subBatchPending.id, consentEpoch: 0, status: 'PENDING' },
          { publicationId: pub, batchId: batchRow.id, subscriberId: subBatchFailed.id, consentEpoch: 0, status: 'FAILED', skipReason: 'admission_error' },
          { publicationId: pub, batchId: batchRow.id, subscriberId: subBatchSkipped.id, consentEpoch: 0, status: 'SKIPPED', skipReason: 'consent_changed' },
        ],
      });

      // 3. Due enrollment (200s old)
      await enter(f, subDueRun, { nextRunAt: new Date(now.getTime() - 200 * SECOND) });

      // 4. Deliveries: 1 QUEUED (150s old), 1 SENDING, 1 UNKNOWN (+ failed send_unknown run), 1 CANCELED (suppressed run), plus 1 bounced & 1 complained
      const makeDeliveryRun = async (
        sub: { id: string },
        runData: Partial<Prisma.AutomationEnrollmentUncheckedCreateInput>,
        deliveryData: Partial<Prisma.AutomationDeliveryUncheckedCreateInput>,
      ) => {
        const runRow = await enter(f, sub, runData);
        const exec = await prisma.automationStepExecution.create({
          data: {
            publicationId: pub,
            automationId: f.automationId,
            enrollmentId: runRow.id,
            stepId: 'email_1',
            stepType: 'EMAIL',
            resolvedVersionId: f.versionId,
            state: 'WAITING',
            startedAt: now,
          },
        });
        return prisma.automationDelivery.create({
          data: {
            publicationId: pub,
            automationId: f.automationId,
            stepId: 'email_1',
            enrollmentId: runRow.id,
            executionId: exec.id,
            subscriberId: sub.id,
            nextAttemptAt: now,
            ...deliveryData,
          },
        });
      };

      const queuedDelivery = await makeDeliveryRun(
        subQueuedDelivery,
        { nextRunAt: null },
        { state: 'QUEUED', nextAttemptAt: new Date(now.getTime() - 150 * SECOND) },
      );
      await makeDeliveryRun(
        subSendingDelivery,
        { nextRunAt: null },
        { state: 'SENDING', claimedAt: now, bouncedAt: now },
      );
      await makeDeliveryRun(
        subUnknownDelivery,
        { status: 'FAILED', reason: 'send_unknown', currentStepId: null, nextRunAt: null, endedAt: now },
        { state: 'UNKNOWN', claimedAt: now, complainedAt: now },
      );
      await makeDeliveryRun(
        subSuppressedRun,
        { status: 'EXITED', reason: 'unsubscribed', currentStepId: null, nextRunAt: null, endedAt: now },
        { state: 'CANCELED' },
      );

      // 5. Holds: 1 dispatch_disabled (500s old), 1 plan_not_found (300s old)
      await enter(f, subHeldDispatch, {
        nextRunAt: null,
        holdReason: 'dispatch_disabled',
        heldAt: new Date(now.getTime() - 500 * SECOND),
      });
      await enter(f, subHeldPlan, {
        nextRunAt: new Date(now.getTime() + HOUR),
        holdReason: 'plan_not_found',
        heldAt: new Date(now.getTime() - 300 * SECOND),
      });

      // 6. Event matching lag: email_event_reading emptyAt (45s old), 1 unmatched event (60s old), 1 pending engagement (75s old)
      await prisma.emailEventReading.deleteMany();
      await noteQueueRead(prisma, new Date(now.getTime() - 45 * SECOND));
      await prisma.automationUnmatchedEvent.create({
        data: {
          publicationId: pub,
          deliveryId: queuedDelivery.id,
          messageId: `msg-${randomUUID()}`,
          type: 'DELIVERED',
          sentAt: new Date(now.getTime() - 60 * SECOND),
          occurredAt: new Date(now.getTime() - 60 * SECOND),
          receivedAt: new Date(now.getTime() - 60 * SECOND),
        },
      });
      await prisma.automationEngagement.create({
        data: {
          publicationId: pub,
          subscriberId: subDueSignal.id,
          sourceKind: 'AUTOMATION',
          sourceId: queuedDelivery.id,
          messageId: `eng-${randomUUID()}`,
          kind: 'OPENED',
          linkKey: '',
          consentEpoch: 0,
          readerFree: true,
          occurredAt: new Date(now.getTime() - 75 * SECOND),
          lastOccurredAt: new Date(now.getTime() - 75 * SECOND),
          nextAttemptAt: later(HOUR, now), // failed before: the lag still counts from the event
        },
      });

      // 7. Create a test run with an UNKNOWN test message: must NOT appear in any operator metric!
      const testRun = await prisma.automationTestRun.create({
        data: {
          publicationId: pub,
          automationId: f.automationId,
          requesterId: users.OWNER.id,
          timing: 'NOW',
          nextAttemptAt: new Date(now.getTime() - 999 * SECOND),
        },
      });
      const emailRev = await prisma.automationEmailRevision.findFirstOrThrow({
        where: { publicationId: pub, automationId: f.automationId, stepId: 'email_1' },
      });
      await prisma.automationTestMessage.create({
        data: {
          publicationId: pub,
          automationId: f.automationId,
          runId: testRun.id,
          position: 1,
          stepId: 'email_1',
          emailRevisionId: emailRev.id,
          email: 'test@example.com',
          dueAt: new Date(now.getTime() - 999 * SECOND),
          state: 'UNKNOWN',
        },
      });

      // Emit via logSnapshot and verify both returned snapshot and structured JSON log line!
      const logSpy = vi.spyOn(Logger.prototype, 'log');
      const snap = await diagnostics.logSnapshot(now);
      const logged = logSpy.mock.calls
        .map(([msg]) => String(msg))
        .find((msg) => msg.includes('"event":"automations.diagnostics"'));
      logSpy.mockRestore();

      expect(logged).toBeDefined();
      const parsedLog = JSON.parse(logged!);
      expect(parsedLog.event).toBe('automations.diagnostics');

      // Verify zero PII in snapshot & log
      const serialized = JSON.stringify(snap);
      expect(serialized).not.toContain('PII-Check-Signal');
      expect(serialized).not.toContain(`pii-signal@${runId}.test`);
      expect(serialized).not.toContain(subDueSignal.id);
      expect(logged).not.toContain(`pii-signal@${runId}.test`);

      // Verify exact deltas against baseline for every single §10 measurement
      expect(snap.queueDepth.pendingSignals - base.queueDepth.pendingSignals).toBe(1);
      expect(snap.queueDepth.dueSignals - base.queueDepth.dueSignals).toBe(1);
      expect(snap.queueDepth.pendingBatchMembers - base.queueDepth.pendingBatchMembers).toBe(1);
      expect(snap.queueDepth.dueEnrollments - base.queueDepth.dueEnrollments).toBe(1);
      expect(snap.queueDepth.queuedDeliveries - base.queueDepth.queuedDeliveries).toBe(1);
      expect(snap.queueDepth.sendingDeliveries - base.queueDepth.sendingDeliveries).toBe(1);
      expect(snap.queueDepth.pendingEngagements - base.queueDepth.pendingEngagements).toBe(1);

      expect(snap.oldestDueAgeSeconds.signals).toBeGreaterThanOrEqual(90);
      expect(snap.oldestDueAgeSeconds.batches).toBeGreaterThanOrEqual(120);
      expect(snap.oldestDueAgeSeconds.deliveries).toBeGreaterThanOrEqual(150);
      expect(snap.oldestDueAgeSeconds.enrollments).toBeGreaterThanOrEqual(200);
      expect(snap.oldestDueAgeSeconds.overall).toBeGreaterThanOrEqual(200);
      // Test run message (999s old) must NOT affect oldestDueAgeSeconds or unknownSends!
      if (base.oldestDueAgeSeconds.overall === null) {
        expect(snap.oldestDueAgeSeconds.overall).toBe(200);
      }

      expect(snap.unknownSends.deliveries - base.unknownSends.deliveries).toBe(1);
      expect(snap.unknownSends.failedRuns - base.unknownSends.failedRuns).toBe(1);

      expect(snap.suppressedSends.canceledDeliveries - base.suppressedSends.canceledDeliveries).toBe(1);
      expect(snap.suppressedSends.exitedRuns - base.suppressedSends.exitedRuns).toBe(1);
      expect(snap.suppressedSends.skippedSignals - base.suppressedSends.skippedSignals).toBe(1);
      expect(snap.suppressedSends.skippedBatchMembers - base.suppressedSends.skippedBatchMembers).toBe(1);
      expect(snap.suppressedSends.bouncedDeliveries - base.suppressedSends.bouncedDeliveries).toBe(1);
      expect(snap.suppressedSends.complainedDeliveries - base.suppressedSends.complainedDeliveries).toBe(1);

      expect(snap.eventMatchingLag.queueEmptyAgeSeconds).toBe(45);
      expect(snap.eventMatchingLag.unmatchedEventCount - base.eventMatchingLag.unmatchedEventCount).toBe(1);
      expect(snap.eventMatchingLag.oldestUnmatchedAgeSeconds).toBeGreaterThanOrEqual(60);
      expect(snap.eventMatchingLag.pendingEngagementCount - base.eventMatchingLag.pendingEngagementCount).toBe(1);
      expect(snap.eventMatchingLag.oldestPendingEngagementAgeSeconds).toBeGreaterThanOrEqual(75);

      expect(snap.batchFailures.batchesWithFailures - base.batchFailures.batchesWithFailures).toBe(1);
      expect(snap.batchFailures.failedMembers - base.batchFailures.failedMembers).toBe(1);
      expect(snap.batchFailures.failedSignals - base.batchFailures.failedSignals).toBe(1);
      expect(snap.batchFailures.failedRuns - base.batchFailures.failedRuns).toBe(1);
      expect(snap.batchFailures.failedFormProofs - base.batchFailures.failedFormProofs).toBe(0);
      expect(
        (snap.batchFailures.failedRunsByReason.send_unknown ?? 0) -
          (base.batchFailures.failedRunsByReason.send_unknown ?? 0),
      ).toBe(1);

      expect(snap.holds.total - base.holds.total).toBe(2);
      expect((snap.holds.byReason.dispatch_disabled ?? 0) - (base.holds.byReason.dispatch_disabled ?? 0)).toBe(1);
      expect((snap.holds.byReason.plan_not_found ?? 0) - (base.holds.byReason.plan_not_found ?? 0)).toBe(1);
      expect(snap.holds.oldestHeldAgeSeconds).toBeGreaterThanOrEqual(500);
      expect(snap.holds.oldestNonDispatchHeldAgeSeconds).toBeGreaterThanOrEqual(300);
    });
  });
});
