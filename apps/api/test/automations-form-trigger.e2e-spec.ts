import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  InMemoryMailTransport,
  MailConnectionError,
  Mailer,
  MailProviderError,
  MailTimeoutError,
  MailTransport,
} from '@nestjs/mail';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { AutomationAdmissionService } from '../src/automations/automation-admission.service.js';
import { AutomationExecutionService } from '../src/automations/automation-execution.service.js';
import { AutomationFormNoticeService } from '../src/automations/automation-form-notice.service.js';
import { AutomationSendingService } from '../src/automations/automation-sending.service.js';
import {
  FORM_EVENT_RETENTION_MS,
  FORM_NOTICE_MAX_AGE_MS,
  globalEmailHash,
  MAX_FORM_PROOFS_PER_ADDRESS_DAY,
  MAX_FORM_PROOFS_PER_IP_HOUR,
  MAX_FORM_PROOFS_PER_PUBLICATION_HOUR,
} from '../src/automations/automation-form-trigger.js';
import { endRunsWithoutConsent } from '../src/automations/automation-reconciliation.js';
import {
  lockAutomationRegistryExclusive,
  lockAutomationRegistryShared,
} from '../src/automations/automation-registry-lock.js';
import {
  AUTOMATIONS_CLOCK,
  ENABLED_TRIGGERS,
} from '../src/automations/automations.service.js';
import type { WorkflowGraph } from '../src/automations/workflow.schemas.js';
import type { Env } from '../src/config/env.js';
import { editorModule } from '../src/documents/editor-source.js';
import { EmailConfig } from '../src/email/email.config.js';
import { EmailEventsService, type SesEvent } from '../src/email/email-events.service.js';
import {
  NewsletterRenderer,
  type WelcomeRenderInput,
} from '../src/email/newsletter-renderer.js';
import { SendPacer } from '../src/email/send-pacer.js';
import { Prisma } from '../src/generated/prisma/client.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';
import { emailHashSql } from '../src/subscribers/do-not-send.js';

const runId = `afrm${Date.now().toString(36)}`;
const origin = process.env.WEB_ORIGIN ?? 'http://localhost:3000';
const MINUTE = 60_000;
const CONFIRM_URL = 'https://app.example.test/automations/confirm';
const GENERIC_INVALID = {
  code: 'confirmation_invalid',
  message: 'This confirmation link is invalid or has expired.',
};

const { createDefaultWorkspace } = await editorModule<{
  createDefaultWorkspace: () => unknown;
}>('components/editor/workspace-defaults.ts');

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
      subject: 'Newsletter',
      preheader: '',
    }),
  renderWelcome: (input: WelcomeRenderInput) =>
    Promise.resolve(
      renderWelcomeEmail(input.welcome, input.publication, input.baseUrl),
    ),
};

interface Block {
  type: string;
  props: Record<string, unknown> & { id: string };
}

function findFormBlock(value: unknown): Block | undefined {
  if (Array.isArray(value)) {
    for (const v of value) {
      const found = findFormBlock(v);
      if (found) return found;
    }
  } else if (value && typeof value === 'object') {
    const node = value as Block;
    if (node.type === 'Form') return node;
    for (const v of Object.values(value)) {
      const found = findFormBlock(v);
      if (found) return found;
    }
  }
  return undefined;
}

function removeFormBlocks(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value
      .filter((item) => !(item && typeof item === 'object' && (item as Block).type === 'Form'))
      .map(removeFormBlocks);
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, removeFormBlocks(v)]),
    );
  }
  return value;
}

function extractToken(text: string): string {
  const match = /#token=([A-Za-z0-9_-]+)/.exec(text);
  if (!match?.[1]) throw new Error(`No confirmation token found in notice text: ${text}`);
  return match[1];
}

describe('Automations FORM_SUBMITTED trigger (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let mailbox: InMemoryMailTransport;
  let noticeWorker: AutomationFormNoticeService;
  let admission: AutomationAdmissionService;
  let execution: AutomationExecutionService;

  let cookie = '';
  let pubA = '';
  let pubB = '';
  let formA = '';
  let tagA = '';
  let tagA2 = '';
  let ipCounter = 1;
  let people = 0;

  let now = new Date();
  const createdAutomations: string[] = [];
  const switches = {
    AUTOMATIONS_FORM_CONFIRMATION_ENABLED: true,
    AUTOMATIONS_FORM_CONFIRMATION_URL: CONFIRM_URL as string | undefined,
    AUTOMATIONS_ADMISSION_ENABLED: true,
    AUTOMATIONS_DISPATCH_ENABLED: true,
  };

  const syncClock = (receivedAt?: string) => {
    if (!receivedAt) return;
    const ts = new Date(receivedAt).getTime();
    if (!Number.isNaN(ts) && ts > now.getTime()) now = new Date(ts);
  };

  const nextIp = () => `198.51.100.${(ipCounter++ % 250) + 1}`;
  const readerEmail = (label: string) => `${label}-${++people}@${runId}.test`;

  const api = (
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    body?: object,
    pubId = pubA,
    headers: Record<string, string> = {},
  ) => {
    const req = request(app.getHttpServer())
      [method](`/v1/publications/${pubId}${path}`)
      .set('Cookie', cookie)
      .set('Origin', origin);
    for (const [k, v] of Object.entries(headers)) req.set(k, v);
    return body !== undefined ? req.send(body) : req;
  };

  const submitForm = (
    formId: string,
    values: Record<string, unknown>,
    opts: { key?: string; trap?: string; ip?: string } = {},
  ) => {
    const req = request(app.getHttpServer())
      .post(`/v1/public/forms/${formId}/submissions`)
      .set('CF-Connecting-IP', opts.ip ?? nextIp());
    if (opts.key) req.set('Idempotency-Key', opts.key);
    return req
      .send({ values, ...(opts.trap !== undefined ? { trap: opts.trap } : {}) })
      .expect((res) => {
        if (typeof res.body?.receivedAt === 'string') syncClock(res.body.receivedAt);
      });
  };

  const confirmToken = (token: string) =>
    request(app.getHttpServer())
      .post('/v1/public/automation-confirmations')
      .send({ token });

  const createActiveReader = (email: string, publicationId = pubA) =>
    prisma.subscriber.create({
      data: { publicationId, email, source: 'WEBSITE', status: 'ACTIVE' },
    });

  async function publishWebsite(pubId = pubA) {
    const site = (await api('get', '/website', undefined, pubId).expect(200)).body;
    await api('post', '/website/publish', { revision: site.revision }, pubId).expect(200);
  }

  /** Creates a published page with a Form block having f_email, f_consent (checkbox), and f_note (text). */
  async function createLiveGiftForm(pubId: string, title: string, formName = 'Free Gift Form', fieldPrefix = 'f') {
    const created = (
      await api('post', '/website/pages', { title }, pubId).expect(201)
    ).body;
    const blockId = `gift-form-${randomUUID().slice(0, 8)}`;
    const pageData = {
      root: { props: { title } },
      content: [
        {
          type: 'Form',
          props: {
            id: blockId,
            name: formName,
            style: {},
            submitLabel: 'Send guide',
            layout: 'stacked',
            theme: {},
            fields: [
              {
                id: `${fieldPrefix}_email`,
                type: 'email',
                label: 'Email address',
                placeholder: 'you@example.com',
                required: true,
                width: 'full',
                options: [],
              },
              {
                id: `${fieldPrefix}_consent`,
                type: 'checkbox',
                label: 'Yes, email me this guide',
                placeholder: '',
                required: false,
                width: 'full',
                options: [],
              },
              {
                id: `${fieldPrefix}_note`,
                type: 'text',
                label: 'Secret note',
                placeholder: '',
                required: false,
                width: 'full',
                options: [],
              },
            ],
          },
        },
      ],
    };
    await api(
      'patch',
      `/website/pages/${created.id}`,
      { version: created.version, data: pageData },
      pubId,
    ).expect(200);
    await publishWebsite(pubId);
    const forms = (await api('get', '/forms', undefined, pubId).expect(200)).body.items;
    const form = forms.find((f: { blockId: string }) => f.blockId === blockId);
    return { formId: form.id as string, pageId: created.id as string, blockId };
  }

  /** Creates, preflights and activates a FORM_SUBMITTED -> ADD_TAG automation via the real API. */
  async function activateFormAutomation(
    pubId: string,
    formId: string,
    tagId: string,
    opts: { reEntry?: 'ONCE' | 'EVERY_TIME'; waitAfterTag?: boolean; gift?: boolean } = {},
  ) {
    const created = (
      await api(
        'post',
        '/automations',
        { name: `Gift flow ${++people}`, ...(opts.gift ? { starterKey: 'welcome-new-readers' } : {}) },
        pubId,
        { 'Idempotency-Key': `create-${randomUUID()}` },
      ).expect(201)
    ).body;

    const steps: WorkflowGraph['steps'] = opts.waitAfterTag
      ? [
          { id: 't1', type: 'ADD_TAG', tagId, next: 'w1' },
          { id: 'w1', type: 'WAIT', amount: 1, unit: 'DAY', next: 'end' },
          { id: 'end', type: 'END' },
        ]
      : [
          { id: 't1', type: 'ADD_TAG', tagId, next: 'end' },
          { id: 'end', type: 'END' },
        ];
    if (opts.gift) {
      const email = (created.graph as WorkflowGraph).steps.find((step) => step.type === 'EMAIL')!;
      steps.splice(0, steps.length,
        { ...email, next: 'paid' },
        { id: 'paid', type: 'CHECK', rule: { type: 'PAID' }, yes: 'wait', no: null },
        { id: 'wait', type: 'WAIT', amount: 1, unit: 'DAY', next: null },
      );
      await api('put', '/mailing-address', {
        address: { street: '18 Test Lane', city: 'Melbourne', region: 'VIC', postalCode: '3175', country: 'Australia' },
      }, pubId).expect(200);
    }

    const saved = (
      await api(
        'put',
        `/automations/${created.id}/draft`,
        {
          expectedRevision: created.revision,
          graph: {
            schemaVersion: 1,
            trigger: {
              type: 'FORM_SUBMITTED',
              formId,
              emailFieldId: 'f_email',
              consentFieldId: 'f_consent',
            },
            audience: { type: 'EVERYONE' },
            reEntry: opts.reEntry ?? 'EVERY_TIME',
            first: steps[0].id,
            steps,
          },
        },
        pubId,
      ).expect(200)
    ).body;
    const expectedRevision = opts.gift
      ? (await api('put', `/automations/${created.id}/emails/${steps[0].id}`, {
          expectedRevision: saved.revision, subject: 'Your free guide',
        }, pubId).expect(200)).body.revision
      : saved.revision;

    const pre = (
      await api(
        'post',
        `/automations/${created.id}/preflight`,
        { expectedRevision, intent: 'ACTIVATE' },
        pubId,
      ).expect(200)
    ).body;
    expect(pre.ready).toBe(true);
    expect(pre.confirmationId).toBeTruthy();

    const act = (
      await api(
        'post',
        `/automations/${created.id}/activate`,
        {
          expectedRevision,
          confirmationId: pre.confirmationId,
          audience: 'FUTURE',
        },
        pubId,
        { 'Idempotency-Key': `act-${randomUUID()}` },
      ).expect(200)
    ).body;
    expect(act.state).toBe('ON');
    createdAutomations.push(act.id);
    return act as { id: string; revision: number; generation: { id: string } };
  }

  async function dispatchLatestNotice(toEmail: string, at = now) {
    const before = mailbox.filter({ to: toEmail }).length;
    while (await noticeWorker.runPass(at)) {
      // drain pending events and queued notices
    }
    const after = mailbox.filter({ to: toEmail });
    expect(after.length).toBeGreaterThan(before);
    const latest = after.at(-1)!;
    return { mail: latest, token: extractToken(latest.text ?? '') };
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .overrideProvider(NewsletterRenderer)
      .useValue(renderer)
      .overrideProvider(ENABLED_TRIGGERS)
      .useValue(new Set(['FORM_SUBMITTED', 'SIGNUP']))
      .overrideProvider(AUTOMATIONS_CLOCK)
      .useValue(() => now)
      .compile();

    const realConfig = moduleRef.get<ConfigService<Env, true>>(ConfigService);
    const originalGet = realConfig.get.bind(realConfig);
    vi.spyOn(realConfig, 'get').mockImplementation(((key: keyof Env, opts?: unknown) => {
      if (key in switches) return switches[key as keyof typeof switches];
      return originalGet(key, opts as { infer: true });
    }) as typeof realConfig.get);

    app = setupApp(moduleRef.createNestApplication({ bodyParser: false }));
    await app.init();

    prisma = app.get(PrismaService);
    mailbox = app.get(EmailConfig).transport as InMemoryMailTransport;
    noticeWorker = app.get(AutomationFormNoticeService);
    admission = app.get(AutomationAdmissionService);
    execution = app.get(AutomationExecutionService);

    const signup = await request(app.getHttpServer())
      .post('/v1/auth/signup')
      .send({
        email: `owner@${runId}.test`,
        password: 'a-long-enough-password',
        name: 'Owner',
      })
      .expect(201);
    const access = (signup.headers['set-cookie'] as unknown as string[]).find(
      (c) => c.startsWith('mb_access='),
    )!;
    cookie = access.split(';')[0];

    const mkPub = async (suffix: string) => {
      const { body } = await request(app.getHttpServer())
        .post('/v1/publications')
        .set('Cookie', cookie)
        .set('Origin', origin)
        .send({ name: `${runId} ${suffix}`, slug: `${runId}-${suffix}` })
        .expect(201);
      await api('post', '/website', undefined, body.id).expect(201);
      return body.id as string;
    };

    pubA = await mkPub('alpha');
    pubB = await mkPub('beta');
    tagA = (await prisma.tag.create({ data: { publicationId: pubA, name: 'Gift Sent' } })).id;
    tagA2 = (await prisma.tag.create({ data: { publicationId: pubA, name: 'Second Tag' } })).id;
    const f = await createLiveGiftForm(pubA, 'Free Guide', 'Free Guide Form');
    formA = f.formId;
  });

  afterAll(async () => {
    if (!app) return;
    await prisma.automationFormThrottleEvent.deleteMany({
      where: { publicationId: { in: [pubA, pubB] } },
    });
    await prisma.publication.deleteMany({ where: { slug: { startsWith: runId } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${runId}.test` } } });
    await app.close();
  });

  beforeEach(() => {
    now = new Date();
    switches.AUTOMATIONS_FORM_CONFIRMATION_ENABLED = true;
    switches.AUTOMATIONS_FORM_CONFIRMATION_URL = CONFIRM_URL;
    switches.AUTOMATIONS_ADMISSION_ENABLED = true;
    switches.AUTOMATIONS_DISPATCH_ENABLED = true;
  });

  afterEach(async () => {
    if (createdAutomations.length) {
      await prisma.automation.updateMany({
        where: { id: { in: createdAutomations.splice(0) } },
        data: { deletedAt: now, state: 'OFF' },
      });
    }
    await prisma.automationFormEvent.deleteMany({
      where: { publicationId: { in: [pubA, pubB] }, status: 'PENDING' },
    });
    await prisma.automationFormProof.deleteMany({
      where: { publicationId: { in: [pubA, pubB] }, status: 'QUEUED' },
    });
    await prisma.automationSignal.deleteMany({
      where: { publicationId: { in: [pubA, pubB] }, status: 'PENDING' },
    });
    await prisma.automationFormThrottleEvent.deleteMany({
      where: { publicationId: { in: [pubA, pubB] } },
    });
  });

  it('gates preflight, queuing and confirmation behind switch and non-empty confirmation URL', async () => {
    const created = (
      await api(
        'post',
        '/automations',
        { name: 'Gated Gift' },
        pubA,
        { 'Idempotency-Key': `gate-${randomUUID()}` },
      ).expect(201)
    ).body;
    const saved = (
      await api(
        'put',
        `/automations/${created.id}/draft`,
        {
          expectedRevision: created.revision,
          graph: {
            schemaVersion: 1,
            trigger: {
              type: 'FORM_SUBMITTED',
              formId: formA,
              emailFieldId: 'f_email',
              consentFieldId: 'f_consent',
            },
            audience: { type: 'EVERYONE' },
            reEntry: 'ONCE',
            first: 't1',
            steps: [{ id: 't1', type: 'ADD_TAG', tagId: tagA, next: null }],
          },
        },
        pubA,
      ).expect(200)
    ).body;

    // 1. Switch off -> preflight returns form_identity_unavailable
    switches.AUTOMATIONS_FORM_CONFIRMATION_ENABLED = false;
    const offPre = (
      await api(
        'post',
        `/automations/${created.id}/preflight`,
        { expectedRevision: saved.revision, intent: 'ACTIVATE' },
        pubA,
      ).expect(200)
    ).body;
    expect(offPre.ready).toBe(false);
    expect(offPre.issues.map((i: { code: string }) => i.code)).toContain(
      'form_identity_unavailable',
    );
    const offCat = (await api('get', '/automations/catalog').expect(200)).body;
    expect(offCat.capabilities.formConfirmationEnabled).toBe(false);

    // 2. Switch on, URL empty -> treated as not configured (form_identity_unavailable)
    switches.AUTOMATIONS_FORM_CONFIRMATION_ENABLED = true;
    switches.AUTOMATIONS_FORM_CONFIRMATION_URL = undefined;
    const noUrlPre = (
      await api(
        'post',
        `/automations/${created.id}/preflight`,
        { expectedRevision: saved.revision, intent: 'ACTIVATE' },
        pubA,
      ).expect(200)
    ).body;
    expect(noUrlPre.ready).toBe(false);
    expect(noUrlPre.issues.map((i: { code: string }) => i.code)).toContain(
      'form_identity_unavailable',
    );

    // 3. Both on -> activate, then turn switch off and verify no event/notice is queued and proofs are rejected.
    switches.AUTOMATIONS_FORM_CONFIRMATION_URL = CONFIRM_URL;
    await activateFormAutomation(pubA, formA, tagA);
    const sub = await createActiveReader(readerEmail('gated'));

    await submitForm(formA, {
      f_email: sub.email,
      f_consent: true,
      f_note: 'Private answer that must never leak',
    }).expect(201);
    const { token } = await dispatchLatestNotice(sub.email);

    switches.AUTOMATIONS_FORM_CONFIRMATION_ENABLED = false;
    const sub2 = await createActiveReader(readerEmail('gated2'));
    const offSubmit = await submitForm(formA, {
      f_email: sub2.email,
      f_consent: true,
      f_note: 'none',
    }).expect(201);
    expect(
      await prisma.automationFormEvent.count({ where: { submissionId: offSubmit.body.id } }),
    ).toBe(0);
    expect(
      await prisma.automationFormProof.count({ where: { subscriberId: sub2.id } }),
    ).toBe(0);

    const rejected = await confirmToken(token).expect(400);
    expect(rejected.headers['cache-control']).toBe('no-store');
    expect(rejected.body).toEqual(GENERIC_INVALID);
  });

  it('completes end-to-end verified enrollment, never leaks form answers, and rejects spoofed/unconfirmed addresses', async () => {
    await activateFormAutomation(pubA, formA, tagA);
    const alice = await createActiveReader(readerEmail('alice'));
    const bob = await createActiveReader(readerEmail('bob'));
    const secretAnswer = 'SUPER-PRIVATE-FORM-ANSWER-999';

    // Spoofed submission for Bob: someone enters Bob's email, Bob never clicks confirm.
    const spoofRes = await submitForm(formA, {
      f_email: bob.email,
      f_consent: true,
      f_note: secretAnswer,
    }).expect(201);
    expect(spoofRes.body).toEqual({
      id: expect.any(String),
      receivedAt: expect.any(String),
    });

    // Respects AUTOMATIONS_DISPATCH_ENABLED=false: event converts to proof, but nothing leaves.
    switches.AUTOMATIONS_DISPATCH_ENABLED = false;
    await noticeWorker.runPass(now);
    expect(mailbox.filter({ to: bob.email })).toHaveLength(0);
    expect(
      (await prisma.automationFormProof.findFirstOrThrow({ where: { subscriberId: bob.id } }))
        .status,
    ).toBe('QUEUED');

    // Turn dispatch on: notice goes out, plain English, no form answers, only digest stored.
    switches.AUTOMATIONS_DISPATCH_ENABLED = true;
    const { mail: bobMail, token: bobToken } = await dispatchLatestNotice(bob.email);
    expect(bobMail.text).not.toContain(secretAnswer);
    expect(bobMail.html).toBeUndefined();
    const bobProof = await prisma.automationFormProof.findFirstOrThrow({
      where: { subscriberId: bob.id },
    });
    expect(bobProof.status).toBe('SENT');
    expect(bobProof.tokenHash).toHaveLength(64);
    expect(bobProof.tokenHash).not.toContain(bobToken);

    // Bob does NOT confirm -> admission finds zero signals, Bob is NEVER enrolled!
    await admission.runPass(now);
    expect(
      await prisma.automationEnrollment.count({ where: { subscriberId: bob.id } }),
    ).toBe(0);

    // Alice submits AND confirms -> enrolled and tagged!
    await submitForm(formA, {
      f_email: alice.email,
      f_consent: true,
      f_note: secretAnswer,
    }).expect(201);
    const { token: aliceToken } = await dispatchLatestNotice(alice.email);

    // Scanner GET must never consume the proof.
    await request(app.getHttpServer())
      .get(`/v1/public/automation-confirmations?token=${aliceToken}`)
      .expect(404);
    const stillSent = await prisma.automationFormProof.findFirstOrThrow({
      where: { subscriberId: alice.id },
    });
    expect(stillSent.status).toBe('SENT');

    // Explicit POST consumes proof and creates signal in one transaction.
    const confirmed = await confirmToken(aliceToken).expect(200);
    expect(confirmed.headers['cache-control']).toBe('no-store');
    expect(confirmed.body).toEqual({ confirmed: true });
    expect(JSON.stringify(confirmed.body)).not.toContain(alice.email);
    expect(JSON.stringify(confirmed.body)).not.toContain(alice.id);
    expect(JSON.stringify(confirmed.body)).not.toContain(aliceToken);

    const consumed = await prisma.automationFormProof.findFirstOrThrow({
      where: { subscriberId: alice.id },
      include: { targets: true },
    });
    expect(consumed.status).toBe('CONSUMED');
    expect(consumed.tokenHash).toBeNull();
    expect(consumed.targets[0]?.signalId).toBeTruthy();

    expect(await admission.runPass(now)).toBe(1);
    expect(await execution.runPass(now)).toBe(1);
    const aliceTag = await prisma.subscriberTag.findFirst({
      where: { publicationId: pubA, subscriberId: alice.id, tagId: tagA },
    });
    expect(aliceTag).toBeTruthy();
    expect(
      await prisma.automationEnrollment.count({ where: { subscriberId: bob.id } }),
    ).toBe(0);
  });

  it('keeps pre-publish form submissions and verification proofs pinned to the original version', async () => {
    const live = await activateFormAutomation(pubA, formA, tagA);
    const event = await createActiveReader(readerEmail('event-before-publish'));
    const proof = await createActiveReader(readerEmail('proof-before-publish'));
    const later = await createActiveReader(readerEmail('submission-after-publish'));
    const submit = (email: string) => submitForm(formA, { f_email: email, f_consent: true, f_note: 'Example' }).expect(201);
    await submit(proof.email);
    const { token } = await dispatchLatestNotice(proof.email);
    await submit(event.email);

    const { body } = await api('get', `/automations/${live.id}`).expect(200);
    body.graph.steps.find((step: { id: string }) => step.id === 't1').tagId = tagA2;
    const { body: draft } = await api('put', `/automations/${live.id}/draft`, {
      expectedRevision: live.revision, graph: body.graph,
    }).expect(200);
    const { body: preview } = await api('post', `/automations/${live.id}/preflight`, {
      expectedRevision: draft.revision, intent: 'PUBLISH_CHANGES',
    }).expect(200);
    await api('post', `/automations/${live.id}/changes`, {
      expectedRevision: draft.revision, confirmationId: preview.confirmationId, scope: 'NEW_ONLY',
    }, pubA, { 'Idempotency-Key': randomUUID() }).expect(200);

    await confirmToken(token).expect(200);
    await confirmToken((await dispatchLatestNotice(event.email)).token).expect(200);
    await submit(later.email);
    await confirmToken((await dispatchLatestNotice(later.email)).token).expect(200);
    await admission.runPass(now);
    await execution.runPass(now);
    expect(await prisma.subscriberTag.findMany({
      where: { publicationId: pubA, subscriberId: { in: [proof.id, event.id, later.id] } },
      select: { subscriberId: true, tagId: true },
    })).toEqual(expect.arrayContaining([
      { subscriberId: proof.id, tagId: tagA },
      { subscriberId: event.id, tagId: tagA },
      { subscriberId: later.id, tagId: tagA2 },
    ]));
  });

  it('invalidates pre-publish form proofs on turn-off FINISH and refuses undo when the prior form is no longer live', async () => {
    const live = await activateFormAutomation(pubA, formA, tagA);
    const reader = await createActiveReader(readerEmail('proof-before-finish'));
    await submitForm(formA, { f_email: reader.email, f_consent: true, f_note: 'Example' }).expect(201);
    const { token } = await dispatchLatestNotice(reader.email);

    // Switch trigger to SIGNUP via PUBLISH_CHANGES, leaving gen 1 as a retired pinned FORM_SUBMITTED generation.
    const { body: detail } = await api('get', `/automations/${live.id}`).expect(200);
    const switchedGraph = { ...detail.graph, trigger: { type: 'SIGNUP' } };
    const { body: draft } = await api('put', `/automations/${live.id}/draft`, {
      expectedRevision: live.revision, graph: switchedGraph,
    }).expect(200);
    const { body: preview } = await api('post', `/automations/${live.id}/preflight`, {
      expectedRevision: draft.revision, intent: 'PUBLISH_CHANGES',
    }).expect(200);
    const { body: published } = await api('post', `/automations/${live.id}/changes`, {
      expectedRevision: draft.revision, confirmationId: preview.confirmationId, scope: 'NEW_ONLY',
    }, pubA, { 'Idempotency-Key': randomUUID() }).expect(200);

    // Remove the prior form, then try to undo back to FORM_SUBMITTED -> must refuse with 409 undo_conflict.
    await prisma.form.update({ where: { id: formA }, data: { isLive: false } });
    try {
      const undoRes = await api('post', `/automations/${live.id}/undo`, {
        token: published.undo.token, expectedRevision: published.revision,
      }, pubA, { 'Idempotency-Key': randomUUID() }).expect(409);
      expect(undoRes.body.code).toBe('undo_conflict');
    } finally {
      await prisma.form.update({ where: { id: formA }, data: { isLive: true } });
    }

    // Turn off with FINISH -> must immediately invalidate the retired pinned generation's form proof.
    await api('post', `/automations/${live.id}/turn-off`, {
      expectedRevision: published.revision, mode: 'FINISH',
    }, pubA, { 'Idempotency-Key': randomUUID() }).expect(200);
    const proofRow = await prisma.automationFormProof.findFirstOrThrow({
      where: { publicationId: pubA, subscriberId: reader.id },
      include: { targets: true },
    });
    expect(proofRow.status).toBe('INVALIDATED');
    expect(proofRow.targets[0].invalidatedReason).toBe('generation_closed');
    await confirmToken(token).expect(400);
  });

  it('sends ONE verification notice when two automations share a form and confirms only still-valid targets (Finding 5)', async () => {
    const flow1 = await activateFormAutomation(pubA, formA, tagA);
    const flow2 = await activateFormAutomation(pubA, formA, tagA2);

    // Case A: Both automations stay active -> 1 email, 1 proof with 2 targets, 2 signals on confirm!
    const bothReader = await createActiveReader(readerEmail('multi-both'));
    await submitForm(formA, {
      f_email: bothReader.email,
      f_consent: true,
      f_note: 'both',
    }).expect(201);
    const { token: bothToken } = await dispatchLatestNotice(bothReader.email, now);
    expect(mailbox.filter({ to: bothReader.email })).toHaveLength(1);

    const proof = await prisma.automationFormProof.findFirstOrThrow({
      where: { subscriberId: bothReader.id },
      include: { targets: true },
    });
    expect(proof.targets).toHaveLength(2);

    await confirmToken(bothToken).expect(200);
    expect(
      await prisma.automationSignal.count({
        where: { publicationId: pubA, subscriberId: bothReader.id },
      }),
    ).toBe(2);
    expect(await admission.runPass(now)).toBe(2);
    expect(await execution.runPass(now)).toBe(2);
    expect(
      await prisma.subscriberTag.count({ where: { publicationId: pubA, subscriberId: bothReader.id } }),
    ).toBe(2);

    // Case B: Flow 1 closes before confirm while Flow 2 stays open -> 200, signal ONLY for Flow 2!
    const partialReader = await createActiveReader(readerEmail('multi-partial'));
    await submitForm(formA, {
      f_email: partialReader.email,
      f_consent: true,
      f_note: 'partial',
    }).expect(201);
    const { token: partialToken } = await dispatchLatestNotice(partialReader.email, now);
    expect(mailbox.filter({ to: partialReader.email })).toHaveLength(1);

    await prisma.automationActivationGeneration.update({
      where: { id: flow1.generation.id },
      data: { closedAt: now, draining: true },
    });
    await prisma.automation.update({ where: { id: flow1.id }, data: { state: 'OFF' } });

    await confirmToken(partialToken).expect(200);
    const partialSignals = await prisma.automationSignal.findMany({
      where: { publicationId: pubA, subscriberId: partialReader.id },
      select: { automationId: true },
    });
    expect(partialSignals).toEqual([{ automationId: flow2.id }]);

    // Case C: Both automations close before confirm -> generic 400 confirmation_invalid, 0 signals!
    const noneReader = await createActiveReader(readerEmail('multi-none'));
    await submitForm(formA, {
      f_email: noneReader.email,
      f_consent: true,
      f_note: 'none',
    }).expect(201);
    const { token: noneToken } = await dispatchLatestNotice(noneReader.email, now);

    await prisma.automationActivationGeneration.update({
      where: { id: flow2.generation.id },
      data: { closedAt: now, draining: true },
    });
    await prisma.automation.update({ where: { id: flow2.id }, data: { state: 'OFF' } });

    const noneRes = await confirmToken(noneToken).expect(400);
    expect(noneRes.headers['cache-control']).toBe('no-store');
    expect(noneRes.body).toEqual(GENERIC_INVALID);
    expect(
      await prisma.automationSignal.count({
        where: { publicationId: pubA, subscriberId: noneReader.id },
      }),
    ).toBe(0);
  });

  it('keeps public submit uniform without registry lock, isolates capture failures, and handles unmatched/trap/duplicate/closed (Findings 2, 6, 7, 8)', async () => {
    const flow = await activateFormAutomation(pubA, formA, tagA);
    const active = await createActiveReader(readerEmail('match'));
    const unsub = await prisma.subscriber.create({
      data: {
        publicationId: pubA,
        email: readerEmail('unsub'),
        source: 'WEBSITE',
        status: 'UNSUBSCRIBED',
      },
    });
    const suppressed = await createActiveReader(readerEmail('dns'));
    await prisma.$executeRaw`
      INSERT INTO do_not_send (publication_id, email_hash, reason)
      VALUES (${pubA}::uuid, ${emailHashSql(Prisma.sql`${pubA}::uuid`, Prisma.sql`${suppressed.email}`)}, 'SUPPRESSED'::"SubscriberStatus")`;
    const wrongPub = await createActiveReader(readerEmail('otherpub'), pubB);
    const unknownAddr = readerEmail('stranger');

    // Proof that FormsService.submit takes NO registry lock: hold exclusive registry lock in another
    // transaction while submitting — submit must finish immediately while the lock is still held!
    let releaseLock!: () => void;
    const lockHeld = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    let lockAcquired!: () => void;
    const acquired = new Promise<void>((resolve) => {
      lockAcquired = resolve;
    });
    const holder = prisma.$transaction(async (tx) => {
      await lockAutomationRegistryExclusive(tx, pubA);
      lockAcquired();
      await lockHeld;
    });
    await acquired;
    const whileLockedRes = await submitForm(formA, {
      f_email: unknownAddr,
      f_consent: true,
      f_note: 'No registry lock needed',
    }).expect(201);
    releaseLock();
    await holder;

    // Uniform event row inserted for unknown address too (subscriberId: null, no subscriber created).
    const unknownEvent = await prisma.automationFormEvent.findFirstOrThrow({
      where: { submissionId: whileLockedRes.body.id },
    });
    expect(unknownEvent.subscriberId).toBeNull();
    expect(unknownEvent.consentEpoch).toBeNull();
    expect(
      await prisma.subscriber.findUnique({
        where: { publicationId_email: { publicationId: pubA, email: unknownAddr } },
      }),
    ).toBeNull();

    // Missing opt-in, unsubscribed, do-not-send, wrong-pub, trap -> 0 proofs created by worker.
    await submitForm(formA, { f_email: active.email, f_consent: false, f_note: 'no optin' }).expect(201);
    await submitForm(formA, { f_email: unsub.email, f_consent: true, f_note: 'unsub' }).expect(201);
    await submitForm(formA, { f_email: suppressed.email, f_consent: true, f_note: 'dns' }).expect(201);
    await submitForm(formA, { f_email: wrongPub.email, f_consent: true, f_note: 'other' }).expect(201);
    await submitForm(
      formA,
      { f_email: active.email, f_consent: true, f_note: 'bot' },
      { trap: 'spam' },
    ).expect(201);

    await noticeWorker.processEvents(now);
    expect(
      await prisma.automationFormProof.count({
        where: { targets: { some: { automationId: flow.id } } },
      }),
    ).toBe(0);
    expect(
      (await prisma.subscriber.findUniqueOrThrow({ where: { id: unsub.id } })).status,
    ).toBe('UNSUBSCRIBED');

    // Duplicate Idempotency-Key retry produces only ONE event and ONE proof.
    const idemKey = `dup-key-${randomUUID()}`;
    const first = await submitForm(
      formA,
      { f_email: active.email, f_consent: true, f_note: 'First' },
      { key: idemKey },
    ).expect(201);
    const retry = await submitForm(
      formA,
      { f_email: active.email, f_consent: true, f_note: 'First' },
      { key: idemKey },
    ).expect(200);
    expect(retry.body.id).toBe(first.body.id);
    await noticeWorker.processEvents(now);
    expect(
      await prisma.automationFormProof.count({ where: { submissionId: first.body.id } }),
    ).toBe(1);

    // Failure inside automation event capture must NEVER fail an ordinary submission (savepoint rollback).
    await prisma.$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION fail_form_event_once() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'simulated event capture failure';
      END;
      $$ LANGUAGE plpgsql;
      CREATE TRIGGER trg_fail_form_event_test
        BEFORE INSERT ON automation_form_events
        FOR EACH ROW EXECUTE FUNCTION fail_form_event_once();
    `);
    try {
      const contactRes = await submitForm(formA, {
        f_email: active.email,
        f_consent: true,
        f_note: 'Important contact inquiry',
      }).expect(201);
      expect(
        await prisma.formSubmission.findUnique({ where: { id: contactRes.body.id } }),
      ).toBeTruthy();
    } finally {
      await prisma.$executeRawUnsafe(`
        DROP TRIGGER IF EXISTS trg_fail_form_event_test ON automation_form_events;
        DROP FUNCTION IF EXISTS fail_form_event_once();
      `);
    }

    // Closed form returns 409 form_closed and does NOT turn off the automation.
    await api('patch', `/forms/${formA}`, { acceptingSubmissions: false }).expect(200);
    await submitForm(formA, { f_email: active.email, f_consent: true, f_note: 'Closed' }).expect(409);
    expect(await noticeWorker.reconcileForms(now)).toBe(0);
    expect((await api('get', `/automations/${flow.id}`).expect(200)).body.state).toBe('ON');
    await api('patch', `/forms/${formA}`, { acceptingSubmissions: true }).expect(200);
  });

  it('rejects expired, reused, tampered, wrong-purpose and malformed bodies with one generic answer + no-store, and handles concurrent confirmations (Finding 11)', async () => {
    const flow = await activateFormAutomation(pubA, formA, tagA);
    const sub1 = await createActiveReader(readerEmail('exp'));
    const sub2 = await createActiveReader(readerEmail('race'));
    const sub3 = await createActiveReader(readerEmail('purpose'));

    // Malformed bodies (Finding 11): every invalid body gets confirmation_invalid + Cache-Control: no-store!
    for (const badBody of [{}, { token: '' }, { token: 123 }, { token: 'abc', extra: true }]) {
      const badRes = await request(app.getHttpServer())
        .post('/v1/public/automation-confirmations')
        .send(badBody)
        .expect(400);
      expect(badRes.headers['cache-control']).toBe('no-store');
      expect(badRes.body).toEqual(GENERIC_INVALID);
    }

    // Expired proof (30m + 1s later)
    await submitForm(formA, { f_email: sub1.email, f_consent: true, f_note: 'x' }).expect(201);
    const { token: expToken } = await dispatchLatestNotice(sub1.email, now);
    now = new Date(now.getTime() + 30 * MINUTE + 1000);
    const expRes = await confirmToken(expToken).expect(400);
    expect(expRes.headers['cache-control']).toBe('no-store');
    expect(expRes.body).toEqual(GENERIC_INVALID);
    const expProof = await prisma.automationFormProof.findFirstOrThrow({
      where: { subscriberId: sub1.id },
    });
    expect(expProof.status).toBe('INVALIDATED');
    expect(expProof.invalidatedReason).toBe('expired');

    // Tampered proof
    const tampered = await confirmToken(`${expToken}tampered`).expect(400);
    expect(tampered.headers['cache-control']).toBe('no-store');
    expect(tampered.body).toEqual(GENERIC_INVALID);

    // Wrong purpose
    await submitForm(formA, { f_email: sub3.email, f_consent: true, f_note: 'x' }).expect(201);
    const { token: wrongPurposeToken } = await dispatchLatestNotice(sub3.email, now);
    await prisma.automationFormProof.updateMany({
      where: { subscriberId: sub3.id },
      data: { purpose: 'OTHER_PURPOSE' },
    });
    const wrongPurposeRes = await confirmToken(wrongPurposeToken).expect(400);
    expect(wrongPurposeRes.body).toEqual(GENERIC_INVALID);

    // Concurrent confirmation race + reuse
    await submitForm(formA, { f_email: sub2.email, f_consent: true, f_note: 'x' }).expect(201);
    const { token: raceToken } = await dispatchLatestNotice(sub2.email, now);
    const [r1, r2, r3] = await Promise.all([
      confirmToken(raceToken),
      confirmToken(raceToken),
      confirmToken(raceToken),
    ]);
    expect([r1.status, r2.status, r3.status].toSorted((a, b) => a - b)).toEqual([200, 400, 400]);
    for (const r of [r1, r2, r3].filter((x) => x.status === 400)) {
      expect(r.headers['cache-control']).toBe('no-store');
      expect(r.body).toEqual(GENERIC_INVALID);
    }
    expect(
      await prisma.automationSignal.count({
        where: { publicationId: pubA, automationId: flow.id, subscriberId: sub2.id },
      }),
    ).toBe(1);

    const reused = await confirmToken(raceToken).expect(400);
    expect(reused.body).toEqual(GENERIC_INVALID);
  });

  it('invalidates outstanding proofs on unsubscribe -> resubscribe (both QUEUED and SENT)', async () => {
    await activateFormAutomation(pubA, formA, tagA);
    const sentReader = await createActiveReader(readerEmail('unsub-sent'));
    const queuedReader = await createActiveReader(readerEmail('unsub-queued'));

    await submitForm(formA, { f_email: sentReader.email, f_consent: true, f_note: 'a' }).expect(201);
    const { token: sentToken } = await dispatchLatestNotice(sentReader.email, now);

    await submitForm(formA, { f_email: queuedReader.email, f_consent: true, f_note: 'b' }).expect(201);
    await noticeWorker.processEvents(now);

    for (const r of [sentReader, queuedReader]) {
      await prisma.$transaction(async (tx) => {
        await tx.subscriber.update({
          where: { id: r.id },
          data: { status: 'UNSUBSCRIBED', unsubscribedAt: now },
        });
        await endRunsWithoutConsent(tx, [r.id], now);
      });
      await prisma.subscriber.update({
        where: { id: r.id },
        data: { status: 'ACTIVE', unsubscribedAt: null },
      });
    }

    const res = await confirmToken(sentToken).expect(400);
    expect(res.body).toEqual(GENERIC_INVALID);
    expect(
      (await prisma.automationFormProof.findFirstOrThrow({ where: { subscriberId: sentReader.id } }))
        .status,
    ).toBe('INVALIDATED');

    const mailsBefore = mailbox.filter({ to: queuedReader.email }).length;
    await noticeWorker.runPass(now);
    expect(mailbox.filter({ to: queuedReader.email }).length).toBe(mailsBefore);
    expect(
      (await prisma.automationFormProof.findFirstOrThrow({ where: { subscriberId: queuedReader.id } }))
        .status,
    ).toBe('INVALIDATED');
  });

  it('enforces persistent throttles surviving deletion and charges IP allowance on unmatched events (Findings 6, 7)', async () => {
    const tagB = (await prisma.tag.create({ data: { publicationId: pubB, name: 'Gift B' } })).id;
    const { formId: formB } = await createLiveGiftForm(pubB, 'Beta Gift', 'Beta Form');
    await activateFormAutomation(pubA, formA, tagA);
    await activateFormAutomation(pubB, formB, tagB);

    // 1. Address throttle across publications (5/day), surviving deletion of submissions!
    const sharedEmail = readerEmail('throttled-addr');
    await createActiveReader(sharedEmail, pubA);
    await createActiveReader(sharedEmail, pubB);
    const createdSubIds: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const r = await submitForm(formA, { f_email: sharedEmail, f_consent: true, f_note: `a${i}` }).expect(201);
      createdSubIds.push(r.body.id);
    }
    for (let i = 0; i < 2; i += 1) {
      const r = await submitForm(formB, { f_email: sharedEmail, f_consent: true, f_note: `b${i}` }).expect(201);
      createdSubIds.push(r.body.id);
    }
    await noticeWorker.processEvents(now);
    expect(
      await prisma.automationFormProof.count({ where: { subscriber: { email: sharedEmail } } }),
    ).toBe(MAX_FORM_PROOFS_PER_ADDRESS_DAY);

    // Delete all 5 prior submissions (cascading their proofs) — throttle ledger MUST survive!
    await prisma.formSubmission.deleteMany({ where: { id: { in: createdSubIds } } });
    expect(
      await prisma.automationFormProof.count({ where: { subscriber: { email: sharedEmail } } }),
    ).toBe(0);

    const sixth = await submitForm(formB, {
      f_email: sharedEmail,
      f_consent: true,
      f_note: 'b-over',
    }).expect(201);
    await noticeWorker.processEvents(now);
    expect(
      await prisma.automationFormProof.count({ where: { submissionId: sixth.body.id } }),
    ).toBe(0);

    // 2. IP throttle (10/hour) charged for EVERY opted-in event, even unmatched strangers!
    const floodIp = '203.0.113.77';
    for (let i = 0; i < MAX_FORM_PROOFS_PER_IP_HOUR; i += 1) {
      await submitForm(
        formA,
        { f_email: readerEmail(`stranger-ip-${i}`), f_consent: true, f_note: 'probe' },
        { ip: floodIp },
      ).expect(201);
    }
    await noticeWorker.processEvents(now);
    // 11th request from same IP is an actual ACTIVE reader -> must STILL be IP-throttled!
    const realReader = await createActiveReader(readerEmail('ip-after-strangers'), pubA);
    const overIpRes = await submitForm(
      formA,
      { f_email: realReader.email, f_consent: true, f_note: 'real' },
      { ip: floodIp },
    ).expect(201);
    await noticeWorker.processEvents(now);
    expect(
      await prisma.automationFormProof.count({ where: { submissionId: overIpRes.body.id } }),
    ).toBe(0);

    // 3. Publication throttle (60/hour) from persistent ledger
    const existingPubB = await prisma.automationFormThrottleEvent.count({
      where: { kind: 'PUB_NOTICE', keyHash: pubB },
    });
    await prisma.automationFormThrottleEvent.createMany({
      data: Array.from({ length: MAX_FORM_PROOFS_PER_PUBLICATION_HOUR - existingPubB }, () => ({
        kind: 'PUB_NOTICE' as const,
        publicationId: pubB,
        keyHash: pubB,
        createdAt: now,
      })),
    });
    const pubCapReader = await createActiveReader(readerEmail('pub-over'), pubB);
    const pubCapRes = await submitForm(formB, {
      f_email: pubCapReader.email,
      f_consent: true,
      f_note: 'cap',
    }).expect(201);
    await noticeWorker.processEvents(now);
    expect(
      await prisma.automationFormProof.count({ where: { submissionId: pubCapRes.body.id } }),
    ).toBe(0);
  });

  it('expires stale events/queued notices after 1 hour and rechecks address allowance at dispatch (Finding 10)', async () => {
    await activateFormAutomation(pubA, formA, tagA);

    // 1. Stale PENDING event > 1h old expires without creating a proof.
    const staleEventReader = await createActiveReader(readerEmail('stale-ev'));
    const evSub = await submitForm(formA, {
      f_email: staleEventReader.email,
      f_consent: true,
      f_note: 'old-event',
    }).expect(201);
    const staleEv = await prisma.automationFormEvent.findFirstOrThrow({
      where: { submissionId: evSub.body.id },
      select: { id: true },
    });
    const afterOneHour = new Date(now.getTime() + FORM_NOTICE_MAX_AGE_MS + 1000);
    await noticeWorker.processEvents(afterOneHour);
    expect(
      await prisma.automationFormEvent.findUniqueOrThrow({ where: { id: staleEv.id } }),
    ).toMatchObject({
      status: 'EXPIRED',
      subscriberId: null,
      emailHash: null,
      submissionId: null,
    });
    expect(
      await prisma.automationFormProof.count({ where: { submissionId: evSub.body.id } }),
    ).toBe(0);

    // 2. Stale QUEUED proof > 1h since submission expires before dispatch and sends nothing.
    const staleProofReader = await createActiveReader(readerEmail('stale-proof'));
    const proofSub = await submitForm(formA, {
      f_email: staleProofReader.email,
      f_consent: true,
      f_note: 'old-proof',
    }).expect(201);
    switches.AUTOMATIONS_DISPATCH_ENABLED = false;
    await noticeWorker.runPass(now);
    switches.AUTOMATIONS_DISPATCH_ENABLED = true;
    await noticeWorker.dispatchNext(afterOneHour);
    const expiredProof = await prisma.automationFormProof.findFirstOrThrow({
      where: { submissionId: proofSub.body.id },
    });
    expect(expiredProof.status).toBe('INVALIDATED');
    expect(expiredProof.invalidatedReason).toBe('expired_before_dispatch');
    expect(mailbox.filter({ to: staleProofReader.email })).toHaveLength(0);

    // 3. Address allowance rechecked at dispatch: 5 ADDR_SENT already recorded -> 6th QUEUED proof is invalidated!
    const addrReader = await createActiveReader(readerEmail('dispatch-cap'));
    const addrSub = await submitForm(formA, {
      f_email: addrReader.email,
      f_consent: true,
      f_note: 'dispatch-cap',
    }).expect(201);
    await noticeWorker.processEvents(now);
    const emailHashHex = globalEmailHash(addrReader.email).toString('hex');
    await prisma.automationFormThrottleEvent.createMany({
      data: Array.from({ length: MAX_FORM_PROOFS_PER_ADDRESS_DAY }, () => ({
        kind: 'ADDR_SENT' as const,
        publicationId: pubA,
        keyHash: emailHashHex,
        createdAt: now,
      })),
    });
    await noticeWorker.dispatchNext(now);
    const throttledAtDispatch = await prisma.automationFormProof.findFirstOrThrow({
      where: { submissionId: addrSub.body.id },
    });
    expect(throttledAtDispatch.status).toBe('INVALIDATED');
    expect(throttledAtDispatch.invalidatedReason).toBe('throttled_address');
    expect(mailbox.filter({ to: addrReader.email })).toHaveLength(0);
  });

  it('uses strict sendFailure: retries ECONNREFUSED, never resends SES 500, unclassified errors, timeouts or interrupted sends (Finding 1)', async () => {
    await activateFormAutomation(pubA, formA, tagA);

    // 1. ECONNREFUSED (provably unsent) retries and succeeds with a fresh token
    const retryReader = await createActiveReader(readerEmail('retry'));
    await submitForm(formA, { f_email: retryReader.email, f_consent: true, f_note: 'r' }).expect(201);
    mailbox.failNext(
      new MailConnectionError('refused', {
        cause: Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }),
      } as never),
    );
    await noticeWorker.runPass(now);
    const afterFirstFail = await prisma.automationFormProof.findFirstOrThrow({
      where: { subscriberId: retryReader.id },
    });
    expect(afterFirstFail.status).toBe('QUEUED');
    expect(afterFirstFail.tokenHash).toBeNull();
    expect(afterFirstFail.attempts).toBe(1);

    const retryAt = new Date(now.getTime() + 20_000);
    const { token } = await dispatchLatestNotice(retryReader.email, retryAt);
    now = retryAt;
    await confirmToken(token).expect(200);

    // 2. Provider HTTP 500 (Finding 1) -> FAILED, NEVER resent!
    const err500Reader = await createActiveReader(readerEmail('ses500'));
    await submitForm(formA, { f_email: err500Reader.email, f_consent: true, f_note: '500' }).expect(201);
    mailbox.failNext(new MailProviderError({ provider: 'ses', status: 500 }));
    await noticeWorker.runPass(now);
    const p500 = await prisma.automationFormProof.findFirstOrThrow({
      where: { subscriberId: err500Reader.id },
    });
    expect(p500.status).toBe('FAILED');
    expect(p500.tokenHash).toBeNull();
    expect(await noticeWorker.dispatchNext(new Date(now.getTime() + 20 * MINUTE))).toBe(0);
    expect(mailbox.filter({ to: err500Reader.email })).toHaveLength(0);

    // 3. Unclassified exception (Finding 1) -> FAILED, NEVER resent!
    const unknownErrReader = await createActiveReader(readerEmail('unclassified'));
    await submitForm(formA, { f_email: unknownErrReader.email, f_consent: true, f_note: 'u' }).expect(201);
    mailbox.failNext(new Error('unexpected transport failure'));
    await noticeWorker.runPass(now);
    const pUnknown = await prisma.automationFormProof.findFirstOrThrow({
      where: { subscriberId: unknownErrReader.id },
    });
    expect(pUnknown.status).toBe('FAILED');
    expect(pUnknown.tokenHash).toBeNull();
    expect(await noticeWorker.dispatchNext(new Date(now.getTime() + 20 * MINUTE))).toBe(0);
    expect(mailbox.filter({ to: unknownErrReader.email })).toHaveLength(0);

    // 4. MailTimeoutError -> FAILED, NEVER resent!
    const timeoutReader = await createActiveReader(readerEmail('timeout'));
    await submitForm(formA, { f_email: timeoutReader.email, f_consent: true, f_note: 't' }).expect(201);
    mailbox.failNext(new MailTimeoutError('request', 30_000));
    await noticeWorker.runPass(now);
    expect(
      (await prisma.automationFormProof.findFirstOrThrow({ where: { subscriberId: timeoutReader.id } }))
        .status,
    ).toBe('FAILED');

    // 5. Interrupted SENDING row past claim timeout -> closed to FAILED, never resent
    const stuckReader = await createActiveReader(readerEmail('stuck'));
    await submitForm(formA, { f_email: stuckReader.email, f_consent: true, f_note: 's' }).expect(201);
    await noticeWorker.processEvents(now);
    const stuck = await prisma.automationFormProof.findFirstOrThrow({
      where: { subscriberId: stuckReader.id },
    });
    await prisma.automationFormProof.update({
      where: { id: stuck.id },
      data: { status: 'SENDING', nextAttemptAt: new Date(now.getTime() - 1000) },
    });
    expect(await noticeWorker.closeInterrupted(now)).toBe(1);
    expect(
      (await prisma.automationFormProof.findUniqueOrThrow({ where: { id: stuck.id } })).status,
    ).toBe('FAILED');
  });

  it('handles form unavailability (removal, page deletion, website import replace, orphan form, bound edits, cascade) keeping lastForm and running drain (Finding 4)', async () => {
    // A. Bound field edit (label change -> invalidates old proof, keeps ON; removing consent -> turns OFF)
    const f1 = await createLiveGiftForm(pubA, 'Editable Gift', 'Editable Form');
    const flow1 = await activateFormAutomation(pubA, f1.formId, tagA);
    const r1 = await createActiveReader(readerEmail('field-edit'));
    await submitForm(f1.formId, { f_email: r1.email, f_consent: true, f_note: 'v1' }).expect(201);
    const { token: v1Token } = await dispatchLatestNotice(r1.email, now);

    const page1 = (await api('get', `/website/pages/${f1.pageId}`).expect(200)).body;
    const block1 = findFormBlock(page1.data)!;
    const fields1 = block1.props.fields as { id: string; label: string }[];
    fields1.find((f) => f.id === 'f_consent')!.label = 'Updated opt-in text';
    await api('patch', `/website/pages/${f1.pageId}`, { version: page1.version, data: page1.data }).expect(200);
    await publishWebsite(pubA);

    expect((await api('get', `/automations/${flow1.id}`).expect(200)).body.state).toBe('ON');
    await confirmToken(v1Token).expect(400);

    const page1b = (await api('get', `/website/pages/${f1.pageId}`).expect(200)).body;
    const block1b = findFormBlock(page1b.data)!;
    block1b.props.fields = (block1b.props.fields as { id: string }[]).filter((f) => f.id !== 'f_consent');
    await api('patch', `/website/pages/${f1.pageId}`, { version: page1b.version, data: page1b.data }).expect(200);
    await publishWebsite(pubA);

    expect((await api('get', `/automations/${flow1.id}`).expect(200)).body).toMatchObject({
      state: 'OFF',
      offReason: 'form_fields_changed',
      lastForm: { id: f1.formId, name: 'Editable Form' },
    });

    // B. Removing Form block on publish: turns OFF, keeps lastForm, invalidates proof, lets running enrollment finish!
    const f2 = await createLiveGiftForm(pubA, 'Removable Gift', 'Guide Form Two');
    const flow2 = await activateFormAutomation(pubA, f2.formId, tagA, { waitAfterTag: true });
    const insideReader = await createActiveReader(readerEmail('inside'));
    const pendingReader = await createActiveReader(readerEmail('pending-proof'));

    await submitForm(f2.formId, { f_email: insideReader.email, f_consent: true, f_note: 'in' }).expect(201);
    const { token: insideToken } = await dispatchLatestNotice(insideReader.email, now);
    await confirmToken(insideToken).expect(200);
    expect(await admission.runPass(now)).toBe(1);
    expect(await execution.runPass(now)).toBe(1);

    await submitForm(f2.formId, { f_email: pendingReader.email, f_consent: true, f_note: 'p' }).expect(201);
    const { token: pendingToken } = await dispatchLatestNotice(pendingReader.email, now);

    const page2 = (await api('get', `/website/pages/${f2.pageId}`).expect(200)).body;
    await api('patch', `/website/pages/${f2.pageId}`, {
      version: page2.version,
      data: removeFormBlocks(page2.data) as object,
    }).expect(200);
    await publishWebsite(pubA);

    expect((await api('get', `/automations/${flow2.id}`).expect(200)).body).toMatchObject({
      state: 'OFF',
      offReason: 'form_removed',
      attentionReason: 'form_removed',
      lastForm: { id: f2.formId, name: 'Guide Form Two' },
      metrics: { inside: 1, completed: 0 },
    });
    await confirmToken(pendingToken).expect(400);

    const nextDay = new Date(now.getTime() + 24 * 60 * MINUTE + 1000);
    expect(await execution.runPass(nextDay)).toBe(1);
    expect((await api('get', `/automations/${flow2.id}`).expect(200)).body.metrics).toMatchObject({
      inside: 0,
      completed: 1,
    });

    // C. Page deletion turns dependent automation OFF and invalidates proofs.
    const f3 = await createLiveGiftForm(pubA, 'Deletable Page', 'Page Form Three');
    const flow3 = await activateFormAutomation(pubA, f3.formId, tagA);
    const r3 = await createActiveReader(readerEmail('page-del'));
    await submitForm(f3.formId, { f_email: r3.email, f_consent: true, f_note: 'd' }).expect(201);
    const { token: p3Token } = await dispatchLatestNotice(r3.email, now);

    await api('delete', `/website/pages/${f3.pageId}`).expect(204);
    expect((await api('get', `/automations/${flow3.id}`).expect(200)).body).toMatchObject({
      state: 'OFF',
      offReason: 'form_page_deleted',
      lastForm: { id: f3.formId, name: 'Page Form Three' },
    });
    await confirmToken(p3Token).expect(400);

    // D. Orphan form (isLive: true, pageId: null) treated as unavailable in readiness, dispatch, confirmation & reconciliation (Finding 4)!
    const fOrphan = await createLiveGiftForm(pubA, 'Orphan Page', 'Orphan Form');
    const flowOrphan = await activateFormAutomation(pubA, fOrphan.formId, tagA);
    const rOrphanSent = await createActiveReader(readerEmail('orphan-sent'));
    const rOrphanQueued = await createActiveReader(readerEmail('orphan-queued'));
    await submitForm(fOrphan.formId, { f_email: rOrphanSent.email, f_consent: true, f_note: 's' }).expect(201);
    const { token: orphanToken } = await dispatchLatestNotice(rOrphanSent.email, now);
    await submitForm(fOrphan.formId, { f_email: rOrphanQueued.email, f_consent: true, f_note: 'q' }).expect(201);
    await noticeWorker.processEvents(now);

    // Simulate page deletion via raw DB cascade leaving isLive = true and pageId = null.
    await prisma.form.update({ where: { id: fOrphan.formId }, data: { pageId: null } });

    // Dispatch gate invalidates queued proof without sending!
    await noticeWorker.dispatchNext(now);
    expect(mailbox.filter({ to: rOrphanQueued.email })).toHaveLength(0);
    expect(
      (await prisma.automationFormProof.findFirstOrThrow({ where: { subscriberId: rOrphanQueued.id } }))
        .invalidatedReason,
    ).toBe('form_page_deleted');

    // Confirmation rejects sent proof!
    await confirmToken(orphanToken).expect(400);

    // Readiness/preflight on a new draft pointing at the orphan form returns form_not_live!
    const orphanDraft = (
      await api('post', '/automations', { name: 'Orphan Check' }, pubA, {
        'Idempotency-Key': `orp-${randomUUID()}`,
      }).expect(201)
    ).body;
    const savedOrphan = (
      await api('put', `/automations/${orphanDraft.id}/draft`, {
        expectedRevision: orphanDraft.revision,
        graph: {
          schemaVersion: 1,
          trigger: {
            type: 'FORM_SUBMITTED',
            formId: fOrphan.formId,
            emailFieldId: 'f_email',
            consentFieldId: 'f_consent',
          },
          audience: { type: 'EVERYONE' },
          reEntry: 'ONCE',
          first: 't1',
          steps: [{ id: 't1', type: 'ADD_TAG', tagId: tagA, next: null }],
        },
      }).expect(200)
    ).body;
    const preOrphan = (
      await api('post', `/automations/${orphanDraft.id}/preflight`, {
        expectedRevision: savedOrphan.revision,
        intent: 'ACTIVATE',
      }).expect(200)
    ).body;
    expect(preOrphan.issues.map((i: { code: string }) => i.code)).toContain('form_not_live');

    // Periodic reconciliation turns the orphan-dependent automation OFF!
    expect(await noticeWorker.reconcileForms(now)).toBe(1);
    expect((await api('get', `/automations/${flowOrphan.id}`).expect(200)).body).toMatchObject({
      state: 'OFF',
      offReason: 'form_page_deleted',
      lastForm: { id: fOrphan.formId, name: 'Orphan Form' },
    });

    // E. Website import replacing pages turns dependent automation OFF (Finding 4)!
    const tagB = (await prisma.tag.create({ data: { publicationId: pubB, name: 'Import Tag' } })).id;
    const fImp = await createLiveGiftForm(pubB, 'Import Page', 'Imported Away Form');
    const flowImp = await activateFormAutomation(pubB, fImp.formId, tagB);
    const importRes = await api(
      'post',
      '/imports',
      {
        source: { workspace: createDefaultWorkspace() },
        options: { replaceWebsite: true },
      },
      pubB,
    ).expect(200);
    expect(importRes.body.website.status).toBe('imported');
    expect((await api('get', `/automations/${flowImp.id}`, undefined, pubB).expect(200)).body).toMatchObject({
      state: 'OFF',
      offReason: 'form_page_deleted',
      lastForm: { id: fImp.formId, name: 'Imported Away Form' },
    });

    // F. Direct DB cascade/delete of form + periodic reconciliation keeps renamed lastForm name!
    const f4 = await createLiveGiftForm(pubA, 'Cascade Page', 'Original Form Four');
    const flow4 = await activateFormAutomation(pubA, f4.formId, tagA);
    await api('patch', `/forms/${f4.formId}`, { name: 'Renamed Form Four' }).expect(200);
    await prisma.form.delete({ where: { id: f4.formId } });
    expect(await noticeWorker.reconcileForms(now)).toBe(1);
    expect((await api('get', `/automations/${flow4.id}`).expect(200)).body).toMatchObject({
      state: 'OFF',
      offReason: 'form_removed',
      lastForm: { id: f4.formId, name: 'Renamed Form Four' },
    });
  });

  it('invalidates form proofs on manual turn-off and preserves the form reason when stopping a drain', async () => {
    const form = await createLiveGiftForm(pubA, 'Lifecycle Gift');
    const flow = await activateFormAutomation(pubA, form.formId, tagA, { waitAfterTag: true });
    const reader = await createActiveReader(readerEmail('lifecycle-form'));
    const pending = await createActiveReader(readerEmail('lifecycle-proof'));
    const path = `/automations/${flow.id}`;
    await submitForm(form.formId, { f_email: reader.email, f_consent: true }).expect(201);
    const { token } = await dispatchLatestNotice(reader.email);
    await confirmToken(token).expect(200);
    expect(await admission.runPass(now)).toBe(1);
    expect(await execution.runPass(now)).toBe(1);
    await submitForm(form.formId, { f_email: pending.email, f_consent: true }).expect(201);
    const pendingNotice = await dispatchLatestNotice(pending.email);

    const off = (await api('post', `${path}/turn-off`, { expectedRevision: flow.revision, mode: 'FINISH' },
      pubA, { 'Idempotency-Key': randomUUID() }).expect(200)).body;
    expect(await prisma.automationFormProof.findFirst({
      where: { publicationId: pubA, formId: form.formId, subscriberId: pending.id },
    })).toMatchObject({ status: 'INVALIDATED', invalidatedReason: 'generation_closed', tokenHash: null });
    await confirmToken(pendingNotice.token).expect(400);
    await api('post', `${path}/undo`, { expectedRevision: off.revision, token: off.undo.token },
      pubA, { 'Idempotency-Key': randomUUID() }).expect(200);

    await api('delete', `/website/pages/${form.pageId}`).expect(204);
    const broken = (await api('get', path).expect(200)).body;
    const stopped = (await api('post', `${path}/turn-off`, { expectedRevision: broken.revision, mode: 'STOP' },
      pubA, { 'Idempotency-Key': randomUUID() }).expect(200)).body;
    expect(stopped).toMatchObject({ offReason: 'form_page_deleted', drainMode: 'STOP', insideCount: 1 });
  });

  describe('form repair', () => {
    const getFlow = async (id: string) => (await api('get', `/automations/${id}`).expect(200)).body;
    const repair = (id: string, revision: number, formId: string, fields = {}, key = randomUUID() as string) =>
      api('post', `/automations/${id}/repair-form`, {
        expectedRevision: revision, formId, emailFieldId: 'f_email', consentFieldId: 'f_consent', ...fields,
      }, pubA, key ? { 'Idempotency-Key': key } : {});
    const lifecycleCommand = (path: string, body: object) =>
      api('post', path, body, pubA, { 'Idempotency-Key': randomUUID() });
    const repairableFlow = async (title: string) => {
      const original = await createLiveGiftForm(pubA, title);
      const flow = await activateFormAutomation(pubA, original.formId, tagA);
      await api('delete', `/website/pages/${original.pageId}`).expect(204);
      return getFlow(flow.id);
    };
    const prepareWithoutConsent = async (pageId: string) => {
      const page = (await api('get', `/website/pages/${pageId}`).expect(200)).body;
      const block = findFormBlock(page.data)!;
      block.props.fields = (block.props.fields as { id: string }[]).filter(({ id }) => id !== 'f_consent');
      await api('patch', `/website/pages/${pageId}`, { version: page.version, data: page.data }).expect(200);
      return (await api('get', '/website').expect(200)).body.revision as number;
    };
    const runAndSend = async () => {
      while (await admission.runPass(now)) { /* Drain admissions. */ }
      while (await execution.runPass(now)) { /* Queue the emails. */ }
      while (await app.get(AutomationSendingService).work(now)) { /* Send to the test transport. */ }
      while (await execution.runPass(now)) { /* Continue after each accepted email. */ }
    };
    const registryKey = () => `automation-registry:${pubA}`;
    async function waitForAdvisoryWaiters(key: string, count: number) {
      await vi.waitFor(async () => {
        const [row] = await prisma.$queryRaw<{ count: number }[]>`
          SELECT count(*)::int AS count
          FROM pg_locks, hashtextextended(${key}, 0) AS h
          WHERE locktype = 'advisory' AND NOT granted
            AND database = (SELECT oid FROM pg_database WHERE datname = current_database())
            AND classid = ((h >> 32) & x'ffffffff'::bigint)::oid
            AND objid = (h & x'ffffffff'::bigint)::oid`;
        expect(row.count).toBe(count);
      }, { timeout: 2_000, interval: 10 });
    }
    async function whileLocked<T>(key: string, work: (release: () => Promise<void>) => Promise<T>): Promise<T> {
      const ready = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const blocker = prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
        ready.resolve();
        await release.promise;
      }, { timeout: 15_000 });
      const unlock = async () => {
        release.resolve();
        await blocker;
      };
      try {
        await Promise.race([ready.promise, blocker]);
        return await work(unlock);
      } finally {
        await unlock();
      }
    }
    function queueCommands(first: () => ReturnType<typeof api>, second: () => ReturnType<typeof api>, duplicate = false) {
      return whileLocked(registryKey(), async (unlock) => {
        const responses: Array<Promise<Awaited<ReturnType<typeof api>>>> = [];
        try {
          responses.push(Promise.resolve(first()));
          await waitForAdvisoryWaiters(registryKey(), 1);
          responses.push(Promise.resolve(second()));
          if (duplicate) {
            await vi.waitFor(async () => {
              const [row] = await prisma.$queryRaw<{ blocked: boolean }[]>`
                SELECT EXISTS (
                  SELECT 1 FROM pg_stat_activity
                  WHERE datname = current_database()
                    AND query LIKE 'INSERT INTO %"automation_commands"%'
                    AND cardinality(pg_blocking_pids(pid)) > 0
                ) AS blocked`;
              expect(row.blocked).toBe(true);
            }, { timeout: 2_000, interval: 10 });
          } else {
            await waitForAdvisoryWaiters(registryKey(), 2);
          }
          await unlock();
          return await Promise.all(responses);
        } finally {
          await unlock();
          await Promise.allSettled(responses);
        }
      });
    }

    it('replaces a deleted form, preserves completed and waiting runs, and sends only for new eligible submissions', async () => {
      const original = await createLiveGiftForm(pubA, 'Original guide', 'Original form');
      const replacement = await createLiveGiftForm(pubA, 'Replacement guide', 'Replacement form', 'new');
      const flow = await activateFormAutomation(pubA, original.formId, tagA, { gift: true, reEntry: 'ONCE' });
      const [completed, inside, pending, duringOff, optsOut, ignores, confirms] = await Promise.all(
        ['completed', 'inside', 'pending', 'during-off', 'opts-out', 'ignores', 'confirms']
          .map((label) => createActiveReader(readerEmail(label))),
      );
      await prisma.subscriber.update({ where: { id: inside.id }, data: { tier: 'PAID' } });
      for (const reader of [completed, inside, pending]) {
        await submitForm(original.formId, { f_email: reader.email, f_consent: true }).expect(201);
      }
      await confirmToken((await dispatchLatestNotice(completed.email)).token).expect(200);
      const getToken = (email: string) => extractToken(mailbox.filter({ to: email }).at(-1)!.text!);
      await confirmToken(getToken(inside.email)).expect(200);
      const oldToken = getToken(pending.email);
      await runAndSend();
      const runs = () => prisma.automationEnrollment.findMany({ where: { automationId: flow.id }, orderBy: { id: 'asc' } });
      const deliveries = () => prisma.automationDelivery.findMany({ where: { automationId: flow.id }, orderBy: { id: 'asc' } });
      const pastRuns = await runs();
      const pastDeliveries = await deliveries();
      const originalView = await getFlow(flow.id);
      const subject = originalView.emails[0].subject;
      expect(pastDeliveries).toHaveLength(2);
      expect(pastDeliveries.every(({ state }) => state === 'ACCEPTED')).toBe(true);
      expect(originalView.metrics).toMatchObject({ completed: 1, inside: 1 });

      await api('delete', `/website/pages/${original.pageId}`).expect(204);
      const broken = await getFlow(flow.id);
      expect(broken).toMatchObject({
        state: 'OFF', revision: flow.revision + 1, attentionReason: 'form_page_deleted', offReason: 'form_page_deleted',
        lastForm: { id: original.formId, name: 'Original form' }, metrics: { completed: 1, inside: 1 },
        allowedCommands: expect.arrayContaining(['REPAIR_FORM']),
      });
      await api('put', '/mailing-address', { address: null }).expect(200);
      const notReady = await repair(flow.id, broken.revision, replacement.formId, {
        emailFieldId: 'new_email', consentFieldId: 'new_consent',
      }).expect(422);
      expect(notReady.body.details.issues).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'mailing_address_required' })]));
      await api('put', '/mailing-address', {
        address: { street: '18 Test Lane', city: 'Melbourne', region: 'VIC', postalCode: '3175', country: 'Australia' },
      }).expect(200);
      const sendReplacement = (email: string, consent = true) =>
        submitForm(replacement.formId, { new_email: email, new_consent: consent }).expect(201);
      await sendReplacement(duringOff.email);
      now = new Date(now.getTime() + MINUTE);
      const trigger = { type: 'FORM_SUBMITTED', formId: replacement.formId, emailFieldId: 'new_email', consentFieldId: 'new_consent' };
      const repaired = (await repair(flow.id, broken.revision, replacement.formId, {
        emailFieldId: trigger.emailFieldId, consentFieldId: trigger.consentFieldId,
      }).expect(200)).body;
      expect(repaired).toMatchObject({
        state: 'ON', revision: broken.revision + 1, name: originalView.name, firstActivatedAt: originalView.firstActivatedAt,
        lastActivatedAt: now.toISOString(), hasUnpublishedChanges: false, attentionReason: null, offReason: null,
        graph: { ...originalView.graph, trigger }, lastForm: { id: replacement.formId, name: 'Replacement form' },
        liveVersion: { number: 2, sourceRevision: broken.revision + 1, trigger }, generation: { number: 2 },
        audience: 'FUTURE', batchId: null, metrics: { completed: 1, inside: 1 }, draining: true,
      });
      expect(repaired.allowedCommands).not.toContain('REPAIR_FORM');
      expect(await runs()).toEqual(pastRuns);
      expect(await deliveries()).toEqual(pastDeliveries);
      await confirmToken(oldToken).expect(400);
      await sendReplacement(optsOut.email, false);
      await sendReplacement(ignores.email);
      await sendReplacement(confirms.email);
      await sendReplacement(completed.email);
      await confirmToken((await dispatchLatestNotice(confirms.email)).token).expect(200);
      await confirmToken(getToken(completed.email)).expect(200);
      await runAndSend();

      expect(mailbox.filter({ to: confirms.email }).map((mail) => mail.subject)).toEqual(['Confirm your form request', subject]);
      expect(mailbox.filter({ to: ignores.email }).map((mail) => mail.subject)).toEqual(['Confirm your form request']);
      expect(mailbox.filter({ to: duringOff.email })).toEqual([]);
      expect(mailbox.filter({ to: optsOut.email })).toEqual([]);
      expect(mailbox.filter({ to: completed.email, subject })).toHaveLength(1);
      expect(mailbox.filter({ to: inside.email, subject })).toHaveLength(1);
      expect(await runs()).toEqual(expect.arrayContaining([
        ...pastRuns,
        expect.objectContaining({ subscriberId: confirms.id, versionId: repaired.liveVersion.id, status: 'COMPLETED' }),
      ]));
      expect(await runs()).toHaveLength(3);

      // The reader still inside from before the form broke completes on version 1 after their wait.
      now = new Date(now.getTime() + 25 * 60 * MINUTE);
      await runAndSend();
      const finished = await getFlow(flow.id);
      expect(finished.metrics).toMatchObject({ completed: 3, inside: 0 });
      expect(finished.draining).toBe(false);
      expect(await prisma.automationEnrollment.findFirst({
        where: { publicationId: pubA, automationId: flow.id, subscriberId: inside.id },
        select: { status: true, versionId: true },
      })).toEqual({ status: 'COMPLETED', versionId: originalView.liveVersion.id });
    });

    it('requires a valid live replacement in this publication and the normal reader identity checks', async () => {
      const broken = await repairableFlow('Validate replacement');
      const replacement = await createLiveGiftForm(pubA, 'Valid replacement');
      const foreign = await createLiveGiftForm(pubB, 'Foreign replacement');
      const bothWrong = await repair(broken.id, broken.revision, replacement.formId, {
        emailFieldId: 'f_consent', consentFieldId: 'f_note',
      }).expect(422);
      expect(bothWrong.body).toMatchObject({
        code: 'automation_not_ready',
        details: { issues: expect.arrayContaining([
          expect.objectContaining({ code: 'form_email_field_invalid' }),
          expect.objectContaining({ code: 'form_consent_field_invalid' }),
        ]) },
      });
      await repair(broken.id, broken.revision, replacement.formId, {}, '').expect(400);
      await repair(broken.id, broken.revision, replacement.formId, { extra: true }).expect(400);
      await repair(broken.id, broken.revision, foreign.formId).expect(404);
      const valid = await prisma.form.findUniqueOrThrow({
        where: { id: replacement.formId }, include: { currentVersion: true },
      });
      await prisma.form.update({ where: { id: valid.id }, data: { currentVersionId: null } });
      const missing = await repair(broken.id, broken.revision, valid.id).expect(422);
      expect(missing.body.details.issues).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'form_not_live' })]));
      const onboarding = await prisma.formVersion.create({
        data: { formId: valid.id, version: 2, definition: { ...valid.currentVersion!.definition as object, subscriberOnboarding: true } },
      });
      await prisma.form.update({ where: { id: valid.id }, data: { currentVersionId: onboarding.id } });
      const badIdentity = await repair(broken.id, broken.revision, valid.id).expect(422);
      expect(badIdentity.body.details.issues).toEqual([expect.objectContaining({ code: 'form_onboarding_not_allowed' })]);
      await prisma.form.update({
        where: { id: valid.id }, data: { currentVersionId: valid.currentVersionId, acceptingSubmissions: false },
      });
      const key = randomUUID();
      switches.AUTOMATIONS_FORM_CONFIRMATION_ENABLED = false;
      try {
        const disabled = await repair(broken.id, broken.revision, valid.id, {}, key).expect(422);
        expect(disabled.body.details.issues).toEqual([expect.objectContaining({ code: 'form_identity_unavailable' })]);
      } finally {
        switches.AUTOMATIONS_FORM_CONFIRMATION_ENABLED = true;
      }
      expect(await getFlow(broken.id)).toEqual(broken);
      const result = await repair(broken.id, broken.revision, valid.id, {}, key).expect(200);
      expect(result.body.state).toBe('ON');
      expect(await prisma.automationVersion.count({ where: { automationId: broken.id } })).toBe(2);
    });

    it('refuses draft, on and manual-off states, stale revisions and unpublished edits', async () => {
      const replacement = await createLiveGiftForm(pubA, 'State replacement');
      const draft = (await api('post', '/automations', { name: 'Draft gift' }, pubA, { 'Idempotency-Key': randomUUID() }).expect(201)).body;
      expect((await repair(draft.id, draft.revision, replacement.formId).expect(409)).body.code).toBe('form_repair_not_available');
      const form = await createLiveGiftForm(pubA, 'Manual gift');
      const on = await activateFormAutomation(pubA, form.formId, tagA);
      expect((await repair(on.id, on.revision, replacement.formId).expect(409)).body.code).toBe('form_repair_not_available');
      const off = (await lifecycleCommand(`/automations/${on.id}/turn-off`, { expectedRevision: on.revision, mode: 'FINISH' }).expect(200)).body;
      expect((await repair(on.id, off.revision, replacement.formId).expect(409)).body.code).toBe('form_repair_not_available');

      const broken = await repairableFlow('Unpublished gift');
      const stale = await repair(broken.id, broken.revision - 1, replacement.formId).expect(409);
      expect(stale.body).toMatchObject({ code: 'version_conflict', details: { currentRevision: broken.revision } });
      const graph = { ...broken.graph, reEntry: 'ONCE' };
      const saved = (await api('put', `/automations/${broken.id}/draft`, { expectedRevision: broken.revision, graph }).expect(200)).body;
      expect(saved.allowedCommands).not.toContain('REPAIR_FORM');
      expect(saved.attentionReason).toBe('form_page_deleted');
      expect((await repair(broken.id, saved.revision, replacement.formId).expect(409)).body.code).toBe('unpublished_changes');
      expect(await getFlow(broken.id)).toEqual(saved);
      expect(await prisma.automationVersion.count({ where: { automationId: broken.id } })).toBe(1);
    });

    it.each(['FINISH', 'STOP', 'DELETE'] as const)('rechecks the published form on %s undo', async (operation) => {
      const form = await createLiveGiftForm(pubA, `Undo ${operation} form`);
      const flow = await activateFormAutomation(pubA, form.formId, tagA);
      const path = `/automations/${flow.id}`;
      const changed = operation === 'DELETE'
        ? await api('delete', path, undefined, pubA, { 'If-Match': String(flow.revision), 'Idempotency-Key': randomUUID() }).expect(200)
        : await lifecycleCommand(`${path}/turn-off`, { expectedRevision: flow.revision, mode: operation }).expect(200);
      const { revision, undo } = changed.body;
      if (operation === 'DELETE') {
        await api('delete', `/website/pages/${form.pageId}`).expect(204);
      } else {
        await prepareWithoutConsent(form.pageId);
        await publishWebsite();
      }
      const result = await lifecycleCommand(`${path}/undo`, { expectedRevision: revision, token: undo.token }).expect(409);
      expect(result.body).toMatchObject({
        code: 'undo_conflict', details: { issues: [expect.objectContaining({
          code: operation === 'DELETE' ? 'form_not_live' : 'form_consent_field_invalid',
        })] },
      });
      expect(await prisma.automationUndo.findFirst({ where: { automationId: flow.id } })).toMatchObject({ status: 'ACTIVE' });
      expect(await prisma.automationActivationGeneration.count({ where: { automationId: flow.id, closedAt: null } })).toBe(0);
    });

    it('allows undo when the form is still usable or when restoring OFF, and refuses ON undo when form verification is off', async () => {
      const form = await createLiveGiftForm(pubA, 'Undo usable form');
      const flow = await activateFormAutomation(pubA, form.formId, tagA, { waitAfterTag: true });
      const path = `/automations/${flow.id}`;

      // Turning off then undoing while form verification is disabled is refused; re-enabling lets undo succeed.
      const off = (await lifecycleCommand(`${path}/turn-off`, { expectedRevision: flow.revision, mode: 'FINISH' }).expect(200)).body;
      switches.AUTOMATIONS_FORM_CONFIRMATION_ENABLED = false;
      try {
        const blocked = await lifecycleCommand(`${path}/undo`, { expectedRevision: off.revision, token: off.undo.token }).expect(409);
        expect(blocked.body).toMatchObject({
          code: 'undo_conflict',
          details: { issues: [expect.objectContaining({ code: 'form_identity_unavailable' })] },
        });
      } finally {
        switches.AUTOMATIONS_FORM_CONFIRMATION_ENABLED = true;
      }
      const restoredOn = (await lifecycleCommand(`${path}/undo`, { expectedRevision: off.revision, token: off.undo.token }).expect(200)).body;
      expect(restoredOn.state).toBe('ON');

      // Put one reader inside, delete the page (now OFF & draining with broken form), then STOP and undo STOP -> stays OFF and resumes draining.
      const reader = await createActiveReader(readerEmail('undo-off-drain'));
      await submitForm(form.formId, { f_email: reader.email, f_consent: true }).expect(201);
      await confirmToken((await dispatchLatestNotice(reader.email)).token).expect(200);
      await runAndSend();
      await api('delete', `/website/pages/${form.pageId}`).expect(204);
      const broken = await getFlow(flow.id);
      expect(broken).toMatchObject({ state: 'OFF', offReason: 'form_page_deleted', draining: true, metrics: { inside: 1 } });

      const stopped = (await lifecycleCommand(`${path}/turn-off`, { expectedRevision: broken.revision, mode: 'STOP' }).expect(200)).body;
      const undoneStop = (await lifecycleCommand(`${path}/undo`, { expectedRevision: stopped.revision, token: stopped.undo.token }).expect(200)).body;
      expect(undoneStop).toMatchObject({ state: 'OFF', offReason: 'form_page_deleted', drainMode: 'FINISH', draining: true });
      expect(await prisma.automationActivationGeneration.count({ where: { publicationId: pubA, automationId: flow.id, closedAt: null } })).toBe(0);

      // Deleting that already-OFF form-broken automation and undoing DELETE restores it as OFF so it can still be repaired.
      const deleted = (await api('delete', path, undefined, pubA, {
        'If-Match': String(undoneStop.revision), 'Idempotency-Key': randomUUID(),
      }).expect(200)).body;
      const undoneDelete = (await lifecycleCommand(`${path}/undo`, { expectedRevision: deleted.revision, token: deleted.undo.token }).expect(200)).body;
      expect(undoneDelete).toMatchObject({
        state: 'OFF', offReason: 'form_page_deleted', allowedCommands: expect.arrayContaining(['REPAIR_FORM']),
      });
    });

    it('finalizes a pending STOP undo window when repairing a form-broken automation', async () => {
      const form = await createLiveGiftForm(pubA, 'Stop before repair');
      const replacement = await createLiveGiftForm(pubA, 'After stop replacement');
      const flow = await activateFormAutomation(pubA, form.formId, tagA, { waitAfterTag: true });
      const reader = await createActiveReader(readerEmail('stop-before-repair'));
      await submitForm(form.formId, { f_email: reader.email, f_consent: true }).expect(201);
      await confirmToken((await dispatchLatestNotice(reader.email)).token).expect(200);
      await runAndSend();
      await api('delete', `/website/pages/${form.pageId}`).expect(204);
      const broken = await getFlow(flow.id);
      const stopped = (await lifecycleCommand(`/automations/${flow.id}/turn-off`, {
        expectedRevision: broken.revision, mode: 'STOP',
      }).expect(200)).body;
      expect(stopped).toMatchObject({ state: 'OFF', offReason: 'form_page_deleted', drainMode: 'STOP' });

      const repaired = (await repair(flow.id, stopped.revision, replacement.formId).expect(200)).body;
      expect(repaired).toMatchObject({ state: 'ON', offReason: null, drainMode: null, draining: false });
      expect(await prisma.automationUndo.findFirst({ where: { publicationId: pubA, automationId: flow.id } }))
        .toMatchObject({ status: 'INVALIDATED' });
      expect(await prisma.automationActivationGeneration.findFirst({
        where: { publicationId: pubA, automationId: flow.id, generation: 1 },
        select: { canceled: true, pendingCancelUntil: true },
      })).toEqual({ canceled: true, pendingCancelUntil: null });
    });

    it('rechecks member permissions inside the transaction and on idempotent replay', async () => {
      const broken = await repairableFlow('Demote during repair');
      const replacement = await createLiveGiftForm(pubA, 'Demote replacement');
      const memberEmail = readerEmail('demote-member');
      const signed = await request(app.getHttpServer())
        .post('/v1/auth/signup')
        .send({ email: memberEmail, password: 'a-long-enough-password', name: 'Member' })
        .expect(201);
      await prisma.user.update({ where: { id: signed.body.id }, data: { emailVerifiedAt: new Date() } });
      await prisma.publicationMember.create({ data: { publicationId: pubA, userId: signed.body.id, role: 'EDITOR' } });
      const memberCookie = (signed.headers['set-cookie'] as unknown as string[])
        .find((c) => c.startsWith('mb_access='))!
        .split(';')[0];
      const asMember = (key: string, revision = broken.revision) =>
        request(app.getHttpServer())
          .post(`/v1/publications/${pubA}/automations/${broken.id}/repair-form`)
          .set('Cookie', memberCookie)
          .set('Origin', origin)
          .set('Idempotency-Key', key)
          .send({ expectedRevision: revision, formId: replacement.formId, emailFieldId: 'f_email', consentFieldId: 'f_consent' });

      // Demote to WRITER (Contributor) while repair waits on the registry lock -> 403 and no state change.
      await whileLocked(registryKey(), async (unlock) => {
        const pending = Promise.resolve(asMember(randomUUID()));
        try {
          await waitForAdvisoryWaiters(registryKey(), 1);
          await prisma.publicationMember.update({
            where: { publicationId_userId: { publicationId: pubA, userId: signed.body.id } },
            data: { role: 'WRITER' },
          });
          await unlock();
          await pending.then((res) => expect(res.status).toBe(403));
        } finally {
          await unlock();
          await Promise.allSettled([pending]);
        }
      });
      expect(await getFlow(broken.id)).toEqual(broken);

      // Restore EDITOR, commit repair, demote again, then replay same Idempotency-Key -> 403.
      await prisma.publicationMember.update({
        where: { publicationId_userId: { publicationId: pubA, userId: signed.body.id } },
        data: { role: 'EDITOR' },
      });
      const committedKey = randomUUID();
      await asMember(committedKey).expect(200);
      await prisma.publicationMember.update({
        where: { publicationId_userId: { publicationId: pubA, userId: signed.body.id } },
        data: { role: 'WRITER' },
      });
      await asMember(committedKey).expect(403);
    });

    it('returns preflight_stale when publication render inputs change before the repair lock is acquired', async () => {
      const original = await createLiveGiftForm(pubA, 'Stale inputs original');
      const replacement = await createLiveGiftForm(pubA, 'Stale inputs replacement');
      const flow = await activateFormAutomation(pubA, original.formId, tagA, { gift: true });
      await api('delete', `/website/pages/${original.pageId}`).expect(204);
      const broken = await getFlow(flow.id);
      const pub = await prisma.publication.findUniqueOrThrow({ where: { id: pubA }, select: { name: true } });
      try {
        await whileLocked(registryKey(), async (unlock) => {
          const pending = Promise.resolve(repair(flow.id, broken.revision, replacement.formId));
          try {
            await waitForAdvisoryWaiters(registryKey(), 1);
            await prisma.publication.update({ where: { id: pubA }, data: { name: `${pub.name} Renamed` } });
            await unlock();
            const res = await pending;
            expect(res.status).toBe(409);
            expect(res.body.code).toBe('preflight_stale');
          } finally {
            await unlock();
            await Promise.allSettled([pending]);
          }
        });
        expect(await getFlow(flow.id)).toEqual(broken);
      } finally {
        await prisma.publication.update({ where: { id: pubA }, data: { name: pub.name } });
      }
    });

    it('repairs the mapping on the same form after a bound field is replaced', async () => {
      const form = await createLiveGiftForm(pubA, 'Mapping repair');
      const flow = await activateFormAutomation(pubA, form.formId, tagA);
      const page = (await api('get', `/website/pages/${form.pageId}`).expect(200)).body;
      const fields = findFormBlock(page.data)!.props.fields as { id: string }[];
      fields.find(({ id }) => id === 'f_consent')!.id = 'f_replacement';
      await api('patch', `/website/pages/${form.pageId}`, { version: page.version, data: page.data }).expect(200);
      await publishWebsite();
      const broken = await getFlow(flow.id);
      expect(broken).toMatchObject({
        attentionReason: 'form_fields_changed', allowedCommands: expect.arrayContaining(['REPAIR_FORM']),
      });
      const result = await repair(flow.id, broken.revision, form.formId, { consentFieldId: 'f_replacement' }).expect(200);
      expect(result.body).toMatchObject({ state: 'ON', graph: { trigger: { formId: form.formId, consentFieldId: 'f_replacement' } } });
    });

    it('bounds repair contention and lets the same key retry after busy', async () => {
      const broken = await repairableFlow('Busy form');
      const replacement = await createLiveGiftForm(pubA, 'After busy');
      const key = randomUUID();
      await whileLocked(registryKey(), async () => {
        const blocked = await repair(broken.id, broken.revision, replacement.formId, {}, key).expect(409);
        expect(blocked.body.code).toBe('busy');
        expect(await getFlow(broken.id)).toEqual(broken);
      });
      await repair(broken.id, broken.revision, replacement.formId, {}, key).expect(200);
    });

    it('returns the same committed result for a concurrent double click and rejects changed input for that key', async () => {
      const broken = await repairableFlow('Double click gift');
      const replacement = await createLiveGiftForm(pubA, 'Double click replacement');
      const key = randomUUID();
      const call = () => repair(broken.id, broken.revision, replacement.formId, {}, key);
      const [first, second] = await queueCommands(call, call, true);
      expect([first.status, second.status]).toEqual([200, 200]);
      expect(second.body).toEqual(first.body);
      const reuse = await repair(broken.id, broken.revision, replacement.formId, { consentFieldId: 'f_note' }, key).expect(409);
      expect(reuse.body.code).toBe('idempotency_mismatch');
      expect(await prisma.automationVersion.count({ where: { automationId: broken.id } })).toBe(2);
      expect(await prisma.automationActivationGeneration.count({ where: { automationId: broken.id } })).toBe(2);
    });

    it('allows only one repair from a revision when concurrent commands choose different forms', async () => {
      const broken = await repairableFlow('Competing replacement');
      const firstForm = await createLiveGiftForm(pubA, 'First choice');
      const secondForm = await createLiveGiftForm(pubA, 'Second choice');
      const [first, second] = await queueCommands(
        () => repair(broken.id, broken.revision, firstForm.formId),
        () => repair(broken.id, broken.revision, secondForm.formId),
      );
      expect(first.status).toBe(200);
      expect(second.status).toBe(409);
      expect(second.body).toMatchObject({ code: 'version_conflict', details: { currentRevision: first.body.revision } });
      expect((await getFlow(broken.id)).graph.trigger.formId).toBe(firstForm.formId);
      expect(await prisma.automationVersion.count({ where: { automationId: broken.id } })).toBe(2);
    });

    it.each([
      ['publish', 'website'],
      ['publish', 'repair'],
      ['delete', 'website'],
      ['delete', 'repair'],
    ])('serializes repair with a form %s when %s has the lock first', async (mutation, first) => {
      const broken = await repairableFlow(`Race ${mutation} ${first}`);
      const replacement = await createLiveGiftForm(pubA, `Replacement ${mutation} ${first}`);
      const revision = mutation === 'publish' ? await prepareWithoutConsent(replacement.pageId) : null;
      const website = () => revision !== null
        ? api('post', '/website/publish', { revision })
        : api('delete', `/website/pages/${replacement.pageId}`);
      const command = () => repair(broken.id, broken.revision, replacement.formId);
      const outcome = first === 'website' ? await queueCommands(website, command) : await queueCommands(command, website);
      const [siteResponse, repairResponse] = first === 'website' ? outcome : outcome.toReversed();
      expect(siteResponse.status).toBe(mutation === 'publish' ? 200 : 204);
      const current = await getFlow(broken.id);
      if (first === 'website') {
        expect(repairResponse.status).toBe(422);
        expect(repairResponse.body.details.issues).toEqual([expect.objectContaining({
          code: mutation === 'publish' ? 'form_consent_field_invalid' : 'form_not_live',
        })]);
        expect(current).toEqual(broken);
      } else {
        expect(repairResponse.status).toBe(200);
        expect(current).toMatchObject({
          state: 'OFF', revision: repairResponse.body.revision + 1, lastForm: { id: replacement.formId },
          offReason: mutation === 'publish' ? 'form_fields_changed' : 'form_page_deleted',
        });
      }
      expect(await prisma.automationActivationGeneration.count({ where: { automationId: broken.id, closedAt: null } })).toBe(0);
    });

    it('does not capture a submission inserted while off when repair commits during that submission', async () => {
      const broken = await repairableFlow('In-flight submission');
      const replacement = await createLiveGiftForm(pubA, 'In-flight replacement');
      const reader = await createActiveReader(readerEmail('in-flight'));
      await prisma.$executeRawUnsafe(`
        CREATE FUNCTION wait_for_repair_submission() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN
            PERFORM pg_advisory_xact_lock(hashtextextended('test:repair-submission:' || NEW.form_id::text, 0));
            RETURN NEW;
          END;
        $$`);
      try {
        await prisma.$executeRawUnsafe(`
          CREATE TRIGGER wait_for_repair_submission AFTER INSERT ON form_submissions
          FOR EACH ROW EXECUTE FUNCTION wait_for_repair_submission()`);
        const key = `test:repair-submission:${replacement.formId}`;
        await whileLocked(key, async (unlock) => {
          const submitting = Promise.resolve(submitForm(replacement.formId, { f_email: reader.email, f_consent: true }).expect(201));
          try {
            await waitForAdvisoryWaiters(key, 1);
            await repair(broken.id, broken.revision, replacement.formId).expect(200);
          } finally {
            await unlock();
            await submitting;
          }
        });
      } finally {
        await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS wait_for_repair_submission ON form_submissions');
        await prisma.$executeRawUnsafe('DROP FUNCTION wait_for_repair_submission()');
      }
      expect(await prisma.automationFormEvent.count({ where: { formId: replacement.formId } })).toBe(0);
      await submitForm(replacement.formId, { f_email: reader.email, f_consent: true }).expect(201);
      await confirmToken((await dispatchLatestNotice(reader.email)).token).expect(200);
      await runAndSend();
      expect(await prisma.automationEnrollment.count({ where: { automationId: broken.id, subscriberId: reader.id } })).toBe(1);
    });
  });

  it('maintains canonical lock order without deadlocks across overlapping submit, event processing, publish, confirm and consent transactions', async () => {
    const f = await createLiveGiftForm(pubA, 'Race Page', 'Race Form');
    const flow = await activateFormAutomation(pubA, f.formId, tagA);
    const readers = await Promise.all(
      Array.from({ length: 4 }, (_, i) => createActiveReader(readerEmail(`overlap-${i}`))),
    );

    await submitForm(f.formId, { f_email: readers[0].email, f_consent: true, f_note: '0' }).expect(201);
    const { token: tok0 } = await dispatchLatestNotice(readers[0].email, now);
    await submitForm(f.formId, { f_email: readers[1].email, f_consent: true, f_note: '1' }).expect(201);
    const { token: tok1 } = await dispatchLatestNotice(readers[1].email, now);
    const sub2 = await submitForm(f.formId, { f_email: readers[2].email, f_consent: true, f_note: '2' }).expect(201);
    const event2 = await prisma.automationFormEvent.findFirstOrThrow({
      where: { submissionId: sub2.body.id },
      select: { id: true },
    });

    const page = (await api('get', `/website/pages/${f.pageId}`).expect(200)).body;
    await api('patch', `/website/pages/${f.pageId}`, {
      version: page.version,
      data: removeFormBlocks(page.data) as object,
    }).expect(200);
    const site = (await api('get', '/website').expect(200)).body;

    const results = await Promise.all([
      submitForm(f.formId, { f_email: readers[3].email, f_consent: true, f_note: '3' }),
      noticeWorker.processEvents(now),
      confirmToken(tok0),
      confirmToken(tok1),
      prisma.$transaction(async (tx) => {
        await tx.subscriber.update({
          where: { id: readers[1].id },
          data: { status: 'UNSUBSCRIBED', unsubscribedAt: now },
        });
        await endRunsWithoutConsent(tx, [readers[1].id], now);
      }),
      api('post', '/website/publish', { revision: site.revision }),
    ]);

    expect(results[5].status).toBe(200);
    expect([201, 404]).toContain(results[0].status);
    expect([200, 400]).toContain(results[2].status);
    expect([200, 400]).toContain(results[3].status);

    // Final-review Finding 10: claimed event completed cleanly without a retry.
    const finishedEvent2 = await prisma.automationFormEvent.findUniqueOrThrow({
      where: { id: event2.id },
    });
    expect(finishedEvent2.status).toBe('PROCESSED');
    expect(finishedEvent2.attempts).toBe(1);

    expect((await api('get', `/automations/${flow.id}`).expect(200)).body).toMatchObject({
      state: 'OFF',
      offReason: 'form_removed',
    });
    expect(
      await prisma.automationFormProof.count({
        where: { formId: f.formId, status: { in: ['QUEUED', 'SENT'] } },
      }),
    ).toBe(0);
  });

  it('cleans up automation_form_proofs and targets cleanly during segment bulk subscriber deletion', async () => {
    await activateFormAutomation(pubA, formA, tagA);
    const reader = await createActiveReader(readerEmail('bulk-del'));
    await submitForm(formA, { f_email: reader.email, f_consent: true, f_note: 'bulk' }).expect(201);
    await noticeWorker.processEvents(now);
    expect(
      await prisma.automationFormProof.count({ where: { subscriberId: reader.id } }),
    ).toBe(1);

    const seg = (
      await api('post', '/segments', { name: `Bulk ${runId}`, type: 'MANUAL' }).expect(201)
    ).body;
    await prisma.segmentMember.create({
      data: { publicationId: pubA, segmentId: seg.id, subscriberId: reader.id },
    });
    await api('post', `/segments/${seg.id}/bulk`, {
      action: 'delete',
      confirmed: true,
    }).expect(200);

    expect(
      await prisma.automationFormProof.count({ where: { subscriberId: reader.id } }),
    ).toBe(0);
    expect(
      await prisma.subscriber.findUnique({ where: { id: reader.id } }),
    ).toBeNull();
  });

  it('captures only ACTIVE unsuppressed readers at submission so unsubscribed -> resubscribe before processing gets nothing (Final Finding 1)', async () => {
    await activateFormAutomation(pubA, formA, tagA);
    const unsub = await prisma.subscriber.create({
      data: {
        publicationId: pubA,
        email: readerEmail('unsub-resub'),
        source: 'WEBSITE',
        status: 'UNSUBSCRIBED',
      },
    });
    const suppressed = await createActiveReader(readerEmail('dns-resub'));
    await prisma.$executeRaw`
      INSERT INTO do_not_send (publication_id, email_hash, reason)
      VALUES (${pubA}::uuid, ${emailHashSql(Prisma.sql`${pubA}::uuid`, Prisma.sql`${suppressed.email}`)}, 'SUPPRESSED'::"SubscriberStatus")`;

    const unsubSub = await submitForm(formA, {
      f_email: unsub.email,
      f_consent: true,
      f_note: 'was unsub',
    }).expect(201);
    const dnsSub = await submitForm(formA, {
      f_email: suppressed.email,
      f_consent: true,
      f_note: 'was suppressed',
    }).expect(201);

    // Event rows were written uniformly, but subscriber_id and consent_epoch stay NULL for both!
    for (const sid of [unsubSub.body.id, dnsSub.body.id]) {
      const ev = await prisma.automationFormEvent.findFirstOrThrow({ where: { submissionId: sid } });
      expect(ev.subscriberId).toBeNull();
      expect(ev.consentEpoch).toBeNull();
    }

    // Both become ACTIVE + unsuppressed BEFORE the worker processes the events.
    await prisma.subscriber.update({ where: { id: unsub.id }, data: { status: 'ACTIVE' } });
    await prisma.$executeRaw`
      DELETE FROM do_not_send
      WHERE publication_id = ${pubA}::uuid
        AND email_hash = ${emailHashSql(Prisma.sql`${pubA}::uuid`, Prisma.sql`${suppressed.email}`)}`;

    await noticeWorker.runPass(now);
    expect(
      await prisma.automationFormProof.count({ where: { subscriberId: { in: [unsub.id, suppressed.id] } } }),
    ).toBe(0);
    expect(mailbox.filter({ to: unsub.email })).toHaveLength(0);
    expect(mailbox.filter({ to: suppressed.email })).toHaveLength(0);
  });

  it('clears event PII on finish and single/bulk reader delete, prunes finished events, and handles deleted submissions cleanly (Final Findings 2, 4)', async () => {
    await activateFormAutomation(pubA, formA, tagA);

    // 1. Finished event has subscriberId, consentEpoch, emailHash and submissionId cleared.
    const finishedReader = await createActiveReader(readerEmail('ev-finish'));
    const finSub = await submitForm(formA, {
      f_email: finishedReader.email,
      f_consent: true,
      f_note: 'fin',
    }).expect(201);
    const finEv = await prisma.automationFormEvent.findFirstOrThrow({
      where: { submissionId: finSub.body.id },
      select: { id: true },
    });
    await noticeWorker.processEvents(now);
    const afterFin = await prisma.automationFormEvent.findUniqueOrThrow({ where: { id: finEv.id } });
    expect(afterFin).toMatchObject({
      status: 'PROCESSED',
      subscriberId: null,
      consentEpoch: null,
      emailHash: null,
      submissionId: null,
    });

    // 2. Single reader delete clears pending event fields; worker finishes it with no proof while keeping throttle ledger.
    const singleDel = await createActiveReader(readerEmail('single-del'));
    const singleSub = await submitForm(formA, {
      f_email: singleDel.email,
      f_consent: true,
      f_note: 'sdel',
    }).expect(201);
    const singleEv = await prisma.automationFormEvent.findFirstOrThrow({
      where: { submissionId: singleSub.body.id },
      select: { id: true },
    });
    await prisma.subscriber.delete({ where: { id: singleDel.id } });
    const clearedSingle = await prisma.automationFormEvent.findUniqueOrThrow({
      where: { id: singleEv.id },
    });
    expect(clearedSingle).toMatchObject({
      status: 'PENDING',
      subscriberId: null,
      consentEpoch: null,
      emailHash: null,
      submissionId: null,
    });
    await noticeWorker.processEvents(now);
    expect(
      (await prisma.automationFormEvent.findUniqueOrThrow({ where: { id: singleEv.id } })).status,
    ).toBe('PROCESSED');
    expect(
      await prisma.automationFormProof.count({ where: { submissionId: singleSub.body.id } }),
    ).toBe(0);

    // 3. Bulk reader delete clears pending event fields while keeping anonymous throttle ledger.
    const bulkDel = await createActiveReader(readerEmail('bulk-ev-del'));
    const bulkSub = await submitForm(formA, {
      f_email: bulkDel.email,
      f_consent: true,
      f_note: 'bdel',
    }).expect(201);
    const bulkEv = await prisma.automationFormEvent.findFirstOrThrow({
      where: { submissionId: bulkSub.body.id },
      select: { id: true },
    });
    const seg = (await api('post', '/segments', { name: `BulkEv ${runId}`, type: 'MANUAL' }).expect(201)).body;
    await prisma.segmentMember.create({
      data: { publicationId: pubA, segmentId: seg.id, subscriberId: bulkDel.id },
    });
    await api('post', `/segments/${seg.id}/bulk`, { action: 'delete', confirmed: true }).expect(200);
    expect(
      await prisma.automationFormEvent.findUniqueOrThrow({ where: { id: bulkEv.id } }),
    ).toMatchObject({
      subscriberId: null,
      consentEpoch: null,
      emailHash: null,
      submissionId: null,
    });
    // Throttle ledger stays intact.
    expect(
      await prisma.automationFormThrottleEvent.count({ where: { publicationId: pubA } }),
    ).toBeGreaterThan(0);

    // 4. Finished events older than FORM_EVENT_RETENTION_MS are pruned by cleanup.
    await noticeWorker.processEvents(new Date(now.getTime() + FORM_EVENT_RETENTION_MS + 1000));
    expect(
      await prisma.automationFormEvent.findUnique({ where: { id: finEv.id } }),
    ).toBeNull();

    // 5. Finding 4: deleted submission before processing ends cleanly without error or proof.
    const delSubReader = await createActiveReader(readerEmail('del-sub'));
    const delSub = await submitForm(formA, {
      f_email: delSubReader.email,
      f_consent: true,
      f_note: 'gone',
    }).expect(201);
    await api('delete', `/forms/${formA}/submissions/${delSub.body.id}`).expect(204);
    await noticeWorker.processEvents(now);
    expect(
      await prisma.automationFormProof.count({ where: { subscriberId: delSubReader.id } }),
    ).toBe(0);
  });

  it('bounds capture timeouts inside savepoint so slow capture never loses a contact message (Final Finding 5)', async () => {
    await activateFormAutomation(pubA, formA, tagA);
    const reader = await createActiveReader(readerEmail('slow-cap'));
    await prisma.$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION delay_form_event_test() RETURNS trigger AS $$
      BEGIN
        PERFORM pg_sleep(1.5);
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;
      CREATE TRIGGER trg_delay_form_event_test
        BEFORE INSERT ON automation_form_events
        FOR EACH ROW EXECUTE FUNCTION delay_form_event_test();
    `);
    try {
      const start = Date.now();
      const res = await submitForm(formA, {
        f_email: reader.email,
        f_consent: true,
        f_note: 'Contact message that must survive slow capture',
      }).expect(201);
      const elapsed = Date.now() - start;
      expect(elapsed).toBeLessThan(3_000);
      expect(
        await prisma.formSubmission.findUnique({ where: { id: res.body.id } }),
      ).toBeTruthy();
      expect(
        await prisma.automationFormEvent.count({ where: { submissionId: res.body.id } }),
      ).toBe(0);
    } finally {
      await prisma.$executeRawUnsafe(`
        DROP TRIGGER IF EXISTS trg_delay_form_event_test ON automation_form_events;
        DROP FUNCTION IF EXISTS delay_form_event_test();
      `);
    }
  });

  it('skips registry lock on dry-run/non-replacing imports and returns 409 busy on contended replacing import (Final Finding 3)', async () => {
    const ws = createDefaultWorkspace();
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let acquired!: () => void;
    const ready = new Promise<void>((resolve) => {
      acquired = resolve;
    });
    const holder = prisma.$transaction(
      async (tx) => {
        await lockAutomationRegistryExclusive(tx, pubB);
        acquired();
        await held;
      },
      { timeout: 15_000 },
    );
    await ready;
    try {
      // Dry run (even with replaceWebsite: true) does NOT take the exclusive registry lock!
      const dry = await api(
        'post',
        '/imports',
        { source: { workspace: ws }, options: { dryRun: true, replaceWebsite: true } },
        pubB,
      ).expect(200);
      expect(dry.body.dryRun).toBe(true);

      // Non-replacing import (replaceWebsite: false) does NOT take the exclusive registry lock!
      const nonReplacing = await api(
        'post',
        '/imports',
        { source: { workspace: ws }, options: { replaceWebsite: false } },
        pubB,
      ).expect(200);
      expect(nonReplacing.body.website.status).toBe('skipped');

      // Real replacing import takes the exclusive registry lock with bounded wait -> 409 busy!
      const busy = await api(
        'post',
        '/imports',
        { source: { workspace: ws }, options: { replaceWebsite: true } },
        pubB,
      ).expect(409);
      expect(busy.body).toEqual({
        code: 'busy',
        message: 'Something else is changing right now. Try again.',
      });
    } finally {
      release();
      await holder;
    }
  });

  it('reads injected clock after final locks in dispatch gate and confirmation (Final Finding 6)', async () => {
    await activateFormAutomation(pubA, formA, tagA);

    // 1. Dispatch gate: advance clock past 1h freshness DURING pacer.turn() -> expired, NOT sent!
    const rDispatch = await createActiveReader(readerEmail('clk-dispatch'));
    await submitForm(formA, { f_email: rDispatch.email, f_consent: true, f_note: 'd' }).expect(201);
    await noticeWorker.processEvents();

    const pacer = app.get(SendPacer);
    const turnSpy = vi.spyOn(pacer, 'turn').mockImplementationOnce(async () => {
      now = new Date(now.getTime() + FORM_NOTICE_MAX_AGE_MS + 1000);
    });
    await noticeWorker.dispatchNext();
    turnSpy.mockRestore();

    expect(mailbox.filter({ to: rDispatch.email })).toHaveLength(0);
    expect(
      (await prisma.automationFormProof.findFirstOrThrow({ where: { subscriberId: rDispatch.id } }))
        .invalidatedReason,
    ).toBe('expired_before_dispatch');

    // 2. Confirmation: advance clock past 30m proof expiry WHILE confirm waits on locked subscriber row!
    now = new Date();
    const rConfirm = await createActiveReader(readerEmail('clk-confirm'));
    await submitForm(formA, { f_email: rConfirm.email, f_consent: true, f_note: 'c' }).expect(201);
    const { token } = await dispatchLatestNotice(rConfirm.email);

    let releaseSub!: () => void;
    const holdSub = new Promise<void>((resolve) => {
      releaseSub = resolve;
    });
    let subLocked!: () => void;
    const subReady = new Promise<void>((resolve) => {
      subLocked = resolve;
    });
    const subHolder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM subscribers WHERE id = ${rConfirm.id}::uuid FOR UPDATE`;
      subLocked();
      await holdSub;
    });
    await subReady;

    const confirmPromise = confirmToken(token);
    await new Promise((r) => setTimeout(r, 80));
    // Advance clock past 30m expiry BEFORE releasing the lock.
    now = new Date(now.getTime() + 31 * MINUTE);
    releaseSub();
    await subHolder;

    const res = await confirmPromise.expect(400);
    expect(res.body).toEqual(GENERIC_INVALID);
    expect(
      (await prisma.automationFormProof.findFirstOrThrow({ where: { subscriberId: rConfirm.id } }))
        .invalidatedReason,
    ).toBe('expired');
  });

  it('charges publication intake allowance for unmatched opted-in events before membership lookup (Final Finding 7)', async () => {
    const tagB = (await prisma.tag.create({ data: { publicationId: pubB, name: 'PubCap Tag' } })).id;
    const { formId: formB } = await createLiveGiftForm(pubB, 'PubCap Page', 'PubCap Form');
    await activateFormAutomation(pubB, formB, tagB);

    // Seed 58 prior PUB_NOTICE rows, then submit 2 UNMATCHED stranger opted-in events.
    await prisma.automationFormThrottleEvent.createMany({
      data: Array.from({ length: MAX_FORM_PROOFS_PER_PUBLICATION_HOUR - 2 }, () => ({
        kind: 'PUB_NOTICE' as const,
        publicationId: pubB,
        keyHash: pubB,
        createdAt: now,
      })),
    });
    await submitForm(formB, { f_email: readerEmail('pub-stranger-1'), f_consent: true, f_note: '1' }).expect(201);
    await submitForm(formB, { f_email: readerEmail('pub-stranger-2'), f_consent: true, f_note: '2' }).expect(201);
    await noticeWorker.processEvents(now);

    expect(
      await prisma.automationFormThrottleEvent.count({
        where: { kind: 'PUB_NOTICE', keyHash: pubB },
      }),
    ).toBe(MAX_FORM_PROOFS_PER_PUBLICATION_HOUR);

    // Next submission is an actual ACTIVE reader in pubB -> blocked because strangers exhausted pub intake cap!
    const realReader = await createActiveReader(readerEmail('pub-after-strangers'), pubB);
    const sub = await submitForm(formB, {
      f_email: realReader.email,
      f_consent: true,
      f_note: 'blocked',
    }).expect(201);
    await noticeWorker.processEvents(now);
    expect(
      await prisma.automationFormProof.count({ where: { submissionId: sub.body.id } }),
    ).toBe(0);
  });

  it('runs two concurrent notice workers across publications with overlapping addresses and IPs without deadlocks or retries (Final Finding 10)', async () => {
    const tagB = (await prisma.tag.create({ data: { publicationId: pubB, name: 'TwoWorker Tag' } })).id;
    const { formId: formB } = await createLiveGiftForm(pubB, 'TwoWorker Page', 'TwoWorker Form');
    await activateFormAutomation(pubA, formA, tagA);
    await activateFormAutomation(pubB, formB, tagB);

    const sharedAddr1 = readerEmail('cross-1');
    const sharedAddr2 = readerEmail('cross-2');
    const sharedIp = '198.51.100.249';
    await createActiveReader(sharedAddr1, pubA);
    await createActiveReader(sharedAddr1, pubB);
    await createActiveReader(sharedAddr2, pubA);
    await createActiveReader(sharedAddr2, pubB);

    const subs = await Promise.all([
      submitForm(formA, { f_email: sharedAddr1, f_consent: true, f_note: 'a1' }, { ip: sharedIp }).expect(201),
      submitForm(formB, { f_email: sharedAddr1, f_consent: true, f_note: 'b1' }, { ip: sharedIp }).expect(201),
      submitForm(formA, { f_email: sharedAddr2, f_consent: true, f_note: 'a2' }, { ip: sharedIp }).expect(201),
      submitForm(formB, { f_email: sharedAddr2, f_consent: true, f_note: 'b2' }, { ip: sharedIp }).expect(201),
    ]);
    const eventIds = (
      await prisma.automationFormEvent.findMany({
        where: { submissionId: { in: subs.map((s) => s.body.id) } },
        select: { id: true },
      })
    ).map((e) => e.id);
    expect(eventIds).toHaveLength(4);

    // Run two separate worker instances concurrently across both publications!
    const worker2 = new AutomationFormNoticeService(
      prisma,
      app.get(ConfigService),
      app.get(EmailConfig),
      app.get(Mailer),
      app.get(SendPacer),
      () => now,
    );
    const [count1, count2] = await Promise.all([
      noticeWorker.processEvents(now),
      worker2.processEvents(now),
    ]);
    expect(count1 + count2).toBe(4);

    const finished = await prisma.automationFormEvent.findMany({
      where: { id: { in: eventIds } },
      select: { status: true, attempts: true },
    });
    expect(finished).toHaveLength(4);
    for (const ev of finished) {
      expect(ev.status).toBe('PROCESSED');
      expect(ev.attempts).toBe(1);
    }
    expect(
      await prisma.automationFormProof.count({
        where: { submissionId: { in: subs.map((s) => s.body.id) } },
      }),
    ).toBe(4);
  });

  describe('what the provider reports about a notice', () => {
    const report = (eventType: string, messageId: string, tag?: string) => {
      const event: SesEvent = {
        eventType,
        mail: { messageId, tags: tag ? { automation_form_proof: [tag] } : {} },
        bounce: { bounceType: 'Permanent' },
        click: { link: 'https://app.example.test/automations/confirm' },
      };
      return app.get(EmailEventsService).record(event, now);
    };
    const submitted = async (label: string) => {
      const reader = await createActiveReader(readerEmail(label));
      await submitForm(formA, { f_email: reader.email, f_consent: true, f_note: 'x' }).expect(201);
      await noticeWorker.processEvents(now);
      const proof = () => prisma.automationFormProof.findFirstOrThrow({ where: { subscriberId: reader.id } });
      const status = async () => (await prisma.subscriber.findUniqueOrThrow({ where: { id: reader.id } })).status;
      return { reader, proof, status };
    };
    afterEach(() => {
      vi.spyOn(mailbox, 'send').mockRestore();
    });

    it.each([
      ['Bounce', 'BOUNCED'],
      ['Complaint', 'COMPLAINED'],
    ])('stops all email to the reader after a %s, also before the message id is saved or when it never is', async (type, expected) => {
      await activateFormAutomation(pubA, formA, tagA);

      // Known by its message id. The notice asks nothing about opens or clicks.
      const known = await submitted('known');
      const { token } = await dispatchLatestNotice(known.reader.email);
      const before = await known.proof();
      for (const other of ['Send', 'Delivery', 'Open', 'Click']) await report(other, before.messageId!, before.id);
      expect(await known.proof()).toEqual(before);
      await report(type, 'another-id', before.id); // another email than the one it was
      expect(await known.status()).toBe('ACTIVE');
      await report(type, before.messageId!);
      expect(await known.status()).toBe(expected);
      expect(await known.proof()).toMatchObject({ status: 'INVALIDATED', invalidatedReason: expected.toLowerCase() });
      await confirmToken(token).expect(400);

      // While the provider is still answering.
      const early = await submitted('early');
      const send = mailbox.send.bind(mailbox);
      const spy = vi.spyOn(mailbox as MailTransport, 'send');
      spy.mockImplementationOnce(async (message, options) => {
        const { id, status, messageId } = await early.proof();
        expect({ status, messageId, tag: options.idempotencyKey }).toEqual({ status: 'SENDING', messageId: null, tag: `automation_form_proof=${id}` });
        await report(type, message.messageId, id);
        return send(message);
      });
      const { token: late } = await dispatchLatestNotice(early.reader.email);
      expect(await early.status()).toBe(expected);
      await confirmToken(late).expect(400);

      // The provider took it, but its answer was lost.
      const unclear = await submitted('unclear');
      spy.mockRejectedValueOnce(new MailTimeoutError('request', 30_000));
      while (await noticeWorker.runPass(now));
      const lost = await unclear.proof();
      expect(lost).toMatchObject({ status: 'FAILED', messageId: null });
      await report(type, 'ses-id', lost.id);
      expect(await unclear.status()).toBe(expected);
    });
  });

  it('answers 409 busy to a website change behind a slow segment refresh, and reconciles that publication later', async () => {
    const { pageId } = await createLiveGiftForm(pubA, 'Busy page', 'Busy form');
    const lost = await createLiveGiftForm(pubA, 'Lost page', 'Lost form');
    const flow = await activateFormAutomation(pubA, lost.formId, tagA);
    await prisma.form.update({ where: { id: lost.formId }, data: { isLive: false } });
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const holding = new Promise<void>((resolve) => (locked = resolve));
    const refresh = prisma.$transaction(
      async (tx) => {
        await lockAutomationRegistryShared(tx, pubA);
        locked();
        await released;
      },
      { timeout: 20_000 },
    );
    await holding;
    try {
      expect(await noticeWorker.reconcileForms(now)).toBe(0);
      expect((await api('delete', `/website/pages/${pageId}`).expect(409)).body.code).toBe('busy');
    } finally {
      release();
      await refresh;
    }
    expect(await noticeWorker.reconcileForms(now)).toBe(1);
    expect((await api('get', `/automations/${flow.id}`).expect(200)).body.state).toBe('OFF');
    await api('delete', `/website/pages/${pageId}`).expect(204);
  });
});
