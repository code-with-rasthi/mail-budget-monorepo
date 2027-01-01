import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InMemoryMailTransport, MailTransport } from '@nestjs/mail';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { randomUUID } from 'node:crypto';
import Stripe from 'stripe';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { AutomationAdmissionService } from '../src/automations/automation-admission.service.js';
import { AutomationExecutionService } from '../src/automations/automation-execution.service.js';
import { FORM_PROOF_TAG } from '../src/automations/automation-feedback.js';
import { AutomationFormNoticeService } from '../src/automations/automation-form-notice.service.js';
import { AutomationScanService } from '../src/automations/automation-scan.service.js';
import { AutomationSendingService } from '../src/automations/automation-sending.service.js';
import { AUTOMATIONS_CLOCK } from '../src/automations/automations.service.js';
import type { WorkflowGraph } from '../src/automations/workflow.schemas.js';
import type { Env } from '../src/config/env.js';
import { editorModule } from '../src/documents/editor-source.js';
import { EmailEventsService } from '../src/email/email-events.service.js';
import { NewsletterRenderer, type WelcomeRenderInput } from '../src/email/newsletter-renderer.js';
import { PublicationMailService } from '../src/email/publication-mail.service.js';
import { paymentStates, type InvoiceFacts } from '../src/payments/reader-payment-state.js';
import type { SubscriptionState } from '../src/payments/reader-subscription-state.js';
import { StripeGateway } from '../src/payments/stripe-gateway.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';

const runId = `trg${Date.now().toString(36)}`;
const origin = process.env.WEB_ORIGIN ?? 'http://localhost:3000';
const account = `acct_${runId}`;
const WEBHOOK_SECRET = 'whsec_only_for_tests';
const signer = new Stripe('sk_test_only_for_tests').webhooks;
const DAY = 86_400_000;
const at = (name: string) => `${name}@${runId}.test`;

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

/** What Stripe would answer. The rest of the gateway, such as checking signatures, is real. */
class FakeStripe extends StripeGateway {
  subscriptions = new Map<string, SubscriptionState>();
  invoices = new Map<string, InvoiceFacts[]>();

  constructor() {
    super({
      get: (name: string) => (name === 'STRIPE_SECRET_KEY' ? 'sk_test_only_for_tests' : WEBHOOK_SECRET),
    } as unknown as ConfigService<Env, true>);
  }
  override readSubscription(_account: string, id: string) {
    const state = this.subscriptions.get(id);
    return Promise.resolve(state ? { state: { ...state } } : null);
  }
  override readPayments(_account: string, id: string) {
    return Promise.resolve(paymentStates(this.invoices.get(id) ?? []));
  }
}

/** Every trigger from what really starts it to an email in the test mailbox, with the triggers that production has. */
describe('Automation triggers, from event to email (e2e)', () => {
  const stripe = new FakeStripe();
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let mailbox: InMemoryMailTransport;
  let cookie = '';
  let pub = '';
  let people = 0;
  let fixedNow: Date | undefined;
  const clock = () => fixedNow ?? new Date();
  const switches: Partial<Env> = {
    AUTOMATIONS_ADMISSION_ENABLED: true,
    AUTOMATIONS_DISPATCH_ENABLED: true,
    AUTOMATIONS_FORM_CONFIRMATION_ENABLED: true,
    AUTOMATIONS_FORM_CONFIRMATION_URL: 'https://app.example.test/automations/confirm',
  };

  const call = (method: 'get' | 'post' | 'put' | 'patch', path: string, body?: object) =>
    request(app.getHttpServer())
      [method](`/v1/publications/${pub}${path}`)
      .set('Cookie', cookie)
      .set('Origin', origin)
      .set('Idempotency-Key', randomUUID())
      .send(body);
  const reader = (tier: 'FREE' | 'PAID' = 'FREE', since?: Date) =>
    prisma.subscriber.create({
      data: { publicationId: pub, email: at(`reader-${++people}`), source: 'WEBSITE', tier, subscribedAt: since, createdAt: since },
    });
  const newsletter = async (subscriberId: string, sentAt = clock()) => {
    const messageId = `test-newsletter-${randomUUID()}`;
    await prisma.emailSend.create({
      data: {
        publicationId: pub,
        subject: 'Test issue',
        audience: 'EVERYONE',
        status: 'SENT',
        trackOpens: true,
        trackClicks: true,
        sentCount: 1,
        deliveries: { create: { subscriberId, messageId, sentAt } },
      },
    });
    return messageId;
  };
  const feedback = (messageId: string, eventType: 'Click' | 'Open' | 'Delivery', atTime = clock(), link?: string, formProofId?: string) => {
    const timestamp = atTime.toISOString();
    return app.get(EmailEventsService).record({
      eventType,
      mail: { messageId, tags: formProofId ? { [FORM_PROOF_TAG]: [formProofId] } : undefined },
      click: { timestamp, link },
      open: { timestamp },
      delivery: { timestamp },
    }, atTime);
  };
  const mailsTo = (email: string) => mailbox.mails.filter((m) => m.to[0].address === email);
  const runs = (subscriberId: string) =>
    prisma.automationEnrollment.findMany({ where: { subscriberId }, select: { status: true, reason: true } });

  /** One email, turned on the way the dashboard does it. */
  const turnOn = async (trigger: WorkflowGraph['trigger'], subject: string) => {
    const { body: draft } = await call('post', '/automations', { name: subject, starterKey: 'welcome-new-readers' }).expect(201);
    const email = (draft.graph as WorkflowGraph).steps.find((step) => step.type === 'EMAIL')!;
    const graph = { ...draft.graph, trigger, first: email.id, steps: [{ ...email, next: null }] };
    const { body: saved } = await call('put', `/automations/${draft.id}/draft`, { expectedRevision: draft.revision, graph }).expect(200);
    const { body: named } = await call('put', `/automations/${draft.id}/emails/${email.id}`, { expectedRevision: saved.revision, subject }).expect(200);
    const expectedRevision = named.revision as number;
    const { body: check } = await call('post', `/automations/${draft.id}/preflight`, { expectedRevision, intent: 'ACTIVATE' }).expect(200);
    expect(check).toMatchObject({ ready: true, issues: [] });
    await call('post', `/automations/${draft.id}/activate`, { expectedRevision, confirmationId: check.confirmationId, audience: 'FUTURE' }).expect(200);
    return draft.id as string;
  };
  const letIn = async () => {
    while (await app.get(AutomationAdmissionService).runPass());
    while (await app.get(AutomationExecutionService).runPass());
  };
  const send = async () => {
    while (await app.get(AutomationSendingService).work());
  };

  const route = async () => {
    while (await app.get(AutomationScanService).routePass());
  };
  const scan = async () => {
    while (await app.get(AutomationScanService).runPass());
  };

  const webhook = async (type: string, object: object) => {
    const payload = JSON.stringify({ id: `evt_${randomUUID()}`, object: 'event', livemode: false, account, type, data: { object } });
    await request(app.getHttpServer())
      .post('/v1/stripe/webhook')
      .set('Content-Type', 'application/json')
      .set('Stripe-Signature', signer.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET }))
      .send(payload)
      .expect(200);
  };
  const subscriptionChanged = (id: string, status: SubscriptionState['status']) => {
    stripe.subscriptions.get(id)!.status = status;
    return webhook('customer.subscription.updated', { object: 'subscription', id });
  };
  const invoiceChanged = (id: string, status: 'open' | 'paid', type: string) => {
    const now = Math.floor(Date.now() / 1000);
    const paid = status === 'paid';
    stripe.invoices.set(id, [
      {
        id: `in_${id}`,
        status,
        amount_paid: paid ? 1200 : 0,
        amount_due: 1200,
        currency: 'usd',
        attempt_count: 1,
        next_payment_attempt: null,
        created: now,
        status_transitions: { paid_at: paid ? now : null },
        lines: { data: [{ period: { start: now, end: now + 30 * 86_400 }, parent: { type: 'subscription_item_details' } }] },
      },
    ]);
    return webhook(type, { object: 'invoice', id: `in_${id}`, parent: { subscription_details: { subscription: id } } });
  };
  /** A subscription that ended or runs, as checkout left it. */
  const subscribed = async (status: SubscriptionState['status']) => {
    const { id: subscriberId, email } = await reader(status === 'ACTIVE' ? 'PAID' : 'FREE');
    const id = `sub_${randomUUID()}`;
    const state: SubscriptionState = {
      stripeCustomerId: `cus_${id}`,
      billingPeriod: 'MONTHLY',
      priceCents: 1200,
      currency: 'USD',
      status,
      trialEndsAt: null,
      currentPeriodEnd: new Date(Date.now() + 20 * 86_400_000),
      cancelAtPeriodEnd: false,
      cancelsAt: null,
      endedAt: null,
    };
    stripe.subscriptions.set(id, state);
    await prisma.readerSubscription.create({
      data: { ...state, publicationId: pub, subscriberId, planName: 'Gold', stripeAccountId: account, stripeSubscriptionId: id, checkedAt: new Date(Date.now() - 60_000) },
    });
    return { id, subscriberId, email };
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .overrideProvider(NewsletterRenderer)
      .useValue(renderer)
      .overrideProvider(AUTOMATIONS_CLOCK)
      .useValue(clock)
      .overrideProvider(StripeGateway)
      .useValue(stripe)
      .compile();
    const config = module.get<ConfigService<Env, true>>(ConfigService);
    const real = config.get.bind(config) as (key: string, options?: object) => unknown;
    vi.spyOn(config, 'get').mockImplementation(((key: string, options?: object) =>
      key in switches ? switches[key as keyof Env] : real(key, options)) as typeof config.get);
    app = setupApp(module.createNestApplication({ bodyParser: false }));
    await app.init();
    prisma = app.get(PrismaService);
    mailbox = app.get(MailTransport) as InMemoryMailTransport;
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
    pub = body.id;
    const address = { street: '18 Test Lane', city: 'Melbourne', region: 'VIC', postalCode: '3175', country: 'Australia' };
    await call('put', '/mailing-address', { address }).expect(200);
  });
  afterEach(() => { fixedNow = undefined; });
  afterAll(async () => {
    if (!app) return;
    await prisma.automationFormThrottleEvent.deleteMany({ where: { publicationId: pub } });
    await prisma.publication.deleteMany({ where: { slug: { startsWith: runId } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${runId}.test` } } });
    await app.close();
  });

  it('emails a reader who joins the segment', async () => {
    const rules = { match: 'all', conditions: [{ field: 'tier', operator: 'is', value: 'PAID' }], groups: [] };
    const already = await reader('PAID');
    const joins = await reader();
    const { body: segment } = await call('post', '/segments', { name: 'Members', type: 'DYNAMIC', rules }).expect(201);
    await turnOn({ type: 'SEGMENT_JOINED', segmentId: segment.id }, 'You are in');

    await prisma.subscriber.update({ where: { id: joins.id }, data: { tier: 'PAID' } });
    await call('post', `/segments/${segment.id}/recalculate`).expect(200);
    await letIn();
    await send();
    expect(mailsTo(joins.email).map((m) => m.subject)).toEqual(['You are in']);
    expect(await runs(joins.id)).toEqual([{ status: 'COMPLETED', reason: 'completed' }]);
    expect(mailsTo(already.email)).toEqual([]);
  });

  it('emails a reader who starts paying, and another who stops', async () => {
    await turnOn({ type: 'STARTS_PAYING', planId: null }, 'Thank you');
    await turnOn({ type: 'STOPS_PAYING', planId: null }, 'Sorry to see you go');
    const [starts, stops] = [await subscribed('INCOMPLETE'), await subscribed('ACTIVE')];
    await subscriptionChanged(starts.id, 'ACTIVE');
    await subscriptionChanged(stops.id, 'CANCELED');
    await letIn();
    await send();
    expect(mailsTo(starts.email).map((m) => m.subject)).toEqual(['Thank you']);
    expect(mailsTo(stops.email).map((m) => m.subject)).toEqual(['Sorry to see you go']);
  });

  it('reminds a reader of a failed payment, unless it is settled by the time the email would go', async () => {
    await turnOn({ type: 'PAYMENT_PROBLEM' }, 'Your payment failed');
    const [open, before, during] = [await subscribed('ACTIVE'), await subscribed('ACTIVE'), await subscribed('ACTIVE')];
    const settle = async ({ id }: { id: string }) => {
      await invoiceChanged(id, 'paid', 'invoice.paid');
      await subscriptionChanged(id, 'ACTIVE');
    };
    for (const { id } of [open, before, during]) {
      await invoiceChanged(id, 'open', 'invoice.payment_failed');
      await subscriptionChanged(id, 'PAST_DUE');
    }
    await letIn();
    for (const { subscriberId } of [open, before, during]) expect(await runs(subscriberId)).toMatchObject([{ status: 'RUNNING' }]);

    await settle(before);
    // The last one pays after their email was made and checked once, just before the final check.
    const mail = app.get(PublicationMailService);
    const prepare = mail.prepare.bind(mail);
    const spy = vi.spyOn(mail, 'prepare').mockImplementation(async (...args) => {
      if (args[3].email === during.email) await settle(during);
      return prepare(...args);
    });
    await send();
    spy.mockRestore();

    expect(mailsTo(open.email).map((m) => m.subject)).toEqual(['Your payment failed']);
    expect(await runs(open.subscriberId)).toEqual([{ status: 'COMPLETED', reason: 'completed' }]);
    for (const { email, subscriberId } of [before, during]) {
      expect(mailsTo(email)).toEqual([]);
      expect(await runs(subscriberId)).toEqual([{ status: 'EXITED', reason: 'payment_problem_resolved' }]);
      expect(await prisma.automationDelivery.findMany({ where: { subscriberId }, select: { state: true } })).toEqual([{ state: 'CANCELED' }]);
    }
  });

  it('emails a reader who submits the form and confirms it, not one who doesn’t confirm', async () => {
    await call('post', '/website').expect(201);
    const { body: page } = await call('post', '/website/pages', { title: 'Free guide' }).expect(201);
    const field = { placeholder: '', width: 'full', options: [] };
    const fields = [
      { ...field, id: 'f_email', type: 'email', label: 'Email', required: true },
      { ...field, id: 'f_consent', type: 'checkbox', label: 'Yes, email me the guide', required: false },
    ];
    const form = { type: 'Form', props: { id: 'gift', name: 'Gift', style: {}, submitLabel: 'Send', layout: 'stacked', theme: {}, fields } };
    await call('patch', `/website/pages/${page.id}`, { version: page.version, data: { root: { props: { title: 'Free guide' } }, content: [form] } }).expect(200);
    const { body: site } = await call('get', '/website').expect(200);
    await call('post', '/website/publish', { revision: site.revision }).expect(200);
    const { body: forms } = await call('get', '/forms').expect(200);
    const formId = forms.items.find((f: { blockId: string }) => f.blockId === 'gift').id as string;
    await turnOn({ type: 'FORM_SUBMITTED', formId, emailFieldId: 'f_email', consentFieldId: 'f_consent' }, 'Your free guide');

    const [confirms, ignores] = [await reader(), await reader()];
    for (const { email } of [confirms, ignores])
      await request(app.getHttpServer())
        .post(`/v1/public/forms/${formId}/submissions`)
        .send({ values: { f_email: email, f_consent: true } })
        .expect(201);
    while (await app.get(AutomationFormNoticeService).runPass());
    const notice = await prisma.automationFormProof.findFirstOrThrow({ where: { subscriberId: ignores.id } });
    expect(notice.messageId).toBeTruthy();
    await feedback(notice.messageId!, 'Open', clock(), undefined, notice.id);
    await feedback(notice.messageId!, 'Click', clock(), 'https://app.example.test/automations/confirm', notice.id);
    expect(await prisma.automationEngagement.count({ where: { subscriberId: ignores.id } })).toBe(0);

    const token = /#token=([\w-]+)/.exec(mailsTo(confirms.email)[0].text!)![1];
    await request(app.getHttpServer()).post('/v1/public/automation-confirmations').send({ token }).expect(200);
    await letIn();
    await send();
    expect(mailsTo(confirms.email).map((m) => m.subject)).toEqual(['Confirm your form request', 'Your free guide']);
    expect(mailsTo(ignores.email).map((m) => m.subject)).toEqual(['Confirm your form request']);
  });

  it('emails a reader after a tracked newsletter link click', async () => {
    const { id, email } = await reader();
    const link = 'https://example.test/reading-list';
    const messageId = await newsletter(id);
    await turnOn({ type: 'LINK_CLICKED', url: link }, 'More to read');

    // Tick a separate worker so the app's automatic test timers stay disabled.
    fixedNow = clock();
    const worker = new AutomationScanService(prisma, new ConfigService<Env, true>({ NODE_ENV: 'development' }), clock);
    const scanPass = vi.spyOn(worker, 'runPass');
    await worker.tick();
    expect(scanPass).toHaveBeenCalledTimes(1);
    fixedNow = new Date(clock().getTime() + 2000);
    await feedback(messageId, 'Click', clock(), link);
    await worker.tick();
    expect(scanPass).toHaveBeenCalledTimes(1);
    await letIn();
    await send();

    expect(mailsTo(email).map((mail) => mail.subject)).toEqual(['More to read']);
    expect(await runs(id)).toEqual([{ status: 'COMPLETED', reason: 'completed' }]);
  });

  it('emails a free reader after the fifth distinct newsletter open', async () => {
    const { id, email } = await reader();
    await turnOn({ type: 'FREE_OPEN_THRESHOLD', count: 5 }, 'Thanks for reading');
    const messages = await Promise.all(Array.from({ length: 5 }, () => newsletter(id)));
    for (const message of messages.slice(0, 4)) await feedback(message, 'Open');
    await feedback(messages[0], 'Open');
    await route();
    await letIn();
    await send();
    expect(mailsTo(email)).toEqual([]);

    await feedback(messages[4], 'Open');
    await route();
    await letIn();
    await send();

    expect(mailsTo(email).map((mail) => mail.subject)).toEqual(['Thanks for reading']);
    expect(await runs(id)).toEqual([{ status: 'COMPLETED', reason: 'completed' }]);
  });

  it('emails a reader on their first signup anniversary', async () => {
    fixedNow = new Date('2026-06-14T12:00:00Z');
    const { id, email } = await reader('FREE', new Date('2025-06-14T12:00:00Z'));
    await turnOn({ type: 'SPECIAL_DATE', occasion: 'SIGNUP_ANNIVERSARY' }, 'Happy anniversary');

    await scan();
    await letIn();
    await send();

    expect(mailsTo(email).map((mail) => mail.subject)).toEqual(['Happy anniversary']);
    expect(await runs(id)).toEqual([{ status: 'COMPLETED', reason: 'completed' }]);
  });

  it('emails a quiet reader after 30 observable days with a delivered newsletter and no opens', async () => {
    fixedNow = new Date('2026-06-15T12:00:00Z');
    const { id, email } = await reader('FREE', new Date(clock().getTime() - 45 * DAY));
    const sentAt = new Date(clock().getTime() - 10 * DAY);
    const messageId = await newsletter(id, sentAt);
    await feedback(messageId, 'Delivery', sentAt);
    await turnOn({ type: 'QUIET', days: 30 }, 'We miss you');

    await scan();
    await letIn();
    await send();

    expect(mailsTo(email).map((mail) => mail.subject)).toEqual(['We miss you']);
    expect(await runs(id)).toEqual([{ status: 'COMPLETED', reason: 'completed' }]);
  });
});
