import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  InMemoryMailTransport,
  MailConnectionError,
  MailTimeoutError,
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
import {
  MAX_FORM_PROOFS_PER_ADDRESS_DAY,
  MAX_FORM_PROOFS_PER_IP_HOUR,
  MAX_FORM_PROOFS_PER_PUBLICATION_HOUR,
} from '../src/automations/automation-form-trigger.js';
import { endRunsWithoutConsent } from '../src/automations/automation-reconciliation.js';
import {
  AUTOMATIONS_CLOCK,
  ENABLED_TRIGGERS,
} from '../src/automations/automations.service.js';
import type { Env } from '../src/config/env.js';
import { editorModule } from '../src/documents/editor-source.js';
import { EmailConfig } from '../src/email/email.config.js';
import {
  NewsletterRenderer,
  type WelcomeRenderInput,
} from '../src/email/newsletter-renderer.js';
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
  let servicesPageA = '';
  let tagA = '';
  let ipCounter = 1;
  let people = 0;

  // Dynamic test switches & controllable clock (starts slightly ahead of DB now() so
  // newly inserted rows with DB created_at are immediately due at `now`).
  let now = new Date(Date.now() + 5_000);
  const createdAutomations: string[] = [];
  const switches = {
    AUTOMATIONS_FORM_CONFIRMATION_ENABLED: true,
    AUTOMATIONS_FORM_CONFIRMATION_URL: CONFIRM_URL as string | undefined,
    AUTOMATIONS_ADMISSION_ENABLED: true,
    AUTOMATIONS_DISPATCH_ENABLED: true,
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
    return req.send({ values, ...(opts.trap !== undefined ? { trap: opts.trap } : {}) });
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
  async function createLiveGiftForm(pubId: string, title: string, formName = 'Free Gift Form') {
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
                id: 'f_email',
                type: 'email',
                label: 'Email address',
                placeholder: 'you@example.com',
                required: true,
                width: 'full',
                options: [],
              },
              {
                id: 'f_consent',
                type: 'checkbox',
                label: 'Yes, email me this guide',
                placeholder: '',
                required: false,
                width: 'full',
                options: [],
              },
              {
                id: 'f_note',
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
    opts: { reEntry?: 'ONCE' | 'EVERY_TIME'; waitAfterTag?: boolean } = {},
  ) {
    const created = (
      await api(
        'post',
        '/automations',
        { name: `Gift flow ${++people}` },
        pubId,
        { 'Idempotency-Key': `create-${randomUUID()}` },
      ).expect(201)
    ).body;

    const steps = opts.waitAfterTag
      ? [
          { id: 't1', type: 'ADD_TAG', tagId, next: 'w1' },
          { id: 'w1', type: 'WAIT', amount: 1, unit: 'DAY', next: 'end' },
          { id: 'end', type: 'END' },
        ]
      : [
          { id: 't1', type: 'ADD_TAG', tagId, next: 'end' },
          { id: 'end', type: 'END' },
        ];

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
            first: 't1',
            steps,
          },
        },
        pubId,
      ).expect(200)
    ).body;

    const pre = (
      await api(
        'post',
        `/automations/${created.id}/preflight`,
        { expectedRevision: saved.revision, intent: 'ACTIVATE' },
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
          expectedRevision: saved.revision,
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
      // drain queued notices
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

    app = setupApp(moduleRef.createNestApplication());
    await app.init();

    prisma = app.get(PrismaService);
    mailbox = app.get(EmailConfig).transport as InMemoryMailTransport;
    noticeWorker = app.get(AutomationFormNoticeService);
    admission = app.get(AutomationAdmissionService);
    execution = app.get(AutomationExecutionService);

    // Create owner & two publications with websites.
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
    tagA = (
      await prisma.tag.create({ data: { publicationId: pubA, name: 'Gift Sent' } })
    ).id;
    const f = await createLiveGiftForm(pubA, 'Free Guide', 'Free Guide Form');
    formA = f.formId;
    servicesPageA = f.pageId;
  });

  afterAll(async () => {
    if (!app) return;
    await prisma.publication.deleteMany({ where: { slug: { startsWith: runId } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${runId}.test` } } });
    await app.close();
  });

  beforeEach(() => {
    now = new Date(Date.now() + 5_000);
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
    await prisma.automationFormProof.deleteMany({
      where: { publicationId: { in: [pubA, pubB] }, status: 'QUEUED' },
    });
    await prisma.automationSignal.deleteMany({
      where: { publicationId: { in: [pubA, pubB] }, status: 'PENDING' },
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

    // 3. Both on -> activate, then turn switch off and verify no notice is queued and proofs are rejected.
    switches.AUTOMATIONS_FORM_CONFIRMATION_URL = CONFIRM_URL;
    const flow = await activateFormAutomation(pubA, formA, tagA);
    const sub = await createActiveReader(readerEmail('gated'));

    // Queue + send a valid proof while enabled
    await submitForm(formA, {
      f_email: sub.email,
      f_consent: true,
      f_note: 'Private answer that must never leak',
    }).expect(201);
    const { token } = await dispatchLatestNotice(sub.email);

    // Turn switch off: new submission queues nothing, and existing proof is refused!
    switches.AUTOMATIONS_FORM_CONFIRMATION_ENABLED = false;
    const sub2 = await createActiveReader(readerEmail('gated2'));
    await submitForm(formA, {
      f_email: sub2.email,
      f_consent: true,
      f_note: 'none',
    }).expect(201);
    expect(
      await prisma.automationFormProof.count({ where: { subscriberId: sub2.id } }),
    ).toBe(0);

    const rejected = await confirmToken(token).expect(400);
    expect(rejected.headers['cache-control']).toBe('no-store');
    expect(rejected.body).toEqual(GENERIC_INVALID);

    // Clean up this automation so later tests start fresh on formA.
    await prisma.automation.update({
      where: { id: flow.id },
      data: { deletedAt: now, state: 'OFF' },
    });
  });

  it('completes end-to-end verified enrollment, never leaks form answers, and rejects spoofed/unconfirmed addresses', async () => {
    const flow = await activateFormAutomation(pubA, formA, tagA);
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

    // Respects AUTOMATIONS_DISPATCH_ENABLED=false: proof stays QUEUED and nothing leaves.
    switches.AUTOMATIONS_DISPATCH_ENABLED = false;
    expect(await noticeWorker.runPass(now)).toBe(0);
    expect(mailbox.filter({ to: bob.email })).toHaveLength(0);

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
    });
    expect(consumed.status).toBe('CONSUMED');
    expect(consumed.tokenHash).toBeNull();
    expect(consumed.signalId).toBeTruthy();

    // Admission + execution enrolls Alice and applies the tag.
    expect(await admission.runPass(now)).toBe(1);
    expect(await execution.runPass(now)).toBe(1);
    const aliceTag = await prisma.subscriberTag.findFirst({
      where: { publicationId: pubA, subscriberId: alice.id, tagId: tagA },
    });
    expect(aliceTag).toBeTruthy();

    // Bob is STILL not enrolled.
    expect(
      await prisma.automationEnrollment.count({ where: { subscriberId: bob.id } }),
    ).toBe(0);

    await prisma.automation.update({
      where: { id: flow.id },
      data: { deletedAt: now, state: 'OFF' },
    });
  });

  it('skips missing opt-in, unknown, inactive, suppressed, wrong-pub, trap, duplicate and closed submissions with identical public answers', async () => {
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

    // 1. Missing opt-in (checkbox false)
    const noOptIn = await submitForm(formA, {
      f_email: active.email,
      f_consent: false,
      f_note: 'No opt-in',
    }).expect(201);
    expect(Object.keys(noOptIn.body).sort()).toEqual(['id', 'receivedAt']);

    // 2. Unknown address
    const unknownRes = await submitForm(formA, {
      f_email: unknownAddr,
      f_consent: true,
      f_note: 'Stranger',
    }).expect(201);
    expect(Object.keys(unknownRes.body).sort()).toEqual(['id', 'receivedAt']);
    // Never creates a subscriber!
    expect(
      await prisma.subscriber.findUnique({
        where: { publicationId_email: { publicationId: pubA, email: unknownAddr } },
      }),
    ).toBeNull();

    // 3. Unsubscribed reader — never reactivated, no notice
    const unsubRes = await submitForm(formA, {
      f_email: unsub.email,
      f_consent: true,
      f_note: 'Unsub',
    }).expect(201);
    expect(Object.keys(unsubRes.body).sort()).toEqual(['id', 'receivedAt']);
    expect(
      (await prisma.subscriber.findUniqueOrThrow({ where: { id: unsub.id } })).status,
    ).toBe('UNSUBSCRIBED');

    // 4. Do-not-send reader — identical public answer, no notice
    const dnsRes = await submitForm(formA, {
      f_email: suppressed.email,
      f_consent: true,
      f_note: 'DNS',
    }).expect(201);
    expect(Object.keys(dnsRes.body).sort()).toEqual(['id', 'receivedAt']);

    // 5. Subscriber in Pub B only — identical public answer, no notice
    const wrongPubRes = await submitForm(formA, {
      f_email: wrongPub.email,
      f_consent: true,
      f_note: 'Other pub',
    }).expect(201);
    expect(Object.keys(wrongPubRes.body).sort()).toEqual(['id', 'receivedAt']);

    // 6. Trap (honeypot) — identical shape, nothing saved, no notice
    const trapRes = await submitForm(
      formA,
      { f_email: active.email, f_consent: true, f_note: 'Bot' },
      { trap: 'spam' },
    ).expect(201);
    expect(Object.keys(trapRes.body).sort()).toEqual(['id', 'receivedAt']);

    // None of the above queued any proof.
    expect(
      await prisma.automationFormProof.count({ where: { automationId: flow.id } }),
    ).toBe(0);

    // 7. Duplicate Idempotency-Key retry queues only ONE proof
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
    expect(
      await prisma.automationFormProof.count({ where: { submissionId: first.body.id } }),
    ).toBe(1);

    // 8. Closed form returns 409 form_closed, queues no proof, and does NOT turn off the automation!
    await api('patch', `/forms/${formA}`, { acceptingSubmissions: false }).expect(200);
    await submitForm(formA, {
      f_email: active.email,
      f_consent: true,
      f_note: 'Closed',
    }).expect(409);
    expect(await noticeWorker.reconcileForms(now)).toBe(0);
    const afterClose = (await api('get', `/automations/${flow.id}`).expect(200)).body;
    expect(afterClose.state).toBe('ON');
    await api('patch', `/forms/${formA}`, { acceptingSubmissions: true }).expect(200);

    await prisma.automation.update({
      where: { id: flow.id },
      data: { deletedAt: now, state: 'OFF' },
    });
  });

  it('rejects expired, reused, tampered and wrong-purpose proofs with one generic answer, and handles concurrent confirmations', async () => {
    const flow = await activateFormAutomation(pubA, formA, tagA);
    const sub1 = await createActiveReader(readerEmail('exp'));
    const sub2 = await createActiveReader(readerEmail('race'));
    const sub3 = await createActiveReader(readerEmail('purpose'));

    // 1. Expired proof (30m + 1s later)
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

    // 2. Tampered proof
    const tampered = await confirmToken(`${expToken}tampered`).expect(400);
    expect(tampered.body).toEqual(GENERIC_INVALID);

    // 3. Wrong purpose
    await submitForm(formA, { f_email: sub3.email, f_consent: true, f_note: 'x' }).expect(201);
    const { token: wrongPurposeToken } = await dispatchLatestNotice(sub3.email, now);
    await prisma.automationFormProof.updateMany({
      where: { subscriberId: sub3.id },
      data: { purpose: 'OTHER_PURPOSE' },
    });
    const wrongPurposeRes = await confirmToken(wrongPurposeToken).expect(400);
    expect(wrongPurposeRes.body).toEqual(GENERIC_INVALID);

    // 4. Concurrent confirmation race + reuse
    await submitForm(formA, { f_email: sub2.email, f_consent: true, f_note: 'x' }).expect(201);
    const { token: raceToken } = await dispatchLatestNotice(sub2.email, now);
    const [r1, r2, r3] = await Promise.all([
      confirmToken(raceToken),
      confirmToken(raceToken),
      confirmToken(raceToken),
    ]);
    const statuses = [r1.status, r2.status, r3.status].toSorted((a, b) => a - b);
    expect(statuses).toEqual([200, 400, 400]);
    for (const r of [r1, r2, r3].filter((x) => x.status === 400)) {
      expect(r.body).toEqual(GENERIC_INVALID);
    }
    expect(
      await prisma.automationSignal.count({
        where: { publicationId: pubA, automationId: flow.id, subscriberId: sub2.id },
      }),
    ).toBe(1);

    // Reused proof after confirmation gets the exact same generic error.
    const reused = await confirmToken(raceToken).expect(400);
    expect(reused.body).toEqual(GENERIC_INVALID);

    await prisma.automation.update({
      where: { id: flow.id },
      data: { deletedAt: now, state: 'OFF' },
    });
  });

  it('invalidates outstanding proofs on unsubscribe -> resubscribe (both QUEUED and SENT)', async () => {
    const flow = await activateFormAutomation(pubA, formA, tagA);
    const sentReader = await createActiveReader(readerEmail('unsub-sent'));
    const queuedReader = await createActiveReader(readerEmail('unsub-queued'));

    // SENT proof
    await submitForm(formA, { f_email: sentReader.email, f_consent: true, f_note: 'a' }).expect(201);
    const { token: sentToken } = await dispatchLatestNotice(sentReader.email, now);

    // QUEUED proof (not yet dispatched)
    await submitForm(formA, { f_email: queuedReader.email, f_consent: true, f_note: 'b' }).expect(201);

    // Both unsubscribe (trigger bumps automationConsentEpoch 0 -> 1) and immediately resubscribe!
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

    // SENT proof must be rejected even though the reader is ACTIVE again.
    const res = await confirmToken(sentToken).expect(400);
    expect(res.body).toEqual(GENERIC_INVALID);
    expect(
      (await prisma.automationFormProof.findFirstOrThrow({ where: { subscriberId: sentReader.id } }))
        .status,
    ).toBe('INVALIDATED');

    // QUEUED proof must NOT be sent.
    const mailsBefore = mailbox.filter({ to: queuedReader.email }).length;
    await noticeWorker.runPass(now);
    expect(mailbox.filter({ to: queuedReader.email }).length).toBe(mailsBefore);
    expect(
      (await prisma.automationFormProof.findFirstOrThrow({ where: { subscriberId: queuedReader.id } }))
        .status,
    ).toBe('INVALIDATED');

    await prisma.automation.update({
      where: { id: flow.id },
      data: { deletedAt: now, state: 'OFF' },
    });
  });

  it('enforces address (cross-pub), IP and publication throttles while keeping public responses identical', async () => {
    const tagB = (await prisma.tag.create({ data: { publicationId: pubB, name: 'Gift B' } })).id;
    const { formId: formB } = await createLiveGiftForm(pubB, 'Beta Gift', 'Beta Form');
    const flowA = await activateFormAutomation(pubA, formA, tagA);
    const flowB = await activateFormAutomation(pubB, formB, tagB);

    // 1. Address throttle across publications (5/day across pubA + pubB)
    const sharedEmail = readerEmail('throttled-addr');
    await createActiveReader(sharedEmail, pubA);
    await createActiveReader(sharedEmail, pubB);
    for (let i = 0; i < 3; i += 1) {
      await submitForm(formA, { f_email: sharedEmail, f_consent: true, f_note: `a${i}` }).expect(201);
    }
    for (let i = 0; i < 2; i += 1) {
      await submitForm(formB, { f_email: sharedEmail, f_consent: true, f_note: `b${i}` }).expect(201);
    }
    // 6th across publications still returns 201 and saves in inbox, but queues no proof.
    const sixth = await submitForm(formB, {
      f_email: sharedEmail,
      f_consent: true,
      f_note: 'b-over',
    }).expect(201);
    expect(
      await prisma.formSubmission.findUnique({ where: { id: sixth.body.id } }),
    ).toBeTruthy();
    expect(
      await prisma.automationFormProof.count({ where: { submissionId: sixth.body.id } }),
    ).toBe(0);
    expect(
      await prisma.automationFormProof.count({
        where: { subscriber: { email: sharedEmail } },
      }),
    ).toBe(MAX_FORM_PROOFS_PER_ADDRESS_DAY);

    // 2. IP throttle (10/hour from same IP across distinct readers)
    const floodIp = '203.0.113.77';
    for (let i = 0; i < MAX_FORM_PROOFS_PER_IP_HOUR; i += 1) {
      const r = await createActiveReader(readerEmail(`ip-${i}`), pubA);
      await submitForm(
        formA,
        { f_email: r.email, f_consent: true, f_note: 'ip' },
        { ip: floodIp },
      ).expect(201);
    }
    const overIpReader = await createActiveReader(readerEmail('ip-over'), pubA);
    const overIpRes = await submitForm(
      formA,
      { f_email: overIpReader.email, f_consent: true, f_note: 'ip-over' },
      { ip: floodIp },
    ).expect(201);
    expect(
      await prisma.automationFormProof.count({ where: { submissionId: overIpRes.body.id } }),
    ).toBe(0);

    // 3. Publication throttle (60/hour): seed remaining proofs on pubB and assert 61st is skipped.
    const existingPubB = await prisma.automationFormProof.count({
      where: { publicationId: pubB },
    });
    const pubBReader = await createActiveReader(readerEmail('pub-cap'), pubB);
    const { formVersionId } = await prisma.formSubmission.findFirstOrThrow({
      where: { publicationId: pubB, formId: formB },
      select: { formVersionId: true },
    });
    const pubBGen = await prisma.automationActivationGeneration.findFirstOrThrow({
      where: { automationId: flowB.id },
      select: { id: true, versionId: true, generation: true },
    });
    for (let i = existingPubB; i < MAX_FORM_PROOFS_PER_PUBLICATION_HOUR; i += 1) {
      const s = await prisma.formSubmission.create({
        data: { publicationId: pubB, formId: formB, formVersionId, data: {} },
      });
      await prisma.automationFormProof.create({
        data: {
          publicationId: pubB,
          automationId: flowB.id,
          versionId: pubBGen.versionId,
          generationId: pubBGen.id,
          generation: pubBGen.generation,
          formId: formB,
          formVersionId,
          submissionId: s.id,
          subscriberId: pubBReader.id,
          consentEpoch: 0,
          emailHash: Buffer.alloc(32, i + 1),
          status: 'SENT',
        },
      });
    }
    const pubCapReader = await createActiveReader(readerEmail('pub-over'), pubB);
    const pubCapRes = await submitForm(formB, {
      f_email: pubCapReader.email,
      f_consent: true,
      f_note: 'cap',
    }).expect(201);
    expect(
      await prisma.automationFormProof.count({ where: { submissionId: pubCapRes.body.id } }),
    ).toBe(0);

    await prisma.automation.updateMany({
      where: { id: { in: [flowA.id, flowB.id] } },
      data: { deletedAt: now, state: 'OFF' },
    });
    // Clean up proofs from pubA so later tests have fresh pubA quota.
    await prisma.automationFormProof.deleteMany({ where: { publicationId: pubA } });
  });

  it('retries certainly-not-sent notices with a fresh token, and never resends unclear or interrupted sends', async () => {
    const flow = await activateFormAutomation(pubA, formA, tagA);

    // 1. certainlyNotSent (MailConnectionError) retries and succeeds with a fresh token
    const retryReader = await createActiveReader(readerEmail('retry'));
    await submitForm(formA, { f_email: retryReader.email, f_consent: true, f_note: 'r' }).expect(201);
    mailbox.failNext(
      new MailConnectionError('refused', {
        cause: Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }),
      } as never),
    );
    expect(await noticeWorker.runPass(now)).toBe(1);
    const afterFirstFail = await prisma.automationFormProof.findFirstOrThrow({
      where: { subscriberId: retryReader.id },
    });
    expect(afterFirstFail.status).toBe('QUEUED');
    expect(afterFirstFail.tokenHash).toBeNull();
    expect(afterFirstFail.attempts).toBe(1);

    // Advance past 15s backoff -> succeeds on attempt 2!
    const retryAt = new Date(now.getTime() + 20_000);
    const { token } = await dispatchLatestNotice(retryReader.email, retryAt);
    now = retryAt;
    await confirmToken(token).expect(200);

    // 2. Unclear provider error (MailTimeoutError) -> FAILED, NEVER resent
    const unclearReader = await createActiveReader(readerEmail('unclear'));
    await submitForm(formA, { f_email: unclearReader.email, f_consent: true, f_note: 'u' }).expect(201);
    mailbox.failNext(new MailTimeoutError('request', 30_000));
    expect(await noticeWorker.runPass(now)).toBe(1);

    const unclearProof = await prisma.automationFormProof.findFirstOrThrow({
      where: { subscriberId: unclearReader.id },
    });
    expect(unclearProof.status).toBe('FAILED');
    expect(unclearProof.tokenHash).toBeNull();
    // Advancing clock and running worker again sends NOTHING.
    expect(await noticeWorker.runPass(new Date(now.getTime() + 60 * MINUTE))).toBe(0);
    expect(mailbox.filter({ to: unclearReader.email })).toHaveLength(0);

    // 3. Interrupted SENDING row past claim timeout -> closed to FAILED, never resent
    const stuckReader = await createActiveReader(readerEmail('stuck'));
    await submitForm(formA, { f_email: stuckReader.email, f_consent: true, f_note: 's' }).expect(201);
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

    await prisma.automation.update({
      where: { id: flow.id },
      data: { deletedAt: now, state: 'OFF' },
    });
  });

  it('invalidates proofs on bound field edits, and turns off automations with lastForm + running drain on removal, page deletion and cascade', async () => {
    // A. Bound field edit (label change -> invalidates old proof, keeps automation ON; removing consent field -> turns automation OFF)
    const f1 = await createLiveGiftForm(pubA, 'Editable Gift', 'Editable Form');
    const flow1 = await activateFormAutomation(pubA, f1.formId, tagA);
    const r1 = await createActiveReader(readerEmail('field-edit'));
    await submitForm(f1.formId, { f_email: r1.email, f_consent: true, f_note: 'v1' }).expect(201);
    const { token: v1Token } = await dispatchLatestNotice(r1.email, now);

    // Change consent checkbox label and republish -> proof from v1 is invalidated, automation stays ON.
    const page1 = (await api('get', `/website/pages/${f1.pageId}`).expect(200)).body;
    const block1 = findFormBlock(page1.data)!;
    const fields1 = block1.props.fields as { id: string; label: string }[];
    fields1.find((f) => f.id === 'f_consent')!.label = 'Updated opt-in text';
    await api('patch', `/website/pages/${f1.pageId}`, {
      version: page1.version,
      data: page1.data,
    }).expect(200);
    await publishWebsite(pubA);

    expect((await api('get', `/automations/${flow1.id}`).expect(200)).body.state).toBe('ON');
    await confirmToken(v1Token).expect(400);

    // Now remove the consent field and republish -> automation turns OFF with form_fields_changed!
    const page1b = (await api('get', `/website/pages/${f1.pageId}`).expect(200)).body;
    const block1b = findFormBlock(page1b.data)!;
    block1b.props.fields = (block1b.props.fields as { id: string }[]).filter(
      (f) => f.id !== 'f_consent',
    );
    await api('patch', `/website/pages/${f1.pageId}`, {
      version: page1b.version,
      data: page1b.data,
    }).expect(200);
    await publishWebsite(pubA);

    const off1 = (await api('get', `/automations/${flow1.id}`).expect(200)).body;
    expect(off1).toMatchObject({
      state: 'OFF',
      offReason: 'form_fields_changed',
      lastForm: { id: f1.formId, name: 'Editable Form' },
    });

    // B. Removing Form block on publish turns automation OFF, keeps lastForm, invalidates outstanding proof,
    //    stops new admissions, AND lets an existing running enrollment finish and keep counts!
    const f2 = await createLiveGiftForm(pubA, 'Removable Gift', 'Guide Form Two');
    const flow2 = await activateFormAutomation(pubA, f2.formId, tagA, { waitAfterTag: true });
    const insideReader = await createActiveReader(readerEmail('inside'));
    const pendingReader = await createActiveReader(readerEmail('pending-proof'));

    await submitForm(f2.formId, { f_email: insideReader.email, f_consent: true, f_note: 'in' }).expect(201);
    const { token: insideToken } = await dispatchLatestNotice(insideReader.email, now);
    await confirmToken(insideToken).expect(200);
    expect(await admission.runPass(now)).toBe(1);
    // Run first step (ADD_TAG -> WAIT 1 DAY) so reader is currently RUNNING inside the flow.
    expect(await execution.runPass(now)).toBe(1);

    // Second reader has an outstanding SENT proof when the form is removed.
    await submitForm(f2.formId, { f_email: pendingReader.email, f_consent: true, f_note: 'p' }).expect(201);
    const { token: pendingToken } = await dispatchLatestNotice(pendingReader.email, now);

    // Remove the Form block from the page and publish.
    const page2 = (await api('get', `/website/pages/${f2.pageId}`).expect(200)).body;
    await api('patch', `/website/pages/${f2.pageId}`, {
      version: page2.version,
      data: removeFormBlocks(page2.data) as object,
    }).expect(200);
    await publishWebsite(pubA);

    const off2 = (await api('get', `/automations/${flow2.id}`).expect(200)).body;
    expect(off2).toMatchObject({
      state: 'OFF',
      offReason: 'form_removed',
      attentionReason: 'form_removed',
      lastForm: { id: f2.formId, name: 'Guide Form Two' },
      metrics: { inside: 1, completed: 0 },
    });

    // Outstanding proof was invalidated and rejected.
    await confirmToken(pendingToken).expect(400);

    // Advance 1 day: the running enrollment finishes cleanly and historical completed count is kept!
    const nextDay = new Date(now.getTime() + 24 * 60 * MINUTE + 1000);
    expect(await execution.runPass(nextDay)).toBe(1);
    const finished2 = (await api('get', `/automations/${flow2.id}`).expect(200)).body;
    expect(finished2.metrics).toMatchObject({ inside: 0, completed: 1 });

    // C. Page deletion turns dependent automation OFF with form_page_deleted and invalidates proofs.
    const f3 = await createLiveGiftForm(pubA, 'Deletable Page', 'Page Form Three');
    const flow3 = await activateFormAutomation(pubA, f3.formId, tagA);
    const r3 = await createActiveReader(readerEmail('page-del'));
    await submitForm(f3.formId, { f_email: r3.email, f_consent: true, f_note: 'd' }).expect(201);
    const { token: p3Token } = await dispatchLatestNotice(r3.email, now);

    await api('delete', `/website/pages/${f3.pageId}`).expect(204);
    const off3 = (await api('get', `/automations/${flow3.id}`).expect(200)).body;
    expect(off3).toMatchObject({
      state: 'OFF',
      offReason: 'form_page_deleted',
      lastForm: { id: f3.formId, name: 'Page Form Three' },
    });
    await confirmToken(p3Token).expect(400);

    // D. Direct DB cascade/delete of form + periodic reconciliation keeps renamed lastForm name!
    const f4 = await createLiveGiftForm(pubA, 'Cascade Page', 'Original Form Four');
    const flow4 = await activateFormAutomation(pubA, f4.formId, tagA);
    await api('patch', `/forms/${f4.formId}`, { name: 'Renamed Form Four' }).expect(200);
    await prisma.form.delete({ where: { id: f4.formId } });
    expect(await noticeWorker.reconcileForms(now)).toBe(1);
    const off4 = (await api('get', `/automations/${flow4.id}`).expect(200)).body;
    expect(off4).toMatchObject({
      state: 'OFF',
      offReason: 'form_removed',
      lastForm: { id: f4.formId, name: 'Renamed Form Four' },
    });

    // E. Replacing the form on an automation (new live version & generation) rejects proofs from the old form!
    const f5Old = await createLiveGiftForm(pubA, 'Old Replace Form', 'Old Form');
    const f5New = await createLiveGiftForm(pubA, 'New Replace Form', 'New Form');
    const flow5 = await activateFormAutomation(pubA, f5Old.formId, tagA);
    const r5 = await createActiveReader(readerEmail('replaced-form'));
    await submitForm(f5Old.formId, { f_email: r5.email, f_consent: true, f_note: 'old' }).expect(201);
    const { token: oldFormToken } = await dispatchLatestNotice(r5.email, now);

    // Simulate replacing the form (closing old generation and opening a new live version on f5New).
    const replacementGraph = {
      schemaVersion: 1,
      trigger: {
        type: 'FORM_SUBMITTED',
        formId: f5New.formId,
        emailFieldId: 'f_email',
        consentFieldId: 'f_consent',
      },
      audience: { type: 'EVERYONE' },
      reEntry: 'EVERY_TIME',
      first: 't1',
      steps: [{ id: 't1', type: 'ADD_TAG', tagId: tagA, next: null }],
    } as unknown as Prisma.InputJsonValue;
    await prisma.$transaction(async (tx) => {
      await tx.automationActivationGeneration.updateMany({
        where: { automationId: flow5.id, closedAt: null },
        data: { closedAt: now, draining: true },
      });
      const v2 = await tx.automationVersion.create({
        data: {
          publicationId: pubA,
          automationId: flow5.id,
          number: 2,
          schemaVersion: 1,
          sourceRevision: flow5.revision,
          graph: replacementGraph,
          triggerType: 'FORM_SUBMITTED',
          triggerResourceId: f5New.formId,
        },
        select: { id: true },
      });
      await tx.automationActivationGeneration.create({
        data: {
          publicationId: pubA,
          automationId: flow5.id,
          generation: 2,
          versionId: v2.id,
          triggerType: 'FORM_SUBMITTED',
          triggerResourceId: f5New.formId,
          openedAt: now,
        },
      });
      await tx.automation.update({
        where: { id: flow5.id },
        data: { liveVersionId: v2.id, draftGraph: replacementGraph, lastFormId: f5New.formId, lastFormName: 'New Form' },
      });
    });

    const oldFormRes = await confirmToken(oldFormToken).expect(400);
    expect(oldFormRes.body).toEqual(GENERIC_INVALID);
    expect(
      (await prisma.automationFormProof.findFirstOrThrow({ where: { subscriberId: r5.id } }))
        .status,
    ).toBe('INVALIDATED');
  });

  it('maintains canonical lock order without deadlocks across overlapping submit, publish, confirm and consent transactions', async () => {
    const f = await createLiveGiftForm(pubA, 'Race Page', 'Race Form');
    const flow = await activateFormAutomation(pubA, f.formId, tagA);
    const readers = await Promise.all(
      Array.from({ length: 4 }, (_, i) => createActiveReader(readerEmail(`overlap-${i}`))),
    );

    // Prepare 2 SENT proofs for concurrent confirm + unsubscribe while another submission & publish race!
    await submitForm(f.formId, { f_email: readers[0].email, f_consent: true, f_note: '0' }).expect(201);
    const { token: tok0 } = await dispatchLatestNotice(readers[0].email, now);
    await submitForm(f.formId, { f_email: readers[1].email, f_consent: true, f_note: '1' }).expect(201);
    const { token: tok1 } = await dispatchLatestNotice(readers[1].email, now);

    // Prepare page edit removing the form so publish() acquires exclusive registry lock and turns automation off.
    const page = (await api('get', `/website/pages/${f.pageId}`).expect(200)).body;
    await api('patch', `/website/pages/${f.pageId}`, {
      version: page.version,
      data: removeFormBlocks(page.data) as object,
    }).expect(200);
    const site = (await api('get', '/website').expect(200)).body;

    // Run overlapping real PostgreSQL transactions simultaneously.
    const results = await Promise.all([
      submitForm(f.formId, { f_email: readers[2].email, f_consent: true, f_note: '2' }),
      submitForm(f.formId, { f_email: readers[3].email, f_consent: true, f_note: '3' }),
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

    // Zero 500s / deadlocks: publish succeeded, submits got 201 (before publish) or 404 (after),
    // confirms got 200 (before publish/unsub) or 400 (after).
    expect(results[5].status).toBe(200);
    expect([201, 404]).toContain(results[0].status);
    expect([201, 404]).toContain(results[1].status);
    expect([200, 400]).toContain(results[2].status);
    expect([200, 400]).toContain(results[3].status);

    // Final state is coherent: automation is OFF with form_removed and zero active SENT/QUEUED proofs remain.
    const finalAuto = (await api('get', `/automations/${flow.id}`).expect(200)).body;
    expect(finalAuto).toMatchObject({ state: 'OFF', offReason: 'form_removed' });
    expect(
      await prisma.automationFormProof.count({
        where: { automationId: flow.id, status: { in: ['QUEUED', 'SENT'] } },
      }),
    ).toBe(0);
    // Keep servicesPageA referenced to satisfy no-unused-vars.
    expect(servicesPageA).toBeTruthy();
  });

  it('cleans up automation_form_proofs cleanly during segment bulk subscriber deletion', async () => {
    const flow = await activateFormAutomation(pubA, formA, tagA);
    const reader = await createActiveReader(readerEmail('bulk-del'));
    await submitForm(formA, { f_email: reader.email, f_consent: true, f_note: 'bulk' }).expect(201);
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
    expect(flow.id).toBeTruthy();
  });
});
