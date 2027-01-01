import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InMemoryMailTransport, MailProviderError, MailTransport } from '@nestjs/mail';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { AutomationActivationService } from '../src/automations/automation-activation.service.js';
import { AutomationAdmissionService } from '../src/automations/automation-admission.service.js';
import type { PublishAutomationChangesInput } from '../src/automations/automation-drafts.schemas.js';
import { AutomationExecutionService } from '../src/automations/automation-execution.service.js';
import { lockAutomationRegistryShared } from '../src/automations/automation-registry-lock.js';
import { AutomationSendingService } from '../src/automations/automation-sending.service.js';
import { recordSignals } from '../src/automations/automation-signals.js';
import { AUTOMATIONS_CLOCK, ENABLED_TRIGGERS } from '../src/automations/automations.service.js';
import type { WorkflowGraph } from '../src/automations/workflow.schemas.js';
import type { Env } from '../src/config/env.js';
import { editorModule } from '../src/documents/editor-source.js';
import { NewsletterRenderer, RenderError, type WelcomeRenderInput } from '../src/email/newsletter-renderer.js';
import { PublicationMailService } from '../src/email/publication-mail.service.js';
import { WelcomeEmailsService } from '../src/email/welcome-emails.service.js';
import type { Prisma } from '../src/generated/prisma/client.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';
import type { NewsletterDesign } from '../src/templates/template-design.js';

const label = `change-${randomUUID().slice(0, 8)}`;
const DAY = 86_400_000;
const ORIGINAL = 'Original welcome';
const origin = process.env.WEB_ORIGIN ?? 'http://localhost:3000';
const { renderWelcomeEmail } = await editorModule<{
  renderWelcomeEmail: (saved: WelcomeRenderInput['welcome'], pub: WelcomeRenderInput['publication'], url: string) =>
    { html: string; subject: string; preheader: string };
}>('content/welcome-email.ts');

function barrier() {
  const arrived = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  return {
    arrived: arrived.promise,
    release: () => release.resolve(),
    pause: async () => { arrived.resolve(); await release.promise; },
  };
}

type Flow = { id: string; revision: number; graph: WorkflowGraph };
type Live = Flow & { liveVersion: { id: string; number: number; sourceRevision: number }; undo: { token: string } };
type TestUser = 'owner' | 'editor' | 'writer';

describe('Publishing changes to an automation (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let realTransaction: PrismaService['$transaction'];
  let mail: PublicationMailService;
  let mailbox: InMemoryMailTransport;
  let admission: AutomationAdmissionService;
  let engine: AutomationExecutionService;
  let sender: AutomationSendingService;
  let pub: string;
  let otherPub: string;
  let slug: string;
  let people = 0;
  let now = new Date();
  let duringRender: ((subject: string) => Promise<void>) | undefined;
  const actors = {} as Record<TestUser, { id: string; cookie: string }>;
  const addr = (name: string) => `${name}-${++people}@${label}.test`;
  const api = () => request(app.getHttpServer());

  const call = (method: 'get' | 'put' | 'post' | 'patch', path: string, body?: object, opts: {
    actor?: TestUser; publicationId?: string; key?: string | null;
  } = {}) => {
    const req = api()[method](`/v1/publications/${opts.publicationId ?? pub}${path}`)
      .set('Cookie', actors[opts.actor ?? 'owner'].cookie).set('Origin', origin);
    if (opts.key !== null) req.set('Idempotency-Key', opts.key ?? randomUUID());
    return req.send(body);
  };
  const get = (flow: Flow) => call('get', `/automations/${flow.id}`).expect(200);
  const create = async (transform?: (graph: WorkflowGraph) => WorkflowGraph): Promise<Flow> => {
    const { body } = await call('post', '/automations', { name: 'Example automation', starterKey: 'welcome-new-readers' }).expect(201);
    const flow = transform ? await draft(body, transform(body.graph as WorkflowGraph)) : body;
    return edit(flow, 'email_1', { subject: ORIGINAL });
  };
  const draft = async (flow: Flow, graph: WorkflowGraph): Promise<Flow> =>
    (await call('put', `/automations/${flow.id}/draft`, { expectedRevision: flow.revision, graph }).expect(200)).body;
  const edit = async (flow: Flow, stepId: string, update: { subject: string } | { design: NewsletterDesign }): Promise<Flow> => {
    await call('put', `/automations/${flow.id}/emails/${stepId}`, { expectedRevision: flow.revision, ...update }).expect(200);
    return (await get(flow)).body;
  };
  const preflight = (flow: Flow, intent = 'PUBLISH_CHANGES') =>
    call('post', `/automations/${flow.id}/preflight`, { expectedRevision: flow.revision, intent }).expect(200);
  const activate = async (flow: Flow, welcomePolicy?: PublishAutomationChangesInput['welcomePolicy']): Promise<Live> => {
    const { body } = await preflight(flow, 'ACTIVATE');
    expect(body.ready, JSON.stringify(body.issues)).toBe(true);
    return (await call('post', `/automations/${flow.id}/activate`, {
      expectedRevision: flow.revision, confirmationId: body.confirmationId, audience: 'FUTURE', welcomePolicy,
    }).expect(200)).body;
  };
  const linear = (graph: WorkflowGraph): WorkflowGraph => {
    const first = graph.steps.find((step) => step.type === 'EMAIL')!;
    return { ...graph, first: first.id, steps: [{ ...first, next: null }] };
  };
  const change = async (flow: Flow, scope: PublishAutomationChangesInput['scope']) => {
    const { body } = await preflight(flow);
    expect(body.ready, JSON.stringify(body.issues)).toBe(true);
    return { expectedRevision: flow.revision, confirmationId: body.confirmationId as string, scope };
  };
  const publish = (flow: Flow, input: PublishAutomationChangesInput, opts?: Parameters<typeof call>[3]) =>
    call('post', `/automations/${flow.id}/changes`, input, opts);
  const apply = async (flow: Flow, scope: PublishAutomationChangesInput['scope']): Promise<Live> =>
    (await publish(flow, await change(flow, scope)).expect(200)).body;
  const undo = (flow: Live, revision = flow.revision, opts?: Parameters<typeof call>[3]) =>
    call('post', `/automations/${flow.id}/undo`, { token: flow.undo.token, expectedRevision: revision }, opts);

  const subscribe = async () => {
    const email = addr('reader');
    await api().post(`/v1/public/sites/${slug}/subscribe`).send({ email }).expect(204);
    return prisma.subscriber.findUniqueOrThrow({ where: { publicationId_email: { publicationId: pub, email } } });
  };
  const enroll = (flow: Flow, subscriberId: string) =>
    prisma.automationEnrollment.findFirstOrThrow({ where: { publicationId: pub, automationId: flow.id, subscriberId } });
  const delivery = async (flow: Flow, subscriberId: string) => {
    const run = await enroll(flow, subscriberId);
    return prisma.automationDelivery.findFirstOrThrow({ where: { enrollmentId: run.id, stepId: 'email_1' } });
  };
  const queue = async () => { while (await admission.runPass(now)); while (await engine.runPass(now)); };
  const drain = async () => {
    while (true) {
      await queue();
      if (!(await sender.work(now))) break;
    }
  };
  const subjects = ({ email }: { email: string }) => mailbox.filter({ to: email }).map((message) => message.subject);
  const pauseNextCommit = () => {
    const gate = barrier();
    vi.spyOn(prisma, '$transaction').mockImplementationOnce(((work: (tx: Prisma.TransactionClient) => Promise<unknown>, options?: never) =>
      realTransaction(async (tx) => {
        const result = await work(tx);
        await gate.pause();
        return result;
      }, options)) as typeof prisma.$transaction);
    return gate;
  };
  async function waitForRegistryWaiter(mode: 'ExclusiveLock' | 'ShareLock') {
    const end = Date.now() + 2200;
    do {
      const [{ waiting }] = await prisma.$queryRaw<{ waiting: boolean }[]>`
        WITH key AS (SELECT hashtextextended(${`automation-registry:${pub}`}, 0) AS h)
        SELECT EXISTS (SELECT 1 FROM pg_locks l CROSS JOIN key
          WHERE l.locktype = 'advisory' AND l.mode = ${mode} AND NOT l.granted
            AND l.classid = ((key.h >> 32) & x'ffffffff'::bigint)::oid
            AND l.objid = (key.h & x'ffffffff'::bigint)::oid) AS waiting`;
      if (waiting) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    } while (Date.now() < end);
    throw new Error(`No waiting registry ${mode}`);
  }

  beforeAll(async () => {
    mailbox = new InMemoryMailTransport();
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard).useValue({ canActivate: () => true })
      .overrideProvider(AUTOMATIONS_CLOCK).useValue(() => now)
      .overrideProvider(ENABLED_TRIGGERS).useValue(new Set(['SIGNUP', 'SEGMENT_JOINED', 'FORM_SUBMITTED']))
      .overrideProvider(MailTransport).useValue(mailbox)
      .overrideProvider(NewsletterRenderer).useValue({
        renderWelcome: async (input: WelcomeRenderInput) => {
          await duringRender?.(input.welcome.subject);
          return renderWelcomeEmail(input.welcome, input.publication, input.baseUrl);
        },
      })
      .compile();
    app = setupApp(module.createNestApplication({ bodyParser: false }));
    await app.init();
    prisma = app.get(PrismaService);
    realTransaction = prisma.$transaction.bind(prisma);
    const config = app.get<ConfigService<Env, true>>(ConfigService);
    const getConfig = config.get.bind(config);
    vi.spyOn(config, 'get').mockImplementation(((key: keyof Env, options?: never) =>
      key === 'AUTOMATIONS_ADMISSION_ENABLED' || key === 'AUTOMATIONS_DISPATCH_ENABLED'
        ? true : getConfig(key, options)) as typeof config.get);
    mail = app.get(PublicationMailService);
    admission = app.get(AutomationAdmissionService);
    engine = app.get(AutomationExecutionService);
    sender = app.get(AutomationSendingService);
    for (const name of ['owner', 'editor', 'writer'] as const) {
      const res = await api().post('/v1/auth/signup')
        .send({ email: addr(name), password: 'a-long-test-password', name }).expect(201);
      const cookie = (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('mb_access='))!.split(';')[0];
      actors[name] = { id: res.body.id, cookie };
    }
    const makePub = async (suffix: string) => (await api().post('/v1/publications')
      .set('Cookie', actors.owner.cookie).set('Origin', origin)
      .send({ name: `Example ${suffix}`, slug: `${label}-${suffix}` }).expect(201)).body;
    ({ id: pub, slug } = await makePub('main'));
    ({ id: otherPub } = await makePub('other'));
    await prisma.publicationMember.createMany({
      data: [
        { publicationId: pub, userId: actors.editor.id, role: 'EDITOR' },
        { publicationId: pub, userId: actors.writer.id, role: 'WRITER' },
      ],
    });
    const site = (await call('post', '/website', {}).expect(201)).body;
    await call('post', '/website/publish', { revision: site.revision }).expect(200);
  });

  beforeEach(async () => {
    now = new Date(Date.now() + DAY);
    duringRender = undefined;
    mailbox.clear();
    vi.spyOn(mail, 'turn').mockResolvedValue(undefined);
    await prisma.automation.deleteMany({ where: { publicationId: { in: [pub, otherPub] } } });
    await prisma.subscriber.deleteMany({ where: { publicationId: pub } });
    await prisma.segment.deleteMany({ where: { publicationId: pub } });
    await prisma.emailSettings.upsert({
      where: { publicationId: pub },
      create: { publicationId: pub, fromName: 'Example', mailingAddress: '1 Example Road' },
      update: { mailingAddress: '1 Example Road', welcomeEmailEnabled: false },
    });
  });

  afterEach(() => {
    vi.spyOn(prisma, '$transaction').mockRestore();
    vi.spyOn(mail, 'turn').mockRestore();
    vi.spyOn(mailbox, 'send').mockRestore();
  });

  afterAll(async () => {
    if (!app) return;
    await prisma.publication.deleteMany({ where: { id: { in: [pub, otherPub].filter(Boolean) } } });
    await prisma.user.deleteMany({ where: { id: { in: Object.values(actors).map(({ id }) => id) } } });
    await app.close();
  });

  it('shows live commands and scopes, and runs the usual email checks before issuing a confirmation', async () => {
    const live = await activate(await create(linear));
    expect((await get(live)).body).toMatchObject({ hasUnpublishedChanges: false, allowedChangeScopes: [] });
    expect((await get(live)).body.allowedCommands).not.toContain('PUBLISH_CHANGES');
    expect((await preflight(live)).body).toMatchObject({ ready: false, confirmationId: null });
    const invalid = await edit(live, 'email_1', { subject: '' });
    expect((await preflight(invalid)).body).toMatchObject({
      ready: false, confirmationId: null, issues: [{ code: 'subject_required', stepId: 'email_1' }],
    });
    const saved = await edit(invalid, 'email_1', { subject: 'A corrected subject' });
    expect((await get(saved)).body).toMatchObject({
      hasUnpublishedChanges: true, allowedChangeScopes: ['NEW_ONLY', 'UNSENT_AND_NEW'],
      allowedCommands: expect.arrayContaining(['PREFLIGHT', 'PUBLISH_CHANGES']),
    });
    const { body } = await preflight(saved);
    expect(body).toMatchObject({
      ready: true, warnings: [], emailCount: 1,
      changeScopes: {
        NEW_ONLY: { available: true, impactedCount: 0 },
        UNSENT_AND_NEW: { available: true, impactedCount: 0 },
      },
    });
    expect(await prisma.automationConfirmation.findUniqueOrThrow({ where: { id: body.confirmationId } })).toMatchObject({
      actorId: actors.owner.id, publicationId: pub, revision: saved.revision, liveVersionId: live.liveVersion.id,
      changeScopes: body.changeScopes,
    });
    expect(mailbox.mails).toHaveLength(0);
  });

  it('removes a step for new readers only and keeps historical totals grouped by the removed step ID', async () => {
    const live = await activate(await create());
    const old = await subscribe();
    await drain();
    const w = (await enroll(live, old.id)).nextRunAt!;
    const saved = await draft(live, {
      ...live.graph,
      steps: live.graph.steps.filter((step) => step.id !== 'email_2').map((step) =>
        step.type === 'WAIT' && step.next === 'email_2' ? { ...step, next: 'wait_2' } : step),
    });
    const preview = (await preflight(saved)).body;
    expect(preview.changeScopes.UNSENT_AND_NEW).toMatchObject({ available: false, reason: 'structure_changed' });
    expect((await get(saved)).body.allowedChangeScopes).toEqual(['NEW_ONLY']);
    const input = { expectedRevision: saved.revision, confirmationId: preview.confirmationId };
    expect((await publish(saved, { ...input, scope: 'UNSENT_AND_NEW' }).expect(409)).body.code).toBe('scope_not_allowed');
    const { body: published } = await publish(saved, { ...input, scope: 'NEW_ONLY' }).expect(200);
    expect(published).toMatchObject({ impactedCount: 0, revision: saved.revision + 1, hasUnpublishedChanges: false });
    const future = await subscribe();
    await drain();
    expect((await enroll(live, old.id)).nextRunAt).toEqual(w);
    expect((await enroll(live, future.id)).versionId).toBe(published.liveVersion.id);
    await undo(published).expect(200);
    const restored = await subscribe();
    await drain();
    for (let day = 0; day < 6; ++day) { now = new Date(now.getTime() + DAY); await drain(); }
    expect(subjects(old)).toHaveLength(3);
    expect(subjects(future)).toHaveLength(2);
    expect(subjects(restored)).toHaveLength(3);
    expect(await prisma.automationDelivery.groupBy({
      by: ['stepId'], where: { publicationId: pub, automationId: live.id, state: 'ACCEPTED' }, _count: true,
    })).toEqual(expect.arrayContaining([{ stepId: 'email_2', _count: 2 }, { stepId: 'email_1', _count: 3 }, { stepId: 'email_3', _count: 3 }]));
  });

  it.each(['admission', 'publish'] as const)('keeps an earlier signup pinned when %s wins the admission race', async (first) => {
    const live = await activate(await create(linear));
    const old = await subscribe();
    const saved = await edit(live, 'email_1', { subject: 'New readers only' });
    const input = await change(saved, 'NEW_ONLY');
    const pause = pauseNextCommit();
    const startPublish = () => publish(saved, input).expect(200).then(({ body }) => body as Live);
    const winning = first === 'admission' ? admission.runPass(now) : startPublish();
    await pause.arrived;
    const losing = first === 'admission' ? startPublish() : admission.runPass(now);
    try {
      await waitForRegistryWaiter(first === 'admission' ? 'ExclusiveLock' : 'ShareLock');
    } finally {
      pause.release();
      await Promise.all([winning, losing]);
    }
    const future = await subscribe();
    await drain();
    expect((await enroll(live, old.id)).versionId).toBe(live.liveVersion.id);
    expect((await enroll(live, future.id)).versionId).not.toBe(live.liveVersion.id);
    expect(subjects(old)).toEqual([ORIGINAL]);
    expect(subjects(future)).toEqual(['New readers only']);
    expect(await prisma.automationEnrollment.count({ where: { automationId: live.id } })).toBe(2);
  });

  it('keeps queued work ahead of a later event across a cutover and applies the new re-entry rule', async () => {
    const segment = await prisma.segment.create({ data: { publicationId: pub, name: 'Example group', type: 'MANUAL' } });
    const live = await activate(await create((graph) => ({
      ...linear(graph), trigger: { type: 'SEGMENT_JOINED', segmentId: segment.id },
    })));
    const reader = await subscribe();
    const emit = (eventKey: string) => realTransaction(async (tx) => {
      await lockAutomationRegistryShared(tx, pub);
      await recordSignals(tx, {
        publicationId: pub, triggerType: 'SEGMENT_JOINED', triggerResourceId: segment.id,
        events: [{ eventKey, occurredAt: now, subscriberId: reader.id, consentEpoch: 0 }],
      });
    });
    await emit('first');
    const saved = await edit(live, 'email_1', { subject: 'New event' });
    const published = await apply(saved, 'NEW_ONLY');
    await emit('second');
    await drain();
    expect(await enroll(live, reader.id)).toMatchObject({ versionId: live.liveVersion.id, eventKey: 'first' });
    expect(await prisma.automationSignal.findMany({
      where: { automationId: live.id }, orderBy: { eventKey: 'asc' }, select: { status: true, skipReason: true },
    })).toEqual([{ status: 'ADMITTED', skipReason: null }, { status: 'SKIPPED', skipReason: 'already_enrolled' }]);
    expect(subjects(reader)).toEqual([ORIGINAL]);

    const repeating = await draft(published, { ...published.graph, reEntry: 'EVERY_TIME' });
    const next = await apply(repeating, 'NEW_ONLY');
    now = new Date(now.getTime() + 1);
    await emit('third');
    await drain();
    expect(await prisma.automationEnrollment.findFirstOrThrow({
      where: { automationId: live.id, subscriberId: reader.id, eventKey: 'third' },
    })).toMatchObject({ versionId: next.liveVersion.id });
    expect(subjects(reader)).toEqual([ORIGINAL, 'New event']);
  });

  it('finishes a frozen signup batch on the version that selected it', async () => {
    const old = await subscribe();
    const flow = await create(linear);
    const { body: preview } = await preflight(flow, 'ACTIVATE');
    const { body: live } = await call('post', `/automations/${flow.id}/activate`, {
      expectedRevision: flow.revision, confirmationId: preview.confirmationId, audience: 'INCLUDE_LAST_30_DAYS',
    }).expect(202);
    const published = await apply(await edit(live, 'email_1', { subject: 'After backfill' }), 'NEW_ONLY');
    const future = await subscribe();
    await drain();
    expect((await enroll(flow, old.id)).versionId).toBe(live.liveVersion.id);
    expect((await enroll(flow, future.id)).versionId).toBe(published.liveVersion.id);
    expect(subjects(old)).toEqual([ORIGINAL]);
    expect(subjects(future)).toEqual(['After backfill']);
    expect(await prisma.automationBatch.findUniqueOrThrow({ where: { id: live.batchId } })).toMatchObject({ status: 'COMPLETED' });
  });

  it('counts only reachable unsent edits and preserves a recorded branch and wait', async () => {
    const initial = await create((graph) => ({
      ...graph, first: 'tier',
      steps: [
        { id: 'tier', type: 'CHECK', rule: { type: 'PAID' }, yes: 'email_1', no: 'email_3' },
        ...graph.steps.flatMap((step) =>
          step.id === 'email_1' ? [{ ...step, next: 'wait_1' }] :
          step.id === 'email_2' || step.id === 'email_3' ? [{ ...step, next: null }] :
          step.id === 'wait_1' ? [step] : []),
      ],
    }));
    const live = await activate(initial);
    const paid = await subscribe();
    const free = await subscribe();
    await prisma.subscriber.update({ where: { id: paid.id }, data: { tier: 'PAID' } });
    // The paid reader has sent email_1 and is waiting for email_2. The free reader finished email_3.
    await drain();
    const waiting = await enroll(live, paid.id);
    expect(waiting.currentStepId).toBe('wait_1');
    expect((await enroll(live, free.id)).status).toBe('COMPLETED');
    const saved = await edit(await edit(live, 'email_1', { subject: 'Future introduction' }), 'email_2', { subject: 'New follow-up' });
    const { body: preview } = await preflight(saved);
    expect(preview.changeScopes.UNSENT_AND_NEW.impactedCount).toBe(1);
    const { body } = await publish(saved, {
      expectedRevision: saved.revision, confirmationId: preview.confirmationId, scope: 'UNSENT_AND_NEW',
    }).expect(200);
    expect(body.impactedCount).toBe(1);
    expect((await enroll(live, paid.id)).nextRunAt).toEqual(waiting.nextRunAt);
    await prisma.subscriber.update({ where: { id: paid.id }, data: { tier: 'FREE' } });
    now = waiting.nextRunAt!;
    await drain();
    expect(subjects(paid)).toEqual([ORIGINAL, 'New follow-up']);
    expect(subjects(free)).toHaveLength(1);
    expect(await prisma.automationStepExecution.findUniqueOrThrow({
      where: { enrollmentId_stepId: { enrollmentId: waiting.id, stepId: 'tier' } },
    })).toMatchObject({ decision: 'yes' });
  });

  it.each(['render completes', 'render fails'] as const)('rerenders after a change wins while the old %s', async (result) => {
    const live = await activate(await create(linear));
    const reader = await subscribe();
    await queue();
    const oldSubject = ORIGINAL;
    const saved = await edit(live, 'email_1', { subject: 'Rerender this' });
    const input = await change(saved, 'UNSENT_AND_NEW');
    const pause = barrier();
    const rendered: string[] = [];
    duringRender = async (subject) => {
      rendered.push(subject);
      if (subject !== oldSubject) return;
      await pause.pause();
      if (result === 'render fails') throw new RenderError('Old render failed');
    };
    const working = sender.work(now);
    try {
      await pause.arrived;
      expect((await publish(saved, input).expect(200)).body.impactedCount).toBe(1);
      expect(mailbox.mails).toHaveLength(0);
    } finally {
      pause.release();
      await working;
    }
    await drain();
    expect(rendered).toEqual([oldSubject, 'Rerender this']);
    expect(subjects(reader)).toEqual(['Rerender this']);
    expect(await delivery(live, reader.id)).toMatchObject({ state: 'ACCEPTED', attempts: 1 });
  });

  it.each(['gate', 'publish'] as const)('serializes the final gate and publishing when %s wins', async (first) => {
    const live = await activate(await create(linear));
    const reader = await subscribe();
    await queue();
    const saved = await edit(live, 'email_1', { subject: 'Changed at the gate' });
    const input = await change(saved, 'UNSENT_AND_NEW');
    const turn = barrier();
    vi.spyOn(mail, 'turn').mockImplementationOnce(turn.pause);
    const working = sender.work(now);
    await turn.arrived;
    const transaction = pauseNextCommit();
    const startPublish = () => publish(saved, input).expect(200).then(({ body }) => body);
    let published: ReturnType<typeof startPublish> | undefined;
    try {
      if (first === 'publish') published = startPublish();
      else turn.release();
      await transaction.arrived;
      if (first === 'publish') turn.release();
      else published = startPublish();
      await waitForRegistryWaiter(first === 'publish' ? 'ShareLock' : 'ExclusiveLock');
    } finally {
      transaction.release();
      turn.release();
      await Promise.all([working, published]);
    }
    expect((await published!).impactedCount).toBe(first === 'publish' ? 1 : 0);
    await drain();
    expect(subjects(reader)).toEqual([first === 'publish' ? 'Changed at the gate' : ORIGINAL]);
  });

  it('publishes and undoes while a provider handoff is stalled, preserving both the accepted email and intervening readers', async () => {
    const live = await activate(await create(linear));
    const reader = await subscribe();
    await queue();
    const saved = await edit(live, 'email_1', { subject: 'New version in the window' });
    const input = await change(saved, 'UNSENT_AND_NEW');
    const provider = barrier();
    const send = mailbox.send.bind(mailbox);
    vi.spyOn(mailbox, 'send').mockImplementationOnce(async (...args) => {
      await provider.pause();
      return send(...args);
    });
    const working = sender.work(now);
    let between: Awaited<ReturnType<typeof subscribe>>;
    try {
      await provider.arrived;
      expect((await delivery(live, reader.id)).state).toBe('SENDING');
      const published = (await publish(saved, input).expect(200)).body as Live;
      between = await subscribe();
      await queue();
      expect((await enroll(live, between.id)).versionId).toBe(published.liveVersion.id);
      await undo(published, published.revision, { actor: 'editor' }).expect(403);
      const { body } = await undo(published).expect(200);
      expect(body).toMatchObject({
        state: 'ON', undoneOperation: 'PUBLISH_CHANGES', revision: published.revision + 1,
        liveVersion: { number: published.liveVersion.number + 1, sourceRevision: published.revision + 1 },
      });
    } finally {
      provider.release();
      await working;
    }
    const after = await subscribe();
    await drain();
    expect(subjects(reader)).toEqual([ORIGINAL]);
    expect(subjects(between)).toEqual(['New version in the window']);
    expect(subjects(after)).toEqual([ORIGINAL]);
    expect(await prisma.automationEnrollment.count({ where: { automationId: live.id } })).toBe(3);
  });

  it.each(['in flight', 'retry queued'] as const)('keeps handed-off content when publishing with the first attempt %s', async (state) => {
    const live = await activate(await create(linear));
    const reader = await subscribe();
    await queue();
    const saved = await edit(live, 'email_1', { subject: 'Never handed off only' });
    const provider = barrier();
    vi.spyOn(mailbox, 'send').mockImplementationOnce(async () => {
      await provider.pause();
      throw new MailProviderError({ provider: 'ses', status: 429 });
    });
    const working = sender.work(now);
    try {
      await provider.arrived;
      if (state === 'retry queued') {
        provider.release();
        await working;
      }
      const { body: preview } = await preflight(saved);
      expect(preview.changeScopes.UNSENT_AND_NEW.impactedCount).toBe(0);
      const { body: published } = await publish(saved, {
        expectedRevision: saved.revision, confirmationId: preview.confirmationId, scope: 'UNSENT_AND_NEW',
      }).expect(200);
      expect(published.impactedCount).toBe(0);
    } finally {
      provider.release();
      await working;
    }
    const queued = await delivery(live, reader.id);
    expect(queued.state).toBe('QUEUED');
    now = queued.nextAttemptAt;
    await drain();
    expect(subjects(reader)).toEqual([ORIGINAL]);
    expect(await delivery(live, reader.id)).toMatchObject({ state: 'ACCEPTED', emailRevisionId: queued.emailRevisionId });
  });

  it('wakes a held email when the change repairs its content, without waiting for the old retry', async () => {
    const created = await create(linear);
    const { body } = await call('get', `/automations/${created.id}/emails/email_1`).expect(200);
    const design = body.design as NewsletterDesign;
    design.email.root.props.layoutVersion = 2;
    design.email.content = [
      design.email.content.find((block) => block.type === 'EmailArticleBody')!,
      { type: 'EmailUnsubscribe', props: { id: 'stop', style: {} } },
    ];
    const withAddress = (address: string): NewsletterDesign => ({
      ...design,
      body: {
        ...design.body,
        content: [...design.body.content, { type: 'BodyText', props: { id: 'addr', html: `<p>${address}</p>`, style: {} } }],
      },
    });
    const live = await activate(await edit(created, 'email_1', { design: withAddress('1 Example Road') }));
    await prisma.emailSettings.update({ where: { publicationId: pub }, data: { mailingAddress: '2 Example Road' } });
    const reader = await subscribe();
    await drain();
    expect((await enroll(live, reader.id)).holdReason).toBe('address_not_in_email');
    expect((await delivery(live, reader.id)).nextAttemptAt.getTime()).toBeGreaterThan(now.getTime());
    await apply(await edit(live, 'email_1', { design: withAddress('2 Example Road') }), 'UNSENT_AND_NEW');
    expect((await enroll(live, reader.id)).holdReason).toBeNull();
    await drain();
    expect(mailbox.filter({ to: reader.email })[0].html).toContain('2 Example Road');
  });

  it('stacks two changes and undoes only the latest override for earlier readers', async () => {
    const original = await activate(await create(linear));
    const before = await subscribe();
    await queue();
    const first = await apply(await edit(original, 'email_1', { subject: 'First change' }), 'UNSENT_AND_NEW');
    const firstReader = await subscribe();
    await queue();
    const second = await apply(await edit(first, 'email_1', { subject: 'Second change' }), 'UNSENT_AND_NEW');
    const secondReader = await subscribe();
    await queue();
    expect((await undo(first, second.revision).expect(409)).body.code).toBe('undo_conflict');
    const { body: restored } = await undo(second).expect(200);
    expect((await undo(second, restored.revision).expect(409)).body.code).toBe('undo_already_used');
    const after = await subscribe();
    await drain();
    expect(subjects(before)).toEqual(['First change']);
    expect(subjects(firstReader)).toEqual(['First change']);
    expect(subjects(secondReader)).toEqual(['Second change']);
    expect(subjects(after)).toEqual(['First change']);
  });

  it('leaves structurally incompatible older versions on their own content', async () => {
    const original = await activate(await create());
    const old = await subscribe();
    await queue();
    const shortened = await draft(original, linear(original.graph));
    const first = await apply(shortened, 'NEW_ONLY');
    const recent = await subscribe();
    await queue();
    const second = await apply(await edit(first, 'email_1', { subject: 'Short flow update' }), 'UNSENT_AND_NEW');
    expect(second).toMatchObject({ impactedCount: 1 });
    await drain();
    expect(subjects(old)).toEqual([ORIGINAL]);
    expect(subjects(recent)).toEqual(['Short flow update']);
  });

  it('only overrides edited steps after an earlier new-only publish', async () => {
    const live = await activate(await create());
    const old = await subscribe();
    await queue();
    const first = await apply(await edit(live, 'email_2', { subject: 'New readers’ follow-up' }), 'NEW_ONLY');
    const recent = await subscribe();
    await queue();
    const second = await apply(await edit(first, 'email_1', { subject: 'All unsent starts' }), 'UNSENT_AND_NEW');
    expect(second).toMatchObject({ impactedCount: 2 });
    await drain();
    now = (await enroll(live, old.id)).nextRunAt!;
    await drain();
    const oldFollowup = await prisma.automationEmailRevision.findFirstOrThrow({
      where: { automationId: live.id, stepId: 'email_2', revision: 1 },
    });
    expect(subjects(old)).toEqual(['All unsent starts', oldFollowup.subject]);
    expect(subjects(recent)).toEqual(['All unsent starts', 'New readers’ follow-up']);
  });

  it.each(['FINISH', 'STOP'] as const)('fences pending admissions on %s after publishing and restores only existing runs on undo', async (mode) => {
    const original = await activate(await create(linear));
    const inside = await subscribe();
    await queue();
    const pendingOld = await subscribe();
    const published = await apply(await edit(original, 'email_1', { subject: 'After the switch' }), 'NEW_ONLY');
    const pendingNew = await subscribe();
    const { body: off } = await call('post', `/automations/${original.id}/turn-off`, { expectedRevision: published.revision, mode }).expect(200);
    const whenOff = await subscribe();
    expect((await undo(published, off.revision).expect(409)).body.code).toBe('undo_conflict');
    await undo(off).expect(200);
    const future = await subscribe();
    await drain();
    expect(subjects(inside)).toEqual([ORIGINAL]);
    expect(subjects(future)).toEqual(['After the switch']);
    for (const skipped of [pendingOld, pendingNew, whenOff]) expect(subjects(skipped)).toHaveLength(0);
    expect(await prisma.automationEnrollment.count({ where: { automationId: original.id } })).toBe(2);
  });

  it('checks a changed trigger, audience, re-entry and legacy welcome at the cutover', async () => {
    const segment = await prisma.segment.create({ data: { publicationId: pub, name: 'Example group', type: 'MANUAL' } });
    const live = await activate(await create((graph) => ({ ...linear(graph), trigger: { type: 'SEGMENT_JOINED', segmentId: segment.id } })));
    await prisma.emailSettings.update({ where: { publicationId: pub }, data: { welcomeEmailEnabled: true } });
    const saved = await draft(live, {
      ...live.graph, trigger: { type: 'SIGNUP' }, audience: { type: 'SEGMENT', segmentId: segment.id }, reEntry: 'EVERY_TIME',
    });
    const first = await change(saved, 'NEW_ONLY');
    expect((await publish(saved, { ...first, scope: 'UNSENT_AND_NEW' }).expect(409)).body.code).toBe('scope_not_allowed');
    expect((await publish(saved, first).expect(422)).body.code).toBe('welcome_policy_required');
    const prior = await subscribe();
    expect((await publish(saved, { ...first, welcomePolicy: 'REPLACE' }).expect(409)).body.code).toBe('preflight_stale');
    const { body: preview } = await preflight(saved);
    expect(preview.conflicts.welcomeEmail).toMatchObject({ queuedToCancel: 1, choices: ['REPLACE', 'BOTH'] });
    const { body } = await publish(saved, {
      expectedRevision: saved.revision, confirmationId: preview.confirmationId, scope: 'NEW_ONLY', welcomePolicy: 'REPLACE',
    }).expect(200);
    expect(body).toMatchObject({ canceledWelcomes: 1, welcomePolicy: 'REPLACE', graph: { reEntry: 'EVERY_TIME' } });
    expect(await prisma.welcomeEmail.findFirstOrThrow({ where: { publicationId: pub, subscriberId: prior.id } })).toMatchObject({ status: 'CANCELED' });
    const outside = await subscribe();
    const member = await subscribe();
    await prisma.segmentMember.create({ data: { publicationId: pub, segmentId: segment.id, subscriberId: member.id } });
    await drain();
    expect(subjects(member)).toEqual([ORIGINAL]);
    expect(subjects(prior)).toHaveLength(0);
    expect(subjects(outside)).toHaveLength(0);
  });

  it('preserves an in-flight legacy welcome retry across a content-only publish and undo', async () => {
    await prisma.emailSettings.update({
      where: { publicationId: pub },
      data: { welcomeEmailEnabled: true, welcomeEmailSubject: 'Legacy welcome', welcomeEmailBody: 'Example welcome' },
    });
    const live = await activate(await create(linear), 'REPLACE');
    const settings = await prisma.emailSettings.findUniqueOrThrow({ where: { publicationId: pub } });
    await call('patch', '/welcome-email', { enabled: true, revision: settings.welcomeEmailRevision }).expect(200);
    const reader = await subscribe();
    const handoff = barrier();
    vi.spyOn(mailbox, 'send').mockImplementationOnce(async () => {
      await handoff.pause();
      throw new MailProviderError({ provider: 'ses', status: 429 });
    });
    const working = app.get(WelcomeEmailsService).work();
    try {
      await handoff.arrived;
      const saved = await edit(live, 'email_1', { subject: 'Edited series welcome' });
      const { body: preview } = await preflight(saved);
      expect(preview.conflicts.welcomeEmail).toBeNull();
      const { body: published } = await publish(saved, {
        expectedRevision: saved.revision, confirmationId: preview.confirmationId, scope: 'NEW_ONLY',
      }).expect(200);
      expect(published.canceledWelcomes).toBe(0);
      await undo(published).expect(200);
    } finally {
      handoff.release();
      await working;
    }
    expect(await prisma.welcomeEmail.findUniqueOrThrow({ where: { subscriberId: reader.id } })).toMatchObject({ status: 'QUEUED' });
  });

  it('rejects stale confirmations, other actors, wrong publications, contributors and expired undo tokens', async () => {
    const live = await activate(await create(linear));
    const saved = await edit(live, 'email_1', { subject: 'First edit' });
    const input = await change(saved, 'NEW_ONLY');
    await publish(saved, input, { actor: 'editor' }).expect(404);
    await publish(saved, input, { actor: 'writer' }).expect(403);
    await publish(saved, input, { publicationId: otherPub }).expect(404);
    await publish(saved, input, { key: null }).expect(400);
    const further = await edit(saved, 'email_1', { subject: 'Different edit' });
    expect((await publish(further, { ...input, expectedRevision: further.revision }).expect(409)).body.code).toBe('version_conflict');
    const expiring = await change(further, 'NEW_ONLY');
    now = new Date(now.getTime() + 16 * 60_000);
    expect((await publish(further, expiring).expect(409)).body.code).toBe('preflight_stale');
    const published = await apply(further, 'NEW_ONLY');
    now = new Date(now.getTime() + 30_000);
    expect((await undo(published).expect(409)).body.code).toBe('undo_expired');
    const nextDraft = await edit(published, 'email_1', { subject: 'Another edit' });
    const next = await change(nextDraft, 'NEW_ONLY');
    await prisma.automationConfirmation.update({ where: { id: next.confirmationId }, data: { liveVersionId: live.liveVersion.id } });
    expect((await publish(nextDraft, next).expect(409)).body.code).toBe('preflight_stale');
  });

  it('returns one publication and undo token on a double click and replays after a lost commit response', async () => {
    const live = await activate(await create(linear));
    const saved = await edit(live, 'email_1', { subject: 'Double click' });
    const input = await change(saved, 'NEW_ONLY');
    const key = randomUUID();
    const [first, second] = await Promise.all([publish(saved, input, { key }).expect(200), publish(saved, input, { key }).expect(200)]);
    expect(first.body).toEqual(second.body);
    expect((await publish(saved, { ...input, scope: 'UNSENT_AND_NEW' }, { key }).expect(409)).body.code).toBe('idempotency_mismatch');
    expect(await prisma.automationVersion.count({ where: { automationId: live.id } })).toBe(2);

    const last = await edit(first.body, 'email_1', { subject: 'Committed answer' });
    const next = await change(last, 'UNSENT_AND_NEW');
    const nextKey = randomUUID();
    vi.spyOn(prisma, '$transaction').mockImplementationOnce(((work: (tx: Prisma.TransactionClient) => Promise<unknown>, options?: never) =>
      realTransaction(work, options).then(() => { throw new Error('Lost response after commit'); })) as unknown as typeof prisma.$transaction);
    const activation = app.get(AutomationActivationService);
    await expect(activation.publishChanges({
      publicationId: pub, userId: actors.owner.id, role: 'OWNER',
    }, live.id, nextKey, next)).rejects.toThrow('Lost response after commit');
    now = new Date(now.getTime() + DAY);
    const { body } = await publish(last, next, { key: nextKey }).expect(200);
    expect(body).toMatchObject({ revision: last.revision + 1, liveVersion: { number: 3 }, undo: { token: expect.any(String) } });
    expect(await prisma.automationVersion.count({ where: { automationId: live.id } })).toBe(3);
  });

  it('bounds a busy registry wait and rechecks a role changed before the commit', async () => {
    const live = await activate(await create(linear));
    const saved = await edit(live, 'email_1', { subject: 'New subject' });
    const input = await change(saved, 'NEW_ONLY');
    const held = barrier();
    const holding = realTransaction(async (tx) => {
      await lockAutomationRegistryShared(tx, pub);
      await held.pause();
    }, { timeout: 10_000 });
    try {
      await held.arrived;
      expect((await publish(saved, input).expect(409)).body.code).toBe('busy');
    } finally {
      held.release();
      await holding;
    }
    const { body: preview } = await call('post', `/automations/${saved.id}/preflight`, {
      expectedRevision: saved.revision, intent: 'PUBLISH_CHANGES',
    }, { actor: 'editor' }).expect(200);
    const again = barrier();
    const locked = realTransaction(async (tx) => {
      await lockAutomationRegistryShared(tx, pub);
      await again.pause();
    });
    await again.arrived;
    const publishing = publish(saved, { ...input, confirmationId: preview.confirmationId }, { actor: 'editor' }).expect(403).then((res) => res);
    try {
      await waitForRegistryWaiter('ExclusiveLock');
      await prisma.publicationMember.update({
        where: { publicationId_userId: { publicationId: pub, userId: actors.editor.id } }, data: { role: 'WRITER' },
      });
    } finally {
      again.release();
      await Promise.all([locked, publishing]);
      await prisma.publicationMember.update({
        where: { publicationId_userId: { publicationId: pub, userId: actors.editor.id } }, data: { role: 'EDITOR' },
      });
    }
    expect((await get(live)).body.liveVersion.id).toBe(live.liveVersion.id);
    await publish(saved, input).expect(200);
  });

  it('does not leave empty retired generations draining on FINISH, so a follow-up STOP returns already_off', async () => {
    const live = await activate(await create(linear));
    const published = await apply(await edit(live, 'email_1', { subject: 'Published with no readers' }), 'NEW_ONLY');
    const { body: off } = await call('post', `/automations/${live.id}/turn-off`, {
      expectedRevision: published.revision, mode: 'FINISH',
    }).expect(200);
    expect(off).toMatchObject({ state: 'OFF', draining: false, drainingCount: 0 });
    expect((await call('post', `/automations/${live.id}/turn-off`, {
      expectedRevision: off.revision, mode: 'STOP',
    }).expect(409)).body.code).toBe('already_off');
  });

  it('picks up an override after a pre-handoff takeBack, while keeping a retried handoff pinned', async () => {
    const live = await activate(await create(linear));
    const fresh = await subscribe();
    const retried = await subscribe();
    await queue();
    const first = await delivery(live, fresh.id);
    const second = await delivery(live, retried.id);

    // Put `retried` through one confirmed provider 429 refusal so its delivery is pinned to ORIGINAL.
    vi.spyOn(mailbox, 'send').mockImplementationOnce(async () => {
      throw new MailProviderError({ provider: 'ses', status: 429 });
    });
    // Claim `retried` first by pushing `fresh` slightly later.
    await prisma.automationDelivery.update({
      where: { id: first.id }, data: { nextAttemptAt: new Date(now.getTime() + 1000) },
    });
    await sender.work(now);
    const afterRefusal = await delivery(live, retried.id);
    expect(afterRefusal.state).toBe('QUEUED');
    expect(afterRefusal.emailRevisionId).not.toBeNull();

    // Advance past `fresh` and `retried` retry time, and stall the clock by 30s at the gate commit so takeBack runs.
    const saved = await edit(live, 'email_1', { subject: 'After takeBack' });
    const published = await apply(saved, 'UNSENT_AND_NEW');

    // Run `retried` with a 30s stall after gate -> takeBack must preserve its pinned revision.
    now = afterRefusal.nextAttemptAt;
    await prisma.automationDelivery.update({
      where: { id: first.id }, data: { nextAttemptAt: new Date(now.getTime() + 60_000) },
    });
    let stepCalls = 0;
    const realTx = prisma.$transaction.bind(prisma);
    vi.spyOn(prisma, '$transaction').mockImplementation((async (work: (tx: Prisma.TransactionClient) => Promise<unknown>, options?: never) => {
      const out = await realTx(work, options);
      stepCalls += 1;
      if (stepCalls === 2) now = new Date(now.getTime() + 31_000); // second tx is the gate
      return out;
    }) as typeof prisma.$transaction);
    await sender.work();
    vi.spyOn(prisma, '$transaction').mockRestore();
    expect(mailbox.mails).toHaveLength(0);
    expect((await delivery(live, retried.id))).toMatchObject({ state: 'QUEUED', emailRevisionId: afterRefusal.emailRevisionId });

    // Turn `live` off (FINISH) so new signups only enter `live2`, then test pre-handoff takeBack picking up an override.
    await call('post', `/automations/${live.id}/turn-off`, { expectedRevision: published.revision, mode: 'FINISH' }).expect(200);
    const live2 = await activate(await create(linear));
    const unstalled = await subscribe();
    await queue();
    const edit2 = await edit(live2, 'email_1', { subject: 'Picked up after takeBack' });
    const input2 = await change(edit2, 'UNSENT_AND_NEW');
    await prisma.automationDelivery.update({
      where: { id: first.id }, data: { nextAttemptAt: new Date(now.getTime() + DAY) },
    });
    await prisma.automationDelivery.update({
      where: { id: second.id }, data: { nextAttemptAt: new Date(now.getTime() + DAY) },
    });
    stepCalls = 0;
    vi.spyOn(prisma, '$transaction').mockImplementation((async (work: (tx: Prisma.TransactionClient) => Promise<unknown>, options?: never) => {
      const out = await realTx(work, options);
      stepCalls += 1;
      if (stepCalls === 2) now = new Date(now.getTime() + 31_000);
      return out;
    }) as typeof prisma.$transaction);
    await sender.work();
    vi.spyOn(prisma, '$transaction').mockRestore();
    expect(mailbox.mails).toHaveLength(0);
    expect((await delivery(live2, unstalled.id))).toMatchObject({ state: 'QUEUED', emailRevisionId: null });
    await publish(edit2, input2).expect(200);
    await drain();
    expect(subjects(unstalled)).toEqual(['Picked up after takeBack']);

    // And let `retried` finish: it still sends ORIGINAL.
    now = new Date(now.getTime() + DAY);
    await drain();
    expect(subjects(retried)).toEqual([ORIGINAL]);
  });

  it('rerenders previous content when undo wins while rendering a published override', async () => {
    const live = await activate(await create(linear));
    const reader = await subscribe();
    await queue();
    const published = await apply(await edit(live, 'email_1', { subject: 'Temporary override' }), 'UNSENT_AND_NEW');
    const pause = barrier();
    const rendered: string[] = [];
    duringRender = async (subject) => {
      rendered.push(subject);
      if (subject === 'Temporary override') await pause.pause();
    };
    const working = sender.work(now);
    try {
      await pause.arrived;
      await undo(published).expect(200);
      expect(mailbox.mails).toHaveLength(0);
    } finally {
      pause.release();
      await working;
    }
    await drain();
    expect(rendered).toEqual(['Temporary override', ORIGINAL]);
    expect(subjects(reader)).toEqual([ORIGINAL]);
    expect(await delivery(live, reader.id)).toMatchObject({ state: 'ACCEPTED', attempts: 1 });
  });

  it('counts readers at an undecided check step when an edited email sits on a branch', async () => {
    const segment = await prisma.segment.create({
      data: {
        publicationId: pub, name: 'Pending segment', type: 'DYNAMIC',
        rules: { match: 'all', conditions: [{ field: 'tier', operator: 'eq', value: 'PAID' }], groups: [] },
      },
    });
    const live = await activate(await create((graph) => ({
      ...graph, first: 'seg_check',
      steps: [
        { id: 'seg_check', type: 'CHECK', rule: { type: 'IN_SEGMENT', segmentId: segment.id }, yes: 'email_1', no: 'email_2' },
        ...graph.steps.flatMap((step) => step.id === 'email_1' || step.id === 'email_2' ? [{ ...step, next: null }] : []),
      ],
    })));
    const reader = await subscribe();
    await queue();
    // Dynamic segment has calculatedAt = null, so the reader is held at the undecided CHECK step.
    expect(await enroll(live, reader.id)).toMatchObject({ currentStepId: 'seg_check', holdReason: 'segment_not_ready' });
    const saved = await edit(live, 'email_2', { subject: 'Edited no-branch' });
    const { body: preview } = await preflight(saved);
    expect(preview.changeScopes.UNSENT_AND_NEW).toMatchObject({ available: true, impactedCount: 1 });
    expect(await apply(saved, 'UNSENT_AND_NEW')).toMatchObject({ impactedCount: 1 });
  });

  it('rejects publishing changes when off, with an unnecessary welcomePolicy, or with an ACTIVATE confirmation', async () => {
    const draftFlow = await create(linear);
    const { body: activatePreflight } = await preflight(draftFlow, 'ACTIVATE');
    expect((await publish(draftFlow, {
      expectedRevision: draftFlow.revision, confirmationId: activatePreflight.confirmationId, scope: 'NEW_ONLY',
    }).expect(409)).body.code).toBe('not_on');

    const live = await activate(draftFlow);
    const saved = await edit(live, 'email_1', { subject: 'Wrong intent or policy' });
    const input = await change(saved, 'NEW_ONLY');
    expect((await publish(saved, { ...input, welcomePolicy: 'REPLACE' }).expect(422)).body.code).toBe('welcome_conflict_absent');
    expect((await publish(saved, { ...input, confirmationId: activatePreflight.confirmationId }).expect(404)).body.code).toBe('confirmation_not_found');
  });
});
