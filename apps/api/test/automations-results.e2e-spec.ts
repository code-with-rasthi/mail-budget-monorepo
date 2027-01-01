import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InMemoryMailTransport, MailTransport } from '@nestjs/mail';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { recordFeedback } from '../src/automations/automation-feedback.js';
import { AutomationReadinessService } from '../src/automations/automation-readiness.service.js';
import { AutomationSendingService } from '../src/automations/automation-sending.service.js';
import { AUTOMATIONS_CLOCK } from '../src/automations/automations.service.js';
import type { WorkflowGraph } from '../src/automations/workflow.schemas.js';
import type { Env } from '../src/config/env.js';
import { editorModule } from '../src/documents/editor-source.js';
import { NewsletterRenderer, type WelcomeRenderInput } from '../src/email/newsletter-renderer.js';
import { PublicationMailService } from '../src/email/publication-mail.service.js';
import { Prisma, type AutomationDeliveryState, type AutomationEnrollmentStatus } from '../src/generated/prisma/client.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';

const runId = `res${Date.now().toString(36)}`;
const origin = process.env.WEB_ORIGIN ?? 'http://localhost:3000';

const { renderWelcomeEmail } = await editorModule<{
  renderWelcomeEmail: (
    saved: WelcomeRenderInput['welcome'],
    publication: WelcomeRenderInput['publication'],
    baseUrl: string,
  ) => { html: string; subject: string; preheader: string };
}>('content/welcome-email.ts');

const renderer = {
  render: (input: { post: { title: string } }) =>
    Promise.resolve({
      html: `<p>${input.post.title}</p><a href="{{unsubscribe_url}}">Unsubscribe</a>`,
      subject: input.post.title,
      preheader: '',
    }),
  renderWelcome: (input: WelcomeRenderInput) =>
    Promise.resolve(renderWelcomeEmail(input.welcome, input.publication, input.baseUrl)),
};

const json = (v: unknown) => v as Prisma.InputJsonValue;

describe('Automation dashboard summary and results (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let now = new Date('2026-06-15T12:00:00.000Z');
  let ownerCookie = '';
  let ownerId = '';
  let contributorCookie = '';
  let contributorId = '';
  let memberCookie = '';
  let memberId = '';
  let seq = 0;

  const setNow = (iso: string) => {
    now = new Date(iso);
  };

  const api = (
    pubId: string,
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    body?: object,
    cookie = ownerCookie,
    idempotencyKey = randomUUID(),
  ) =>
    request(app.getHttpServer())
      [method](`/v1/publications/${pubId}${path}`)
      .set('Cookie', cookie)
      .set('Origin', origin)
      .set('Idempotency-Key', idempotencyKey)
      .send(body);

  const mkPub = async (suffix: string, timezone = 'UTC') => {
    const { body } = await request(app.getHttpServer())
      .post('/v1/publications')
      .set('Cookie', ownerCookie)
      .set('Origin', origin)
      .send({ name: `${runId} ${suffix}`, slug: `${runId}-${suffix}` })
      .expect(201);
    const pubId = body.id as string;
    await prisma.publication.update({ where: { id: pubId }, data: { timezone } });
    await prisma.publicationMember.createMany({
      data: [
        { publicationId: pubId, userId: memberId, role: 'EDITOR' },
        { publicationId: pubId, userId: contributorId, role: 'WRITER' },
      ],
    });
    const address = { street: '18 Test Lane', city: 'Melbourne', region: 'VIC', postalCode: '3175', country: 'Australia' };
    await api(pubId, 'put', '/mailing-address', { address }).expect(200);
    return pubId;
  };

  const publishSite = async (pubId: string) => {
    const { body: site } = await api(pubId, 'post', '/website', {}).expect(201);
    await api(pubId, 'post', '/website/publish', { revision: site.revision }).expect(200);
  };

  const mkSubscriber = (publicationId: string, tag = `sub-${++seq}`) =>
    prisma.subscriber.create({
      data: {
        publicationId,
        email: `${tag}-${++seq}@${runId}.test`,
        name: `Reader ${seq}`,
        source: 'WEBSITE',
      },
    });

  /**
   * Creates an activated automation with the given steps and email revisions,
   * returning ids so hand-counted fixtures can attach runs and deliveries cleanly.
   */
  const mkPublishedFlow = async (
    pubId: string,
    opts: {
      name?: string;
      starterKey?: string;
      firstActivatedAt: Date;
      state?: 'ON' | 'OFF';
      offReason?: string | null;
      drainMode?: string | null;
      draining?: boolean;
      graphTransform?: (g: WorkflowGraph) => WorkflowGraph;
    },
  ) => {
    const { body } = await api(pubId, 'post', '/automations', {
      name: opts.name ?? `Flow ${++seq}`,
      starterKey: opts.starterKey ?? 'welcome-new-readers',
    }).expect(201);
    const automationId = body.id as string;
    const baseGraph = body.graph as WorkflowGraph;
    const graph = opts.graphTransform ? opts.graphTransform(baseGraph) : baseGraph;
    const version = await prisma.automationVersion.create({
      data: {
        publicationId: pubId,
        automationId,
        number: 1,
        schemaVersion: 1,
        sourceRevision: body.revision as number,
        graph: json(graph),
        triggerType: graph.trigger.type,
        createdAt: opts.firstActivatedAt,
      },
    });
    await prisma.automation.update({
      where: { id: automationId },
      data: {
        state: opts.state ?? 'ON',
        draftGraph: json(graph),
        liveVersionId: version.id,
        firstActivatedAt: opts.firstActivatedAt,
        lastActivatedAt: opts.firstActivatedAt,
        offReason: opts.offReason ?? null,
        drainMode: opts.drainMode ?? null,
      },
    });
    const generation = await prisma.automationActivationGeneration.create({
      data: {
        publicationId: pubId,
        automationId,
        generation: 1,
        versionId: version.id,
        triggerType: graph.trigger.type,
        openedAt: opts.firstActivatedAt,
        closedAt: opts.state === 'OFF' ? opts.firstActivatedAt : null,
        draining: opts.draining ?? false,
      },
    });
    const revisions = await prisma.automationEmailRevision.findMany({
      where: { publicationId: pubId, automationId },
      select: { id: true, stepId: true, revision: true, subject: true },
    });
    const revByStep = new Map(revisions.map((r) => [r.stepId, r]));
    return { automationId, versionId: version.id, generationId: generation.id, graph, revByStep };
  };

  const addEnrollment = async (input: {
    publicationId: string;
    automationId: string;
    versionId: string;
    generationId: string;
    subscriberId: string;
    status?: AutomationEnrollmentStatus;
    enteredAt?: Date;
    endedAt?: Date | null;
    reason?: string | null;
    holdReason?: string | null;
    heldAt?: Date | null;
    currentStepId?: string | null;
    eventKey?: string;
  }) => {
    const status = input.status ?? 'COMPLETED';
    const enteredAt = input.enteredAt ?? now;
    return prisma.automationEnrollment.create({
      data: {
        publicationId: input.publicationId,
        automationId: input.automationId,
        versionId: input.versionId,
        generationId: input.generationId,
        generation: 1,
        subscriberId: input.subscriberId,
        consentEpoch: 0,
        eventKey: input.eventKey ?? `evt:${++seq}`,
        entryKind: 'SIGNAL',
        occurredAt: enteredAt,
        enteredAt,
        status,
        endedAt: status === 'RUNNING' ? null : (input.endedAt ?? enteredAt),
        reason: input.reason ?? (status === 'COMPLETED' ? 'completed' : null),
        holdReason: input.holdReason ?? null,
        heldAt: input.heldAt ?? null,
        currentStepId: input.currentStepId ?? null,
      },
    });
  };

  const addDelivery = async (input: {
    publicationId: string;
    automationId: string;
    versionId: string;
    enrollmentId: string;
    subscriberId: string;
    stepId: string;
    emailRevisionId: string | null;
    state?: AutomationDeliveryState;
    acceptedAt: Date | null;
    deliveredAt?: Date | null;
    openedAt?: Date | null;
    lastOpenedAt?: Date | null;
    clickedAt?: Date | null;
    trackOpens?: boolean;
    trackClicks?: boolean;
    opensIncomplete?: boolean;
    clicksIncomplete?: boolean;
    messageId?: string | null;
  }) => {
    const execution = await prisma.automationStepExecution.create({
      data: {
        publicationId: input.publicationId,
        automationId: input.automationId,
        enrollmentId: input.enrollmentId,
        stepId: input.stepId,
        stepType: 'EMAIL',
        resolvedVersionId: input.versionId,
        resolvedEmailRevisionId: input.emailRevisionId,
        state: (input.state ?? 'ACCEPTED') === 'ACCEPTED' ? 'COMPLETED' : 'WAITING',
        startedAt: input.acceptedAt ?? now,
        completedAt: (input.state ?? 'ACCEPTED') === 'ACCEPTED' ? (input.acceptedAt ?? now) : null,
      },
    });
    return prisma.automationDelivery.create({
      data: {
        publicationId: input.publicationId,
        automationId: input.automationId,
        stepId: input.stepId,
        enrollmentId: input.enrollmentId,
        executionId: execution.id,
        subscriberId: input.subscriberId,
        emailRevisionId: input.emailRevisionId,
        state: input.state ?? 'ACCEPTED',
        nextAttemptAt: input.acceptedAt ?? now,
        acceptedAt: input.acceptedAt,
        deliveredAt: input.deliveredAt ?? null,
        openedAt: input.openedAt ?? null,
        lastOpenedAt: input.lastOpenedAt ?? input.openedAt ?? null,
        clickedAt: input.clickedAt ?? null,
        trackOpens: input.trackOpens ?? true,
        trackClicks: input.trackClicks ?? true,
        opensIncomplete: input.opensIncomplete ?? false,
        clicksIncomplete: input.clicksIncomplete ?? false,
        messageId: input.messageId ?? (input.acceptedAt ? `msg-${++seq}` : null),
      },
    });
  };

  const addNewsletter = async (
    pubId: string,
    opts: {
      subject: string;
      trackOpens?: boolean | null;
      trackClicks?: boolean | null;
      opensIncomplete?: boolean;
      clicksIncomplete?: boolean;
      rolledUpDelivered?: number;
      rolledUpOpens?: number;
      deliveries: {
        subscriberId: string;
        sentAt: Date;
        deliveredAt?: Date | null;
        openedAt?: Date | null;
        clickedAt?: Date | null;
      }[];
    },
  ) => {
    const send = await prisma.emailSend.create({
      data: {
        publicationId: pubId,
        subject: opts.subject,
        audience: 'EVERYONE',
        status: 'SENT',
        recipientCount: opts.deliveries.length,
        sentCount: opts.deliveries.length,
        deliveredCount: opts.rolledUpDelivered ?? opts.deliveries.filter((d) => d.deliveredAt).length,
        openCount: opts.rolledUpOpens ?? opts.deliveries.filter((d) => d.openedAt).length,
        trackOpens: opts.trackOpens === undefined ? true : opts.trackOpens,
        trackClicks: opts.trackClicks === undefined ? true : opts.trackClicks,
        opensIncomplete: opts.opensIncomplete ?? false,
        clicksIncomplete: opts.clicksIncomplete ?? false,
        startedAt: opts.deliveries[0]?.sentAt ?? now,
        completedAt: opts.deliveries[0]?.sentAt ?? now,
      },
    });
    for (const d of opts.deliveries) {
      await prisma.emailDelivery.create({
        data: {
          sendId: send.id,
          subscriberId: d.subscriberId,
          sentAt: d.sentAt,
          deliveredAt: d.deliveredAt ?? null,
          openedAt: d.openedAt ?? null,
          lastOpenedAt: d.openedAt ?? null,
          clickedAt: d.clickedAt ?? null,
          messageId: `nl-${++seq}`,
        },
      });
    }
    return send;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .overrideProvider(AUTOMATIONS_CLOCK)
      .useValue(() => now)
      .overrideProvider(MailTransport)
      .useValue(new InMemoryMailTransport())
      .overrideProvider(NewsletterRenderer)
      .useValue(renderer)
      .compile();
    app = setupApp(moduleRef.createNestApplication({ bodyParser: false }));
    await app.init();
    prisma = app.get(PrismaService);

    for (const role of ['owner', 'member', 'contributor'] as const) {
      const res = await request(app.getHttpServer())
        .post('/v1/auth/signup')
        .send({ email: `${role}@${runId}.test`, password: 'a-long-enough-password', name: role })
        .expect(201);
      const cookie = (res.headers['set-cookie'] as unknown as string[])
        .find((c) => c.startsWith('mb_access='))!
        .split(';')[0];
      if (role === 'owner') {
        ownerId = res.body.id;
        ownerCookie = cookie;
      } else if (role === 'member') {
        memberId = res.body.id;
        memberCookie = cookie;
      } else {
        contributorId = res.body.id;
        contributorCookie = cookie;
      }
    }
  });

  afterAll(async () => {
    if (!app) return;
    await prisma.publication.deleteMany({ where: { slug: { startsWith: runId } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${runId}.test` } } });
    await app.close();
  });

  it('handles no data at all: empty publication, draft, and empty active automation', async () => {
    setNow('2026-06-15T12:00:00.000Z');
    const pubId = await mkPub('empty');

    const { body: emptyList } = await api(pubId, 'get', '/automations').expect(200);
    expect(emptyList).toMatchObject({
      items: [],
      nextCursor: null,
      summary: {
        draft: 0,
        on: 0,
        off: 0,
        metrics: {
          sent: 0,
          sentPrevious: 0,
          sentDelta: 0,
          sentDeltaPercent: null,
          opened: null,
          openedUnavailableReason: 'no_deliveries',
          openedPrevious: null,
          openedPreviousUnavailableReason: 'no_deliveries',
          openedDeltaPp: null,
          newsletterOpened: null,
          newsletterOpenedUnavailableReason: 'no_deliveries',
          insideNow: 0,
        },
      },
    });

    const { body: draft } = await api(pubId, 'post', '/automations', {
      name: 'Untouched draft',
      starterKey: 'welcome-new-readers',
    }).expect(201);
    const { body: draftResults } = await api(pubId, 'get', `/automations/${draft.id}/results`).expect(200);
    expect(draftResults).toMatchObject({
      automationId: draft.id,
      state: 'DRAFT',
      firstActivatedAt: null,
      activityState: 'draft',
      health: 'draft',
      attentionReason: null,
      draining: null,
      drainingCount: null,
      weakestStep: null,
      weakestStepUnavailableReason: 'draft',
      summary: {
        insideNow: null,
        completed: null,
        completedThisMonth: null,
        allEmailsFinished: null,
        opened: null,
        openRate: null,
        openRateUnavailableReason: 'draft',
        clicked: null,
        clickRate: null,
        clickRateUnavailableReason: 'draft',
        newsletterBenchmark: {
          openRate: null,
          openRateUnavailableReason: 'draft',
          clickRate: null,
          clickRateUnavailableReason: 'draft',
          period: null,
        },
        unavailableReason: 'draft',
      },
    });
    expect(draftResults.emails).toHaveLength(3);
    expect(draftResults.emails[0]).toMatchObject({
      stepId: 'email_1',
      ordinal: 1,
      removed: false,
      editable: true,
      accepted: null,
      delivered: null,
      opened: null,
      openRate: null,
      openRateUnavailableReason: 'draft',
      clicked: null,
      clickRate: null,
      clickRateUnavailableReason: 'draft',
    });

    const active = await mkPublishedFlow(pubId, {
      name: 'Quiet active',
      firstActivatedAt: new Date('2026-06-01T00:00:00.000Z'),
    });
    const { body: emptyActive } = await api(pubId, 'get', `/automations/${active.automationId}/results`).expect(200);
    expect(emptyActive).toMatchObject({
      state: 'ON',
      firstActivatedAt: '2026-06-01T00:00:00.000Z',
      activityState: 'empty',
      health: 'healthy',
      attentionReason: null,
      weakestStep: null,
      weakestStepUnavailableReason: 'not_enough_comparable_steps',
      summary: {
        insideNow: 0,
        completed: 0,
        completedThisMonth: 0,
        allEmailsFinished: 0,
        accepted: 0,
        delivered: 0,
        opened: 0,
        openRate: null,
        openRateUnavailableReason: 'no_deliveries',
        clicked: 0,
        clickRate: null,
        clickRateUnavailableReason: 'no_deliveries',
        newsletterBenchmark: {
          openRate: null,
          openRateUnavailableReason: 'no_deliveries',
        },
        unavailableReason: null,
      },
    });
  });

  it('enforces Contributor denial, Member access, and cross-publication isolation', async () => {
    setNow('2026-06-15T12:00:00.000Z');
    const pubA = await mkPub('iso-a');
    const pubB = await mkPub('iso-b');
    const flowA = await mkPublishedFlow(pubA, { firstActivatedAt: new Date('2026-06-01T00:00:00.000Z') });
    const flowB = await mkPublishedFlow(pubB, { firstActivatedAt: new Date('2026-06-01T00:00:00.000Z') });

    const subB = await mkSubscriber(pubB);
    const runB = await addEnrollment({
      publicationId: pubB,
      automationId: flowB.automationId,
      versionId: flowB.versionId,
      generationId: flowB.generationId,
      subscriberId: subB.id,
      status: 'COMPLETED',
      enteredAt: new Date('2026-06-05T10:00:00.000Z'),
      endedAt: new Date('2026-06-05T11:00:00.000Z'),
    });
    await addDelivery({
      publicationId: pubB,
      automationId: flowB.automationId,
      versionId: flowB.versionId,
      enrollmentId: runB.id,
      subscriberId: subB.id,
      stepId: 'email_1',
      emailRevisionId: flowB.revByStep.get('email_1')!.id,
      acceptedAt: new Date('2026-06-05T10:00:00.000Z'),
      deliveredAt: new Date('2026-06-05T10:01:00.000Z'),
      openedAt: new Date('2026-06-05T10:05:00.000Z'),
    });
    await addNewsletter(pubB, {
      subject: 'Pub B newsletter',
      deliveries: [
        {
          subscriberId: subB.id,
          sentAt: new Date('2026-06-05T10:00:00.000Z'),
          deliveredAt: new Date('2026-06-05T10:01:00.000Z'),
          openedAt: new Date('2026-06-05T10:05:00.000Z'),
        },
      ],
    });

    // Contributor cannot read list, detail, or results
    expect((await api(pubA, 'get', '/automations', undefined, contributorCookie).expect(403)).body.code).toBe('forbidden');
    expect((await api(pubA, 'get', `/automations/${flowA.automationId}`, undefined, contributorCookie).expect(403)).body.code).toBe('forbidden');
    expect((await api(pubA, 'get', `/automations/${flowA.automationId}/results`, undefined, contributorCookie).expect(403)).body.code).toBe('forbidden');

    // Member can read list and results
    await api(pubA, 'get', '/automations', undefined, memberCookie).expect(200);
    await api(pubA, 'get', `/automations/${flowA.automationId}/results`, undefined, memberCookie).expect(200);

    // Pub B has its own
    const { body: listB } = await api(pubB, 'get', '/automations').expect(200);
    expect(listB.summary.metrics).toMatchObject({ sent: 1, opened: 100, newsletterOpened: 100, insideNow: 0 });

    // Pub A sees zero of Pub B's sends/newsletters and 404 for Pub B's automation ID
    const { body: listA } = await api(pubA, 'get', '/automations').expect(200);
    expect(listA.summary.metrics).toMatchObject({
      sent: 0,
      opened: null,
      newsletterOpened: null,
      insideNow: 0,
    });
    expect((await api(pubA, 'get', `/automations/${flowB.automationId}/results`).expect(404)).body.code).toBe(
      'automation_not_found',
    );
  });

  it('counts cohorts by acceptance date, excludes opens without delivery, deduplicates 5 opens and 2 link clicks, and excludes tests', async () => {
    setNow('2026-06-15T12:00:00.000Z');
    const pubId = await mkPub('rules');
    const flow = await mkPublishedFlow(pubId, {
      name: 'Rules Flow',
      firstActivatedAt: new Date('2026-05-01T00:00:00.000Z'),
    });

    // Previous month cohort [2026-05-01, 2026-06-15 -> prev 2026-05-01..2026-05-15 12:00:00.001):
    // 3 deliveries accepted in May 1..15:
    //   p1: delivered in May, opened in JUNE (last month's delivery opened this month -> counts in MAY, not June!)
    //   p2: delivered in May, not opened
    //   p3: delivered in May, not opened
    // -> May cohort: sentPrevious = 3, openedPrevious = 1/3 = 33.3% (33.3333...%)
    // Also pLate: accepted May 20 (OUTSIDE same elapsed period of last month -> NOT in sentPrevious, still in lifetime!)
    const [p1, p2, p3, pLate] = await Promise.all([
      mkSubscriber(pubId),
      mkSubscriber(pubId),
      mkSubscriber(pubId),
      mkSubscriber(pubId),
    ]);
    const e1Rev = flow.revByStep.get('email_1')!.id;
    const e2Rev = flow.revByStep.get('email_2')!.id;

    for (const [sub, acc, del, op] of [
      [p1, '2026-05-05T10:00:00Z', '2026-05-05T10:01:00Z', '2026-06-02T09:00:00Z'], // opened THIS month!
      [p2, '2026-05-10T10:00:00Z', '2026-05-10T10:01:00Z', null],
      [p3, '2026-05-15T12:00:00Z', '2026-05-15T12:01:00Z', null],
      [pLate, '2026-05-20T10:00:00Z', '2026-05-20T10:01:00Z', '2026-05-20T11:00:00Z'], // after May 15 12:00
    ] as const) {
      const enr = await addEnrollment({
        publicationId: pubId,
        automationId: flow.automationId,
        versionId: flow.versionId,
        generationId: flow.generationId,
        subscriberId: sub.id,
        enteredAt: new Date(acc),
        endedAt: new Date(acc),
      });
      await addDelivery({
        publicationId: pubId,
        automationId: flow.automationId,
        versionId: flow.versionId,
        enrollmentId: enr.id,
        subscriberId: sub.id,
        stepId: 'email_1',
        emailRevisionId: e1Rev,
        acceptedAt: new Date(acc),
        deliveredAt: new Date(del),
        openedAt: op ? new Date(op) : null,
      });
    }

    // Current month cohort [2026-06-01, 2026-06-15T12:00:00.001Z):
    // 4 accepted deliveries:
    //   c1 (email_1): delivered, opened 5 times via recordFeedback + clicked 2 distinct links via recordFeedback -> counts 1 open, 1 click!
    //   c2 (email_1): delivered, opened once -> counts 1 open
    //   c3 (email_1): delivered, NOT opened -> counts 0 opens
    //   c4 (email_1): accepted, NO deliveredAt, HAS openedAt & clickedAt (open without delivery event!) -> NOT in denominator or numerator!
    // Also a non-accepted QUEUED delivery (must never count in accepted!)
    // -> June cohort: sent = 4, eligibleDelivered = 3, opened = 2 -> 66.7% (66.6666...%)
    // -> openedDeltaPp = round1(66.6666... - 33.3333...) = 33.3 (NOT 66.7 - 33.3 = 33.4!)
    const [c1, c2, c3, c4, cQueued] = await Promise.all([
      mkSubscriber(pubId),
      mkSubscriber(pubId),
      mkSubscriber(pubId),
      mkSubscriber(pubId),
      mkSubscriber(pubId),
    ]);

    const enrC1 = await addEnrollment({
      publicationId: pubId,
      automationId: flow.automationId,
      versionId: flow.versionId,
      generationId: flow.generationId,
      subscriberId: c1.id,
      enteredAt: new Date('2026-06-03T10:00:00Z'),
      endedAt: new Date('2026-06-04T10:00:00Z'),
    });
    const delC1 = await addDelivery({
      publicationId: pubId,
      automationId: flow.automationId,
      versionId: flow.versionId,
      enrollmentId: enrC1.id,
      subscriberId: c1.id,
      stepId: 'email_1',
      emailRevisionId: e1Rev,
      acceptedAt: new Date('2026-06-03T10:00:00Z'),
      messageId: `five-opens-${++seq}`,
    });
    // Record real delivery + 5 opens + 2 distinct link clicks via recordFeedback!
    await prisma.$transaction(async (tx) => {
      const msg = delC1.messageId!;
      const sentAt = new Date('2026-06-03T10:00:00Z');
      await recordFeedback(tx, delC1.id, {
        messageId: msg,
        type: 'DELIVERED',
        url: null,
        sentAt,
        occurredAt: new Date('2026-06-03T10:01:00Z'),
        receivedAt: new Date('2026-06-03T10:01:01Z'),
      });
      for (let i = 1; i <= 5; i += 1) {
        await recordFeedback(tx, delC1.id, {
          messageId: msg,
          type: 'OPENED',
          url: null,
          sentAt,
          occurredAt: new Date(`2026-06-03T10:0${i + 1}:00Z`),
          receivedAt: new Date(`2026-06-03T10:0${i + 1}:01Z`),
        });
      }
      for (const url of ['https://example.com/a', 'https://example.com/b']) {
        await recordFeedback(tx, delC1.id, {
          messageId: msg,
          type: 'CLICKED',
          url,
          sentAt,
          occurredAt: new Date('2026-06-03T10:15:00Z'),
          receivedAt: new Date('2026-06-03T10:15:01Z'),
        });
      }
    });
    expect(await prisma.automationClick.count({ where: { deliveryId: delC1.id } })).toBe(2);

    // c2 delivered & opened, c3 delivered not opened, c4 open WITHOUT delivery event
    for (const [sub, del, op, clk] of [
      [c2, '2026-06-04T10:01:00Z', '2026-06-04T11:00:00Z', null],
      [c3, '2026-06-05T10:01:00Z', null, null],
      [c4, null, '2026-06-06T11:00:00Z', '2026-06-06T11:05:00Z'],
    ] as const) {
      const enr = await addEnrollment({
        publicationId: pubId,
        automationId: flow.automationId,
        versionId: flow.versionId,
        generationId: flow.generationId,
        subscriberId: sub.id,
        enteredAt: new Date('2026-06-04T10:00:00Z'),
        endedAt: new Date('2026-06-06T10:00:00Z'),
      });
      await addDelivery({
        publicationId: pubId,
        automationId: flow.automationId,
        versionId: flow.versionId,
        enrollmentId: enr.id,
        subscriberId: sub.id,
        stepId: 'email_1',
        emailRevisionId: e1Rev,
        acceptedAt: new Date('2026-06-04T10:00:00Z'),
        deliveredAt: del ? new Date(del) : null,
        openedAt: op ? new Date(op) : null,
        clickedAt: clk ? new Date(clk) : null,
      });
    }

    // Queued delivery (not accepted) and a real test run (must never count!)
    const enrQueued = await addEnrollment({
      publicationId: pubId,
      automationId: flow.automationId,
      versionId: flow.versionId,
      generationId: flow.generationId,
      subscriberId: cQueued.id,
      status: 'RUNNING',
      enteredAt: new Date('2026-06-10T10:00:00Z'),
      currentStepId: 'email_1',
    });
    await addDelivery({
      publicationId: pubId,
      automationId: flow.automationId,
      versionId: flow.versionId,
      enrollmentId: enrQueued.id,
      subscriberId: cQueued.id,
      stepId: 'email_1',
      emailRevisionId: e1Rev,
      state: 'QUEUED',
      acceptedAt: null,
    });
    // Create a test run with an ACCEPTED test message directly in automation_test_runs
    const testRun = await prisma.automationTestRun.create({
      data: {
        publicationId: pubId,
        automationId: flow.automationId,
        requesterId: ownerId,
        timing: 'NOW',
        finishedAt: new Date('2026-06-10T10:00:00Z'),
      },
    });
    await prisma.automationTestMessage.create({
      data: {
        publicationId: pubId,
        automationId: flow.automationId,
        runId: testRun.id,
        position: 1,
        stepId: 'email_1',
        emailRevisionId: e1Rev,
        email: `tester@${runId}.test`,
        dueAt: new Date('2026-06-10T10:00:00Z'),
        state: 'ACCEPTED',
        sentAt: new Date('2026-06-10T10:00:00Z'),
      },
    });

    // Repeated run (EVERY_TIME): c1 enters a SECOND time on email_2 (and completes) -> counts separately!
    const repeatRun = await addEnrollment({
      publicationId: pubId,
      automationId: flow.automationId,
      versionId: flow.versionId,
      generationId: flow.generationId,
      subscriberId: c1.id,
      enteredAt: new Date('2026-06-12T10:00:00Z'),
      endedAt: new Date('2026-06-12T12:00:00Z'),
      eventKey: `repeat:${++seq}`,
    });
    await addDelivery({
      publicationId: pubId,
      automationId: flow.automationId,
      versionId: flow.versionId,
      enrollmentId: repeatRun.id,
      subscriberId: c1.id,
      stepId: 'email_2',
      emailRevisionId: e2Rev,
      acceptedAt: new Date('2026-06-12T10:00:00Z'),
      deliveredAt: new Date('2026-06-12T10:01:00Z'),
      openedAt: null, // 0 of 1 opened on email_2!
    });

    // Recheck math with repeatRun included in June:
    // June cohort: c1(e1, del+open), c2(e1, del+open), c3(e1, del, no open), c4(e1, no del), repeat(e2, del, no open)
    // -> sent = 5, eligibleDelivered = 4, opened = 2 -> 50.0%
    // -> May cohort: sentPrevious = 3, eligibleDelivered = 3, opened = 1 -> 33.3% (33.3333...)
    // -> sentDelta = 5 - 3 = 2, sentDeltaPercent = round1(200/3) = 66.7
    // -> openedDeltaPp = round1(50 - 33.3333...) = 16.7!
    // Lifetime totals for this automation:
    //   accepted = 4 (May) + 5 (June) = 9
    //   delivered = 4 (May) + 4 (June) = 8
    //   email_1: accepted = 8, delivered = 7, opened = 4 (p1, pLate, c1, c2) -> 4/7 = 57.1%, clicked = 1 (c1, despite 2 links; c4 excluded!) -> 1/7 = 14.3%
    //   email_2: accepted = 1, delivered = 1, opened = 0 -> 0.0% (measured zero!)
    //   automation lifetime open rate = 4/8 = 50.0%, click rate = 1/8 = 12.5%
    //   weakestStep: email_2 (0%) vs email_1 (57.1%) -> email_2!
    const { body: list } = await api(pubId, 'get', '/automations').expect(200);
    expect(list.summary.metrics).toMatchObject({
      sent: 5,
      sentPrevious: 3,
      sentDelta: 2,
      sentDeltaPercent: 66.7,
      opened: 50,
      openedUnavailableReason: null,
      openedPrevious: 33.3,
      openedDeltaPp: 16.7,
      insideNow: 1,
    });
    expect(list.items[0].metrics).toMatchObject({
      inside: 1,
      completed: 9,
      openRate: 50,
      unavailableReason: null,
    });

    const { body: detail } = await api(pubId, 'get', `/automations/${flow.automationId}`).expect(200);
    const { body: results } = await api(pubId, 'get', `/automations/${flow.automationId}/results`).expect(200);
    // Detail, list, and results all agree on shared counts
    expect(detail.metrics.inside).toBe(results.summary.insideNow);
    expect(detail.metrics.completed).toBe(results.summary.completed);
    expect(list.items[0].metrics.openRate).toBe(results.summary.openRate);

    expect(results.summary).toMatchObject({
      insideNow: 1,
      completed: 9,
      completedThisMonth: 5,
      completedPreviousMonth: 3,
      completedMonthDelta: 2,
      accepted: 9,
      delivered: 8,
      opened: 4,
      openEligibleDelivered: 8,
      openRate: 50,
      openRateUnavailableReason: null,
      clicked: 1,
      clickEligibleDelivered: 8,
      clickRate: 12.5,
      clickRateUnavailableReason: null,
    });
    expect(results.weakestStep).toEqual({
      stepId: 'email_2',
      ordinal: 2,
      subject: flow.revByStep.get('email_2')!.subject,
      openRate: 0,
    });
    const row1 = results.emails.find((e: { stepId: string }) => e.stepId === 'email_1');
    const row2 = results.emails.find((e: { stepId: string }) => e.stepId === 'email_2');
    expect(row1).toMatchObject({
      ordinal: 1,
      accepted: 8,
      delivered: 7,
      opened: 4,
      openEligibleDelivered: 7,
      openRate: 57.1,
      clicked: 1,
      clickEligibleDelivered: 7,
      clickRate: 14.3,
    });
    expect(row2).toMatchObject({
      ordinal: 2,
      accepted: 1,
      delivered: 1,
      opened: 0,
      openEligibleDelivered: 1,
      openRate: 0,
      openRateUnavailableReason: null,
      clicked: 0,
      clickRate: 0,
    });
  });

  it('rounds once to one decimal on percentage-point deltas (66.7 - 33.3 => 33.3, not 33.4)', async () => {
    setNow('2026-06-15T12:00:00.000Z');
    const pubId = await mkPub('round-once');
    const flow = await mkPublishedFlow(pubId, { firstActivatedAt: new Date('2026-05-01T00:00:00.000Z') });
    const e1Rev = flow.revByStep.get('email_1')!.id;

    // 3 delivered in May (1 opened = 33.3333...%), 3 delivered in June (2 opened = 66.6666...%)
    for (const [acc, opened] of [
      ['2026-05-05T10:00:00Z', true],
      ['2026-05-06T10:00:00Z', false],
      ['2026-05-07T10:00:00Z', false],
      ['2026-06-05T10:00:00Z', true],
      ['2026-06-06T10:00:00Z', true],
      ['2026-06-07T10:00:00Z', false],
    ] as const) {
      const sub = await mkSubscriber(pubId);
      const enr = await addEnrollment({
        publicationId: pubId,
        automationId: flow.automationId,
        versionId: flow.versionId,
        generationId: flow.generationId,
        subscriberId: sub.id,
        enteredAt: new Date(acc),
      });
      await addDelivery({
        publicationId: pubId,
        automationId: flow.automationId,
        versionId: flow.versionId,
        enrollmentId: enr.id,
        subscriberId: sub.id,
        stepId: 'email_1',
        emailRevisionId: e1Rev,
        acceptedAt: new Date(acc),
        deliveredAt: new Date(acc),
        openedAt: opened ? new Date(acc) : null,
      });
    }

    const { body: list } = await api(pubId, 'get', '/automations').expect(200);
    expect(list.summary.metrics).toMatchObject({
      opened: 66.7,
      openedPrevious: 33.3,
      openedDeltaPp: 33.3,
    });
  });

  it('excludes tracking-off and interrupted tracking per metric independently', async () => {
    setNow('2026-06-15T12:00:00.000Z');
    const pubId = await mkPub('tracking');
    const flow = await mkPublishedFlow(pubId, { firstActivatedAt: new Date('2026-06-01T00:00:00.000Z') });
    const e1Rev = flow.revByStep.get('email_1')!.id;
    const e2Rev = flow.revByStep.get('email_2')!.id;
    const e3Rev = flow.revByStep.get('email_3')!.id;

    // email_1: trackOpens = false, trackClicks = true (2 delivered, 1 clicked)
    // email_2: trackOpens = true, opensIncomplete = true (interrupted!), trackClicks = true (2 delivered, 2 clicked)
    // email_3: trackOpens = true, complete (2 delivered, 1 opened), trackClicks = false
    for (let i = 0; i < 2; i += 1) {
      const sub = await mkSubscriber(pubId);
      const enr = await addEnrollment({
        publicationId: pubId,
        automationId: flow.automationId,
        versionId: flow.versionId,
        generationId: flow.generationId,
        subscriberId: sub.id,
        enteredAt: new Date('2026-06-05T10:00:00Z'),
      });
      await addDelivery({
        publicationId: pubId,
        automationId: flow.automationId,
        versionId: flow.versionId,
        enrollmentId: enr.id,
        subscriberId: sub.id,
        stepId: 'email_1',
        emailRevisionId: e1Rev,
        acceptedAt: new Date('2026-06-05T10:00:00Z'),
        deliveredAt: new Date('2026-06-05T10:01:00Z'),
        openedAt: new Date('2026-06-05T10:05:00Z'), // must be ignored since trackOpens=false
        clickedAt: i === 0 ? new Date('2026-06-05T10:06:00Z') : null,
        trackOpens: false,
        trackClicks: true,
      });
      await addDelivery({
        publicationId: pubId,
        automationId: flow.automationId,
        versionId: flow.versionId,
        enrollmentId: enr.id,
        subscriberId: sub.id,
        stepId: 'email_2',
        emailRevisionId: e2Rev,
        acceptedAt: new Date('2026-06-07T10:00:00Z'),
        deliveredAt: new Date('2026-06-07T10:01:00Z'),
        openedAt: new Date('2026-06-07T10:05:00Z'), // must be ignored since opensIncomplete=true
        clickedAt: new Date('2026-06-07T10:06:00Z'),
        trackOpens: true,
        opensIncomplete: true,
        trackClicks: true,
      });
      await addDelivery({
        publicationId: pubId,
        automationId: flow.automationId,
        versionId: flow.versionId,
        enrollmentId: enr.id,
        subscriberId: sub.id,
        stepId: 'email_3',
        emailRevisionId: e3Rev,
        acceptedAt: new Date('2026-06-10T10:00:00Z'),
        deliveredAt: new Date('2026-06-10T10:01:00Z'),
        openedAt: i === 0 ? new Date('2026-06-10T10:05:00Z') : null,
        trackOpens: true,
        trackClicks: false,
      });
    }

    const { body: results } = await api(pubId, 'get', `/automations/${flow.automationId}/results`).expect(200);
    const [r1, r2, r3] = results.emails;
    expect(r1).toMatchObject({
      stepId: 'email_1',
      delivered: 2,
      opened: null,
      openRate: null,
      openRateUnavailableReason: 'tracking_off',
      clicked: 1,
      clickRate: 50,
      clickRateUnavailableReason: null,
    });
    expect(r2).toMatchObject({
      stepId: 'email_2',
      delivered: 2,
      opened: null,
      openRate: null,
      openRateUnavailableReason: 'tracking_interrupted',
      clicked: 2,
      clickRate: 100,
      clickRateUnavailableReason: null,
    });
    expect(r3).toMatchObject({
      stepId: 'email_3',
      delivered: 2,
      opened: 1,
      openRate: 50,
      openRateUnavailableReason: null,
      clicked: null,
      clickRate: null,
      clickRateUnavailableReason: 'tracking_off',
    });
    // Automation totals: only email_3 is eligible for opens (1/2 = 50%), only email_1+email_2 for clicks (3/4 = 75%)
    expect(results.summary).toMatchObject({
      accepted: 6,
      delivered: 6,
      opened: 1,
      openEligibleDelivered: 2,
      openRate: 50,
      clicked: 3,
      clickEligibleDelivered: 4,
      clickRate: 75,
    });
    // Only ONE editable step (email_3) has tracked open deliveries -> no weakestStep!
    expect(results.weakestStep).toBeNull();
    expect(results.weakestStepUnavailableReason).toBe('not_enough_comparable_steps');
  });

  it('computes newsletter benchmark at delivery level over the exact half-open period, never lifetime counters', async () => {
    setNow('2026-06-15T12:00:00.000Z');
    const pubId = await mkPub('nl-bench');
    const flow = await mkPublishedFlow(pubId, { firstActivatedAt: new Date('2026-05-15T00:00:00.000Z') });
    const subs = await Promise.all(Array.from({ length: 5 }, () => mkSubscriber(pubId)));

    // 1. Old April newsletter (before activation AND before June): 100% opened, huge bogus rolled-up counters (999/1000)
    await addNewsletter(pubId, {
      subject: 'April newsletter',
      rolledUpDelivered: 1000,
      rolledUpOpens: 999,
      deliveries: subs.map((s) => ({
        subscriberId: s.id,
        sentAt: new Date('2026-04-10T10:00:00Z'),
        deliveredAt: new Date('2026-04-10T10:01:00Z'),
        openedAt: new Date('2026-04-10T11:00:00Z'),
      })),
    });

    // 2. Late May newsletter (AFTER firstActivatedAt May 15, BEFORE June 1): 4 delivered, 4 opened (100%),
    //    including one opened in June (cohort by sentAt, so belongs to May, NOT June!)
    await addNewsletter(pubId, {
      subject: 'Late May newsletter',
      deliveries: subs.slice(0, 4).map((s, idx) => ({
        subscriberId: s.id,
        sentAt: new Date('2026-05-20T10:00:00Z'),
        deliveredAt: new Date('2026-05-20T10:01:00Z'),
        openedAt: new Date(idx === 0 ? '2026-06-05T11:00:00Z' : '2026-05-20T11:00:00Z'),
      })),
    });

    // 3. June newsletter (in current month):
    //    subs[0]: delivered + opened
    //    subs[1]: delivered, not opened
    //    subs[2]: delivered, not opened
    //    subs[3]: delivered, not opened
    //    subs[4]: NO deliveredAt, HAS openedAt (undelivered open -> excluded!)
    // -> June eligible = 4, opened = 1 -> 25.0%!
    await addNewsletter(pubId, {
      subject: 'June newsletter',
      deliveries: [
        { subscriberId: subs[0].id, sentAt: new Date('2026-06-02T10:00:00Z'), deliveredAt: new Date('2026-06-02T10:01:00Z'), openedAt: new Date('2026-06-02T10:05:00Z') },
        { subscriberId: subs[1].id, sentAt: new Date('2026-06-02T10:00:00Z'), deliveredAt: new Date('2026-06-02T10:01:00Z') },
        { subscriberId: subs[2].id, sentAt: new Date('2026-06-02T10:00:00Z'), deliveredAt: new Date('2026-06-02T10:01:00Z') },
        { subscriberId: subs[3].id, sentAt: new Date('2026-06-02T10:00:00Z'), deliveredAt: new Date('2026-06-02T10:01:00Z') },
        { subscriberId: subs[4].id, sentAt: new Date('2026-06-02T10:00:00Z'), deliveredAt: null, openedAt: new Date('2026-06-02T10:05:00Z') },
      ],
    });

    // 4. June newsletter with interrupted opens -> excluded!
    await addNewsletter(pubId, {
      subject: 'June interrupted newsletter',
      opensIncomplete: true,
      deliveries: [
        { subscriberId: subs[0].id, sentAt: new Date('2026-06-08T10:00:00Z'), deliveredAt: new Date('2026-06-08T10:01:00Z'), openedAt: new Date('2026-06-08T10:05:00Z') },
      ],
    });

    // 5. June newsletter with trackOpens = false -> excluded!
    await addNewsletter(pubId, {
      subject: 'June untracked newsletter',
      trackOpens: false,
      deliveries: [
        { subscriberId: subs[0].id, sentAt: new Date('2026-06-09T10:00:00Z'), deliveredAt: new Date('2026-06-09T10:01:00Z'), openedAt: new Date('2026-06-09T10:05:00Z') },
      ],
    });

    // Dashboard list summary uses CURRENT MONTH [June 1, June 15 12:00:00.001): 1 / 4 = 25.0%
    const { body: list } = await api(pubId, 'get', '/automations').expect(200);
    expect(list.summary.metrics.newsletterOpened).toBe(25);
    expect(list.summary.metrics.newsletterOpenedUnavailableReason).toBeNull();

    // Automation results uses SINCE-ACTIVATION [May 15, June 15 12:00:00.001):
    // Late May (4/4) + June (1/4) = 5 / 8 = 62.5% (April's 5/5 & rolled-up 999/1000 excluded!)
    const { body: results } = await api(pubId, 'get', `/automations/${flow.automationId}/results`).expect(200);
    expect(results.summary.newsletterBenchmark).toMatchObject({
      openRate: 62.5,
      openRateUnavailableReason: null,
      period: {
        from: '2026-05-15T00:00:00.000Z',
        to: '2026-06-15T12:00:00.001Z',
      },
    });
  });

  it('tracks removed steps, multiple versions, content edits, and UNSENT_AND_NEW content overrides', async () => {
    setNow('2026-06-15T12:00:00.000Z');
    const pubId = await mkPub('versions');
    await publishSite(pubId);
    const flow = await mkPublishedFlow(pubId, {
      name: 'Multi-version flow',
      firstActivatedAt: new Date('2026-06-01T00:00:00.000Z'),
    });

    const e1Rev1 = flow.revByStep.get('email_1')!;
    const e2Rev1 = flow.revByStep.get('email_2')!;
    const e3Rev1 = flow.revByStep.get('email_3')!;

    // Reader 1 on Version 1 got email_1 rev 1 (before override), email_2 rev 1 (removed later), email_3 rev 1.
    // Reader 2 is ALREADY inside Version 1 with email_1 QUEUED (unsent) before UNSENT_AND_NEW is published,
    // so AutomationSendingService genuinely sends rev 2 via AutomationEmailOverride!
    const [r1, r2, r3] = await Promise.all([mkSubscriber(pubId), mkSubscriber(pubId), mkSubscriber(pubId)]);
    const enr1 = await addEnrollment({
      publicationId: pubId,
      automationId: flow.automationId,
      versionId: flow.versionId,
      generationId: flow.generationId,
      subscriberId: r1.id,
      enteredAt: new Date('2026-06-02T10:00:00Z'),
    });
    const enr2 = await addEnrollment({
      publicationId: pubId,
      automationId: flow.automationId,
      versionId: flow.versionId, // pinned to v1; receives rev 2 via real UNSENT_AND_NEW override!
      generationId: flow.generationId,
      subscriberId: r2.id,
      status: 'RUNNING',
      currentStepId: 'email_1',
      enteredAt: new Date('2026-06-03T10:00:00Z'),
    });
    const queuedR2 = await addDelivery({
      publicationId: pubId,
      automationId: flow.automationId,
      versionId: flow.versionId,
      enrollmentId: enr2.id,
      subscriberId: r2.id,
      stepId: 'email_1',
      emailRevisionId: null,
      state: 'QUEUED',
      acceptedAt: null,
    });

    // Edit email_1 to revision 2 ("Updated Welcome v2") and publish UNSENT_AND_NEW via real preflight + /changes
    const { body: detailBefore } = await api(pubId, 'get', `/automations/${flow.automationId}`).expect(200);
    const { body: savedE1 } = await api(pubId, 'put', `/automations/${flow.automationId}/emails/email_1`, {
      expectedRevision: detailBefore.revision,
      subject: 'Updated Welcome v2',
      preheader: 'Fresh preview',
    }).expect(200);
    const e1Rev2Id = savedE1.emailRevisionId as string;

    const { body: preflight } = await api(pubId, 'post', `/automations/${flow.automationId}/preflight`, {
      expectedRevision: savedE1.revision,
      intent: 'PUBLISH_CHANGES',
    }).expect(200);
    expect(preflight.ready, JSON.stringify(preflight.issues)).toBe(true);
    expect(preflight.changeScopes.UNSENT_AND_NEW).toMatchObject({ available: true, impactedCount: 1 });
    const { body: publishedV2 } = await api(pubId, 'post', `/automations/${flow.automationId}/changes`, {
      expectedRevision: savedE1.revision,
      confirmationId: preflight.confirmationId,
      scope: 'UNSENT_AND_NEW',
    }).expect(200);
    expect(publishedV2.impactedCount).toBe(1);
    const v2Id = publishedV2.liveVersion.id as string;

    // Dispatch r2's queued email with the real sending worker so it picks up the override (rev 2)!
    const baseConfig = app.get<ConfigService<Env, true>>(ConfigService);
    const dispatchConfig = {
      get: (key: keyof Env, opts?: never) =>
        key === 'AUTOMATIONS_DISPATCH_ENABLED' ? true : baseConfig.get(key, opts),
    } as unknown as ConfigService<Env, true>;
    const sender = new AutomationSendingService(
      prisma,
      dispatchConfig,
      app.get(PublicationMailService),
      app.get(AutomationReadinessService),
      () => now,
    );
    while (await sender.work(now)); // it may find emails of other publications first
    const sentR2 = await prisma.automationDelivery.findUniqueOrThrow({ where: { id: queuedR2.id } });
    expect(sentR2.state).toBe('ACCEPTED');
    expect(sentR2.emailRevisionId).toBe(e1Rev2Id);
    await prisma.$transaction(async (tx) => {
      await recordFeedback(tx, sentR2.id, {
        messageId: sentR2.messageId!,
        type: 'DELIVERED',
        url: null,
        sentAt: sentR2.acceptedAt!,
        occurredAt: new Date('2026-06-15T12:01:00Z'),
        receivedAt: new Date('2026-06-15T12:01:01Z'),
      });
      await recordFeedback(tx, sentR2.id, {
        messageId: sentR2.messageId!,
        type: 'OPENED',
        url: null,
        sentAt: sentR2.acceptedAt!,
        occurredAt: new Date('2026-06-15T12:05:00Z'),
        receivedAt: new Date('2026-06-15T12:05:01Z'),
      });
    });

    const enr3 = await addEnrollment({
      publicationId: pubId,
      automationId: flow.automationId,
      versionId: v2Id,
      generationId: flow.generationId,
      subscriberId: r3.id,
      enteredAt: new Date('2026-06-04T10:00:00Z'),
    });

    await addDelivery({
      publicationId: pubId,
      automationId: flow.automationId,
      versionId: flow.versionId,
      enrollmentId: enr1.id,
      subscriberId: r1.id,
      stepId: 'email_1',
      emailRevisionId: e1Rev1.id,
      acceptedAt: new Date('2026-06-02T10:00:00Z'),
      deliveredAt: new Date('2026-06-02T10:01:00Z'),
      openedAt: null, // 0/1 on rev1
    });
    await addDelivery({
      publicationId: pubId,
      automationId: flow.automationId,
      versionId: flow.versionId,
      enrollmentId: enr1.id,
      subscriberId: r1.id,
      stepId: 'email_2',
      emailRevisionId: e2Rev1.id,
      acceptedAt: new Date('2026-06-04T10:00:00Z'),
      deliveredAt: new Date('2026-06-04T10:01:00Z'),
      openedAt: null, // 0/1 on removed email_2 (lowest overall, but REMOVED -> cannot be weakestStep!)
    });
    await addDelivery({
      publicationId: pubId,
      automationId: flow.automationId,
      versionId: flow.versionId,
      enrollmentId: enr1.id,
      subscriberId: r1.id,
      stepId: 'email_3',
      emailRevisionId: e3Rev1.id,
      acceptedAt: new Date('2026-06-07T10:00:00Z'),
      deliveredAt: new Date('2026-06-07T10:01:00Z'),
      openedAt: new Date('2026-06-07T10:05:00Z'), // 1/2 = 50% on email_3
    });
    await addDelivery({
      publicationId: pubId,
      automationId: flow.automationId,
      versionId: v2Id,
      enrollmentId: enr3.id,
      subscriberId: r3.id,
      stepId: 'email_1',
      emailRevisionId: e1Rev2Id,
      acceptedAt: new Date('2026-06-04T10:00:00Z'),
      deliveredAt: new Date('2026-06-04T10:01:00Z'),
      openedAt: new Date('2026-06-04T10:05:00Z'), // opened rev2 -> email_1 total: 2/3 = 66.7%
    });
    await addDelivery({
      publicationId: pubId,
      automationId: flow.automationId,
      versionId: v2Id,
      enrollmentId: enr3.id,
      subscriberId: r3.id,
      stepId: 'email_3',
      emailRevisionId: e3Rev1.id,
      acceptedAt: new Date('2026-06-09T10:00:00Z'),
      deliveredAt: new Date('2026-06-09T10:01:00Z'),
      openedAt: null, // email_3 total: 1/2 = 50.0%
    });

    // Now remove email_2 in Version 3 (NEW_ONLY): email_1 -> wait_1 -> wait_2 -> email_3 (days 0 and 5!)
    const { body: v2Detail } = await api(pubId, 'get', `/automations/${flow.automationId}`).expect(200);
    const v2Graph = v2Detail.graph as WorkflowGraph;
    const v3Graph: WorkflowGraph = {
      ...v2Graph,
      steps: v2Graph.steps
        .filter((s) => s.id !== 'email_2')
        .map((s) => (s.id === 'wait_1' && s.type === 'WAIT' ? { ...s, next: 'wait_2' } : s)),
    };
    const { body: savedDraft } = await api(pubId, 'put', `/automations/${flow.automationId}/draft`, {
      expectedRevision: v2Detail.revision,
      graph: v3Graph,
    }).expect(200);
    const { body: preflight3 } = await api(pubId, 'post', `/automations/${flow.automationId}/preflight`, {
      expectedRevision: savedDraft.revision,
      intent: 'PUBLISH_CHANGES',
    }).expect(200);
    expect(preflight3.ready, JSON.stringify(preflight3.issues)).toBe(true);
    await api(pubId, 'post', `/automations/${flow.automationId}/changes`, {
      expectedRevision: savedDraft.revision,
      confirmationId: preflight3.confirmationId,
      scope: 'NEW_ONLY',
    }).expect(200);

    const { body: results } = await api(pubId, 'get', `/automations/${flow.automationId}/results`).expect(200);
    expect(results.emails).toHaveLength(3);
    const rowE1 = results.emails.find((e: { stepId: string }) => e.stepId === 'email_1');
    const rowE3 = results.emails.find((e: { stepId: string }) => e.stepId === 'email_3');
    const rowE2 = results.emails.find((e: { stepId: string }) => e.stepId === 'email_2');

    expect(rowE1).toMatchObject({
      ordinal: 1,
      removed: false,
      editable: true,
      emailRevisionId: e1Rev2Id,
      emailRevision: 2,
      subject: 'Updated Welcome v2',
      offset: { days: 0, hours: 0 },
      accepted: 3,
      delivered: 3,
      opened: 2,
      openRate: 66.7,
    });
    expect(rowE1.revisions).toEqual([
      expect.objectContaining({
        emailRevisionId: e1Rev1.id,
        emailRevision: 1,
        subject: e1Rev1.subject,
        accepted: 1,
        delivered: 1,
        opened: 0,
        openRate: 0,
      }),
      expect.objectContaining({
        emailRevisionId: e1Rev2Id,
        emailRevision: 2,
        subject: 'Updated Welcome v2',
        accepted: 2, // r2 (via override) + r3 (on v2)
        delivered: 2,
        opened: 2,
        openRate: 100,
      }),
    ]);

    expect(rowE3).toMatchObject({
      ordinal: 2,
      removed: false,
      editable: true,
      offset: { days: 5, hours: 120 },
      accepted: 2,
      delivered: 2,
      opened: 1,
      openRate: 50,
    });

    // Removed step stays identifiable with its totals and latest sent revision/subject
    expect(rowE2).toMatchObject({
      stepId: 'email_2',
      ordinal: null,
      removed: true,
      editable: false,
      emailRevisionId: e2Rev1.id,
      emailRevision: 1,
      subject: e2Rev1.subject,
      offset: null,
      accepted: 1,
      delivered: 1,
      opened: 0,
      openRate: 0,
    });

    // Weakest comparable step MUST be email_3 (50%), NOT removed email_2 (0%)!
    expect(results.weakestStep).toEqual({
      stepId: 'email_3',
      ordinal: 2,
      subject: e3Rev1.subject,
      openRate: 50,
    });
  });

  it('reports allEmailsFinished separately from completed on conditional paths, plus health and attentionReason', async () => {
    setNow('2026-06-15T12:00:00.000Z');
    const pubId = await mkPub('conditional');
    const flow = await mkPublishedFlow(pubId, {
      name: 'Win back',
      starterKey: 'win-back-quiet-readers',
      firstActivatedAt: new Date('2026-06-01T00:00:00.000Z'),
    });
    const e1Rev = flow.revByStep.get('email_1')!.id;
    const e2Rev = flow.revByStep.get('email_2')!.id;

    // Reader A: opened email_1 -> took YES branch (early END) -> COMPLETED, did NOT finish all emails
    // Reader B: did not open email_1 -> took NO branch -> got email_2 -> COMPLETED AND allEmailsFinished!
    // Reader C: RUNNING, held with emails_paused -> health = needs_attention, attentionReason = emails_paused
    const [rA, rB, rC] = await Promise.all([mkSubscriber(pubId), mkSubscriber(pubId), mkSubscriber(pubId)]);
    const enrA = await addEnrollment({
      publicationId: pubId,
      automationId: flow.automationId,
      versionId: flow.versionId,
      generationId: flow.generationId,
      subscriberId: rA.id,
      status: 'COMPLETED',
    });
    await addDelivery({
      publicationId: pubId,
      automationId: flow.automationId,
      versionId: flow.versionId,
      enrollmentId: enrA.id,
      subscriberId: rA.id,
      stepId: 'email_1',
      emailRevisionId: e1Rev,
      acceptedAt: new Date('2026-06-02T10:00:00Z'),
      deliveredAt: new Date('2026-06-02T10:01:00Z'),
      openedAt: new Date('2026-06-02T10:10:00Z'),
    });

    const enrB = await addEnrollment({
      publicationId: pubId,
      automationId: flow.automationId,
      versionId: flow.versionId,
      generationId: flow.generationId,
      subscriberId: rB.id,
      status: 'COMPLETED',
    });
    await addDelivery({
      publicationId: pubId,
      automationId: flow.automationId,
      versionId: flow.versionId,
      enrollmentId: enrB.id,
      subscriberId: rB.id,
      stepId: 'email_1',
      emailRevisionId: e1Rev,
      acceptedAt: new Date('2026-06-02T10:00:00Z'),
      deliveredAt: new Date('2026-06-02T10:01:00Z'),
    });
    await addDelivery({
      publicationId: pubId,
      automationId: flow.automationId,
      versionId: flow.versionId,
      enrollmentId: enrB.id,
      subscriberId: rB.id,
      stepId: 'email_2',
      emailRevisionId: e2Rev,
      acceptedAt: new Date('2026-06-09T10:00:00Z'),
      deliveredAt: new Date('2026-06-09T10:01:00Z'),
    });

    await addEnrollment({
      publicationId: pubId,
      automationId: flow.automationId,
      versionId: flow.versionId,
      generationId: flow.generationId,
      subscriberId: rC.id,
      status: 'RUNNING',
      holdReason: 'emails_paused',
      heldAt: new Date('2026-06-14T10:00:00Z'),
      currentStepId: 'email_1',
    });

    const { body: results } = await api(pubId, 'get', `/automations/${flow.automationId}/results`).expect(200);
    const { body: detail } = await api(pubId, 'get', `/automations/${flow.automationId}`).expect(200);
    const { body: list } = await api(pubId, 'get', '/automations').expect(200);

    expect(results).toMatchObject({
      activityState: 'has_activity',
      health: 'needs_attention',
      attentionReason: 'emails_paused',
      hasConditionalPaths: true,
      summary: {
        insideNow: 1,
        completed: 2,
        allEmailsFinished: 1,
        held: 1,
      },
    });
    expect(detail.attentionReason).toBe('emails_paused');
    expect(list.items[0].metrics.needsAttention).toBe(true);

    // Manual off (manual_finish) with draining run is healthy (needsAttention: false), while non-manual off needs attention
    const manualOff = await mkPublishedFlow(pubId, {
      name: 'Manual finish draining',
      firstActivatedAt: new Date('2026-06-01T00:00:00.000Z'),
      state: 'OFF',
      offReason: 'manual_finish',
      drainMode: 'FINISH',
      draining: true,
    });
    const rDrain = await mkSubscriber(pubId);
    await addEnrollment({
      publicationId: pubId,
      automationId: manualOff.automationId,
      versionId: manualOff.versionId,
      generationId: manualOff.generationId,
      subscriberId: rDrain.id,
      status: 'RUNNING',
      currentStepId: 'email_1',
    });
    const formBroken = await mkPublishedFlow(pubId, {
      name: 'Broken form off',
      firstActivatedAt: new Date('2026-06-01T00:00:00.000Z'),
      state: 'OFF',
      offReason: 'form_removed',
      drainMode: 'FINISH',
    });

    const { body: manualRes } = await api(pubId, 'get', `/automations/${manualOff.automationId}/results`).expect(200);
    expect(manualRes).toMatchObject({
      state: 'OFF',
      health: 'healthy',
      attentionReason: null,
      offReason: 'manual_finish',
      draining: true,
      drainingCount: 1,
      summary: { insideNow: 1 },
    });
    const { body: brokenRes } = await api(pubId, 'get', `/automations/${formBroken.automationId}/results`).expect(200);
    expect(brokenRes).toMatchObject({
      state: 'OFF',
      health: 'needs_attention',
      attentionReason: 'form_removed',
      offReason: 'form_removed',
      draining: false,
      drainingCount: 0,
    });
  });

  it('handles month edges, DST in the publication timezone, and the 31st against a shorter last month', async () => {
    const pubId = await mkPub('tz-dst', 'America/New_York');
    const flow = await mkPublishedFlow(pubId, { firstActivatedAt: new Date('2026-01-01T00:00:00.000Z') });
    const e1Rev = flow.revByStep.get('email_1')!.id;

    // Seed deliveries around Feb/Mar month edge (EST = UTC-5) and Mar 8 DST spring-forward:
    //   1. 2026-02-28T23:59:59.000 EST = 2026-03-01T04:59:59.000Z -> belongs to FEBRUARY!
    //   2. 2026-03-01T00:00:00.000 EST = 2026-03-01T05:00:00.000Z -> belongs to MARCH!
    //   3. 2026-03-08T03:00:00.000 EDT = 2026-03-08T07:00:00.000Z -> right after DST spring-forward gap
    //   4. 2026-04-01T00:00:00.000 EDT = 2026-04-01T04:00:00.000Z -> belongs to APRIL (NOT March!)
    for (const [iso, opened] of [
      ['2026-03-01T04:59:59.000Z', true], // Feb 28 23:59:59 EST
      ['2026-03-01T05:00:00.000Z', true], // Mar 1 00:00:00 EST
      ['2026-03-08T07:00:00.000Z', false], // Mar 8 03:00:00 EDT
      ['2026-04-01T04:00:00.000Z', true], // Apr 1 00:00:00 EDT
    ] as const) {
      const sub = await mkSubscriber(pubId);
      const enr = await addEnrollment({
        publicationId: pubId,
        automationId: flow.automationId,
        versionId: flow.versionId,
        generationId: flow.generationId,
        subscriberId: sub.id,
        enteredAt: new Date(iso),
        endedAt: new Date(iso),
      });
      await addDelivery({
        publicationId: pubId,
        automationId: flow.automationId,
        versionId: flow.versionId,
        enrollmentId: enr.id,
        subscriberId: sub.id,
        stepId: 'email_1',
        emailRevisionId: e1Rev,
        acceptedAt: new Date(iso),
        deliveredAt: new Date(iso),
        openedAt: opened ? new Date(iso) : null,
      });
    }

    // Query on March 31, 2026 15:00 EDT (19:00Z): shorter previous month (Feb has 28 days)
    // Current (March): Mar 1 05:00Z .. Mar 31 19:00:00.001Z -> 2 deliveries (1 opened = 50%), excludes Feb 28 23:59:59 EST & Apr 1 00:00:00 EDT!
    // Previous (Full Feb): Feb 1 05:00Z .. Mar 1 05:00:00.000Z -> 1 delivery (Feb 28 23:59:59 EST, opened = 100%)!
    setNow('2026-03-31T19:00:00.000Z');
    const { body: mar31 } = await api(pubId, 'get', '/automations').expect(200);
    expect(mar31.summary.metrics).toMatchObject({
      sent: 2,
      sentPrevious: 1,
      sentDelta: 1,
      sentDeltaPercent: 100,
      opened: 50,
      openedPrevious: 100,
      openedDeltaPp: -50,
      period: {
        timeZone: 'America/New_York',
        from: '2026-03-01T05:00:00.000Z',
        previousFrom: '2026-02-01T05:00:00.000Z',
        previousTo: '2026-03-01T05:00:00.000Z',
      },
    });

    // Query on April 8, 2026 02:30 EDT (06:30Z): maps into March 8 02:30 DST gap -> 03:00 EDT (07:00Z) inclusive!
    // Current (April): 1 delivery (Apr 1 04:00Z, 100%)
    // Previous (Mar 1 05:00Z .. Mar 8 07:00:00.001Z): BOTH Mar 1 and Mar 8 07:00Z included -> 2 deliveries (50%)!
    setNow('2026-04-08T06:30:00.000Z');
    const { body: apr8 } = await api(pubId, 'get', '/automations').expect(200);
    expect(apr8.summary.metrics).toMatchObject({
      sent: 1,
      sentPrevious: 2,
      sentDelta: -1,
      sentDeltaPercent: -50,
      opened: 100,
      openedPrevious: 50,
      openedDeltaPp: 50,
      period: {
        from: '2026-04-01T04:00:00.000Z',
        previousFrom: '2026-03-01T05:00:00.000Z',
        previousTo: '2026-03-08T07:00:00.001Z',
      },
    });
  });

  it('handles deleted readers cleanly without errors or stale counts', async () => {
    setNow('2026-06-15T12:00:00.000Z');
    const pubId = await mkPub('deleted-reader');
    const flow = await mkPublishedFlow(pubId, { firstActivatedAt: new Date('2026-06-01T00:00:00.000Z') });
    const e1Rev = flow.revByStep.get('email_1')!.id;

    const [keep, gone] = await Promise.all([mkSubscriber(pubId), mkSubscriber(pubId)]);
    for (const [sub, opened] of [
      [keep, true],
      [gone, false],
    ] as const) {
      const enr = await addEnrollment({
        publicationId: pubId,
        automationId: flow.automationId,
        versionId: flow.versionId,
        generationId: flow.generationId,
        subscriberId: sub.id,
        enteredAt: new Date('2026-06-05T10:00:00Z'),
      });
      await addDelivery({
        publicationId: pubId,
        automationId: flow.automationId,
        versionId: flow.versionId,
        enrollmentId: enr.id,
        subscriberId: sub.id,
        stepId: 'email_1',
        emailRevisionId: e1Rev,
        acceptedAt: new Date('2026-06-05T10:00:00Z'),
        deliveredAt: new Date('2026-06-05T10:01:00Z'),
        openedAt: opened ? new Date('2026-06-05T10:05:00Z') : null,
      });
    }

    // Before delete: 2 accepted, 1 opened = 50%
    expect((await api(pubId, 'get', `/automations/${flow.automationId}/results`).expect(200)).body.summary).toMatchObject({
      completed: 2,
      accepted: 2,
      opened: 1,
      openRate: 50,
    });

    // Delete one reader: cascades their enrollment & delivery; remaining reader's metrics stay exact (1/1 = 100%)
    await prisma.subscriber.delete({ where: { id: gone.id } });
    const { body: afterOne } = await api(pubId, 'get', `/automations/${flow.automationId}/results`).expect(200);
    expect(afterOne.summary).toMatchObject({ completed: 1, accepted: 1, delivered: 1, opened: 1, openRate: 100 });
    expect((await api(pubId, 'get', '/automations').expect(200)).body.summary.metrics).toMatchObject({
      sent: 1,
      opened: 100,
    });

    // Delete the last reader: returns clean empty / no_deliveries state without errors
    await prisma.subscriber.delete({ where: { id: keep.id } });
    const { body: afterAll } = await api(pubId, 'get', `/automations/${flow.automationId}/results`).expect(200);
    expect(afterAll).toMatchObject({
      activityState: 'empty',
      summary: { completed: 0, accepted: 0, delivered: 0, opened: 0, openRate: null, openRateUnavailableReason: 'no_deliveries' },
    });
  });

  type Flow = Awaited<ReturnType<typeof mkPublishedFlow>>;
  /** One run with the emails it was sent, all delivered at once. */
  const addRun = async (
    publicationId: string,
    flow: Pick<Flow, 'automationId' | 'versionId' | 'generationId' | 'revByStep'>,
    run: Partial<Parameters<typeof addEnrollment>[0]>,
    emails: (Partial<Parameters<typeof addDelivery>[0]> & { stepId: string; at: string; opened?: boolean; clicked?: boolean })[] = [],
  ) => {
    const { automationId, versionId, generationId } = flow;
    const subscriberId = run.subscriberId ?? (await mkSubscriber(publicationId)).id;
    const enrollment = await addEnrollment({ publicationId, automationId, versionId, generationId, ...run, subscriberId });
    for (const { stepId, at, opened, clicked, ...rest } of emails)
      await addDelivery({
        publicationId,
        automationId,
        versionId,
        enrollmentId: enrollment.id,
        subscriberId,
        stepId,
        emailRevisionId: flow.revByStep.get(stepId)!.id,
        acceptedAt: new Date(at),
        deliveredAt: new Date(at),
        openedAt: opened ? new Date(at) : null,
        clickedAt: clicked ? new Date(at) : null,
        ...rest,
      });
    return { subscriberId, enrollmentId: enrollment.id };
  };

  it('shows the same counts in the list, the detail, the results and the readers list, without runs that are over', async () => {
    setNow('2026-06-15T12:00:00.000Z');
    const pubId = await mkPub('same-counts');
    const flow = await mkPublishedFlow(pubId, { firstActivatedAt: new Date('2026-05-01T00:00:00.000Z') });
    const other = await mkPublishedFlow(pubId, { firstActivatedAt: new Date('2026-05-01T00:00:00.000Z') });
    const generation = (
      number: number,
      data: { draining?: boolean; canceled?: boolean; pendingCancelUntil?: Date; acceptsPinnedAdmissions?: boolean },
    ) =>
      prisma.automationActivationGeneration.create({
        data: {
          publicationId: pubId,
          automationId: flow.automationId,
          generation: number,
          versionId: flow.versionId,
          triggerType: 'SIGNUP',
          openedAt: new Date('2026-05-01T00:00:00.000Z'),
          closedAt: new Date('2026-05-02T00:00:00.000Z'),
          ...data,
        },
      });
    const draining = await generation(2, { draining: true });
    const canceled = await generation(3, { canceled: true });
    const pending = await generation(4, { pendingCancelUntil: new Date('2026-06-15T12:00:20.000Z') });
    const retired = await generation(5, { acceptsPinnedAdmissions: true }); // replaced by a live change
    const running = { status: 'RUNNING' as const, currentStepId: 'email_1' };

    // Inside: 2 plain, 1 draining, 1 retired, 2 held for one reason and 1 for another = 7.
    const inside: string[] = [];
    const add = async (...run: Parameters<typeof addRun>) => {
      const { enrollmentId } = await addRun(...run);
      inside.push(enrollmentId);
      return enrollmentId;
    };
    await add(pubId, flow, running);
    const opener = await add(pubId, flow, { ...running, currentStepId: 'wait_2' }, [
      { stepId: 'email_1', at: '2026-06-03T10:00:00Z', opened: true },
      { stepId: 'email_2', at: '2026-06-05T10:00:00Z' },
    ]);
    await add(pubId, flow, { ...running, generationId: draining.id });
    const onOldVersion = await add(pubId, flow, { ...running, currentStepId: 'wait_1', generationId: retired.id }, [
      { stepId: 'email_1', at: '2026-06-03T10:00:00Z', opened: true },
    ]);
    for (const holdReason of ['sender_required', 'emails_paused', 'emails_paused'])
      await add(pubId, flow, { ...running, holdReason, heldAt: now });
    // Not inside: stopped, stopped but can be undone, unsubscribed, left and came back, taken out.
    await addRun(pubId, flow, { ...running, generationId: canceled.id });
    await addRun(pubId, flow, { ...running, generationId: pending.id });
    const { subscriberId: gone } = await addRun(pubId, flow, running);
    await prisma.subscriber.update({ where: { id: gone }, data: { status: 'UNSUBSCRIBED' } });
    const { subscriberId: back } = await addRun(pubId, flow, running);
    await prisma.subscriber.update({ where: { id: back }, data: { status: 'UNSUBSCRIBED' } });
    await prisma.subscriber.update({ where: { id: back }, data: { status: 'ACTIVE' } });
    await addRun(pubId, flow, { status: 'REMOVED', reason: 'taken_out' });
    // Completed: one last month and one this month, by a reader who left since. Failed: 2 + 1.
    await addRun(pubId, flow, { enteredAt: new Date('2026-05-10T00:00:00Z') });
    const { subscriberId: left } = await addRun(pubId, flow, { enteredAt: new Date('2026-06-10T00:00:00Z') });
    await prisma.subscriber.update({ where: { id: left }, data: { status: 'UNSUBSCRIBED' } });
    for (const reason of ['send_unknown', 'cannot_render', 'cannot_render']) await addRun(pubId, flow, { status: 'FAILED', reason });
    // Failed too long ago to ask for attention, but still one of the totals.
    await addRun(pubId, flow, { status: 'FAILED', reason: 'send_failed', endedAt: new Date('2026-05-10T00:00:00Z') });
    // Another automation of the same publication.
    await addRun(pubId, other, running);

    const { body: list } = await api(pubId, 'get', '/automations').expect(200);
    const { body: detail } = await api(pubId, 'get', `/automations/${flow.automationId}`).expect(200);
    const { body: results } = await api(pubId, 'get', `/automations/${flow.automationId}/results`).expect(200);
    const failures = [
      { reason: 'cannot_render', count: 2 },
      { reason: 'send_unknown', count: 1 },
      { reason: 'send_failed', count: 1 },
    ];
    const { body: readers } = await api(pubId, 'get', `/automations/${flow.automationId}/readers`).expect(200);
    expect(results).toMatchObject({
      draining: true,
      drainingCount: 1,
      attentionReason: 'emails_paused',
      hasConditionalPaths: false,
      summary: {
        insideNow: 7,
        completed: 2,
        completedThisMonth: 1,
        completedPreviousMonth: 1,
        completedMonthDelta: 0,
        held: 3,
        failed: 4,
        failures: expect.arrayContaining(failures),
        accepted: 3,
        opened: 2,
        openEligibleDelivered: 3,
        openRate: 66.7,
      },
    });
    expect(detail).toMatchObject({
      drainingCount: 1,
      attentionReason: 'emails_paused',
      metrics: { inside: 7, completed: 2, held: 3, failed: 4, failures: results.summary.failures },
    });
    expect(list.items.find((item: { id: string }) => item.id === flow.automationId)).toMatchObject({
      emailCount: 3,
      metrics: { inside: 7, completed: 2, openRate: 66.7, draining: true, drainingCount: 1, needsAttention: true },
    });
    expect(list.summary.metrics.insideNow).toBe(8);

    // The same readers, one by one.
    type Reader = { enrollmentId: string; draining: boolean; opened: number; delivered: number; hold: { reason: string } | null };
    const listed: Reader[] = readers.items;
    expect(listed.map((reader) => reader.enrollmentId).toSorted()).toEqual(inside.toSorted());
    expect(listed.filter((reader) => reader.draining)).toHaveLength(1);
    expect(listed.filter((reader) => reader.hold).map((reader) => reader.hold!.reason).toSorted()).toEqual(['emails_paused', 'emails_paused', 'sender_required']);
    expect(listed.find((reader) => reader.enrollmentId === opener)).toMatchObject({ opened: 1, delivered: 2 });
    expect(listed.find((reader) => reader.enrollmentId === onOldVersion)).toMatchObject({ opened: 1, delivered: 1 });

    // One explanation, with the failures of the last 30 days only.
    expect(results).toMatchObject({ health: 'needs_attention', attention: detail.attention });
    expect(detail.attention.items.map(({ kind, code, count }: { kind: string; code: string; count: number }) => [kind, code, count])).toEqual([
      ['HOLD', 'emails_paused', 2],
      ['HOLD', 'sender_required', 1],
      ['FAILURE', 'cannot_render', 2],
      ['FAILURE', 'send_unknown', 1],
    ]);
  });

  it('asks for attention everywhere when readers failed lately, and nowhere 30 days later', async () => {
    setNow('2026-06-15T12:00:00.000Z');
    const pubId = await mkPub('failed-lately');
    const flow = await mkPublishedFlow(pubId, { firstActivatedAt: new Date('2026-05-01T00:00:00.000Z') });
    await addRun(pubId, flow, { status: 'FAILED', reason: 'send_unknown' });
    const look = async () => {
      const { body: list } = await api(pubId, 'get', '/automations').expect(200);
      const { body: detail } = await api(pubId, 'get', `/automations/${flow.automationId}`).expect(200);
      const { body: results } = await api(pubId, 'get', `/automations/${flow.automationId}/results`).expect(200);
      return [list.items[0].metrics.needsAttention, detail.attentionReason, results.attentionReason, results.health, results.summary.failed];
    };
    expect(await look()).toEqual([true, 'send_unknown', 'send_unknown', 'needs_attention', 1]);
    setNow('2026-07-15T12:00:00.000Z');
    expect(await look()).toEqual([false, null, null, 'healthy', 1]);
  });

  it('keeps what a deleted automation sent in the month, but not its readers', async () => {
    setNow('2026-06-15T12:00:00.000Z');
    const pubId = await mkPub('deleted-automation');
    const flow = await mkPublishedFlow(pubId, { firstActivatedAt: new Date('2026-06-01T00:00:00.000Z') });
    await addRun(pubId, flow, { status: 'RUNNING', currentStepId: 'wait_1' }, [{ stepId: 'email_1', at: '2026-06-03T10:00:00Z', opened: true }]);
    await addRun(pubId, flow, {}, [{ stepId: 'email_1', at: '2026-06-04T10:00:00Z' }]);
    expect((await api(pubId, 'get', '/automations').expect(200)).body.summary.metrics).toMatchObject({ sent: 2, opened: 50, insideNow: 1 });

    await prisma.automation.update({ where: { id: flow.automationId }, data: { deletedAt: now } });
    const { body: list } = await api(pubId, 'get', '/automations').expect(200);
    expect(list.items).toEqual([]);
    expect(list.summary.metrics).toMatchObject({ sent: 2, opened: 50, insideNow: 0 });
    expect((await api(pubId, 'get', `/automations/${flow.automationId}/results`).expect(404)).body.code).toBe('automation_not_found');
  });

  it('shows a copy that was never turned on with zeros and nothing to compare', async () => {
    setNow('2026-06-15T12:00:00.000Z');
    const pubId = await mkPub('copy');
    const flow = await mkPublishedFlow(pubId, { firstActivatedAt: new Date('2026-06-01T00:00:00.000Z') });
    await addRun(pubId, flow, {}, [{ stepId: 'email_1', at: '2026-06-03T10:00:00Z', opened: true }]);
    const { body: original } = await api(pubId, 'get', `/automations/${flow.automationId}`).expect(200);
    const { body: copy } = await api(pubId, 'post', `/automations/${flow.automationId}/copy`, { expectedRevision: original.revision }).expect(201);

    const { body: results } = await api(pubId, 'get', `/automations/${copy.id}/results`).expect(200);
    expect(results).toMatchObject({
      state: 'OFF',
      firstActivatedAt: null,
      activityState: 'empty',
      health: 'healthy',
      summary: {
        insideNow: 0,
        completed: 0,
        allEmailsFinished: 0,
        accepted: 0,
        openRate: null,
        openRateUnavailableReason: 'no_deliveries',
        newsletterBenchmark: { openRate: null, openRateUnavailableReason: 'never_activated', clickRate: null, period: null },
      },
    });
    expect(results.emails).toHaveLength(3);
    expect(results.emails.every((email: { accepted: number; subject: string }) => email.accepted === 0 && email.subject)).toBe(true);
  });

  it('counts every email per version, and conditional paths of old versions', async () => {
    setNow('2026-06-15T12:00:00.000Z');
    const pubId = await mkPub('finished');
    const flow = await mkPublishedFlow(pubId, { firstActivatedAt: new Date('2026-06-01T00:00:00.000Z') });
    // Version 2 checks whether the reader pays before its only two emails left.
    const check = { id: 'check_1', type: 'CHECK' as const, rule: { type: 'PAID' as const }, yes: null, no: 'email_2' };
    const graph: WorkflowGraph = {
      ...flow.graph,
      steps: [
        ...flow.graph.steps.flatMap((step) => {
          if (step.id === 'email_3') return [];
          if (step.id === 'wait_1' && step.type === 'WAIT') return [{ ...step, next: 'check_1' }];
          return step.id === 'email_2' && step.type === 'EMAIL' ? [{ ...step, next: null }] : [step];
        }),
        check,
      ],
    };
    const { id: versionId } = await prisma.automationVersion.create({
      data: {
        publicationId: pubId,
        automationId: flow.automationId,
        number: 2,
        schemaVersion: 1,
        sourceRevision: 2,
        graph: json(graph),
        triggerType: 'SIGNUP',
      },
    });
    const [one, two, three] = ['email_1', 'email_2', 'email_3'].map((stepId, i) => ({ stepId, at: `2026-06-0${i + 2}T10:00:00Z` }));
    await addRun(pubId, flow, {}, [one, two, three]); // all of version 1
    await addRun(pubId, flow, {}, [one, two]); // not all of version 1
    await addRun(pubId, { ...flow, versionId }, {}, [one, two]); // all of version 2
    await addRun(pubId, { ...flow, versionId }, {}, [one]); // pays, so it ended early
    await addRun(pubId, { ...flow, versionId }, { status: 'RUNNING' }, [one, two]); // not finished

    const { body } = await api(pubId, 'get', `/automations/${flow.automationId}/results`).expect(200);
    expect(body).toMatchObject({
      hasConditionalPaths: true, // though the live version has none
      summary: { completed: 4, allEmailsFinished: 2, accepted: 10 },
    });
    expect(body.emails.map((email: { accepted: number }) => email.accepted)).toEqual([5, 4, 1]);
  });

  it('leaves out only the emails whose tracking was off or turned off later, and compares clicks', async () => {
    setNow('2026-06-15T12:00:00.000Z');
    const pubId = await mkPub('interrupted');
    const flow = await mkPublishedFlow(pubId, { firstActivatedAt: new Date('2026-06-01T00:00:00.000Z') });
    // Two tracked emails, one opened. Then open tracking goes off and on again: both can't be known.
    await addRun(pubId, flow, {}, [{ stepId: 'email_1', at: '2026-06-02T10:00:00Z', opened: true, clicked: true }]);
    await addRun(pubId, flow, {}, [{ stepId: 'email_1', at: '2026-06-02T10:00:00Z' }]);
    for (const trackOpens of [false, true])
      await prisma.emailSettings.upsert({
        where: { publicationId: pubId },
        create: { publicationId: pubId, fromName: 'Test', trackOpens },
        update: { trackOpens },
      });
    // One sent while it was off, then four tracked ones: three opened, one clicked.
    await addRun(pubId, flow, {}, [{ stepId: 'email_1', at: '2026-06-03T10:00:00Z', opened: true, trackOpens: false }]);
    for (const [opened, clicked] of [[true, true], [true, false], [true, false], [false, false]])
      await addRun(pubId, flow, {}, [{ stepId: 'email_1', at: '2026-06-04T10:00:00Z', opened, clicked }]);

    // Newsletters: 4 clickable deliveries, 1 clicked. A click without a delivery and an interrupted send don't count.
    const subs = await Promise.all(Array.from({ length: 5 }, () => mkSubscriber(pubId)));
    const sentAt = new Date('2026-06-05T10:00:00Z');
    await addNewsletter(pubId, {
      subject: 'Clicks',
      trackOpens: false,
      deliveries: subs.map(({ id }, i) => ({
        subscriberId: id,
        sentAt,
        deliveredAt: i < 4 ? sentAt : null,
        clickedAt: i === 0 || i === 4 ? sentAt : null,
      })),
    });
    await addNewsletter(pubId, {
      subject: 'Interrupted clicks',
      trackOpens: false,
      clicksIncomplete: true,
      deliveries: [{ subscriberId: subs[0].id, sentAt, deliveredAt: sentAt, clickedAt: sentAt }],
    });

    const { body } = await api(pubId, 'get', `/automations/${flow.automationId}/results`).expect(200);
    expect(body.summary).toMatchObject({
      accepted: 7,
      delivered: 7,
      opened: 3,
      openEligibleDelivered: 4,
      openRate: 75,
      clicked: 2,
      clickEligibleDelivered: 7,
      clickRate: 28.6,
      newsletterBenchmark: { openRate: null, openRateUnavailableReason: 'tracking_off', clickRate: 25, clickRateUnavailableReason: null },
    });
    expect((await api(pubId, 'get', '/automations').expect(200)).body.summary.metrics).toMatchObject({
      sent: 7,
      opened: 75,
      newsletterOpened: null,
      newsletterOpenedUnavailableReason: 'tracking_off',
    });
  });
});
