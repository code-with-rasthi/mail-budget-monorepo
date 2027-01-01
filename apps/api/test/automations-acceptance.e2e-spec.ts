import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InMemoryMailTransport, MailTimeoutError, MailTransport } from '@nestjs/mail';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { AutomationAdmissionService } from '../src/automations/automation-admission.service.js';
import { AutomationDraftsService } from '../src/automations/automation-drafts.service.js';
import { AutomationExecutionService } from '../src/automations/automation-execution.service.js';
import { AutomationFormNoticeService } from '../src/automations/automation-form-notice.service.js';
import { AutomationScanService } from '../src/automations/automation-scan.service.js';
import { AutomationSendingService } from '../src/automations/automation-sending.service.js';
import { AutomationTestsService } from '../src/automations/automation-tests.service.js';
import { AUTOMATIONS_CLOCK } from '../src/automations/automations.service.js';
import type { WorkflowGraph, WorkflowStep } from '../src/automations/workflow.schemas.js';
import type { Env } from '../src/config/env.js';
import { editorModule } from '../src/documents/editor-source.js';
import { EmailEventsService, type SesEvent } from '../src/email/email-events.service.js';
import { NewsletterRenderer, type WelcomeRenderInput } from '../src/email/newsletter-renderer.js';
import { WelcomeEmailsService } from '../src/email/welcome-emails.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';

// The six prototype flows of the automations plan (§10), each as one story over HTTP. The database
// is only read, to look up provider message ids and to count what no route shows.

const runId = `acc${randomUUID().slice(0, 8)}`;
const origin = process.env.WEB_ORIGIN ?? 'http://localhost:3000';
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const { renderWelcomeEmail } = await editorModule<{
  renderWelcomeEmail: (
    saved: WelcomeRenderInput['welcome'],
    publication: WelcomeRenderInput['publication'],
    baseUrl: string,
  ) => { html: string; subject: string; preheader: string };
}>('content/welcome-email.ts');

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
type Pub = { id: string; slug: string };
type Undo = { token: string; expiresAt: string };
type Flow = {
  id: string;
  revision: number;
  state: string;
  graph: WorkflowGraph;
  liveVersion: { id: string; number: number } | null;
  metrics: { inside: number; completed: number };
};
type Reader = {
  enrollmentId: string;
  revision: number;
  subscriber: { email: string };
  nextEmail: { stepId: string; subject: string; dueAt: string } | null;
  opened: number;
  delivered: number;
  allowedActions: string[];
};

describe('Automations acceptance: the six prototype flows (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let mailbox: InMemoryMailTransport;
  let events: EmailEventsService;
  let welcomes: WelcomeEmailsService;
  let cookie = '';
  // The clock runs like the real one, which signups are saved with, plus the time a story skipped.
  let skipped = 0;
  const now = () => new Date(Date.now() + skipped);
  let people = 0;
  let pub: Pub;
  const switches = {
    AUTOMATIONS_ADMISSION_ENABLED: true,
    AUTOMATIONS_DISPATCH_ENABLED: true,
    AUTOMATIONS_FORM_CONFIRMATION_ENABLED: true,
    AUTOMATIONS_FORM_CONFIRMATION_URL: 'https://confirm.example.test/form',
  };

  const http = () => request(app.getHttpServer());
  const owner = `owner@${runId}.test`;
  const call = (method: Method, path: string, body?: object, { key = randomUUID() as string, ifMatch }: { key?: string; ifMatch?: number } = {}) => {
    const req = http()
      [method](`/v1/publications/${pub.id}${path}`)
      .set('Cookie', cookie)
      .set('Origin', origin)
      .set('Idempotency-Key', key);
    if (ifMatch !== undefined) req.set('If-Match', `"${ifMatch}"`);
    return req.send(body);
  };
  const later = (ms: number) => (skipped += ms);

  /** A publication with a website, ready to send. Each story has its own. */
  const publication = async (name: string): Promise<Pub> => {
    const { body } = await http()
      .post('/v1/publications')
      .set('Cookie', cookie)
      .set('Origin', origin)
      .send({ name: `${runId} ${name}`, slug: `${runId}-${name}` })
      .expect(201);
    pub = { id: body.id, slug: body.slug };
    const address = { street: '18 Test Lane', city: 'Melbourne', region: 'VIC', postalCode: '3175', country: 'Australia' };
    await call('put', '/mailing-address', { address }).expect(200);
    await call('post', '/website', {}).expect(201);
    await publishSite();
    return pub;
  };
  const publishSite = async () => {
    const { body } = await call('get', '/website').expect(200);
    await call('post', '/website/publish', { revision: body.revision }).expect(200);
  };

  const signUp = async (name: string) => {
    const email = `${name}-${++people}@${runId}.test`;
    await http().post(`/v1/public/sites/${pub.slug}/subscribe`).send({ email }).expect(204);
    return email;
  };
  const subscriberId = async (email: string) => {
    const { body } = await call('get', `/subscribers?q=${encodeURIComponent(email)}`).expect(200);
    expect(body.items).toHaveLength(1);
    return body.items[0].id as string;
  };
  const inbox = (email: string) => mailbox.filter({ to: email }).map((mail) => mail.subject);

  /** Everything that is due now, as the workers would do it. */
  const work = async () => {
    for (let busy = true; busy; ) {
      busy = false;
      while (await app.get(AutomationFormNoticeService).runPass(now())) busy = true;
      while (await app.get(AutomationScanService).routePass(now())) busy = true;
      while (await app.get(AutomationAdmissionService).runPass(now())) busy = true;
      while (await app.get(AutomationExecutionService).runPass(now())) busy = true;
      while (await app.get(AutomationSendingService).work(now())) busy = true;
      while (await app.get(AutomationTestsService).work(now())) busy = true;
    }
  };

  /** What SES reports about the last automation email that a reader got. */
  const report = async (eventType: 'Delivery' | 'Open' | 'Click', email: string, link = 'https://example.com/story') => {
    const sent = await prisma.automationDelivery.findFirstOrThrow({
      where: { publicationId: pub.id, state: 'ACCEPTED', subscriber: { email } },
      orderBy: { acceptedAt: 'desc' },
      select: { messageId: true, acceptedAt: true },
    });
    const timestamp = now().toISOString();
    const event: SesEvent = {
      eventType,
      mail: { messageId: sent.messageId!, timestamp: sent.acceptedAt!.toISOString(), tags: {} },
      [eventType.toLowerCase()]: { timestamp, ...(eventType === 'Click' && { link }) },
    };
    await events.record(event, now());
  };

  const get = async (id: string): Promise<Flow> => (await call('get', `/automations/${id}`).expect(200)).body;
  const results = async (id: string) => (await call('get', `/automations/${id}/results`).expect(200)).body;
  const inside = async (id: string): Promise<Reader[]> => (await call('get', `/automations/${id}/readers`).expect(200)).body.items;
  const saveDraft = async (flow: Flow, graph: WorkflowGraph): Promise<Flow> =>
    (await call('put', `/automations/${flow.id}/draft`, { expectedRevision: flow.revision, graph }).expect(200)).body;
  const subject = async (flow: Flow, stepId: string, text: string): Promise<Flow> => {
    await call('put', `/automations/${flow.id}/emails/${stepId}`, { expectedRevision: flow.revision, subject: text }).expect(200);
    return get(flow.id);
  };
  /** The welcome starter with subjects that are easy to tell apart. */
  const welcome = async (name: string): Promise<Flow> => {
    let flow: Flow = (await call('post', '/automations', { name, starterKey: 'welcome-new-readers' }).expect(201)).body;
    for (const n of [1, 2, 3]) flow = await subject(flow, `email_${n}`, `${name} ${n}`);
    return flow;
  };
  const preflight = async (flow: Flow, intent = 'ACTIVATE') =>
    (await call('post', `/automations/${flow.id}/preflight`, { expectedRevision: flow.revision, intent }).expect(200)).body;
  const activate = (flow: Flow, confirmationId: string, choice: object = {}, key = randomUUID() as string) =>
    call('post', `/automations/${flow.id}/activate`, { expectedRevision: flow.revision, confirmationId, audience: 'FUTURE', ...choice }, { key });
  /** The server fails at the last step before the command is saved. */
  const crashing = async (command: () => request.Test) => {
    const failing = vi.spyOn(AutomationDraftsService.prototype, 'view').mockRejectedValueOnce(new Error('the server stopped'));
    try {
      await command().expect(500);
    } finally {
      failing.mockRestore();
    }
  };
  const turnOn = async (flow: Flow): Promise<Flow> => {
    const check = await preflight(flow);
    expect(check.issues).toEqual([]);
    return (await activate(flow, check.confirmationId).expect(200)).body;
  };
  const publish = async (flow: Flow, scope: 'NEW_ONLY' | 'UNSENT_AND_NEW') => {
    const { confirmationId } = await preflight(flow, 'PUBLISH_CHANGES');
    const { body } = await call('post', `/automations/${flow.id}/changes`, { expectedRevision: flow.revision, confirmationId, scope }).expect(200);
    return body as Flow & { impactedCount: number };
  };
  const turnOff = async (flow: Flow, mode: 'FINISH' | 'STOP') =>
    (await call('post', `/automations/${flow.id}/turn-off`, { expectedRevision: flow.revision, mode }).expect(200)).body as Flow & { undo: Undo; insideCount: number };
  const undo = async (id: string, revision: number, { token }: Undo): Promise<Flow> =>
    (await call('post', `/automations/${id}/undo`, { expectedRevision: revision, token }).expect(200)).body;
  const offsets = async (id: string) =>
    (await call('get', `/automations/${id}`).expect(200)).body.schedule.emails.map((email: { offsetDays: number }) => email.offsetDays);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .overrideProvider(AUTOMATIONS_CLOCK)
      .useValue(now)
      .overrideProvider(NewsletterRenderer)
      .useValue({
        renderWelcome: (input: WelcomeRenderInput) => Promise.resolve(renderWelcomeEmail(input.welcome, input.publication, input.baseUrl)),
      })
      .compile();
    app = setupApp(moduleRef.createNestApplication({ bodyParser: false }));
    await app.init();
    prisma = app.get(PrismaService);
    mailbox = app.get(MailTransport) as InMemoryMailTransport;
    events = app.get(EmailEventsService);
    welcomes = app.get(WelcomeEmailsService);
    const config = app.get<ConfigService<Env, true>>(ConfigService);
    const real = config.get.bind(config) as (key: string, options?: object) => unknown;
    vi.spyOn(config, 'get').mockImplementation(((key: string, options?: object) =>
      key in switches ? switches[key as keyof typeof switches] : real(key, options)) as typeof config.get);

    const res = await http().post('/v1/auth/signup').send({ email: owner, password: 'a-long-enough-password', name: 'Owner' }).expect(201);
    cookie = (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('mb_access='))!.split(';')[0];
  });
  beforeEach(() => {
    skipped = 0;
    mailbox.clear();
  });
  afterAll(async () => {
    if (!app) return;
    await prisma.publication.deleteMany({ where: { slug: { startsWith: runId } } });
    await prisma.user.deleteMany({ where: { email: owner } });
    await app.close();
  });

  it('1. welcome starter: edit, test and turn on for new readers, who get days 0, 2 and 5; a copy without email 2 sends on 0 and 5', async () => {
    await publication('one');
    const before = await signUp('before');
    let flow = await welcome('Hello');
    expect(flow).toMatchObject({ state: 'DRAFT', liveVersion: null });
    // Each edit saves a new revision, and the emails stay in the order of the steps.
    for (const n of [3, 1]) flow = await subject(flow, `email_${n}`, `Hello ${n}`);
    expect((await call('get', `/automations/${flow.id}`).expect(200)).body.emails.map((email: { subject: string }) => email.subject)).toEqual(['Hello 1', 'Hello 2', 'Hello 3']);
    expect(await offsets(flow.id)).toEqual([0, 2, 5]);

    // Change a wait, look, and put it back.
    const wait = (days: number): WorkflowGraph => ({
      ...flow.graph,
      steps: flow.graph.steps.map((step) => (step.id === 'wait_1' ? ({ ...step, amount: days } as WorkflowStep) : step)),
    });
    flow = await saveDraft(flow, wait(4));
    expect(await offsets(flow.id)).toEqual([0, 4, 7]);
    flow = await saveDraft(flow, wait(2));

    // A test sends every email at once, and leaves nothing behind for readers or numbers.
    const { body: test } = await call('post', `/automations/${flow.id}/tests`, { expectedRevision: flow.revision, to: [owner], timing: 'NOW' }).expect(202);
    expect(test.messageCount).toBe(3);
    await work();
    expect(inbox(owner)).toEqual(['[Test] Hello 1', '[Test] Hello 2', '[Test] Hello 3']);
    expect((await call('get', `/automations/${flow.id}/tests/${test.testRunId}`).expect(200)).body).toMatchObject({ finished: true, sent: 3 });

    const check = await preflight(flow);
    expect(check).toMatchObject({ ready: true, issues: [], emailCount: 3, eligibleRecent: 1, conflicts: { welcomeEmail: null } });
    flow = (await activate(flow, check.confirmationId).expect(200)).body;
    expect(flow).toMatchObject({ state: 'ON', liveVersion: { number: 1 }, batchId: null, metrics: { inside: 0, completed: 0 } });
    expect((await call('get', '/automations').expect(200)).body.summary.metrics).toMatchObject({ sent: 0, insideNow: 0 });

    const ann = await signUp('ann');
    await work();
    expect(inbox(ann)).toEqual(['Hello 1']);
    later(2 * DAY - MINUTE);
    await work();
    expect(inbox(ann)).toHaveLength(1);
    later(MINUTE);
    await work();
    expect(inbox(ann)).toEqual(['Hello 1', 'Hello 2']);
    later(3 * DAY - MINUTE);
    await work();
    expect(inbox(ann)).toHaveLength(2);
    later(MINUTE);
    await work();
    expect(inbox(ann)).toEqual(['Hello 1', 'Hello 2', 'Hello 3']);
    later(30 * DAY);
    await work();
    expect(inbox(ann)).toHaveLength(3);
    expect(inbox(before)).toEqual([]);
    expect((await get(flow.id)).metrics).toMatchObject({ inside: 0, completed: 1 });

    // The copy has its own emails and no history. Without email 2, both waits stay.
    flow = await turnOff(flow, 'FINISH');
    let copy: Flow = (await call('post', `/automations/${flow.id}/copy`, { expectedRevision: flow.revision }).expect(201)).body;
    expect(copy).toMatchObject({ state: 'OFF', metrics: { inside: 0, completed: 0 } });
    copy = await saveDraft(copy, {
      ...copy.graph,
      steps: copy.graph.steps.filter((step) => step.id !== 'email_2').map((step) => (step.id === 'wait_1' ? ({ ...step, next: 'wait_2' } as WorkflowStep) : step)),
    });
    expect(await offsets(copy.id)).toEqual([0, 5]);
    copy = await turnOn(copy);
    const bob = await signUp('bob');
    await work();
    later(2 * DAY);
    await work(); // the first wait ends and the second starts
    later(3 * DAY - MINUTE);
    await work();
    expect(inbox(bob)).toEqual(['Hello 1']);
    later(MINUTE);
    await work();
    expect(inbox(bob)).toEqual(['Hello 1', 'Hello 3']);
    expect((await get(flow.id)).metrics).toMatchObject({ completed: 1 });
    expect((await get(copy.id)).metrics).toMatchObject({ completed: 1 });
  });

  it('2. results, readers, additions, send next, take out, changes, both ways off, copy, delete and undo', async () => {
    await publication('two');
    const group = [await signUp('group'), await signUp('group')];
    let flow = await turnOn(await welcome('Flow'));
    const [ann, bob, cat] = [await signUp('ann'), await signUp('bob'), await signUp('cat')];
    await work();

    // What happened so far. Bob's email arrived and wasn't opened, Cat's arrived nowhere yet.
    later(HOUR);
    for (const reader of [ann, bob]) await report('Delivery', reader);
    for (let times = 0; times < 5; times += 1) await report('Open', ann);
    await report('Click', ann);
    expect(await results(flow.id)).toMatchObject({
      activityState: 'has_activity',
      health: 'healthy',
      summary: { insideNow: 3, completed: 0, accepted: 3, delivered: 2, opened: 1, openRate: 50, clicked: 1, clickRate: 50 },
      emails: [{ stepId: 'email_1', accepted: 3 }, { stepId: 'email_2', accepted: 0 }, { stepId: 'email_3', accepted: 0 }],
    });
    let readers = await inside(flow.id);
    const row = (email: string) => readers.find((reader) => reader.subscriber.email === email)!;
    expect(readers).toHaveLength(3);
    expect(row(ann)).toMatchObject({ opened: 1, delivered: 1, nextEmail: { stepId: 'email_2', subject: 'Flow 2' }, allowedActions: ['SEND_NEXT', 'TAKE_OUT'] });

    // Add a segment with the two from before, one of whom is added twice in vain.
    const rules = { match: 'all', conditions: [{ field: 'email', operator: 'contains', value: 'group-' }], groups: [] };
    const { body: segment } = await call('post', '/segments', { name: 'Group', rules }).expect(201);
    const { body: preview } = await call('post', `/automations/${flow.id}/readers/preview`, { segmentId: segment.id }).expect(200);
    expect(preview).toMatchObject({ chosen: 2, skipped: 0, entering: 2 });
    const { body: added } = await call('post', `/automations/${flow.id}/readers`, { expectedRevision: flow.revision, selectionId: preview.selectionId }).expect(202);
    await work();
    expect((await call('get', `/automations/${flow.id}/operations/${added.operationId}`).expect(200)).body).toMatchObject({ status: 'COMPLETED', enrolled: 2 });
    expect(group.map(inbox)).toEqual([['Flow 1'], ['Flow 1']]);
    expect((await call('post', `/automations/${flow.id}/readers/preview`, { segmentId: segment.id }).expect(200)).body).toMatchObject({
      entering: 0, skippedByReason: { already_enrolled: 2 }, selectionId: null,
    });

    // Send Ann's next email now, and take Bob out, with the values of the list.
    await call('post', `/automations/${flow.id}/readers/${row(ann).enrollmentId}/send-next`, {
      expectedEnrollmentRevision: row(ann).revision, expectedStepId: row(ann).nextEmail!.stepId,
    }).expect(200);
    await call('delete', `/automations/${flow.id}/readers/${row(bob).enrollmentId}`, undefined, { ifMatch: row(bob).revision }).expect(200);
    await work();
    expect(inbox(ann)).toEqual(['Flow 1', 'Flow 2']);
    readers = await inside(flow.id);
    expect(readers.map((reader) => reader.subscriber.email).toSorted()).toEqual([ann, cat, ...group].toSorted());
    expect(row(ann).nextEmail!.stepId).toBe('email_3');
    expect(Math.abs(Date.parse(row(ann).nextEmail!.dueAt) - now().getTime() - 3 * DAY)).toBeLessThan(MINUTE);

    // New words for everyone who didn't get email 3 yet, then for new readers only.
    flow = await subject(await get(flow.id), 'email_3', 'Better 3');
    const wide = await publish(flow, 'UNSENT_AND_NEW');
    expect(wide).toMatchObject({ impactedCount: 4, liveVersion: { number: 2 } });
    flow = await subject(await get(flow.id), 'email_2', 'New 2');
    expect(await publish(flow, 'NEW_ONLY')).toMatchObject({ liveVersion: { number: 3 } });
    readers = await inside(flow.id);
    expect(row(cat).nextEmail!.subject).toBe('Flow 2');
    expect(row(ann).nextEmail!.subject).toBe('Better 3');
    const dan = await signUp('dan');
    await work();
    later(2 * DAY);
    await work();
    expect(inbox(cat)).toEqual(['Flow 1', 'Flow 2']);
    expect(inbox(dan)).toEqual(['Flow 1', 'New 2']);

    // Off, letting them finish, and back. Then off for everyone, and back: nobody is lost or gets an email twice.
    flow = await get(flow.id);
    const finishing = await turnOff(flow, 'FINISH');
    expect(finishing).toMatchObject({ state: 'OFF', offReason: 'manual_finish', insideCount: 5 });
    flow = await undo(flow.id, finishing.revision, finishing.undo);
    expect(flow).toMatchObject({ state: 'ON', metrics: { inside: 5 } });
    const stopped = await turnOff(flow, 'STOP');
    expect(await inside(flow.id)).toEqual([]);
    expect((await results(flow.id)).summary).toMatchObject({ insideNow: 0, accepted: 11 });
    later(10_000);
    await work();
    flow = await undo(flow.id, stopped.revision, stopped.undo);
    expect(flow).toMatchObject({ state: 'ON', metrics: { inside: 5 } });
    expect(await inside(flow.id)).toHaveLength(5);

    const { body: copy } = await call('post', `/automations/${flow.id}/copy`, { expectedRevision: flow.revision }).expect(201);
    expect(copy).toMatchObject({ state: 'OFF', liveVersion: null, metrics: { inside: 0, completed: 0 } });
    expect(copy.emails.map((email: { subject: string }) => email.subject)).toEqual(['Flow 1', 'New 2', 'Better 3']);

    const { body: deleted } = await call('delete', `/automations/${flow.id}`, undefined, { ifMatch: flow.revision }).expect(200);
    await call('get', `/automations/${flow.id}/results`).expect(404);
    await call('get', `/automations/${flow.id}/readers`).expect(404);
    flow = await undo(flow.id, deleted.revision, deleted.undo);
    expect(flow).toMatchObject({ state: 'ON', metrics: { inside: 5 } });

    later(3 * DAY);
    await work();
    expect(inbox(ann)).toEqual(['Flow 1', 'Flow 2', 'Better 3']);
    expect(inbox(cat)).toEqual(['Flow 1', 'Flow 2', 'Better 3']);
    expect(inbox(dan)).toEqual(['Flow 1', 'New 2', 'Better 3']);
    expect(inbox(bob)).toEqual(['Flow 1']);
    expect((await results(flow.id)).summary).toMatchObject({ insideNow: 0, completed: 5, allEmailsFinished: 5, accepted: 16 });

    // Stopping for good ends the runs, and turning on again doesn't bring them back.
    const eve = await signUp('eve');
    await work();
    await turnOff(await get(flow.id), 'STOP');
    later(MINUTE);
    flow = await turnOn(await get(flow.id));
    later(10 * DAY);
    await work();
    expect(inbox(eve)).toEqual(['Flow 1']);
    expect(flow.metrics).toMatchObject({ inside: 0, completed: 5 });
  });

  it('3. an empty subject on email 3 is named with its step, and is corrected without touching the other emails', async () => {
    await publication('three');
    let flow = await subject(await welcome('Draft'), 'email_3', '');
    const { body: first } = await call('get', `/automations/${flow.id}/emails/email_1`).expect(200);
    const check = await preflight(flow);
    expect(check).toMatchObject({
      ready: false,
      confirmationId: null,
      issues: [{ code: 'subject_required', stepId: 'email_3', path: 'email.root.props.subject', message: expect.any(String) }],
    });
    expect(check.issues).toHaveLength(1);
    // Nor can it be tested or turned on.
    const refused = await call('post', `/automations/${flow.id}/tests`, { expectedRevision: flow.revision, to: [owner], timing: 'NOW' }).expect(422);
    expect(refused.body).toMatchObject({ code: 'email_not_ready', details: { issues: [{ code: 'subject_required', stepId: 'email_3' }] } });
    await activate(flow, randomUUID()).expect(404);
    expect((await get(flow.id)).state).toBe('DRAFT');

    flow = await subject(flow, 'email_3', 'Now with a subject');
    const { revision: _before, ...content } = first;
    expect((await call('get', `/automations/${flow.id}/emails/email_1`).expect(200)).body).toMatchObject(content);
    flow = await turnOn(flow);
    const reader = await signUp('reader');
    await work();
    later(2 * DAY);
    await work();
    later(3 * DAY);
    await work();
    expect(inbox(reader)).toEqual(['Draft 1', 'Draft 2', 'Now with a subject']);
  });

  it('4. the welcome email that is on has to be replaced or kept, also while it is being sent and readers sign up', async () => {
    await publication('four');
    const oldWelcome = async () => (await call('get', '/welcome-email').expect(200)).body;
    await call('put', '/welcome-email', { enabled: true, subject: 'Old welcome', body: 'Hello and welcome.' }).expect(200);
    const sendOld = async () => {
      while (await welcomes.work());
    };
    const ann = await signUp('ann');
    let flow = await welcome('New');

    const first = await preflight(flow);
    expect(first.conflicts.welcomeEmail).toMatchObject({ choices: ['REPLACE', 'BOTH'], queuedToCancel: 1, sending: 0 });
    expect((await activate(flow, first.confirmationId).expect(422)).body.code).toBe('welcome_policy_required');

    // Turning on fails at the end: the old welcome email is still on and its queue still goes out.
    const all = { audience: 'INCLUDE_LAST_30_DAYS', welcomePolicy: 'REPLACE' };
    await crashing(() => activate(flow, first.confirmationId, all));
    expect(await oldWelcome()).toMatchObject({ enabled: true });
    expect(await get(flow.id)).toMatchObject({ state: 'DRAFT', liveVersion: null });
    await sendOld();
    expect(inbox(ann)).toEqual(['Old welcome']);

    // The old welcome email was sent since the check, so its answer no longer holds.
    const stale = await activate(flow, first.confirmationId, all).expect(409);
    expect(stale.body.code).toBe('preflight_stale');
    // Bob's may have been sent: nobody knows, so he counts as welcomed and gets no second one.
    const bob = await signUp('bob');
    mailbox.failNext(new MailTimeoutError('request', 30_000));
    await sendOld();
    const cat = await signUp('cat');
    let check = await preflight(flow);
    expect(check).toMatchObject({ eligibleRecent: 3, alreadyWelcomed: 2, conflicts: { welcomeEmail: { queuedToCancel: 1 } } });

    // Dan signs up at the same moment: he is either in the old queue, and the answer is stale, or in the new automation.
    const [raced, dan] = await Promise.all([activate(flow, check.confirmationId, all).then((res) => res), signUp('dan')]);
    expect([202, 409]).toContain(raced.status);
    let turnedOn = raced;
    if (raced.status === 409) {
      expect(raced.body.code).toBe('preflight_stale');
      check = await preflight(flow);
      expect(check).toMatchObject({ eligibleRecent: 4, alreadyWelcomed: 2, conflicts: { welcomeEmail: { queuedToCancel: 2 } } });
      turnedOn = await activate(flow, check.confirmationId, all).expect(202);
    }
    flow = turnedOn.body;
    expect(await oldWelcome()).toMatchObject({ enabled: false, subject: 'Old welcome' });
    const eve = await signUp('eve');
    await sendOld();
    await work();
    expect(Object.fromEntries([ann, bob, cat, dan, eve].map((email) => [email.split('-')[0], inbox(email)]))).toEqual({
      ann: ['Old welcome'], bob: [], cat: ['New 1'], dan: ['New 1'], eve: ['New 1'],
    });

    // Both: the old one stays on beside the new one.
    await turnOff(flow, 'STOP');
    later(MINUTE);
    const { body: design } = await call('get', '/welcome-email/design').expect(200);
    await call('patch', '/welcome-email', { enabled: true, revision: design.revision }).expect(200);
    flow = await get(flow.id);
    check = await preflight(flow);
    await activate(flow, check.confirmationId, { welcomePolicy: 'BOTH' }).expect(200);
    expect(await oldWelcome()).toMatchObject({ enabled: true });
    const fay = await signUp('fay');
    await sendOld();
    await work();
    expect(inbox(fay)).toEqual(['Old welcome', 'New 1']);
  });

  it('5. one command, retried after a failure and after a lost answer, turns on one version with one batch', async () => {
    await publication('five');
    const recent = [await signUp('recent'), await signUp('recent'), await signUp('recent')];
    const flow = await welcome('Once');
    const { confirmationId } = await preflight(flow);
    const key = randomUUID();
    const send = () => activate(flow, confirmationId, { audience: 'INCLUDE_LAST_30_DAYS' }, key);
    const saved = async () => {
      const where = { automationId: flow.id };
      return [
        await prisma.automationVersion.count({ where }),
        await prisma.automationActivationGeneration.count({ where }),
        await prisma.automationBatch.count({ where }),
        await prisma.automationCommand.count({ where: { publicationId: pub.id, key } }),
      ];
    };

    await crashing(send);
    expect(await saved()).toEqual([0, 0, 0, 0]);
    await work();
    expect(recent.flatMap(inbox)).toEqual([]);

    // This answer never reaches the client.
    const { body: lost } = await send().expect(202);
    await work();
    // It asks again much later, when the check has expired and the automation was changed.
    later(HOUR);
    await call('patch', `/automations/${flow.id}`, { expectedRevision: lost.revision, name: 'Renamed' }).expect(200);
    const again = await Promise.all([send(), send()]);
    for (const res of again) expect(res).toMatchObject({ status: 202, body: lost });
    expect(await saved()).toEqual([1, 1, 1, 1]);
    await work();
    expect(recent.map(inbox)).toEqual([['Once 1'], ['Once 1'], ['Once 1']]);
    expect((await call('get', `/automations/${flow.id}/operations/${lost.batchId}`).expect(200)).body).toMatchObject({ total: 3, enrolled: 3, status: 'COMPLETED' });
    // The key is only for this request.
    expect((await activate(flow, confirmationId, {}, key).expect(409)).body.code).toBe('idempotency_mismatch');
  });

  it('6. removing the form turns the gift off and keeps its results; a new form lets only new, confirmed readers in', async () => {
    await publication('six');
    const field = (id: string, type: string, label: string) => ({ id, type, label, placeholder: '', required: false, width: 'full', options: [] });
    const makeForm = async (title: string) => {
      const { body: page } = await call('post', '/website/pages', { title }).expect(201);
      const blockId = `form-${randomUUID().slice(0, 8)}`;
      const props = {
        id: blockId, name: title, style: {}, submitLabel: 'Send', layout: 'stacked', theme: {},
        fields: [field('f_email', 'email', 'Email'), field('f_consent', 'checkbox', 'Yes, email me the gift')],
      };
      await call('patch', `/website/pages/${page.id}`, {
        version: page.version, data: { root: { props: { title } }, content: [{ type: 'Form', props }] },
      }).expect(200);
      await publishSite();
      const { body: forms } = await call('get', '/forms').expect(200);
      return { pageId: page.id as string, formId: forms.items.find((form: { blockId: string }) => form.blockId === blockId).id as string };
    };
    let visitors = 0;
    const submit = async (formId: string, email: string, consent = true) => {
      await http()
        .post(`/v1/public/forms/${formId}/submissions`)
        .set('CF-Connecting-IP', `198.51.100.${++visitors}`)
        .send({ values: { f_email: email, f_consent: consent } })
        .expect(201);
      await work();
    };
    const confirm = (email: string) => {
      const notice = mailbox.filter({ to: email }).findLast((mail) => mail.subject === 'Confirm your form request')!;
      const token = /#token=([\w-]+)/.exec(notice.text!)![1];
      return http().post('/v1/public/automation-confirmations').send({ token });
    };

    const [ann, bob, cat, dan, eve] = [await signUp('ann'), await signUp('bob'), await signUp('cat'), await signUp('dan'), await signUp('eve')];
    const old = await makeForm('Free guide');
    let flow: Flow = (await call('post', '/automations', { name: 'Gift', starterKey: 'send-free-gift' }).expect(201)).body;
    const trigger = (formId: string) => ({ type: 'FORM_SUBMITTED' as const, formId, emailFieldId: 'f_email', consentFieldId: 'f_consent' });
    flow = await saveDraft(flow, { ...flow.graph, trigger: trigger(old.formId) });
    // The starter's gift has no link yet.
    expect((await preflight(flow)).issues).toMatchObject([{ code: 'blank_button_link', stepId: 'email_1' }]);
    const { body: email } = await call('get', `/automations/${flow.id}/emails/email_1`).expect(200);
    const design = structuredClone(email.design);
    design.body.content.find((block: { type: string }) => block.type === 'BodyButton').props.href = 'https://example.com/gift';
    design.email.root.props.subject = 'Your gift';
    await call('put', `/automations/${flow.id}/emails/email_1`, { expectedRevision: flow.revision, design }).expect(200);
    flow = await turnOn(await get(flow.id));

    await submit(old.formId, ann);
    await confirm(ann).expect(200);
    await submit(old.formId, bob); // asked, but never confirmed
    await submit(old.formId, cat);
    await work();
    expect(inbox(ann)).toEqual(['Confirm your form request', 'Your gift']);
    expect(inbox(bob)).toEqual(['Confirm your form request']);
    await report('Delivery', ann);
    await report('Open', ann);

    later(MINUTE);
    await call('delete', `/website/pages/${old.pageId}`).expect(204);
    flow = await get(flow.id);
    expect(flow).toMatchObject({
      state: 'OFF', offReason: 'form_page_deleted', attentionReason: 'form_page_deleted', lastForm: { id: old.formId, name: 'Free guide' },
      attention: { summary: expect.stringContaining('page with its form was deleted'), items: [{ kind: 'OFF' }] },
    });
    const kept = { completed: 1, accepted: 1, delivered: 1, opened: 1, openRate: 100 };
    expect(await results(flow.id)).toMatchObject({ health: 'needs_attention', summary: kept });
    // Cat's link from before no longer works.
    expect((await confirm(cat).expect(400)).body.code).toBe('confirmation_invalid');

    const next = await makeForm('New guide');
    await submit(next.formId, dan); // while it is off
    later(MINUTE);
    const { type: _type, ...mapping } = trigger(next.formId);
    const { body: repaired } = await call('post', `/automations/${flow.id}/repair-form`, { expectedRevision: flow.revision, ...mapping }).expect(200);
    expect(repaired).toMatchObject({ state: 'ON', offReason: null, attention: null, liveVersion: { number: 2 }, metrics: { completed: 1 } });

    await submit(next.formId, eve);
    await submit(next.formId, bob, false); // didn't tick the box
    await submit(next.formId, `stranger@${runId}.test`); // not a reader
    await submit(next.formId, ann); // had the gift
    await confirm(eve).expect(200);
    await confirm(ann).expect(200);
    await work();
    expect(inbox(eve)).toEqual(['Confirm your form request', 'Your gift']);
    expect(inbox(bob)).toEqual(['Confirm your form request']);
    expect(inbox(`stranger@${runId}.test`)).toEqual([]);
    expect(inbox(dan)).toEqual([]);
    expect(inbox(ann).filter((text) => text === 'Your gift')).toHaveLength(1);
    expect((await results(flow.id)).summary).toMatchObject({ completed: 2, accepted: 2, delivered: 1, opened: 1 });
  });

  it('leaving and coming back never revives a pending signup, a pending backfill or a running series', async () => {
    await publication('seven');
    const leaveAndReturn = async (email: string) => {
      const { body } = await call('post', `/subscribers/${await subscriberId(email)}/unsubscribe-link`).expect(200);
      await http().post('/v1/public/unsubscribe').send({ token: new URL(body.url).searchParams.get('token') }).expect(204);
      await http().post(`/v1/public/sites/${pub.slug}/subscribe`).send({ email }).expect(204);
    };
    const backfilled = await signUp('backfill');
    const flow = await welcome('Series');
    const { confirmationId } = await preflight(flow);
    switches.AUTOMATIONS_ADMISSION_ENABLED = false;
    try {
      await activate(flow, confirmationId, { audience: 'INCLUDE_LAST_30_DAYS' }).expect(202);
      const pending = await signUp('pending');
      await work();
      await leaveAndReturn(backfilled);
      await leaveAndReturn(pending);
      switches.AUTOMATIONS_ADMISSION_ENABLED = true;
      await work();
      expect([backfilled, pending].map(inbox)).toEqual([[], []]);
    } finally {
      switches.AUTOMATIONS_ADMISSION_ENABLED = true;
    }
    const running = await signUp('running');
    await work();
    await leaveAndReturn(running);
    expect(await inside(flow.id)).toEqual([]);
    later(10 * DAY);
    await work();
    expect(inbox(running)).toEqual(['Series 1']);
    expect((await get(flow.id)).metrics).toMatchObject({ inside: 0, completed: 0 });
  });
});
