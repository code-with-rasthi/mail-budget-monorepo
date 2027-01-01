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
import type { PublishAutomationChangesInput } from '../src/automations/automation-drafts.schemas.js';
import { AutomationExecutionService } from '../src/automations/automation-execution.service.js';
import { AutomationFormConfirmationsService } from '../src/automations/automation-form-confirmations.service.js';
import { AutomationFormNoticeService } from '../src/automations/automation-form-notice.service.js';
import { AutomationLifecycleService } from '../src/automations/automation-lifecycle.service.js';
import { lockAutomationRegistryShared } from '../src/automations/automation-registry-lock.js';
import { AutomationScanService } from '../src/automations/automation-scan.service.js';
import { AutomationSendingService } from '../src/automations/automation-sending.service.js';
import { AutomationTestsService } from '../src/automations/automation-tests.service.js';
import { AUTOMATIONS_CLOCK } from '../src/automations/automations.service.js';
import type { WorkflowGraph } from '../src/automations/workflow.schemas.js';
import type { Env } from '../src/config/env.js';
import { editorModule } from '../src/documents/editor-source.js';
import { EmailEventsService, type SesEvent } from '../src/email/email-events.service.js';
import { NewsletterRenderer, type WelcomeRenderInput } from '../src/email/newsletter-renderer.js';
import { FormDefinition } from '../src/forms/form-rules.js';
import { Prisma } from '../src/generated/prisma/client.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';

const runId = `m6int-${randomUUID().slice(0, 8)}`;
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const BASE_NOW = new Date(Date.UTC(new Date().getUTCFullYear() + 1, 5, 15, 12, 0, 0));
const origin = process.env.WEB_ORIGIN ?? 'http://localhost:3000';
const LINK_OFFER = 'https://site.test/special-offer';

const { renderWelcomeEmail } = await editorModule<{
  renderWelcomeEmail: (
    saved: WelcomeRenderInput['welcome'],
    publication: WelcomeRenderInput['publication'],
    url: string,
  ) => { html: string; subject: string; preheader: string };
}>('content/welcome-email.ts');

const FORM_DEF: FormDefinition = {
  submitLabel: 'Send',
  layout: 'stacked',
  theme: {},
  fields: [
    { id: 'f_email', type: 'email', label: 'Email', placeholder: '', required: true, width: 'full', options: [] },
    { id: 'f_consent', type: 'checkbox', label: 'Send me follow-up emails', placeholder: '', required: true, width: 'full', options: [] },
  ],
};

function makeBarrier() {
  const arrived = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  return {
    arrived: arrived.promise,
    release: () => release.resolve(),
    wait: async () => {
      arrived.resolve();
      await release.promise;
    },
  };
}

type Flow = {
  id: string;
  revision: number;
  state: string;
  graph: WorkflowGraph;
  liveVersion: { id: string; number: number; sourceRevision: number } | null;
  allowedCommands: string[];
  allowedChangeScopes: string[];
  undo?: { token: string; operation: string; expiresAt: string } | null;
};

describe('Automations Milestone 6 cross-slice integration (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let config: ConfigService<Env, true>;
  let realConfigGet: (key: string, options?: object) => unknown;
  let mailbox: InMemoryMailTransport;
  let admission: AutomationAdmissionService;
  let engine: AutomationExecutionService;
  let sender: AutomationSendingService;
  let scanner: AutomationScanService;
  let lifecycle: AutomationLifecycleService;
  let testRunner: AutomationTestsService;
  let formNotice: AutomationFormNoticeService;
  let formConfirm: AutomationFormConfirmationsService;
  let events: EmailEventsService;

  let pub = '';
  let slug = '';
  let websiteId = '';
  let ownerCookie = '';
  let ownerEmail = '';
  let now = new Date(BASE_NOW);
  let people = 0;

  const switches = {
    AUTOMATIONS_ADMISSION_ENABLED: true,
    AUTOMATIONS_DISPATCH_ENABLED: true,
    AUTOMATIONS_FORM_CONFIRMATION_ENABLED: true,
    AUTOMATIONS_FORM_CONFIRMATION_URL: 'https://confirm.example.test/form',
  };

  const addr = (prefix: string) => `${prefix}-${++people}@${runId}.test`;
  const api = () => request(app.getHttpServer());
  const call = (
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    body?: object,
    opts: { key?: string; ifMatch?: string } = {},
  ) => {
    const req = api()
      [method](`/v1/publications/${pub}${path}`)
      .set('Cookie', ownerCookie)
      .set('Origin', origin)
      .set('Idempotency-Key', opts.key ?? randomUUID());
    if (opts.ifMatch) req.set('If-Match', opts.ifMatch);
    return req.send(body);
  };

  const getFlow = async (id: string): Promise<Flow> => (await call('get', `/automations/${id}`).expect(200)).body;

  const createWelcome = async (transform?: (graph: WorkflowGraph) => WorkflowGraph): Promise<Flow> => {
    const created: Flow = (
      await call('post', '/automations', { name: `Auto ${++people}`, starterKey: 'welcome-new-readers' }).expect(201)
    ).body;
    if (!transform) return created;
    const nextGraph = transform(created.graph);
    return (
      await call('put', `/automations/${created.id}/draft`, {
        expectedRevision: created.revision,
        graph: nextGraph,
      }).expect(200)
    ).body;
  };

  const saveDraft = async (flow: Flow, graph: WorkflowGraph): Promise<Flow> =>
    (await call('put', `/automations/${flow.id}/draft`, { expectedRevision: flow.revision, graph }).expect(200)).body;

  const editEmail = async (flow: Flow, stepId: string, subject: string): Promise<Flow> => {
    await call('put', `/automations/${flow.id}/emails/${stepId}`, { expectedRevision: flow.revision, subject }).expect(200);
    return getFlow(flow.id);
  };

  const activate = async (flow: Flow): Promise<Flow> => {
    const pre = (
      await call('post', `/automations/${flow.id}/preflight`, {
        expectedRevision: flow.revision,
        intent: 'ACTIVATE',
      }).expect(200)
    ).body;
    expect(pre.ready, JSON.stringify(pre.issues)).toBe(true);
    return (
      await call('post', `/automations/${flow.id}/activate`, {
        expectedRevision: flow.revision,
        confirmationId: pre.confirmationId,
        audience: 'FUTURE',
      }).expect(200)
    ).body;
  };

  const publishChanges = async (flow: Flow, scope: PublishAutomationChangesInput['scope']): Promise<Flow> => {
    const pre = (
      await call('post', `/automations/${flow.id}/preflight`, {
        expectedRevision: flow.revision,
        intent: 'PUBLISH_CHANGES',
      }).expect(200)
    ).body;
    expect(pre.ready, JSON.stringify(pre.issues)).toBe(true);
    return (
      await call('post', `/automations/${flow.id}/changes`, {
        expectedRevision: flow.revision,
        confirmationId: pre.confirmationId,
        scope,
      }).expect(200)
    ).body;
  };

  const makeLiveForm = async (name: string) => {
    const idNum = ++people;
    const page = await prisma.websitePage.create({
      data: {
        websiteId,
        title: name,
        path: `/${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${idNum}`,
        type: 'PAGE',
        draft: {},
        schemaVersion: 1,
      },
      select: { id: true },
    });
    const form = await prisma.form.create({
      data: {
        publicationId: pub,
        websiteId,
        pageId: page.id,
        blockId: `form_${idNum}`,
        name,
        isLive: true,
        acceptingSubmissions: true,
      },
      select: { id: true, name: true },
    });
    const version = await prisma.formVersion.create({
      data: { formId: form.id, version: 1, definition: FORM_DEF as unknown as Prisma.InputJsonValue },
      select: { id: true },
    });
    await prisma.form.update({ where: { id: form.id }, data: { currentVersionId: version.id } });
    return { formId: form.id, pageId: page.id, versionId: version.id };
  };

  const makeSubscriber = (overrides: Partial<Prisma.SubscriberUncheckedCreateInput> = {}) =>
    prisma.subscriber.create({
      data: {
        publicationId: pub,
        email: addr('sub'),
        source: 'WEBSITE',
        subscribedAt: new Date(now.getTime() - 60 * DAY),
        createdAt: new Date(now.getTime() - 60 * DAY),
        ...overrides,
      },
    });

  const makeDeliveredNewsletter = async (subscriberId: string, sentAt: Date, deliveredAt: Date) => {
    const send = await prisma.emailSend.create({
      data: {
        publicationId: pub,
        subject: 'Weekly issue',
        fromAddress: 'hello@publinn.test',
        audience: 'EVERYONE',
        status: 'SENT',
        trackOpens: true,
        trackClicks: true,
        sentCount: 1,
        completedAt: sentAt,
      },
      select: { id: true },
    });
    const messageId = `msg-${randomUUID()}`;
    await prisma.emailDelivery.create({
      data: {
        sendId: send.id,
        subscriberId,
        messageId,
        sentAt,
        deliveredAt,
      },
    });
    return { sendId: send.id, messageId };
  };

  const subscribeWebsite = async (email = addr('web')) => {
    await api().post(`/v1/public/sites/${slug}/subscribe`).send({ email }).expect(204);
    return prisma.subscriber.findUniqueOrThrow({ where: { publicationId_email: { publicationId: pub, email } } });
  };

  const drainAll = async () => {
    for (let busy = true; busy; ) {
      busy = false;
      while (await scanner.routePass(now)) busy = true;
      while (await admission.runPass(now)) busy = true;
      while (await engine.runPass(now)) busy = true;
      while (await sender.work(now)) busy = true;
    }
  };

  const stepEmailId = (flow: Flow, stepId: string) => {
    const step = flow.graph.steps.find((s) => s.id === stepId);
    return step?.type === 'EMAIL' ? step.emailRevisionId : null;
  };

  const sesOpen = (messageId: string, occurredAt: Date): SesEvent => ({
    eventType: 'Open',
    mail: { messageId, tags: {} },
    open: { timestamp: occurredAt.toISOString() },
  });

  const sesClick = (messageId: string, link: string, occurredAt: Date): SesEvent => ({
    eventType: 'Click',
    mail: { messageId, tags: {} },
    click: { timestamp: occurredAt.toISOString(), link },
  });

  beforeAll(async () => {
    mailbox = new InMemoryMailTransport();
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .overrideProvider(AUTOMATIONS_CLOCK)
      .useValue(() => now)
      .overrideProvider(MailTransport)
      .useValue(mailbox)
      .overrideProvider(NewsletterRenderer)
      .useValue({
        renderWelcome: (input: WelcomeRenderInput) =>
          Promise.resolve(renderWelcomeEmail(input.welcome, input.publication, input.baseUrl)),
      })
      .compile();

    app = module.createNestApplication({ bodyParser: false });
    setupApp(app);
    await app.init();

    prisma = app.get(PrismaService);
    config = app.get(ConfigService);
    admission = app.get(AutomationAdmissionService);
    engine = app.get(AutomationExecutionService);
    sender = app.get(AutomationSendingService);
    scanner = app.get(AutomationScanService);
    lifecycle = app.get(AutomationLifecycleService);
    testRunner = app.get(AutomationTestsService);
    formNotice = app.get(AutomationFormNoticeService);
    formConfirm = app.get(AutomationFormConfirmationsService);
    events = app.get(EmailEventsService);

    realConfigGet = config.get.bind(config) as (key: string, options?: object) => unknown;
    vi.spyOn(config, 'get').mockImplementation(((key: string, opts?: object) =>
      key in switches ? switches[key as keyof typeof switches] : realConfigGet(key, opts)) as ConfigService<Env, true>['get']);

    ownerEmail = addr('owner');
    const signup = await api()
      .post('/v1/auth/signup')
      .send({ email: ownerEmail, password: 'Password123!', name: 'Owner' })
      .expect(201);
    ownerCookie = signup.headers['set-cookie'][0];
    await prisma.user.update({ where: { email: ownerEmail }, data: { emailVerifiedAt: BASE_NOW } });

    const createdPub = (
      await api()
        .post('/v1/publications')
        .set('Cookie', ownerCookie)
        .set('Origin', origin)
        .send({ name: `Pub ${runId}`, timezone: 'UTC' })
        .expect(201)
    ).body;
    pub = createdPub.id;
    slug = createdPub.slug;

    await prisma.emailSettings.upsert({
      where: { publicationId: pub },
      update: {
        mailingAddress: '100 Integration Way, Austin, TX 78701',
        trackOpens: true,
        trackClicks: true,
        opensTrackedSince: new Date(BASE_NOW.getTime() - 120 * DAY),
        welcomeEmailEnabled: false,
      },
      create: {
        publicationId: pub,
        fromName: 'Publinn Integration',
        mailingAddress: '100 Integration Way, Austin, TX 78701',
        trackOpens: true,
        trackClicks: true,
        opensTrackedSince: new Date(BASE_NOW.getTime() - 120 * DAY),
        welcomeEmailEnabled: false,
      },
    });

    const createdSite = (await call('post', '/website', {}).expect(201)).body;
    await call('post', '/website/publish', { revision: createdSite.revision }).expect(200);
    websiteId = createdSite.id;
  }, 60_000);

  beforeEach(async () => {
    now = new Date(BASE_NOW);
    switches.AUTOMATIONS_ADMISSION_ENABLED = true;
    switches.AUTOMATIONS_DISPATCH_ENABLED = true;
    switches.AUTOMATIONS_FORM_CONFIRMATION_ENABLED = true;
    switches.AUTOMATIONS_FORM_CONFIRMATION_URL = 'https://confirm.example.test/form';
    mailbox.clear();
    await prisma.automation.deleteMany({ where: { publicationId: pub } });
  });

  afterAll(async () => {
    await prisma.publication.deleteMany({ where: { id: pub } });
    await prisma.user.deleteMany({ where: { email: ownerEmail } });
    await app.close();
  }, 30_000);

  it('catalog, preflight intents, allowed commands and unified activation/publish/repair lock rules all agree', async () => {
    const catalog = (await call('get', '/automations/catalog').expect(200)).body;
    expect(catalog.triggers).toHaveLength(10);
    expect(catalog.triggers.every((t: { available: boolean }) => t.available)).toBe(true);

    const { formId } = await makeLiveForm('Catalog Form');
    const draftFlow = await createWelcome((g) => ({
      ...g,
      trigger: { type: 'FORM_SUBMITTED', formId, emailFieldId: 'f_email', consentFieldId: 'f_consent' },
    }));

    // DRAFT has ACTIVATE, not PUBLISH_CHANGES or REPAIR_FORM
    expect(draftFlow.allowedCommands).toContain('ACTIVATE');
    expect(draftFlow.allowedCommands).not.toContain('PUBLISH_CHANGES');
    expect(draftFlow.allowedCommands).not.toContain('REPAIR_FORM');
    await call('post', `/automations/${draftFlow.id}/preflight`, {
      expectedRevision: draftFlow.revision,
      intent: 'PUBLISH_CHANGES',
    }).expect(409);

    const live = await activate(draftFlow);
    expect(live.allowedCommands).not.toContain('PUBLISH_CHANGES');

    // Editing while ON enables PUBLISH_CHANGES
    const edited = await editEmail(live, 'email_1', 'Edited live subject');
    expect(edited.allowedCommands).toContain('PUBLISH_CHANGES');
    expect(edited.allowedChangeScopes).toEqual(['NEW_ONLY', 'UNSENT_AND_NEW']);

    // Turning OFF removes PUBLISH_CHANGES and refuses /changes
    const off: Flow = (
      await call('post', `/automations/${edited.id}/turn-off`, { expectedRevision: edited.revision, mode: 'FINISH' }).expect(200)
    ).body;
    expect(off.allowedCommands).not.toContain('PUBLISH_CHANGES');
    expect(off.allowedChangeScopes).toEqual([]);
    const prePublishOff = await call('post', `/automations/${off.id}/preflight`, {
      expectedRevision: off.revision,
      intent: 'PUBLISH_CHANGES',
    }).expect(409);
    expect(prePublishOff.body.code).toBe('not_on');

    // Broken form with unpublished edits refuses REPAIR_FORM with 409 unpublished_changes
    const reactivated = await activate(off);
    const withUnpublished = await editEmail(reactivated, 'email_1', 'Unpublished edit before break');
    await prisma.form.update({ where: { id: formId }, data: { isLive: false } });
    await formNotice.reconcileForms(now);
    const broken = await getFlow(withUnpublished.id);
    expect(broken.state).toBe('OFF');
    expect(broken.allowedCommands).not.toContain('REPAIR_FORM');
    expect(broken.allowedCommands).not.toContain('PUBLISH_CHANGES');

    const { formId: replacementFormId } = await makeLiveForm('Replacement Form');
    const repairBlocked = await call('post', `/automations/${broken.id}/repair-form`, {
      expectedRevision: broken.revision,
      formId: replacementFormId,
      emailFieldId: 'f_email',
      consentFieldId: 'f_consent',
    }).expect(409);
    expect(repairBlocked.body.code).toBe('unpublished_changes');

    // Unified bounded registry lock wait (409 busy) when shared registry lock is held across repair
    const cleanFormFlow = await activate(
      await createWelcome((g) => ({
        ...g,
        trigger: { type: 'FORM_SUBMITTED', formId: replacementFormId, emailFieldId: 'f_email', consentFieldId: 'f_consent' },
      })),
    );
    await prisma.form.update({ where: { id: replacementFormId }, data: { isLive: false } });
    await formNotice.reconcileForms(now);
    const readyToRepair = await getFlow(cleanFormFlow.id);
    expect(readyToRepair.allowedCommands).toContain('REPAIR_FORM');
    const { formId: finalFormId } = await makeLiveForm('Final Form');

    const lockHeld = makeBarrier();
    const holder = prisma.$transaction(
      async (tx) => {
        await lockAutomationRegistryShared(tx, pub);
        await lockHeld.wait();
      },
      { timeout: 10_000 },
    );
    await lockHeld.arrived;
    const repairKey = randomUUID();
    const busyRes = await call(
      'post',
      `/automations/${readyToRepair.id}/repair-form`,
      { expectedRevision: readyToRepair.revision, formId: finalFormId, emailFieldId: 'f_email', consentFieldId: 'f_consent' },
      { key: repairKey },
    ).expect(409);
    expect(busyRes.body.code).toBe('busy');
    lockHeld.release();
    await holder;

    // Same key succeeds once the lock is released
    const repaired = (
      await call(
        'post',
        `/automations/${readyToRepair.id}/repair-form`,
        { expectedRevision: readyToRepair.revision, formId: finalFormId, emailFieldId: 'f_email', consentFieldId: 'f_consent' },
        { key: repairKey },
      ).expect(200)
    ).body;
    expect(repaired.state).toBe('ON');
  });

  it('send-next follows each reader’s real version after NEW_ONLY and overridden content after UNSENT_AND_NEW and undo', async () => {
    let flow = await createWelcome();
    flow = await editEmail(flow, 'email_1', 'V1 Email 1');
    flow = await editEmail(flow, 'email_2', 'V1 Email 2');
    flow = await editEmail(flow, 'email_3', 'V1 Email 3');
    const v1Email2Rev = stepEmailId(flow, 'email_2')!;
    let live = await activate(flow);

    // Reader 1 enters v1, receives email_1, and waits at wait_1 before email_2.
    const r1 = await subscribeWebsite();
    await drainAll();
    expect(mailbox.filter({ to: r1.email }).map((m) => m.subject)).toEqual(['V1 Email 1']);

    // Edit email_2 and publish UNSENT_AND_NEW.
    const editedContent = await editEmail(live, 'email_2', 'V2 Overridden Email 2');
    const v2Email2Rev = stepEmailId(editedContent, 'email_2')!;
    expect(v2Email2Rev).not.toBe(v1Email2Rev);
    live = await publishChanges(editedContent, 'UNSENT_AND_NEW');

    // Reader 1 is still on v1, so send-next resolves the overridden revision and sends V2 Overridden Email 2.
    const r1Run = await prisma.automationEnrollment.findFirstOrThrow({
      where: { publicationId: pub, automationId: live.id, subscriberId: r1.id },
    });
    expect(r1Run.versionId).not.toBe(live.liveVersion!.id);
    now = new Date(now.getTime() + 5 * SECOND);
    const sendNextRes = (
      await call('post', `/automations/${live.id}/readers/${r1Run.id}/send-next`, {
        expectedEnrollmentRevision: r1Run.revision,
        expectedStepId: 'email_2',
      }).expect(200)
    ).body;
    expect(sendNextRes.emailRevisionId).toBe(v2Email2Rev);

    // When queued (before dispatch), the step execution reflects the overridden revision too.
    switches.AUTOMATIONS_DISPATCH_ENABLED = false;
    while (await engine.runPass(now));
    const queuedExec = await prisma.automationStepExecution.findUniqueOrThrow({
      where: { enrollmentId_stepId: { enrollmentId: r1Run.id, stepId: 'email_2' } },
    });
    expect(queuedExec.resolvedEmailRevisionId).toBe(v2Email2Rev);

    // Undoing UNSENT_AND_NEW before dispatch reverts the queued execution back to v1Email2Rev.
    const undone = (
      await call('post', `/automations/${live.id}/undo`, {
        expectedRevision: live.revision,
        token: live.undo!.token,
      }).expect(200)
    ).body;
    const revertedExec = await prisma.automationStepExecution.findUniqueOrThrow({
      where: { enrollmentId_stepId: { enrollmentId: r1Run.id, stepId: 'email_2' } },
    });
    expect(revertedExec.resolvedEmailRevisionId).toBe(v1Email2Rev);

    // Re-apply UNSENT_AND_NEW, verify execution refreshes again, then dispatch and confirm overridden subject sent.
    const reEdited = await editEmail(undone, 'email_2', 'V3 Overridden Email 2');
    const v3Email2Rev = stepEmailId(reEdited, 'email_2')!;
    live = await publishChanges(reEdited, 'UNSENT_AND_NEW');
    const refreshedExec = await prisma.automationStepExecution.findUniqueOrThrow({
      where: { enrollmentId_stepId: { enrollmentId: r1Run.id, stepId: 'email_2' } },
    });
    expect(refreshedExec.resolvedEmailRevisionId).toBe(v3Email2Rev);

    switches.AUTOMATIONS_DISPATCH_ENABLED = true;
    await drainAll();
    expect(mailbox.filter({ to: r1.email }).map((m) => m.subject)).toEqual(['V1 Email 1', 'V3 Overridden Email 2']);

    // Structural NEW_ONLY change: remove email_2 and wait_2 so new readers jump wait_1 -> email_3.
    const rOld = await subscribeWebsite();
    await drainAll(); // rOld enters before structural change and waits before email_2.

    const prunedGraph: WorkflowGraph = {
      ...live.graph,
      steps: live.graph.steps
        .filter((s) => s.id !== 'email_2' && s.id !== 'wait_2')
        .map((s) => (s.id === 'wait_1' && s.type === 'WAIT' ? { ...s, next: 'email_3' } : s)),
    };
    const structuralDraft = await saveDraft(live, prunedGraph);
    live = await publishChanges(structuralDraft, 'NEW_ONLY');

    const rNew = await subscribeWebsite();
    await drainAll(); // rNew enters on pruned v4 and waits before email_3.

    const oldRun = await prisma.automationEnrollment.findFirstOrThrow({
      where: { publicationId: pub, automationId: live.id, subscriberId: rOld.id },
    });
    const newRun = await prisma.automationEnrollment.findFirstOrThrow({
      where: { publicationId: pub, automationId: live.id, subscriberId: rNew.id },
    });

    // Old reader still has email_2 next; new reader has email_3 next (email_2 is refused as next_email_changed).
    await call('post', `/automations/${live.id}/readers/${oldRun.id}/send-next`, {
      expectedEnrollmentRevision: oldRun.revision,
      expectedStepId: 'email_2',
    }).expect(200);
    const wrongNext = await call('post', `/automations/${live.id}/readers/${newRun.id}/send-next`, {
      expectedEnrollmentRevision: newRun.revision,
      expectedStepId: 'email_2',
    }).expect(409);
    expect(wrongNext.body).toMatchObject({ code: 'next_email_changed', details: { nextEmailStepId: 'email_3' } });
    await call('post', `/automations/${live.id}/readers/${newRun.id}/send-next`, {
      expectedEnrollmentRevision: newRun.revision,
      expectedStepId: 'email_3',
    }).expect(200);

    await drainAll();
    expect(mailbox.filter({ to: rOld.email }).map((m) => m.subject)).toEqual(['V1 Email 1', 'V3 Overridden Email 2']);
    expect(mailbox.filter({ to: rNew.email }).map((m) => m.subject)).toEqual(['V1 Email 1', 'V1 Email 3']);
  });

  it('manual add uses new live version, refuses pre-change selection as stale, finishes pending pre-change batch on pinned gen, and refuses payment-problem triggers', async () => {
    let flow = await createWelcome();
    flow = await editEmail(flow, 'email_1', 'Manual V1');
    let live = await activate(flow);

    const subPending = await makeSubscriber();
    const subStale = await makeSubscriber();
    const subAfter = await makeSubscriber();

    // Preview & confirm subPending while admission is off -> batch sits PENDING on Gen 1.
    switches.AUTOMATIONS_ADMISSION_ENABLED = false;
    const p1 = (await call('post', `/automations/${live.id}/readers/preview`, { subscriberId: subPending.id }).expect(200)).body;
    await call('post', `/automations/${live.id}/readers`, {
      expectedRevision: live.revision,
      selectionId: p1.selectionId,
    }).expect(202);

    // Also create a preview selection for subStale BEFORE the live change.
    const pStale = (await call('post', `/automations/${live.id}/readers/preview`, { subscriberId: subStale.id }).expect(200)).body;

    // Publish UNSENT_AND_NEW change while p1's batch is still pending admission.
    const edited = await editEmail(live, 'email_1', 'Manual V2');
    live = await publishChanges(edited, 'UNSENT_AND_NEW');

    // Selection created before the live change is refused as preflight_stale.
    const staleConfirm = await call('post', `/automations/${live.id}/readers`, {
      expectedRevision: live.revision,
      selectionId: pStale.selectionId,
    }).expect(409);
    expect(staleConfirm.body.code).toBe('preflight_stale');

    // Preview & confirm subAfter AFTER the live change -> enters new live version (v2).
    const pAfter = (await call('post', `/automations/${live.id}/readers/preview`, { subscriberId: subAfter.id }).expect(200)).body;
    await call('post', `/automations/${live.id}/readers`, {
      expectedRevision: live.revision,
      selectionId: pAfter.selectionId,
    }).expect(202);

    // Re-enable admission: subPending finishes on retired pinned Gen 1 (with UNSENT_AND_NEW override!), subAfter enters Gen 2 (v2).
    switches.AUTOMATIONS_ADMISSION_ENABLED = true;
    await drainAll();

    const runPending = await prisma.automationEnrollment.findFirstOrThrow({
      where: { publicationId: pub, automationId: live.id, subscriberId: subPending.id },
    });
    const runAfter = await prisma.automationEnrollment.findFirstOrThrow({
      where: { publicationId: pub, automationId: live.id, subscriberId: subAfter.id },
    });
    expect(runPending.generation).toBe(1);
    expect(runAfter.generation).toBe(2);
    expect(runAfter.versionId).toBe(live.liveVersion!.id);
    expect(mailbox.filter({ to: subPending.email }).map((m) => m.subject)).toEqual(['Manual V2']);
    expect(mailbox.filter({ to: subAfter.email }).map((m) => m.subject)).toEqual(['Manual V2']);

    // Switching trigger to PAYMENT_PROBLEM via NEW_ONLY makes manual preview refuse with 409 manual_add_requires_payment_problem.
    const ppDraft = await saveDraft(live, { ...live.graph, trigger: { type: 'PAYMENT_PROBLEM' } });
    live = await publishChanges(ppDraft, 'NEW_ONLY');
    const ppPreview = await call('post', `/automations/${live.id}/readers/preview`, { subscriberId: subStale.id }).expect(409);
    expect(ppPreview.body.code).toBe('manual_add_requires_payment_problem');
  });

  it('test sends keep frozen content across live changes and overrides', async () => {
    let flow = await createWelcome();
    flow = await editEmail(flow, 'email_1', 'Frozen Test 1');
    flow = await editEmail(flow, 'email_2', 'Frozen Test 2');
    flow = await editEmail(flow, 'email_3', 'Frozen Test 3');
    const live = await activate(flow);

    // Start a REAL_WAITS test on v1.
    const started = (
      await call('post', `/automations/${live.id}/tests`, {
        expectedRevision: live.revision,
        to: [ownerEmail],
        timing: 'REAL_WAITS',
      }).expect(202)
    ).body;

    // Send first due test email (day 0).
    while (await testRunner.work(now));
    expect(mailbox.filter({ to: ownerEmail }).map((m) => m.subject)).toEqual(['[Test] Frozen Test 1']);

    // Now edit email_2 and publish UNSENT_AND_NEW on the live automation.
    const edited = await editEmail(live, 'email_2', 'Changed Live Email 2');
    await publishChanges(edited, 'UNSENT_AND_NEW');

    // Advance 2 days so test email 2 sends -> MUST keep frozen 'Frozen Test 2'.
    now = new Date(now.getTime() + 2 * DAY);
    while (await testRunner.work(now));
    expect(mailbox.filter({ to: ownerEmail }).map((m) => m.subject)).toEqual([
      '[Test] Frozen Test 1',
      '[Test] Frozen Test 2',
    ]);

    const status = (await call('get', `/automations/${live.id}/tests/${started.testRunId}`).expect(200)).body;
    expect(status.sent).toBe(2);
    expect(status.waiting).toBe(1);
  });

  it('undo of FINISH, STOP, DELETE and PUBLISH_CHANGES works accurately with pinned generations, take-out, manual adds, form repair and form checks', async () => {
    // Part A: Live change -> Reader 1 on retired pinned Gen 1, Reader 2 on Gen 2 -> FINISH -> take out Reader 1 -> UNDO FINISH.
    let flow = await createWelcome();
    flow = await editEmail(flow, 'email_1', 'Undo A V1');
    let live = await activate(flow);
    const r1 = await subscribeWebsite();
    await drainAll();

    const edited = await editEmail(live, 'email_1', 'Undo A V2');
    live = await publishChanges(edited, 'NEW_ONLY');
    const r2 = await subscribeWebsite();
    await drainAll();

    const r1Run = await prisma.automationEnrollment.findFirstOrThrow({
      where: { publicationId: pub, automationId: live.id, subscriberId: r1.id },
    });
    expect(r1Run.generation).toBe(1);

    const offFinish: Flow = (
      await call('post', `/automations/${live.id}/turn-off`, { expectedRevision: live.revision, mode: 'FINISH' }).expect(200)
    ).body;
    // Retired Gen 1 had acceptsPinnedAdmissions cleared and draining set true.
    const gen1AfterOff = await prisma.automationActivationGeneration.findFirstOrThrow({
      where: { publicationId: pub, automationId: live.id, generation: 1 },
    });
    expect(gen1AfterOff.acceptsPinnedAdmissions).toBe(false);
    expect(gen1AfterOff.draining).toBe(true);

    // Take out Reader 1 during the 30s FINISH undo window.
    await call('delete', `/automations/${live.id}/readers/${r1Run.id}`, undefined, { ifMatch: `"${r1Run.revision}"` }).expect(200);

    // Undo FINISH -> tracks BOTH Gen 1 and Gen 2, reporting Reader 1 in endedDuringWindowRuns and Reader 2 as resumed.
    now = new Date(now.getTime() + 5 * SECOND);
    const undoneFinish = (
      await call('post', `/automations/${live.id}/undo`, {
        expectedRevision: offFinish.revision,
        token: offFinish.undo!.token,
      }).expect(200)
    ).body;
    expect(undoneFinish.state).toBe('ON');
    expect(undoneFinish.restored.activeRunsResumed).toBe(1);
    expect(undoneFinish.notRestored.endedDuringWindowRuns).toBe(1);
    const r2RunAfterUndo = await prisma.automationEnrollment.findFirstOrThrow({
      where: { publicationId: pub, automationId: live.id, subscriberId: r2.id },
    });
    expect(r2RunAfterUndo.status).toBe('RUNNING');

    // Part B: PUBLISH_CHANGES followed by manual add during 30s window, then UNDO PUBLISH_CHANGES -> reader stays on v2, never duplicated or dropped.
    const editedAgain = await editEmail(undoneFinish, 'email_2', 'Undo B V3');
    const changed = await publishChanges(editedAgain, 'UNSENT_AND_NEW');
    const manualSub = await makeSubscriber();
    const previewManual = (
      await call('post', `/automations/${changed.id}/readers/preview`, { subscriberId: manualSub.id }).expect(200)
    ).body;
    await call('post', `/automations/${changed.id}/readers`, {
      expectedRevision: changed.revision,
      selectionId: previewManual.selectionId,
    }).expect(202);
    await drainAll();

    const manualRunBeforeUndo = await prisma.automationEnrollment.findFirstOrThrow({
      where: { publicationId: pub, automationId: changed.id, subscriberId: manualSub.id },
    });
    expect(manualRunBeforeUndo.versionId).toBe(changed.liveVersion!.id);

    now = new Date(now.getTime() + 5 * SECOND);
    const undoneChange = (
      await call('post', `/automations/${changed.id}/undo`, {
        expectedRevision: changed.revision,
        token: changed.undo!.token,
      }).expect(200)
    ).body;
    expect(undoneChange.state).toBe('ON');
    const manualRunsAfterUndo = await prisma.automationEnrollment.findMany({
      where: { publicationId: pub, automationId: changed.id, subscriberId: manualSub.id },
    });
    expect(manualRunsAfterUndo).toHaveLength(1);
    expect(manualRunsAfterUndo[0].status).toBe('RUNNING');
    expect(manualRunsAfterUndo[0].versionId).toBe(changed.liveVersion!.id);

    // Part C: Form automation -> live change -> form removed (clears pinned gen & turns OFF) -> STOP -> UNDO restoring OFF succeeds without live form -> REPAIR_FORM turns ON -> TURN_OFF_STOP -> remove new form -> UNDO restoring ON refuses with 409 undo_conflict.
    const { formId: f1 } = await makeLiveForm('Repair Flow Form 1');
    const formFlow = await activate(
      await createWelcome((g) => ({
        ...g,
        trigger: { type: 'FORM_SUBMITTED', formId: f1, emailFieldId: 'f_email', consentFieldId: 'f_consent' },
      })),
    );
    const formEdited = await editEmail(formFlow, 'email_1', 'Form V2');
    const formLiveV2 = await publishChanges(formEdited, 'NEW_ONLY');

    // Add a reader manually on Gen 2 so the form automation has an active run when the form breaks.
    const formReader = await makeSubscriber();
    const formPreview = (
      await call('post', `/automations/${formLiveV2.id}/readers/preview`, { subscriberId: formReader.id }).expect(200)
    ).body;
    await call('post', `/automations/${formLiveV2.id}/readers`, {
      expectedRevision: formLiveV2.revision,
      selectionId: formPreview.selectionId,
    }).expect(202);
    await drainAll();

    // Break form f1 -> reconciler turns OFF and clears acceptsPinnedAdmissions on Gen 1.
    await prisma.form.update({ where: { id: f1 }, data: { isLive: false } });
    await formNotice.reconcileForms(now);
    const formOff = await getFlow(formLiveV2.id);
    expect(formOff.state).toBe('OFF');
    const formGen1 = await prisma.automationActivationGeneration.findFirstOrThrow({
      where: { publicationId: pub, automationId: formOff.id, generation: 1 },
    });
    expect(formGen1.acceptsPinnedAdmissions).toBe(false);

    // STOP draining while OFF, then UNDO STOP -> restores OFF even though f1 is NOT live!
    const stoppedOff: Flow = (
      await call('post', `/automations/${formOff.id}/turn-off`, { expectedRevision: formOff.revision, mode: 'STOP' }).expect(200)
    ).body;
    const undoneOff: Flow = (
      await call('post', `/automations/${stoppedOff.id}/undo`, {
        expectedRevision: stoppedOff.revision,
        token: stoppedOff.undo!.token,
      }).expect(200)
    ).body;
    expect(undoneOff.state).toBe('OFF');

    // Repair form with f2 -> turns back ON.
    const { formId: f2 } = await makeLiveForm('Repair Flow Form 2');
    const repaired: Flow = (
      await call('post', `/automations/${undoneOff.id}/repair-form`, {
        expectedRevision: undoneOff.revision,
        formId: f2,
        emailFieldId: 'f_email',
        consentFieldId: 'f_consent',
      }).expect(200)
    ).body;
    expect(repaired.state).toBe('ON');

    // Turn OFF while ON, then break f2 -> UNDO restoring ON MUST refuse with 409 undo_conflict.
    const manualOff: Flow = (
      await call('post', `/automations/${repaired.id}/turn-off`, { expectedRevision: repaired.revision, mode: 'FINISH' }).expect(200)
    ).body;
    await prisma.form.update({ where: { id: f2 }, data: { isLive: false } });
    const undoRefused = await call('post', `/automations/${manualOff.id}/undo`, {
      expectedRevision: manualOff.revision,
      token: manualOff.undo!.token,
    }).expect(409);
    expect(undoRefused.body.code).toBe('undo_conflict');
  });

  it('Milestone 5 engagement triggers (LINK_CLICKED & FREE_OPEN_THRESHOLD) work seamlessly across live changes, pinned generations and pauses', async () => {
    // 1. LINK_CLICKED: click before live change routed after live change finishes on pinned Gen 1; click after enters Gen 2; click during STOP pause is skipped.
    let clickFlow = await createWelcome((g) => ({
      ...g,
      trigger: { type: 'LINK_CLICKED', sendId: null, postId: null, url: LINK_OFFER },
    }));
    clickFlow = await editEmail(clickFlow, 'email_1', 'Click V1');
    let clickLive = await activate(clickFlow);

    const rBefore = await makeSubscriber();
    const rAfter = await makeSubscriber();
    const rPaused = await makeSubscriber();
    const nlBefore = await makeDeliveredNewsletter(rBefore.id, new Date(now.getTime() - HOUR), new Date(now.getTime() - HOUR));
    const nlAfter = await makeDeliveredNewsletter(rAfter.id, new Date(now.getTime() - HOUR), new Date(now.getTime() - HOUR));
    const nlPaused = await makeDeliveredNewsletter(rPaused.id, new Date(now.getTime() - HOUR), new Date(now.getTime() - HOUR));

    const clickBeforeTime = new Date(now.getTime() + 5 * SECOND);
    now = new Date(now.getTime() + 10 * SECOND);
    const clickEdited = await editEmail(clickLive, 'email_1', 'Click V2');
    clickLive = await publishChanges(clickEdited, 'NEW_ONLY');
    const clickAfterTime = new Date(now.getTime() + 5 * SECOND);

    // Deliver BOTH click events AFTER the live change!
    now = new Date(now.getTime() + 10 * SECOND);
    await events.record(sesClick(nlBefore.messageId, LINK_OFFER, clickBeforeTime), now);
    await events.record(sesClick(nlAfter.messageId, LINK_OFFER, clickAfterTime), now);
    await drainAll();

    // rBefore entered on retired pinned Gen 1 (V1); rAfter entered on Gen 2 (V2).
    const runBefore = await prisma.automationEnrollment.findFirstOrThrow({
      where: { publicationId: pub, automationId: clickLive.id, subscriberId: rBefore.id },
    });
    const runAfter = await prisma.automationEnrollment.findFirstOrThrow({
      where: { publicationId: pub, automationId: clickLive.id, subscriberId: rAfter.id },
    });
    expect(runBefore.generation).toBe(1);
    expect(runAfter.generation).toBe(2);
    expect(mailbox.filter({ to: rBefore.email }).map((m) => m.subject)).toEqual(['Click V1']);
    expect(mailbox.filter({ to: rAfter.email }).map((m) => m.subject)).toEqual(['Click V2']);

    // Duplicate click of same email/link never enters twice.
    await events.record(sesClick(nlAfter.messageId, LINK_OFFER, new Date(now.getTime() + SECOND)), now);
    await drainAll();
    expect(
      await prisma.automationEnrollment.count({ where: { publicationId: pub, automationId: clickLive.id, subscriberId: rAfter.id } }),
    ).toBe(1);

    // Turn off with STOP -> click occurring during the pause window is never admitted (neither during pause nor after undo).
    const pausedFlow: Flow = (
      await call('post', `/automations/${clickLive.id}/turn-off`, { expectedRevision: clickLive.revision, mode: 'STOP' }).expect(200)
    ).body;
    now = new Date(now.getTime() + 5 * SECOND);
    await events.record(sesClick(nlPaused.messageId, LINK_OFFER, now), now);
    await drainAll();
    expect(
      await prisma.automationEnrollment.count({ where: { publicationId: pub, automationId: clickLive.id, subscriberId: rPaused.id } }),
    ).toBe(0);
    now = new Date(now.getTime() + 5 * SECOND);
    await call('post', `/automations/${pausedFlow.id}/undo`, {
      expectedRevision: pausedFlow.revision,
      token: pausedFlow.undo!.token,
    }).expect(200);
    await drainAll();
    expect(
      await prisma.automationEnrollment.count({ where: { publicationId: pub, automationId: clickLive.id, subscriberId: rPaused.id } }),
    ).toBe(0);

    // 2. FREE_OPEN_THRESHOLD (count = 2): open 1 before live change + open 2 after live change -> preserved, enters ONCE on Gen 2!
    now = new Date(BASE_NOW.getTime() + HOUR);
    let openFlow = await createWelcome((g) => ({
      ...g,
      trigger: { type: 'FREE_OPEN_THRESHOLD', count: 2 },
    }));
    openFlow = await editEmail(openFlow, 'email_1', 'Free Opens V1');
    let openLive = await activate(openFlow);

    const freeSub = await makeSubscriber({ tier: 'FREE' });
    const nl1 = await makeDeliveredNewsletter(freeSub.id, new Date(now.getTime() - DAY), new Date(now.getTime() - DAY));
    const nl2 = await makeDeliveredNewsletter(freeSub.id, new Date(now.getTime() - HOUR), new Date(now.getTime() - HOUR));

    // 1st open on Gen 1 (below threshold 2).
    now = new Date(now.getTime() + 5 * MINUTE);
    await events.record(sesOpen(nl1.messageId, now), now);
    await drainAll();
    expect(
      await prisma.automationEnrollment.count({ where: { publicationId: pub, automationId: openLive.id, subscriberId: freeSub.id } }),
    ).toBe(0);

    // Live change while ON -> Gen 1 retired with acceptsPinnedAdmissions = true, Gen 2 opens.
    now = new Date(now.getTime() + 5 * MINUTE);
    const openEdited = await editEmail(openLive, 'email_1', 'Free Opens V2');
    openLive = await publishChanges(openEdited, 'NEW_ONLY');

    // 2nd open on Gen 2 -> counts open 1 + open 2 -> enters ONCE on Gen 2 with V2!
    now = new Date(now.getTime() + 5 * MINUTE);
    await events.record(sesOpen(nl2.messageId, now), now);
    await drainAll();

    const freeRuns = await prisma.automationEnrollment.findMany({
      where: { publicationId: pub, automationId: openLive.id, subscriberId: freeSub.id },
    });
    expect(freeRuns).toHaveLength(1);
    expect(freeRuns[0].generation).toBe(2);
    expect(mailbox.filter({ to: freeSub.email }).map((m) => m.subject)).toEqual(['Free Opens V2']);
  });

  it('Milestone 5 daily scans (QUIET & SPECIAL_DATE) continue cleanly across live changes, turn-off, pause and undo without drops or duplicates', async () => {
    // 1. QUIET scan: live change after Gen 1 emits signal -> Gen 1 finishes pinned signal, Gen 2 scans today without duplicating.
    let quietFlow = await createWelcome((g) => ({
      ...g,
      trigger: { type: 'QUIET', days: 30 },
    }));
    quietFlow = await editEmail(quietFlow, 'email_1', 'Quiet V1');
    let quietLive = await activate(quietFlow);

    const q1 = await makeSubscriber({ createdAt: new Date(now.getTime() - 45 * DAY), subscribedAt: new Date(now.getTime() - 45 * DAY) });
    await makeDeliveredNewsletter(q1.id, new Date(now.getTime() - 10 * DAY), new Date(now.getTime() - 10 * DAY));

    // Scan Gen 1 while admission is paused so q1's signal stays PENDING on Gen 1.
    switches.AUTOMATIONS_ADMISSION_ENABLED = false;
    while (await scanner.runPass(now));

    // Live change retires Gen 1 (acceptsPinnedAdmissions = true) and opens Gen 2.
    const quietEdited = await editEmail(quietLive, 'email_1', 'Quiet V2');
    quietLive = await publishChanges(quietEdited, 'NEW_ONLY');

    // Add a second quiet reader q2 that Gen 1 didn't see.
    const q2 = await makeSubscriber({ createdAt: new Date(now.getTime() - 45 * DAY), subscribedAt: new Date(now.getTime() - 45 * DAY) });
    await makeDeliveredNewsletter(q2.id, new Date(now.getTime() - 10 * DAY), new Date(now.getTime() - 10 * DAY));

    // Scan Gen 2: q1's pinned Gen 1 signal is preserved (no duplicate); q2 gets a Gen 2 signal!
    while (await scanner.runPass(now));
    switches.AUTOMATIONS_ADMISSION_ENABLED = true;
    await drainAll();

    const q1Runs = await prisma.automationEnrollment.findMany({
      where: { publicationId: pub, automationId: quietLive.id, subscriberId: q1.id },
    });
    const q2Runs = await prisma.automationEnrollment.findMany({
      where: { publicationId: pub, automationId: quietLive.id, subscriberId: q2.id },
    });
    expect(q1Runs).toHaveLength(1);
    expect(q1Runs[0].generation).toBe(1);
    expect(q2Runs).toHaveLength(1);
    expect(q2Runs[0].generation).toBe(2);

    // 2. QUIET scan across TURN_OFF_STOP (paused) + UNDO before admission:
    // Reader q3 gets scanned on Gen 2, then STOP pauses Gen 2 before admission -> scan does NOT run while paused -> UNDO opens Gen 3 -> Gen 3 takes over and admits q3!
    const q3 = await makeSubscriber({ createdAt: new Date(now.getTime() - 45 * DAY), subscribedAt: new Date(now.getTime() - 45 * DAY) });
    await makeDeliveredNewsletter(q3.id, new Date(now.getTime() - 10 * DAY), new Date(now.getTime() - 10 * DAY));
    // Advance 1 day so Gen 2 scans q3.
    now = new Date(now.getTime() + DAY);
    switches.AUTOMATIONS_ADMISSION_ENABLED = false;
    while (await scanner.runPass(now));

    const stoppedQuiet: Flow = (
      await call('post', `/automations/${quietLive.id}/turn-off`, { expectedRevision: quietLive.revision, mode: 'STOP' }).expect(200)
    ).body;
    // While paused, scanner does nothing.
    expect(await scanner.runPass(now)).toBe(0);

    // Undo STOP within 30s -> opens Gen 3; scan runs on Gen 3 and takes over q3's dead Gen 2 signal!
    now = new Date(now.getTime() + 5 * SECOND);
    await call('post', `/automations/${stoppedQuiet.id}/undo`, {
      expectedRevision: stoppedQuiet.revision,
      token: stoppedQuiet.undo!.token,
    }).expect(200);
    while (await scanner.runPass(now));
    switches.AUTOMATIONS_ADMISSION_ENABLED = true;
    await drainAll();

    const q3Runs = await prisma.automationEnrollment.findMany({
      where: { publicationId: pub, automationId: quietLive.id, subscriberId: q3.id },
    });
    expect(q3Runs).toHaveLength(1);
    expect(q3Runs[0].generation).toBe(3);

    // 3. SPECIAL_DATE (anniversary) across TURN_OFF_FINISH + UNDO before admission -> reader is NOT lost!
    now = new Date(BASE_NOW);
    const annivDate = new Date(Date.UTC(BASE_NOW.getUTCFullYear() - 1, BASE_NOW.getUTCMonth(), BASE_NOW.getUTCDate(), 10, 0, 0));
    let annivFlow = await createWelcome((g) => ({
      ...g,
      trigger: { type: 'SPECIAL_DATE', occasion: 'SIGNUP_ANNIVERSARY' },
    }));
    annivFlow = await editEmail(annivFlow, 'email_1', 'Happy 1 Year');
    const annivLive = await activate(annivFlow);
    const a1 = await makeSubscriber({ subscribedAt: annivDate, createdAt: annivDate });

    switches.AUTOMATIONS_ADMISSION_ENABLED = false;
    while (await scanner.runPass(now));

    // Turn OFF (FINISH), run admission so Gen 1's signal is SKIPPED as generation_closed, then UNDO!
    const annivOff: Flow = (
      await call('post', `/automations/${annivLive.id}/turn-off`, { expectedRevision: annivLive.revision, mode: 'FINISH' }).expect(200)
    ).body;
    switches.AUTOMATIONS_ADMISSION_ENABLED = true;
    await drainAll();
    const skippedAnniv = await prisma.automationSignal.findFirstOrThrow({
      where: { publicationId: pub, automationId: annivLive.id, subscriberId: a1.id },
    });
    expect(skippedAnniv.status).toBe('SKIPPED');
    expect(skippedAnniv.skipReason).toBe('generation_closed');

    // Undo FINISH -> opens Gen 2 -> scan runs on Gen 2 -> takes over the skipped signal and admits a1 ONCE!
    now = new Date(now.getTime() + 5 * SECOND);
    await call('post', `/automations/${annivOff.id}/undo`, {
      expectedRevision: annivOff.revision,
      token: annivOff.undo!.token,
    }).expect(200);
    while (await scanner.runPass(now));
    await drainAll();

    const a1Runs = await prisma.automationEnrollment.findMany({
      where: { publicationId: pub, automationId: annivLive.id, subscriberId: a1.id },
    });
    expect(a1Runs).toHaveLength(1);
    expect(a1Runs[0].generation).toBe(2);
    expect(mailbox.filter({ to: a1.email }).map((m) => m.subject)).toEqual(['Happy 1 Year']);

    // Keep lifecycle/formConfirm referenced as sanity check that module wires all workers cleanly.
    expect(lifecycle).toBeDefined();
    expect(formConfirm).toBeDefined();
  });
});
