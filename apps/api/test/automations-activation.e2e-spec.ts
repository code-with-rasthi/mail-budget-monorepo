import { INestApplication } from '@nestjs/common';
import { InMemoryMailTransport, MailTransport } from '@nestjs/mail';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { AutomationDraftsService } from '../src/automations/automation-drafts.service.js';
import { AutomationReadinessService } from '../src/automations/automation-readiness.service.js';
import { lockAutomationRegistryShared } from '../src/automations/automation-registry-lock.js';
import { recordSignupSignals } from '../src/automations/automation-signals.js';
import { AUTOMATIONS_CLOCK, ENABLED_TRIGGERS } from '../src/automations/automations.service.js';
import type { WorkflowGraph } from '../src/automations/workflow.schemas.js';
import { TokenService } from '../src/auth/token.service.js';
import { editorModule } from '../src/documents/editor-source.js';
import { EmailEventsService } from '../src/email/email-events.service.js';
import { NewsletterRenderer, RenderError, type WelcomeRenderInput } from '../src/email/newsletter-renderer.js';
import { SendPacer } from '../src/email/send-pacer.js';
import { SubscriberMailer } from '../src/email/subscriber-mailer.js';
import { WelcomeEmailsService } from '../src/email/welcome-emails.service.js';
import { Prisma, type MemberRole } from '../src/generated/prisma/client.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';
import { emailHashSql } from '../src/subscribers/do-not-send.js';

const runId = `auto3a${Date.now().toString(36)}`;
const NOWHERE = '01900000-0000-7000-8000-000000000000';
const MINUTE_MS = 60_000;
const origin = process.env.WEB_ORIGIN ?? 'http://localhost:3000';

const { renderWelcomeEmail, createWelcomeDesign } = await editorModule<{
  renderWelcomeEmail: (
    saved: WelcomeRenderInput['welcome'],
    publication: WelcomeRenderInput['publication'],
    baseUrl: string,
  ) => { html: string; subject: string; preheader: string };
  createWelcomeDesign: (starter: string, name: string) => {
    starter: string;
    email: { root: { props: { subject: string } }; content: object[] };
  };
}>('content/welcome-email.ts');

const renderReal = (input: WelcomeRenderInput) => {
  try {
    return Promise.resolve(renderWelcomeEmail(input.welcome, input.publication, input.baseUrl));
  } catch (err) {
    return Promise.reject(new RenderError((err as Error).message));
  }
};
const renderer = { renderWelcome: vi.fn(renderReal) };

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

type User = 'OWNER' | 'ADMIN' | 'EDITOR' | 'WRITER' | 'OTHER';

describe('Automation activation, signals, cutover & consent epochs (e2e)', () => {
  let app: INestApplication<App>;
  let asShipped: INestApplication<App>;
  let prisma: PrismaService;
  let welcomes: WelcomeEmailsService;
  let events: EmailEventsService;
  let mailbox: InMemoryMailTransport;
  let tokens: TokenService;

  let fakeNow = new Date('2026-06-15T10:00:00.000Z');
  const cookies = {} as Record<User, string>;
  const userIds = {} as Record<User, string>;
  let pub = '';
  let slug = '';
  let otherPub = '';
  let people = 0;

  const at = (label: string) => `${label}-${++people}@${runId}.test`;

  const api = (on = app) => request(on.getHttpServer());
  const pubCall = (
    user: User,
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    body?: object,
    { on = app, publicationId = pub, key }: { on?: INestApplication<App>; publicationId?: string; key?: string } = {},
  ) => {
    const req = api(on)
      [method](`/v1/publications/${publicationId}${path}`)
      .set('Cookie', cookies[user])
      .set('Origin', origin);
    if (key !== undefined) req.set('Idempotency-Key', key);
    return req.send(body);
  };

  const call = (
    user: User,
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    body?: object,
    opts: { on?: INestApplication<App>; publicationId?: string; key?: string } = {},
  ) => pubCall(user, method, `/automations${path}`, body, { key: randomUUID(), ...opts });

  const create = async (name = 'Welcome flow', starterKey = 'welcome-new-readers', user: User = 'EDITOR', publicationId = pub) =>
    (await call(user, 'post', '', { name, starterKey }, { publicationId }).expect(201)).body as {
      id: string;
      revision: number;
      graph: WorkflowGraph;
    };

  const preflight = async (id: string, expectedRevision = 1, user: User = 'EDITOR', on = app) =>
    (await call(user, 'post', `/${id}/preflight`, { expectedRevision, intent: 'ACTIVATE' }, { on }).expect(200)).body;

  const activate = (
    id: string,
    body: { expectedRevision: number; confirmationId: string; audience?: 'FUTURE' | 'INCLUDE_LAST_30_DAYS'; welcomePolicy?: 'REPLACE' | 'BOTH' | null },
    opts: { user?: User; key?: string; on?: INestApplication<App>; publicationId?: string } = {},
  ) =>
    call(opts.user ?? 'EDITOR', 'post', `/${id}/activate`, { audience: 'FUTURE', ...body }, {
      key: opts.key ?? randomUUID(),
      on: opts.on ?? app,
      publicationId: opts.publicationId ?? pub,
    });

  const subscribe = (email: string) =>
    api().post(`/v1/public/sites/${slug}/subscribe`).send({ email });

  const enableLegacyWelcome = async (enabled: boolean) => {
    const design = createWelcomeDesign('logoipsum', `${runId} Alpha`);
    design.email.root.props.subject = 'Legacy welcome subject';
    const current = (await pubCall('OWNER', 'get', '/welcome-email/design').expect(200)).body;
    await pubCall('OWNER', 'put', '/welcome-email/design', { revision: current.revision, design }).expect(200);
    await pubCall('OWNER', 'patch', '/welcome-email', { enabled }).expect(200);
  };

  const drainWelcomes = async () => {
    while (await welcomes.work()) {
      /* drain */
    }
  };

  beforeAll(async () => {
    const buildApp = async (triggers?: Set<string>) => {
      const builder = Test.createTestingModule({ imports: [AppModule] })
        .overrideGuard(ThrottlerGuard)
        .useValue({ canActivate: () => true })
        .overrideProvider(NewsletterRenderer)
        .useValue(renderer)
        .overrideProvider(AUTOMATIONS_CLOCK)
        .useValue(() => new Date(fakeNow));
      if (triggers) builder.overrideProvider(ENABLED_TRIGGERS).useValue(triggers);
      const nest = setupApp((await builder.compile()).createNestApplication());
      await nest.init();
      return nest;
    };

    app = await buildApp(new Set(['SIGNUP', 'QUIET']));
    asShipped = await buildApp();
    prisma = app.get(PrismaService);
    welcomes = app.get(WelcomeEmailsService);
    events = app.get(EmailEventsService);
    mailbox = app.get(MailTransport) as InMemoryMailTransport;
    tokens = app.get(TokenService);

    for (const user of ['OWNER', 'ADMIN', 'EDITOR', 'WRITER', 'OTHER'] as const) {
      const res = await api()
        .post('/v1/auth/signup')
        .send({ email: `${user.toLowerCase()}@${runId}.test`, password: 'a-long-enough-password', name: user })
        .expect(201);
      userIds[user] = res.body.id;
      cookies[user] = (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('mb_access='))!.split(';')[0];
    }

    const mkPub = async (user: User, suffix: string) => {
      const { body } = await api()
        .post('/v1/publications')
        .set('Cookie', cookies[user])
        .set('Origin', origin)
        .send({ name: `${runId} ${suffix}`, slug: `${runId}-${suffix}` })
        .expect(201);
      const id = body.id as string;
      await prisma.emailSettings.upsert({
        where: { publicationId: id },
        create: { publicationId: id, fromName: suffix, mailingAddress: '1 Main St\nTown\nST\n12345\nUS' },
        update: { mailingAddress: '1 Main St\nTown\nST\n12345\nUS' },
      });
      // Publish website so /v1/public/sites/:slug/subscribe works.
      const site = (await pubCall(user, 'post', '/website', {}, { publicationId: id }).expect(201)).body;
      await pubCall(user, 'post', '/website/publish', { revision: site.revision }, { publicationId: id }).expect(200);
      return { id, slug: body.slug as string };
    };

    const alpha = await mkPub('OWNER', 'alpha');
    pub = alpha.id;
    slug = alpha.slug;
    otherPub = (await mkPub('OTHER', 'beta')).id;

    await prisma.publicationMember.createMany({
      data: (['ADMIN', 'EDITOR', 'WRITER'] as const).map((role: MemberRole) => ({
        publicationId: pub,
        userId: userIds[role as User],
        role,
      })),
    });
  });

  beforeEach(async () => {
    fakeNow = new Date('2026-06-15T10:00:00.000Z');
    renderer.renderWelcome.mockReset().mockImplementation(renderReal);
    mailbox.clear();
    await prisma.automationCommand.deleteMany({ where: { publicationId: pub } });
    await prisma.automation.deleteMany({ where: { publicationId: pub } });
    await prisma.segment.deleteMany({ where: { publicationId: pub } });
    await prisma.subscriber.deleteMany({ where: { publicationId: pub } });
    await prisma.doNotSend.deleteMany({ where: { publicationId: pub } });
    await prisma.emailSettings.update({
      where: { publicationId: pub },
      data: {
        mailingAddress: '1 Main St\nTown\nST\n12345\nUS',
        trackOpens: true,
        trackClicks: true,
        welcomeEmailEnabled: false,
        welcomeEmailSubject: '',
        welcomeEmailBody: '',
        welcomeEmailDesign: Prisma.DbNull,
        welcomeEmailRevision: 0,
      },
    });
  });

  afterEach(() => vi.restoreAllMocks());

  afterAll(async () => {
    if (!app) return;
    await prisma.publication.deleteMany({ where: { slug: { startsWith: runId } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${runId}.test` } } });
    await app.close();
    await asShipped.close();
  });

  it('activates FUTURE only, publishes an immutable version and generation, updates views/copy/preflight, and refuses INCLUDE_LAST_30_DAYS and production disabled triggers', async () => {
    const beforeSub = at('before-cutover');
    await subscribe(beforeSub).expect(204);

    const a = await create('Onboarding');
    const draftView = (await call('EDITOR', 'get', `/${a.id}`).expect(200)).body;
    expect(draftView).toMatchObject({
      state: 'DRAFT',
      liveVersion: null,
      hasUnpublishedChanges: true,
      firstActivatedAt: null,
      lastActivatedAt: null,
    });
    expect(draftView.allowedCommands).toEqual(expect.arrayContaining(['PREFLIGHT', 'ACTIVATE']));

    // Production configuration keeps ENABLED_TRIGGERS empty.
    const shippedPre = await preflight(a.id, 1, 'EDITOR', asShipped);
    expect(shippedPre).toMatchObject({ ready: false, confirmationId: null });
    expect(shippedPre.issues.map((i: { code: string }) => i.code)).toContain('trigger_unavailable');

    const pre = await preflight(a.id, 1);
    expect(pre.ready).toBe(true);

    // Refuses INCLUDE_LAST_30_DAYS with clear 422 and leaves the Idempotency-Key free.
    const reuseKey = randomUUID();
    const refusedAudience = await activate(
      a.id,
      { expectedRevision: 1, confirmationId: pre.confirmationId, audience: 'INCLUDE_LAST_30_DAYS' },
      { key: reuseKey },
    ).expect(422);
    expect(refusedAudience.body.code).toBe('audience_unavailable');

    // Refuses WRITER (403) and missing Idempotency-Key (400) and cross-tenant (404).
    await activate(a.id, { expectedRevision: 1, confirmationId: pre.confirmationId }, { user: 'WRITER' }).expect(403);
    await pubCall('EDITOR', 'post', `/automations/${a.id}/activate`, {
      expectedRevision: 1,
      confirmationId: pre.confirmationId,
      audience: 'FUTURE',
    }).expect(400);
    await activate(a.id, { expectedRevision: 1, confirmationId: pre.confirmationId }, { user: 'OTHER', publicationId: otherPub }).expect(404);

    // Activate with FUTURE using the previously-freed key; no external rendering call happens in activate.
    renderer.renderWelcome.mockClear();
    const activated = (
      await activate(a.id, { expectedRevision: 1, confirmationId: pre.confirmationId, audience: 'FUTURE' }, { key: reuseKey }).expect(200)
    ).body;
    expect(renderer.renderWelcome).not.toHaveBeenCalled();

    expect(activated).toMatchObject({
      id: a.id,
      state: 'ON',
      revision: 2,
      hasUnpublishedChanges: false,
      audience: 'FUTURE',
      welcomePolicy: null,
      canceledWelcomes: 0,
      batchId: null,
      firstActivatedAt: fakeNow.toISOString(),
      lastActivatedAt: fakeNow.toISOString(),
      liveVersion: {
        id: expect.any(String),
        number: 1,
        sourceRevision: 1,
        trigger: { type: 'SIGNUP' },
        emailCount: 3,
      },
      generation: {
        id: expect.any(String),
        number: 1,
        openedAt: fakeNow.toISOString(),
      },
    });
    expect(activated.allowedCommands).not.toContain('ACTIVATE');
    expect(activated.allowedCommands).not.toContain('PREFLIGHT');

    // Published AutomationVersion is immutable at the database level (except clearing published_by_id).
    await expect(
      prisma.$executeRaw`UPDATE automation_versions SET trigger_type = 'QUIET' WHERE id = ${activated.liveVersion.id}::uuid`,
    ).rejects.toThrow(/can't be changed/);
    await expect(
      prisma.$executeRaw`UPDATE automation_versions SET published_by_id = NULL WHERE id = ${activated.liveVersion.id}::uuid`,
    ).resolves.toBe(1);

    // No unintended backlog for readers who signed up before cutover.
    expect(await prisma.automationSignal.count({ where: { publicationId: pub } })).toBe(0);

    // New website signup AFTER cutover creates one signal capturing version, generation and consent epoch.
    const afterSub = at('after-cutover');
    await subscribe(afterSub).expect(204);
    const subRow = await prisma.subscriber.findUniqueOrThrow({
      where: { publicationId_email: { publicationId: pub, email: afterSub } },
    });
    const signals = await prisma.automationSignal.findMany({ where: { publicationId: pub } });
    expect(signals).toHaveLength(1);
    expect(signals[0]).toMatchObject({
      publicationId: pub,
      automationId: a.id,
      versionId: activated.liveVersion.id,
      generationId: activated.generation.id,
      generation: 1,
      sourceKind: 'SIGNUP',
      eventKey: `signup:${subRow.id}`,
      subscriberId: subRow.id,
      consentEpoch: 0,
      status: 'PENDING',
    });

    // Deduplication: re-calling recordSignupSignals for the same subscriber adds nothing.
    const dupCount = await prisma.$transaction((tx) =>
      recordSignupSignals(tx, {
        publicationId: pub,
        subscriberId: subRow.id,
        consentEpoch: 0,
        occurredAt: subRow.createdAt,
      }),
    );
    expect(dupCount).toBe(0);

    // Rename while ON does NOT mark unpublished changes.
    const renamed = (await call('EDITOR', 'patch', `/${a.id}`, { expectedRevision: 2, name: 'Onboarding v1' }).expect(200)).body;
    expect(renamed).toMatchObject({ revision: 3, hasUnpublishedChanges: false });

    // Draft edit while ON marks hasUnpublishedChanges=true, keeps liveVersion intact and keeps live trigger in list & preflight.
    const edited = (
      await call('EDITOR', 'put', `/${a.id}/draft`, {
        expectedRevision: 3,
        graph: { ...a.graph, trigger: { type: 'QUIET', days: 30 } },
      }).expect(200)
    ).body;
    expect(edited).toMatchObject({
      revision: 4,
      state: 'ON',
      hasUnpublishedChanges: true,
      liveVersion: { id: activated.liveVersion.id, number: 1, trigger: { type: 'SIGNUP' } },
    });

    const listed = (await call('EDITOR', 'get', '').expect(200)).body;
    expect(listed.summary).toMatchObject({ draft: 0, on: 1, off: 0 });
    expect(listed.items[0]).toMatchObject({
      id: a.id,
      state: 'ON',
      trigger: { type: 'SIGNUP' }, // live trigger, not the unpublished QUIET draft
      hasUnpublishedChanges: true,
      liveVersion: { id: activated.liveVersion.id, number: 1 },
    });

    // Preflight on another SIGNUP automation still surfaces A in otherSignupAutomations based on A's live version.
    const b = await create('Second welcome');
    const preB = await preflight(b.id, 1);
    expect(preB.conflicts.otherSignupAutomations).toEqual([{ id: a.id, name: 'Onboarding v1' }]);

    // Copy of a previously activated automation starts OFF with no liveVersion or history.
    const copy = (await call('EDITOR', 'post', `/${a.id}/copy`, { expectedRevision: 4 }).expect(201)).body;
    expect(copy).toMatchObject({
      state: 'OFF',
      liveVersion: null,
      hasUnpublishedChanges: true,
      firstActivatedAt: null,
      lastActivatedAt: null,
    });
    expect(copy.allowedCommands).toEqual(expect.arrayContaining(['PREFLIGHT', 'ACTIVATE']));
    expect(await prisma.automationVersion.count({ where: { automationId: copy.id } })).toBe(0);
    expect(await prisma.automationActivationGeneration.count({ where: { automationId: copy.id } })).toBe(0);
  });

  it('captures SIGNUP signals only for genuinely new eligible website subscribers, never existing, reactivated, imported, manual, suppressed, or closed generations', async () => {
    const a = await create('Live signup');
    const pre = await preflight(a.id, 1);
    await activate(a.id, { expectedRevision: 1, confirmationId: pre.confirmationId }).expect(200);

    // 1. Existing ACTIVE subscriber resubmitting gets no second signal.
    const fresh = at('fresh');
    await subscribe(fresh).expect(204);
    await subscribe(fresh).expect(204);
    expect(await prisma.automationSignal.count({ where: { publicationId: pub } })).toBe(1);

    // 2. Reactivation of UNSUBSCRIBED subscriber gets no signal.
    const returning = at('returning');
    await prisma.subscriber.create({
      data: { publicationId: pub, email: returning, status: 'UNSUBSCRIBED', source: 'WEBSITE', automationConsentEpoch: 1 },
    });
    await subscribe(returning).expect(204);
    expect(
      await prisma.subscriber.findUniqueOrThrow({ where: { publicationId_email: { publicationId: pub, email: returning } } }),
    ).toMatchObject({ status: 'ACTIVE', automationConsentEpoch: 1 });
    expect(await prisma.automationSignal.count({ where: { publicationId: pub } })).toBe(1);

    // 3. Suppressed address in do_not_send gets no signal.
    const suppressed = at('suppressed');
    await prisma.$executeRaw`
      INSERT INTO do_not_send (publication_id, email_hash, reason)
      VALUES (${pub}::uuid, ${emailHashSql(Prisma.sql`${pub}::uuid`, Prisma.sql`${suppressed}`)}, 'BOUNCED')
    `;
    await subscribe(suppressed).expect(204);
    expect(await prisma.subscriber.findUnique({ where: { publicationId_email: { publicationId: pub, email: suppressed } } })).toBeNull();
    expect(await prisma.automationSignal.count({ where: { publicationId: pub } })).toBe(1);

    // 4. Audience CSV import gets no SIGNUP signal.
    const imported = at('imported');
    const preview = (
      await pubCall('OWNER', 'post', '/subscriber-transfers/preview', {
        csv: `email\n${imported}`,
        format: 'generic',
        mode: 'audience',
        mapping: { email: 0 },
      }).expect(200)
    ).body;
    await pubCall('OWNER', 'post', `/subscriber-transfers/${preview.id}/commit`, {
      csv: `email\n${imported}`,
      format: 'generic',
      mode: 'audience',
      mapping: { email: 0 },
      confirmed: true,
    }).expect(200);
    expect(await prisma.automationSignal.count({ where: { publicationId: pub } })).toBe(1);

    // 5. Direct manual/admin subscriber creation gets no SIGNUP signal.
    await prisma.subscriber.create({ data: { publicationId: pub, email: at('manual'), source: 'MANUAL' } });
    expect(await prisma.automationSignal.count({ where: { publicationId: pub } })).toBe(1);

    // 6. Closed generation receives no signals.
    await prisma.automationActivationGeneration.updateMany({
      where: { automationId: a.id },
      data: { closedAt: new Date() },
    });
    await subscribe(at('after-close')).expect(204);
    expect(await prisma.automationSignal.count({ where: { publicationId: pub } })).toBe(1);
  });

  it('handles welcome conflicts with BOTH and REPLACE, preserves content and non-queued rows, and invalidates stale welcome edits', async () => {
    await enableLegacyWelcome(true);
    const beforeSettings = await prisma.emailSettings.findUniqueOrThrow({ where: { publicationId: pub } });
    const staleWelcomeRev = beforeSettings.welcomeEmailRevision;

    // Seed one row of each legacy welcome status.
    const mkWelcome = async (label: string, status: 'QUEUED' | 'SENDING' | 'SENT' | 'FAILED') => {
      const sub = await prisma.subscriber.create({ data: { publicationId: pub, email: at(label), source: 'WEBSITE' } });
      await prisma.welcomeEmail.create({
        data: { subscriberId: sub.id, publicationId: pub, status, nextAttemptAt: new Date('2999-01-01') },
      });
      return sub.id;
    };
    const [queuedId, sendingId, sentId, failedId] = await Promise.all([
      mkWelcome('q', 'QUEUED'),
      mkWelcome('ing', 'SENDING'),
      mkWelcome('snt', 'SENT'),
      mkWelcome('fld', 'FAILED'),
    ]);

    // Missing welcomePolicy is refused with 422.
    const a = await create('First signup flow');
    const preA = await preflight(a.id, 1);
    expect(preA.conflicts.welcomeEmail).toMatchObject({ choices: ['REPLACE', 'BOTH'], queuedToCancel: 1, sending: 1 });
    const missingPolicy = await activate(a.id, { expectedRevision: 1, confirmationId: preA.confirmationId }).expect(422);
    expect(missingPolicy.body.code).toBe('welcome_policy_required');

    // BOTH keeps legacy welcome enabled and leaves QUEUED rows untouched.
    const bothRes = (
      await activate(a.id, { expectedRevision: 1, confirmationId: preA.confirmationId, welcomePolicy: 'BOTH' }).expect(200)
    ).body;
    expect(bothRes).toMatchObject({ welcomePolicy: 'BOTH', canceledWelcomes: 0 });
    expect((await prisma.emailSettings.findUniqueOrThrow({ where: { publicationId: pub } })).welcomeEmailEnabled).toBe(true);
    expect((await prisma.welcomeEmail.findUniqueOrThrow({ where: { subscriberId: queuedId } })).status).toBe('QUEUED');

    // A signup under BOTH gets BOTH a legacy welcome row and an automation signal.
    const underBoth = at('under-both');
    await subscribe(underBoth).expect(204);
    const underBothSub = await prisma.subscriber.findUniqueOrThrow({
      where: { publicationId_email: { publicationId: pub, email: underBoth } },
      include: { welcomeEmail: true, automationSignals: true },
    });
    expect(underBothSub.welcomeEmail?.status).toBe('QUEUED');
    expect(underBothSub.automationSignals).toHaveLength(1);

    // REPLACE on a second signup automation disables legacy welcome, bumps revision, keeps content, and cancels ONLY QUEUED rows.
    const b = await create('Replacement flow');
    const preB = await preflight(b.id, 1);
    expect(preB.conflicts.welcomeEmail).toMatchObject({ queuedToCancel: 2, sending: 1 });
    const replaceRes = (
      await activate(b.id, { expectedRevision: 1, confirmationId: preB.confirmationId, welcomePolicy: 'REPLACE' }).expect(200)
    ).body;
    expect(replaceRes).toMatchObject({ welcomePolicy: 'REPLACE', canceledWelcomes: 2 });

    const afterSettings = await prisma.emailSettings.findUniqueOrThrow({ where: { publicationId: pub } });
    expect(afterSettings.welcomeEmailEnabled).toBe(false);
    expect(afterSettings.welcomeEmailRevision).toBeGreaterThan(staleWelcomeRev);
    expect(afterSettings.welcomeEmailSubject).toBe('Legacy welcome subject');
    expect(afterSettings.welcomeEmailDesign).not.toBeNull();

    // Stale welcome-email editor tab gets 409 version_conflict.
    const staleDesign = createWelcomeDesign('logoipsum', `${runId} Alpha`);
    await pubCall('OWNER', 'put', '/welcome-email/design', { revision: staleWelcomeRev, design: staleDesign }).expect(409);

    // Only QUEUED rows became CANCELED; SENDING, SENT, FAILED untouched.
    const statuses = await prisma.welcomeEmail.findMany({
      where: { subscriberId: { in: [queuedId, underBothSub.id, sendingId, sentId, failedId] } },
    });
    const byId = new Map(statuses.map((r) => [r.subscriberId, r.status]));
    expect(byId.get(queuedId)).toBe('CANCELED');
    expect(byId.get(underBothSub.id)).toBe('CANCELED');
    expect(byId.get(sendingId)).toBe('SENDING');
    expect(byId.get(sentId)).toBe('SENT');
    expect(byId.get(failedId)).toBe('FAILED');

    // A signup after REPLACE gets signals for active automations and NO legacy welcome.
    const afterReplace = at('after-replace');
    await subscribe(afterReplace).expect(204);
    const afterReplaceSub = await prisma.subscriber.findUniqueOrThrow({
      where: { publicationId_email: { publicationId: pub, email: afterReplace } },
      include: { welcomeEmail: true, automationSignals: true },
    });
    expect(afterReplaceSub.welcomeEmail).toBeNull();
    expect(afterReplaceSub.automationSignals).toHaveLength(2);
  });

  it('handles duplicate, concurrent, mismatched, stale, expired, and post-commit lost-response replays with exactly one version and generation', async () => {
    const a = await create('Idempotent flow');
    const pre = await preflight(a.id, 1);

    // Stale revision and expired confirmation are rejected.
    const staleRev = await activate(a.id, { expectedRevision: 99, confirmationId: pre.confirmationId }).expect(409);
    expect(staleRev.body.code).toBe('version_conflict');

    fakeNow = new Date(fakeNow.getTime() + 16 * MINUTE_MS);
    const expired = await activate(a.id, { expectedRevision: 1, confirmationId: pre.confirmationId }).expect(409);
    expect(expired.body.code).toBe('preflight_stale');

    // Fresh preflight at the new time.
    const freshPre = await preflight(a.id, 1);

    // Concurrent duplicate requests with the SAME Idempotency-Key both return the exact same result, creating 1 version and 1 generation.
    const sharedKey = randomUUID();
    const sameKeyResults = await Promise.all([
      activate(a.id, { expectedRevision: 1, confirmationId: freshPre.confirmationId }, { key: sharedKey }),
      activate(a.id, { expectedRevision: 1, confirmationId: freshPre.confirmationId }, { key: sharedKey }),
      activate(a.id, { expectedRevision: 1, confirmationId: freshPre.confirmationId }, { key: sharedKey }),
    ]);
    expect(sameKeyResults.map((r) => r.status)).toEqual([200, 200, 200]);
    for (const res of sameKeyResults) expect(res.body).toEqual(sameKeyResults[0].body);
    expect(await prisma.automationVersion.count({ where: { automationId: a.id } })).toBe(1);
    expect(await prisma.automationActivationGeneration.count({ where: { automationId: a.id } })).toBe(1);

    // Mismatched reuse of the same key gets 409 idempotency_mismatch.
    const mismatch = await activate(
      a.id,
      { expectedRevision: 1, confirmationId: freshPre.confirmationId, welcomePolicy: 'BOTH' },
      { key: sharedKey },
    ).expect(409);
    expect(mismatch.body.code).toBe('idempotency_mismatch');

    // Crash after commit -> lost response -> client replays AFTER confirmation expired AND AFTER draft was edited!
    await call('EDITOR', 'patch', `/${a.id}`, { expectedRevision: 2, name: 'Renamed later' }).expect(200);
    fakeNow = new Date(fakeNow.getTime() + 120 * MINUTE_MS);
    const replayed = await activate(a.id, { expectedRevision: 1, confirmationId: freshPre.confirmationId }, { key: sharedKey }).expect(200);
    expect(replayed.body).toEqual(sameKeyResults[0].body);
    expect(await prisma.automationVersion.count({ where: { automationId: a.id } })).toBe(1);
    expect(await prisma.automationActivationGeneration.count({ where: { automationId: a.id } })).toBe(1);

    // Concurrent activate requests with DIFFERENT keys on another automation: exactly one wins, others get 409.
    const b = await create('Racing keys');
    const preB = await preflight(b.id, 1);
    const diffKeyResults = await Promise.all(
      Array.from({ length: 4 }, () => activate(b.id, { expectedRevision: 1, confirmationId: preB.confirmationId })),
    );
    expect(diffKeyResults.map((r) => r.status).toSorted((x, y) => x - y)).toEqual([200, 409, 409, 409]);
    expect(await prisma.automationVersion.count({ where: { automationId: b.id } })).toBe(1);
    expect(await prisma.automationActivationGeneration.count({ where: { automationId: b.id } })).toBe(1);
  });

  it('rolls back welcome settings, queued welcomes, version, generation, and command on failure before commit', async () => {
    await enableLegacyWelcome(true);
    const sub = await prisma.subscriber.create({ data: { publicationId: pub, email: at('rollback'), source: 'WEBSITE' } });
    await prisma.welcomeEmail.create({
      data: { subscriberId: sub.id, publicationId: pub, status: 'QUEUED', nextAttemptAt: new Date('2999-01-01') },
    });
    const beforeSettings = await prisma.emailSettings.findUniqueOrThrow({ where: { publicationId: pub } });

    const a = await create('Rollback flow');
    const pre = await preflight(a.id, 1);
    const key = randomUUID();

    // Fail at the very end of the transaction, AFTER disableLegacyWelcomeEmail and DB writes.
    const viewSpy = vi.spyOn(AutomationDraftsService.prototype, 'view').mockRejectedValueOnce(new Error('boom before commit'));
    await activate(
      a.id,
      { expectedRevision: 1, confirmationId: pre.confirmationId, welcomePolicy: 'REPLACE' },
      { key },
    ).expect(500);
    viewSpy.mockRestore();

    // Everything is completely unchanged.
    const afterFailSettings = await prisma.emailSettings.findUniqueOrThrow({ where: { publicationId: pub } });
    expect(afterFailSettings.welcomeEmailEnabled).toBe(true);
    expect(afterFailSettings.welcomeEmailRevision).toBe(beforeSettings.welcomeEmailRevision);
    expect((await prisma.welcomeEmail.findUniqueOrThrow({ where: { subscriberId: sub.id } })).status).toBe('QUEUED');
    expect(await prisma.automation.findUniqueOrThrow({ where: { id: a.id } })).toMatchObject({
      state: 'DRAFT',
      revision: 1,
      liveVersionId: null,
    });
    expect(await prisma.automationVersion.count({ where: { automationId: a.id } })).toBe(0);
    expect(await prisma.automationActivationGeneration.count({ where: { automationId: a.id } })).toBe(0);
    expect(await prisma.automationCommand.count({ where: { publicationId: pub, key } })).toBe(0);

    // Retrying with the SAME key now succeeds cleanly.
    const retry = await activate(
      a.id,
      { expectedRevision: 1, confirmationId: pre.confirmationId, welcomePolicy: 'REPLACE' },
      { key },
    ).expect(200);
    expect(retry.body).toMatchObject({ state: 'ON', canceledWelcomes: 1 });
  });

  it('re-checks mutable readiness under lock and refuses activation when dependencies break after preflight', async () => {
    const seg = await prisma.segment.create({ data: { publicationId: pub, name: 'VIP', type: 'MANUAL', createdById: userIds.OWNER } });
    const a = await create('Segment welcome');
    await call('EDITOR', 'put', `/${a.id}/draft`, {
      expectedRevision: 1,
      graph: { ...a.graph, audience: { type: 'SEGMENT', segmentId: seg.id } },
    }).expect(200);
    const pre = await preflight(a.id, 2);
    expect(pre.ready).toBe(true);

    // Delete the segment after preflight -> activation re-runs AutomationReadinessService.check under lock and refuses with 422.
    await prisma.segment.delete({ where: { id: seg.id } });
    const res = await activate(a.id, { expectedRevision: 2, confirmationId: pre.confirmationId }).expect(422);
    expect(res.body.code).toBe('automation_not_ready');
    expect(await prisma.automation.findUniqueOrThrow({ where: { id: a.id } })).toMatchObject({ state: 'DRAFT', liveVersionId: null });
  });

  it('gives one coherent routing outcome for concurrent signup vs activation in both orders (real parallel PostgreSQL transactions)', async () => {
    // Order 1: Activation acquires registry(X) first, website signup waits behind it and routes to the new automation.
    await enableLegacyWelcome(true);
    const a1 = await create('Order 1');
    const pre1 = await preflight(a1.id, 1);

    const activationInLock = deferred();
    const releaseActivation = deferred();
    const realCheck = AutomationReadinessService.prototype.check;
    const checkSpy = vi.spyOn(AutomationReadinessService.prototype, 'check').mockImplementationOnce(async function (
      this: AutomationReadinessService,
      ...args
    ) {
      activationInLock.resolve();
      await releaseActivation.promise;
      return realCheck.apply(this, args);
    });

    const email1 = at('race-order1');
    const act1Promise = activate(a1.id, { expectedRevision: 1, confirmationId: pre1.confirmationId, welcomePolicy: 'REPLACE' }).then((r) => r);
    await activationInLock.promise;

    let sub1Settled = false;
    const sub1Promise = subscribe(email1).then((r) => {
      sub1Settled = true;
      return r;
    });
    await new Promise((r) => setTimeout(r, 80));
    expect(sub1Settled).toBe(false); // blocked on shared registry lock

    releaseActivation.resolve();
    const [act1Res, sub1Res] = await Promise.all([act1Promise, sub1Promise]);
    checkSpy.mockRestore();
    expect(act1Res.status).toBe(200);
    expect(sub1Res.status).toBe(204);

    const sub1 = await prisma.subscriber.findUniqueOrThrow({
      where: { publicationId_email: { publicationId: pub, email: email1 } },
      include: { welcomeEmail: true, automationSignals: true },
    });
    expect(sub1.welcomeEmail).toBeNull();
    expect(sub1.automationSignals).toHaveLength(1);
    expect(sub1.automationSignals[0].automationId).toBe(a1.id);

    // Order 2: Signup holds registry(S) first, queues legacy welcome, activation waits and sees stale queued digest (409 preflight_stale).
    await prisma.automation.deleteMany({ where: { publicationId: pub } });
    await enableLegacyWelcome(true);
    const a2 = await create('Order 2');
    const pre2 = await preflight(a2.id, 1);

    const sharedHeld = deferred();
    const releaseShared = deferred();
    const email2 = at('race-order2');
    const signupTx = prisma.$transaction(async (tx) => {
      await lockAutomationRegistryShared(tx, pub);
      sharedHeld.resolve();
      await releaseShared.promise;
      const created = await tx.subscriber.create({ data: { publicationId: pub, email: email2, source: 'WEBSITE' } });
      await tx.welcomeEmail.create({ data: { subscriberId: created.id, publicationId: pub } });
      return created;
    });

    await sharedHeld.promise;
    let act2Settled = false;
    const act2Promise = activate(a2.id, { expectedRevision: 1, confirmationId: pre2.confirmationId, welcomePolicy: 'REPLACE' }).then((r) => {
      act2Settled = true;
      return r;
    });
    await new Promise((r) => setTimeout(r, 80));
    expect(act2Settled).toBe(false); // blocked waiting for exclusive registry lock

    releaseShared.resolve();
    const [, act2Res] = await Promise.all([signupTx, act2Promise]);
    expect(act2Res.status).toBe(409);
    expect(act2Res.body.code).toBe('preflight_stale');
    expect(act2Res.body.details).toMatchObject({ welcomeEnabled: true, queuedWelcomes: 1 });

    const sub2 = await prisma.subscriber.findUniqueOrThrow({
      where: { publicationId_email: { publicationId: pub, email: email2 } },
      include: { welcomeEmail: true, automationSignals: true },
    });
    expect(sub2.welcomeEmail?.status).toBe('QUEUED');
    expect(sub2.automationSignals).toHaveLength(0);
    expect((await prisma.emailSettings.findUniqueOrThrow({ where: { publicationId: pub } })).welcomeEmailEnabled).toBe(true);

    // Unmocked real parallel race: every iteration ends in exactly one coherent routing outcome.
    for (let i = 0; i < 4; i += 1) {
      await prisma.automation.deleteMany({ where: { publicationId: pub } });
      await enableLegacyWelcome(true);
      const a = await create(`Free race ${i}`);
      const pre = await preflight(a.id, 1);
      const email = at(`free-race-${i}`);
      const [subRes, actRes] = await Promise.all([
        subscribe(email).then((r) => r),
        activate(a.id, { expectedRevision: 1, confirmationId: pre.confirmationId, welcomePolicy: 'REPLACE' }).then((r) => r),
      ]);
      expect(subRes.status).toBe(204);
      const row = await prisma.subscriber.findUniqueOrThrow({
        where: { publicationId_email: { publicationId: pub, email } },
        include: { welcomeEmail: true, automationSignals: true },
      });
      if (actRes.status === 200) {
        expect(row.welcomeEmail).toBeNull();
        expect(row.automationSignals).toHaveLength(1);
      } else {
        expect(actRes.status).toBe(409);
        expect(actRes.body.code).toBe('preflight_stale');
        expect(row.welcomeEmail?.status).toBe('QUEUED');
        expect(row.automationSignals).toHaveLength(0);
      }
    }
  });

  it('races the legacy welcome worker final QUEUED -> SENDING claim against REPLACE activation without holding locks during mail I/O', async () => {
    // Case A: Worker finishes rendering, pauses right before final claim; REPLACE commits first -> worker cancels without sending.
    await enableLegacyWelcome(true);
    const emailA = at('worker-loses');
    await subscribe(emailA).expect(204);
    const subA = await prisma.subscriber.findUniqueOrThrow({ where: { publicationId_email: { publicationId: pub, email: emailA } } });
    await prisma.welcomeEmail.update({ where: { subscriberId: subA.id }, data: { nextAttemptAt: new Date(Date.now() - 10_000) } });

    const a = await create('Replace beats worker');
    const preA = await preflight(a.id, 1);
    expect(preA.conflicts.welcomeEmail).toMatchObject({ queuedToCancel: 1, sending: 0 });

    const atPacer = deferred();
    const releasePacer = deferred();
    const pacerSpy = vi.spyOn(SendPacer.prototype, 'turn').mockImplementationOnce(async () => {
      atPacer.resolve();
      await releasePacer.promise;
    });

    const workerA = welcomes.work();
    await atPacer.promise;
    const actA = await activate(a.id, { expectedRevision: 1, confirmationId: preA.confirmationId, welcomePolicy: 'REPLACE' }).expect(200);
    expect(actA.body.canceledWelcomes).toBe(1);
    releasePacer.resolve();
    await workerA;
    pacerSpy.mockRestore();

    expect(mailbox.filter({ to: emailA })).toHaveLength(0);
    expect((await prisma.welcomeEmail.findUniqueOrThrow({ where: { subscriberId: subA.id } })).status).toBe('CANCELED');

    // Case B: Worker claims QUEUED -> SENDING first, pauses inside mailer.send (mail I/O).
    // Activation is NOT blocked by mail I/O and gets 409 preflight_stale because the row is now SENDING.
    await prisma.automation.deleteMany({ where: { publicationId: pub } });
    await enableLegacyWelcome(true);
    const emailB = at('worker-wins');
    await subscribe(emailB).expect(204);
    const subB = await prisma.subscriber.findUniqueOrThrow({ where: { publicationId_email: { publicationId: pub, email: emailB } } });
    await prisma.welcomeEmail.update({ where: { subscriberId: subB.id }, data: { nextAttemptAt: new Date(Date.now() - 10_000) } });

    const b = await create('Worker beats replace');
    const preB = await preflight(b.id, 1);
    expect(preB.conflicts.welcomeEmail).toMatchObject({ queuedToCancel: 1, sending: 0 });

    const inMailIo = deferred();
    const releaseMailIo = deferred();
    const realSend = SubscriberMailer.prototype.send;
    const sendSpy = vi.spyOn(SubscriberMailer.prototype, 'send').mockImplementationOnce(async function (
      this: SubscriberMailer,
      ...args
    ) {
      inMailIo.resolve();
      await releaseMailIo.promise;
      return realSend.apply(this, args);
    });

    const workerB = welcomes.work();
    await inMailIo.promise;

    // Must complete immediately (proves registry lock is NOT held during mail I/O) and return preflight_stale.
    const actB = await activate(b.id, { expectedRevision: 1, confirmationId: preB.confirmationId, welcomePolicy: 'REPLACE' }).expect(409);
    expect(actB.body.code).toBe('preflight_stale');
    expect(actB.body.details).toMatchObject({ welcomeEnabled: true, queuedWelcomes: 0 });

    releaseMailIo.resolve();
    await workerB;
    sendSpy.mockRestore();

    expect(mailbox.filter({ to: emailB })).toHaveLength(1);
    expect((await prisma.welcomeEmail.findUniqueOrThrow({ where: { subscriberId: subB.id } })).status).toBe('SENT');
  });

  it('increments Subscriber.automationConsentEpoch across every non-ACTIVE transition path and never decrements on reactivation', async () => {
    const epochOf = async (id: string) =>
      (await prisma.subscriber.findUniqueOrThrow({ where: { id }, select: { status: true, automationConsentEpoch: true } }));

    // 1. Unsubscribe link + reactivation + second unsubscribe + raw SQL decrement attempt.
    const e1 = at('epoch-unsub');
    await subscribe(e1).expect(204);
    const s1 = await prisma.subscriber.findUniqueOrThrow({ where: { publicationId_email: { publicationId: pub, email: e1 } } });
    expect(s1.automationConsentEpoch).toBe(0);

    // Non-status update leaves epoch at 0.
    await prisma.subscriber.update({ where: { id: s1.id }, data: { name: 'Ada' } });
    expect(await epochOf(s1.id)).toEqual({ status: 'ACTIVE', automationConsentEpoch: 0 });

    const { body: link } = await pubCall('OWNER', 'post', `/subscribers/${s1.id}/unsubscribe-link`).expect(200);
    await api()
      .post('/v1/public/unsubscribe')
      .send({ token: new URL(link.url).searchParams.get('token') })
      .expect(204);
    expect(await epochOf(s1.id)).toEqual({ status: 'UNSUBSCRIBED', automationConsentEpoch: 1 });

    // Reactivation via website signup never decrements or restores epoch.
    await subscribe(e1).expect(204);
    expect(await epochOf(s1.id)).toEqual({ status: 'ACTIVE', automationConsentEpoch: 1 });

    // Raw SQL attempt to decrement epoch is prevented by trigger.
    await prisma.$executeRaw`UPDATE subscribers SET automation_consent_epoch = 0 WHERE id = ${s1.id}::uuid`;
    expect(await epochOf(s1.id)).toEqual({ status: 'ACTIVE', automationConsentEpoch: 1 });

    // 2. Reader account route (/v1/public/sites/:slug/session/unsubscribe).
    const rawSession = `session-${randomUUID()}`;
    await prisma.readerSession.create({
      data: {
        subscriberId: s1.id,
        tokenHash: tokens.hash(rawSession),
        expiresAt: new Date(Date.now() + 60 * MINUTE_MS),
      },
    });
    await api()
      .post(`/v1/public/sites/${slug}/session/unsubscribe`)
      .set('x-reader-session', rawSession)
      .expect(204);
    expect(await epochOf(s1.id)).toEqual({ status: 'UNSUBSCRIBED', automationConsentEpoch: 2 });

    // 3. SES permanent bounce and complaint (EmailEventsService -> raw SQL suppress).
    await enableLegacyWelcome(true);
    const [eBounce, eComplaint] = [at('epoch-bounce'), at('epoch-complaint')];
    await subscribe(eBounce).expect(204);
    await subscribe(eComplaint).expect(204);
    const [sBounce, sComplaint] = await Promise.all([
      prisma.subscriber.findUniqueOrThrow({ where: { publicationId_email: { publicationId: pub, email: eBounce } } }),
      prisma.subscriber.findUniqueOrThrow({ where: { publicationId_email: { publicationId: pub, email: eComplaint } } }),
    ]);
    await prisma.welcomeEmail.updateMany({
      where: { subscriberId: { in: [sBounce.id, sComplaint.id] } },
      data: { nextAttemptAt: new Date(Date.now() - 10_000) },
    });
    await drainWelcomes();
    const [wBounce, wComplaint] = await Promise.all([
      prisma.welcomeEmail.findUniqueOrThrow({ where: { subscriberId: sBounce.id } }),
      prisma.welcomeEmail.findUniqueOrThrow({ where: { subscriberId: sComplaint.id } }),
    ]);
    await events.record({ mail: { messageId: wBounce.messageId! }, eventType: 'Bounce', bounce: { bounceType: 'Permanent' } });
    await events.record({ mail: { messageId: wComplaint.messageId! }, eventType: 'Complaint' });
    expect(await epochOf(sBounce.id)).toEqual({ status: 'BOUNCED', automationConsentEpoch: 1 });
    expect(await epochOf(sComplaint.id)).toEqual({ status: 'COMPLAINED', automationConsentEpoch: 1 });

    // 4. Suppression import (SubscriberTransfersService).
    const eSupp = at('epoch-supp');
    const sSupp = await prisma.subscriber.create({ data: { publicationId: pub, email: eSupp, source: 'WEBSITE' } });
    const suppCsv = `email,status\n${eSupp},suppressed`;
    const suppPre = (
      await pubCall('OWNER', 'post', '/subscriber-transfers/preview', {
        csv: suppCsv,
        format: 'generic',
        mode: 'suppression',
        mapping: { email: 0, status: 1 },
      }).expect(200)
    ).body;
    await pubCall('OWNER', 'post', `/subscriber-transfers/${suppPre.id}/commit`, {
      csv: suppCsv,
      format: 'generic',
      mode: 'suppression',
      mapping: { email: 0, status: 1 },
      confirmed: true,
    }).expect(200);
    expect(await epochOf(sSupp.id)).toEqual({ status: 'SUPPRESSED', automationConsentEpoch: 1 });

    // 5. Segment bulk unsubscribe (raw SQL in segment-bulk-actions.ts) + bulk delete cleans up automation_signals.
    const seg = await prisma.segment.create({ data: { publicationId: pub, name: 'Bulk', type: 'MANUAL', createdById: userIds.OWNER } });
    await enableLegacyWelcome(false);
    const liveFlow = await create('Signal cleanup');
    const preLive = await preflight(liveFlow.id, 1);
    await activate(liveFlow.id, { expectedRevision: 1, confirmationId: preLive.confirmationId }).expect(200);

    const eBulk = at('epoch-bulk');
    await subscribe(eBulk).expect(204);
    const sBulk = await prisma.subscriber.findUniqueOrThrow({ where: { publicationId_email: { publicationId: pub, email: eBulk } } });
    expect(await prisma.automationSignal.count({ where: { subscriberId: sBulk.id } })).toBe(1);
    await prisma.segmentMember.create({ data: { publicationId: pub, segmentId: seg.id, subscriberId: sBulk.id } });

    await pubCall('OWNER', 'post', `/segments/${seg.id}/bulk`, { action: 'unsubscribe', confirmed: true }).expect(200);
    expect(await epochOf(sBulk.id)).toEqual({ status: 'UNSUBSCRIBED', automationConsentEpoch: 1 });

    // Bulk delete safely clears automation_signals and removes the subscriber.
    await pubCall('OWNER', 'post', `/segments/${seg.id}/bulk`, { action: 'delete', confirmed: true }).expect(200);
    expect(await prisma.subscriber.findUnique({ where: { id: sBulk.id } })).toBeNull();
    expect(await prisma.automationSignal.count({ where: { subscriberId: sBulk.id } })).toBe(0);

    // 6. Raw SQL insert (old running version omitting automation_consent_epoch) + raw SQL status update.
    const rawId = randomUUID();
    await prisma.$executeRaw`
      INSERT INTO subscribers (id, publication_id, email, updated_at)
      VALUES (${rawId}::uuid, ${pub}::uuid, ${at('raw-old-app')}, now())
    `;
    expect(await epochOf(rawId)).toEqual({ status: 'ACTIVE', automationConsentEpoch: 0 });
    await prisma.$executeRaw`UPDATE subscribers SET status = 'SUPPRESSED'::"SubscriberStatus" WHERE id = ${rawId}::uuid`;
    expect(await epochOf(rawId)).toEqual({ status: 'SUPPRESSED', automationConsentEpoch: 1 });
  });

  it('never deadlocks across repeated parallel signups, welcome settings saves, welcome worker runs, and activations', async () => {
    await enableLegacyWelcome(true);
    const deadlocks: unknown[] = [];

    for (let round = 0; round < 5; round += 1) {
      await enableLegacyWelcome(true);
      const flow = await create(`Stress ${round}`);
      const pre = await preflight(flow.id, 1);

      const tasks: Promise<unknown>[] = [
        // Parallel website signups
        subscribe(at(`stress-a-${round}`)),
        subscribe(at(`stress-b-${round}`)),
        // Legacy welcome write path 1 (PUT /welcome-email)
        pubCall('OWNER', 'put', '/welcome-email', {
          enabled: round % 2 === 0,
          subject: `Round ${round}`,
          body: 'Welcome!',
        }),
        // Legacy welcome write path 2 (PATCH /welcome-email)
        pubCall('OWNER', 'patch', '/welcome-email', { enabled: true }),
        // Welcome worker pass
        drainWelcomes(),
        // Activation under REPLACE or BOTH
        activate(flow.id, {
          expectedRevision: 1,
          confirmationId: pre.confirmationId,
          welcomePolicy: round % 2 === 0 ? 'REPLACE' : 'BOTH',
        }),
      ];

      const settled = await Promise.allSettled(tasks);
      for (const item of settled) {
        if (item.status === 'rejected') {
          deadlocks.push(item.reason);
        } else if (item.value && typeof item.value === 'object' && 'status' in item.value) {
          const status = (item.value as { status: number }).status;
          expect([200, 204, 409, 422]).toContain(status);
        }
      }
    }

    expect(deadlocks).toEqual([]);
  });
});
