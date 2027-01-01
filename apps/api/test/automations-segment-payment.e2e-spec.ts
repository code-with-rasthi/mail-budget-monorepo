import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { HttpException, INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import Stripe from 'stripe';
import request from 'supertest';
import { App } from 'supertest/types.js';
import type { Membership } from '../src/access/access.decorators.js';
import { AppModule } from '../src/app.module.js';
import { TokenService } from '../src/auth/token.service.js';
import { AutomationActivationService } from '../src/automations/automation-activation.service.js';
import { AutomationAdmissionService } from '../src/automations/automation-admission.service.js';
import { AutomationExecutionService } from '../src/automations/automation-execution.service.js';
import { AutomationReadinessService } from '../src/automations/automation-readiness.service.js';
import { lockAutomationRegistryShared } from '../src/automations/automation-registry-lock.js';
import { AUTOMATIONS_CLOCK, ENABLED_TRIGGERS } from '../src/automations/automations.service.js';
import type { TriggerType, WorkflowGraph, WorkflowStep } from '../src/automations/workflow.schemas.js';
import type { Env } from '../src/config/env.js';
import { Prisma } from '../src/generated/prisma/client.js';
import { isPaymentProblemUnresolved } from '../src/payments/payment-problem.js';
import {
  paymentStates,
  type ChargeFacts,
  type InvoiceFacts,
} from '../src/payments/reader-payment-state.js';
import { ReaderCheckoutService } from '../src/payments/reader-checkout.service.js';
import { ReaderPaymentsSyncService } from '../src/payments/reader-payments-sync.service.js';
import { ReaderPaymentsService } from '../src/payments/reader-payments.service.js';
import type { SubscriptionState } from '../src/payments/reader-subscription-state.js';
import { ReaderSubscriptionsService } from '../src/payments/reader-subscriptions.service.js';
import { StripeGateway, type CardPage, type CheckoutPage } from '../src/payments/stripe-gateway.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { PublicationsService } from '../src/publications/publications.service.js';
import { initializeStaticSegments } from '../src/segments/initialize-static.js';
import { membershipDiffQuery } from '../src/segments/segment-membership-query.js';
import { SegmentMembershipService } from '../src/segments/segment-membership.service.js';
import { SegmentRefreshService } from '../src/segments/segment-refresh.service.js';
import { SegmentRulesService } from '../src/segments/segment-rules.service.js';
import { SegmentsService } from '../src/segments/segments.service.js';
import { setupApp } from '../src/setup.js';
import { SubscriberTransfersService } from '../src/subscribers/subscriber-transfers.service.js';

const runId = `auto5a${Date.now().toString(36)}`;
const WEBHOOK_SECRET = 'whsec_only_for_tests';
const signer = new Stripe('sk_test_only_for_tests').webhooks;
const origin = process.env.WEB_ORIGIN ?? 'http://localhost:3000';
const DAY_MS = 86_400_000;
const FUTURE_END = new Date(Date.now() + 20 * DAY_MS);

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

type FakeCheckoutPage = CheckoutPage & {
  account: string;
  status: 'open' | 'complete' | 'expired';
  subscriptionId: string | null;
};

class FakeStripe extends StripeGateway {
  pages = new Map<string, FakeCheckoutPage>();
  subscriptions = new Map<string, { account: string; checkoutId?: string; state: SubscriptionState }>();
  invoices = new Map<string, InvoiceFacts[]>();
  charges = new Map<string, ChargeFacts[]>();
  whileReading: (() => Promise<void>) | null = null;
  whileReadingPayments: (() => Promise<void>) | null = null;
  readSubscriptionCalls = 0;
  readPaymentsCalls = 0;

  constructor() {
    super({
      get: (name: string) =>
        name === 'STRIPE_SECRET_KEY' ? 'sk_test_only_for_tests' : WEBHOOK_SECRET,
    } as unknown as ConfigService<Env, true>);
  }

  override async readState() {
    return { status: 'READY' as const, informationDue: false };
  }
  override async readPayout() {
    return { payout: null, balance: [] };
  }
  override async createCheckout(account: string, page: CheckoutPage) {
    const id = `cs_${page.checkoutId}`;
    this.pages.set(id, { ...page, account, status: 'open', subscriptionId: null });
    return { id, url: `https://checkout.stripe.test/${id}` };
  }
  override async readCheckout(_account: string, id: string) {
    const page = this.pages.get(id)!;
    return { status: page.status, subscriptionId: page.subscriptionId, url: `https://checkout.stripe.test/${id}` };
  }
  override async expireCheckout(_account: string, id: string) {
    const page = this.pages.get(id)!;
    if (page.status === 'open') page.status = 'expired';
  }
  override async cancelAtPeriodEnd(_account: string, id: string) {
    const found = this.subscriptions.get(id)!;
    Object.assign(found.state, {
      cancelAtPeriodEnd: true,
      cancelsAt: found.state.currentPeriodEnd,
    });
  }
  override async openCardPage(_account: string, _page: CardPage) {
    return 'https://checkout.stripe.test/card';
  }
  override async useNewCard(_account: string, id: string) {
    const found = this.subscriptions.get(id)!;
    if (found.state.status === 'PAST_DUE' || found.state.status === 'UNPAID') {
      found.state.status = 'ACTIVE';
    }
    for (const inv of this.invoices.get(id) ?? []) {
      if (inv.status === 'open') {
        inv.status = 'paid';
        inv.amount_paid = inv.amount_due;
        inv.status_transitions = { paid_at: Math.floor(Date.now() / 1000) };
      }
    }
  }
  override async readSubscription(account: string, id: string) {
    this.readSubscriptionCalls += 1;
    const found = this.subscriptions.get(id);
    const answer = found?.account === account ? { ...found, state: { ...found.state } } : null;
    const hook = this.whileReading;
    this.whileReading = null;
    await hook?.();
    return answer;
  }
  override async readPayments(account: string, id: string) {
    this.readPaymentsCalls += 1;
    const found = this.subscriptions.get(id);
    const answer =
      found?.account === account
        ? paymentStates(
            this.invoices.get(id) ?? [],
            this.charges.get(found.state.stripeCustomerId) ?? [],
          )
        : null;
    const hook = this.whileReadingPayments;
    this.whileReadingPayments = null;
    await hook?.();
    return answer;
  }

  setInvoice(
    subscriptionId: string,
    overrides: Partial<InvoiceFacts> & { id: string },
  ) {
    const sub = this.subscriptions.get(subscriptionId)!;
    const now = Math.floor(Date.now() / 1000);
    const status = overrides.status ?? 'open';
    const paid = status === 'paid';
    const inv: InvoiceFacts = {
      status,
      amount_paid: paid ? sub.state.priceCents : 0,
      amount_due: sub.state.priceCents,
      currency: sub.state.currency.toLowerCase(),
      attempt_count: 1,
      next_payment_attempt: paid ? null : now + 86_400,
      created: now,
      status_transitions: { paid_at: paid ? now : null },
      lines: {
        data: [
          {
            period: { start: now, end: now + 30 * 86_400 },
            parent: {
              type: 'subscription_item_details',
              subscription_item_details: { proration: false },
            },
          },
        ],
      },
      payments: { data: [] },
      ...overrides,
    };
    const list = this.invoices.get(subscriptionId) ?? [];
    const idx = list.findIndex((x) => x.id === inv.id);
    if (idx >= 0) list[idx] = inv;
    else list.push(inv);
    this.invoices.set(subscriptionId, list);
  }
}

const subState = (overrides: Partial<SubscriptionState> = {}): SubscriptionState => ({
  stripeCustomerId: `cus_${randomUUID().slice(0, 8)}`,
  billingPeriod: 'MONTHLY',
  priceCents: 1200,
  currency: 'USD',
  status: 'ACTIVE',
  trialEndsAt: null,
  currentPeriodEnd: FUTURE_END,
  cancelAtPeriodEnd: false,
  cancelsAt: null,
  endedAt: null,
  ...overrides,
});

const allRules = (...conditions: object[]) => ({ match: 'all', conditions, groups: [] });

describe('Automations slice 5a: SEGMENT_JOINED, STARTS_PAYING, STOPS_PAYING & PAYMENT_PROBLEM (e2e)', () => {
  const stripe = new FakeStripe();
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let config: ConfigService<Env, true>;
  let segments: SegmentsService;
  let membership: SegmentMembershipService;
  let refreshWorker: SegmentRefreshService;
  let transfers: SubscriberTransfersService;
  let readerSubs: ReaderSubscriptionsService;
  let readerPayments: ReaderPaymentsService;
  let paymentsSync: ReaderPaymentsSyncService;
  let activation: AutomationActivationService;

  let ownerId = '';
  let ownerCookie = '';
  let ownerSessionId = '';
  let stripeAccountId = '';
  let pubA = '';
  let slugA = '';
  let pubB = '';
  let tagA = '';
  let tagB = '';
  let seq = 0;

  let fakeNow = new Date();
  let admissionEnabled = true;

  const actorFor = (publicationId: string): Membership => ({
    publicationId,
    userId: ownerId,
    role: 'OWNER',
  });

  const admissionWorker = () =>
    new AutomationAdmissionService(
      prisma,
      {
        get: (key: string) =>
          key === 'AUTOMATIONS_ADMISSION_ENABLED'
            ? admissionEnabled
            : config.get(key as keyof Env, { infer: true }),
      } as unknown as ConfigService<Env, true>,
      () => new Date(),
    );

  const drainAdmission = async () => {
    const worker = admissionWorker();
    for (let i = 0; i < 10; i += 1) {
      if ((await worker.runPass()) === 0) break;
    }
  };

  const executionWorker = () =>
    new AutomationExecutionService(
      prisma,
      {
        get: (key: string) =>
          key === 'AUTOMATIONS_DISPATCH_ENABLED'
            ? false
            : config.get(key as keyof Env, { infer: true }),
      } as unknown as ConfigService<Env, true>,
      () => new Date(),
    );

  const mkSubscriber = (
    publicationId: string,
    overrides: Partial<Prisma.SubscriberUncheckedCreateInput> = {},
  ) =>
    prisma.subscriber.create({
      data: {
        publicationId,
        email: `r-${++seq}@${runId}.test`,
        status: 'ACTIVE',
        tier: 'FREE',
        source: 'WEBSITE',
        ...overrides,
      },
    });

  const mkPlan = (publicationId: string, name: string) =>
    prisma.paidPlan.create({
      data: {
        publicationId,
        name,
        monthlyCents: 1200,
        yearlyCents: 12000,
        currency: 'USD',
        benefits: ['Full archive'],
        trialDays: 0,
        status: 'LIVE',
      },
    });

  /** Publishes an ON automation directly with its indexed trigger binding. */
  const activateDirect = async (
    publicationId: string,
    trigger: WorkflowGraph['trigger'],
    opts: { reEntry?: 'ONCE' | 'EVERY_TIME'; tagId?: string } = {},
  ) => {
    const stepTagId = opts.tagId ?? (publicationId === pubA ? tagA : tagB);
    const steps: WorkflowStep[] = [
      { id: 't1', type: 'ADD_TAG', tagId: stepTagId, next: 'end' },
      { id: 'end', type: 'END' },
    ];
    const graph: WorkflowGraph = {
      schemaVersion: 1,
      trigger,
      audience: { type: 'EVERYONE' },
      reEntry: opts.reEntry ?? 'EVERY_TIME',
      first: 't1',
      steps,
    };
    const triggerResourceId =
      trigger.type === 'SEGMENT_JOINED'
        ? trigger.segmentId
        : trigger.type === 'STARTS_PAYING' || trigger.type === 'STOPS_PAYING'
          ? trigger.planId
          : null;

    const automation = await prisma.automation.create({
      data: {
        publicationId,
        name: `Flow ${trigger.type} ${++seq}`,
        state: 'ON',
        draftGraph: graph as unknown as Prisma.InputJsonObject,
        firstActivatedAt: new Date(),
        lastActivatedAt: new Date(),
      },
    });
    const version = await prisma.automationVersion.create({
      data: {
        publicationId,
        automationId: automation.id,
        number: 1,
        schemaVersion: 1,
        sourceRevision: 1,
        graph: graph as unknown as Prisma.InputJsonObject,
        triggerType: trigger.type,
        triggerResourceId,
      },
    });
    await prisma.automation.update({
      where: { id: automation.id },
      data: { liveVersionId: version.id },
    });
    const generation = await prisma.automationActivationGeneration.create({
      data: {
        publicationId,
        automationId: automation.id,
        generation: 1,
        versionId: version.id,
        triggerType: trigger.type,
        triggerResourceId,
        openedAt: new Date(),
      },
    });
    return { automationId: automation.id, versionId: version.id, generationId: generation.id };
  };

  /** Creates a draft automation (ready to activate via AutomationActivationService.activate). */
  const createReadyDraft = async (
    publicationId: string,
    trigger: WorkflowGraph['trigger'],
  ) => {
    const stepTagId = publicationId === pubA ? tagA : tagB;
    const graph: WorkflowGraph = {
      schemaVersion: 1,
      trigger,
      audience: { type: 'EVERYONE' },
      reEntry: 'EVERY_TIME',
      first: 't1',
      steps: [
        { id: 't1', type: 'ADD_TAG', tagId: stepTagId, next: 'end' },
        { id: 'end', type: 'END' },
      ],
    };
    const { body: created } = await request(app.getHttpServer())
      .post(`/v1/publications/${publicationId}/automations`)
      .set('Cookie', ownerCookie)
      .set('Origin', origin)
      .set('Idempotency-Key', randomUUID())
      .send({ name: `Ready ${trigger.type} ${++seq}` })
      .expect(201);
    const { body: saved } = await request(app.getHttpServer())
      .put(`/v1/publications/${publicationId}/automations/${created.id}/draft`)
      .set('Cookie', ownerCookie)
      .set('Origin', origin)
      .send({ expectedRevision: created.revision, graph })
      .expect(200);
    const { body: pre } = await request(app.getHttpServer())
      .post(`/v1/publications/${publicationId}/automations/${created.id}/preflight`)
      .set('Cookie', ownerCookie)
      .set('Origin', origin)
      .send({ expectedRevision: saved.revision, intent: 'ACTIVATE' })
      .expect(200);
    expect(pre.ready).toBe(true);
    return {
      automationId: created.id as string,
      revision: saved.revision as number,
      confirmationId: pre.confirmationId as string,
    };
  };

  const deliverWebhook = (event: object) => {
    const payload = JSON.stringify({
      id: `evt_${randomUUID().slice(0, 8)}`,
      object: 'event',
      livemode: false,
      account: stripeAccountId,
      ...event,
    });
    return request(app.getHttpServer())
      .post('/v1/stripe/webhook')
      .set('Content-Type', 'application/json')
      .set('Stripe-Signature', signer.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET }))
      .send(payload);
  };

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .overrideProvider(StripeGateway)
      .useValue(stripe)
      .overrideProvider(ENABLED_TRIGGERS)
      .useValue(
        new Set<TriggerType>([
          'SIGNUP',
          'SEGMENT_JOINED',
          'STARTS_PAYING',
          'STOPS_PAYING',
          'PAYMENT_PROBLEM',
        ]),
      )
      .overrideProvider(AUTOMATIONS_CLOCK)
      .useValue(() => fakeNow)
      .compile();

    app = setupApp(moduleRef.createNestApplication({ bodyParser: false })) as INestApplication<App>;
    await app.init();

    prisma = app.get(PrismaService);
    config = app.get(ConfigService);
    segments = app.get(SegmentsService);
    membership = app.get(SegmentMembershipService);
    refreshWorker = app.get(SegmentRefreshService);
    transfers = app.get(SubscriberTransfersService);
    readerSubs = app.get(ReaderSubscriptionsService);
    readerPayments = app.get(ReaderPaymentsService);
    paymentsSync = app.get(ReaderPaymentsSyncService);
    activation = app.get(AutomationActivationService);

    const signup = await request(app.getHttpServer())
      .post('/v1/auth/signup')
      .send({ email: `owner@${runId}.test`, password: 'a-long-enough-password', name: 'Owner' })
      .expect(201);
    ownerId = signup.body.id;
    ownerCookie = (signup.headers['set-cookie'] as unknown as string[])
      .find((c) => c.startsWith('mb_access='))!
      .split(';')[0];
    const session = await prisma.session.findFirstOrThrow({ where: { userId: ownerId } });
    ownerSessionId = session.id;

    stripeAccountId = `acct_${runId}`;
    await prisma.stripeAccount.create({
      data: {
        userId: ownerId,
        stripeAccountId,
        country: 'US',
        status: 'READY',
        informationDue: false,
        checkedAt: new Date(),
      },
    });

    const mkPub = async (suffix: string) => {
      const { body } = await request(app.getHttpServer())
        .post('/v1/publications')
        .set('Cookie', ownerCookie)
        .set('Origin', origin)
        .send({ name: `${runId} ${suffix}`, slug: `${runId}-${suffix}` })
        .expect(201);
      await prisma.emailSettings.upsert({
        where: { publicationId: body.id },
        create: {
          publicationId: body.id,
          fromName: 'Pub',
          fromEmail: `news@${runId}.test`,
          mailingAddress: '1 Main St\nAustin, TX 78701\nUS',
        },
        update: {
          fromEmail: `news@${runId}.test`,
          mailingAddress: '1 Main St\nAustin, TX 78701\nUS',
        },
      });
      const tag = await prisma.tag.create({
        data: { publicationId: body.id, name: `auto-tag-${suffix}` },
      });
      return { id: body.id as string, slug: body.slug as string, tagId: tag.id };
    };

    const a = await mkPub('alpha');
    const b = await mkPub('beta');
    pubA = a.id;
    slugA = a.slug;
    tagA = a.tagId;
    pubB = b.id;
    tagB = b.tagId;
  });

  beforeEach(() => {
    fakeNow = new Date();
    admissionEnabled = true;
    stripe.whileReading = null;
    stripe.whileReadingPayments = null;
  });

  afterAll(async () => {
    if (!app) return;
    await prisma.publication.deleteMany({ where: { slug: { startsWith: runId } } });
    await prisma.stripeAccount.deleteMany({ where: { stripeAccountId } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${runId}.test` } } });
    await app.close();
  }, 30_000);

  describe('SEGMENT_JOINED', () => {
    it('captures manual adds keyed by change ID, deduplicates repeats, and isolates segments & publications', async () => {
      const seg1 = await segments.create(actorFor(pubA), { name: `Manual 1 ${++seq}`, description: '', type: 'MANUAL' });
      const seg2 = await segments.create(actorFor(pubA), { name: `Manual 2 ${++seq}`, description: '', type: 'MANUAL' });
      const segB = await segments.create(actorFor(pubB), { name: `Manual B ${++seq}`, description: '', type: 'MANUAL' });

      const flow1 = await activateDirect(pubA, { type: 'SEGMENT_JOINED', segmentId: seg1.id });
      const flow2 = await activateDirect(pubA, { type: 'SEGMENT_JOINED', segmentId: seg2.id });
      const flowB = await activateDirect(pubB, { type: 'SEGMENT_JOINED', segmentId: segB.id });

      const r1 = await mkSubscriber(pubA);
      const rB = await mkSubscriber(pubB);

      const authUser = { id: ownerId, email: `owner@${runId}.test`, sessionId: ownerSessionId };
      const importInput = (segmentId: string, email: string) => ({
        format: 'generic' as const,
        mode: 'audience' as const,
        segmentId,
        csv: `email\n${email}\n`,
        mapping: { email: 0 },
      });

      const prev1 = await transfers.preview(actorFor(pubA), importInput(seg1.id, r1.email));
      await transfers.commit(actorFor(pubA), authUser, prev1.id, importInput(seg1.id, r1.email));

      const changes = await prisma.segmentMembershipChange.findMany({
        where: { publicationId: pubA, segmentId: seg1.id, subscriberId: r1.id, type: 'JOINED' },
      });
      expect(changes).toHaveLength(1);

      const signals1 = await prisma.automationSignal.findMany({
        where: { automationId: flow1.automationId },
      });
      expect(signals1).toHaveLength(1);
      expect(signals1[0]).toMatchObject({
        publicationId: pubA,
        automationId: flow1.automationId,
        versionId: flow1.versionId,
        generationId: flow1.generationId,
        generation: 1,
        sourceKind: 'SEGMENT_JOINED',
        eventKey: `segment_joined:${changes[0].id.toString()}`,
        subscriberId: r1.id,
        consentEpoch: 0,
      });

      // Unrelated segment in same pub & segment in other pub get zero signals.
      expect(await prisma.automationSignal.count({ where: { automationId: flow2.automationId } })).toBe(0);
      expect(await prisma.automationSignal.count({ where: { automationId: flowB.automationId } })).toBe(0);

      // Adding a member to pubB's segment never leaks to pubA.
      const prevB = await transfers.preview(actorFor(pubB), importInput(segB.id, rB.email));
      await transfers.commit(actorFor(pubB), authUser, prevB.id, importInput(segB.id, rB.email));
      expect(await prisma.automationSignal.count({ where: { automationId: flowB.automationId } })).toBe(1);
      expect(await prisma.automationSignal.count({ where: { automationId: flow1.automationId } })).toBe(1);

      // Re-importing an already-present subscriber creates no new change or signal.
      const dupPrev = await transfers.preview(actorFor(pubA), importInput(seg1.id, r1.email));
      expect(dupPrev.ready).toBe(0);
      await transfers.commit(actorFor(pubA), authUser, dupPrev.id, importInput(seg1.id, r1.email));
      expect(await prisma.automationSignal.count({ where: { automationId: flow1.automationId } })).toBe(1);

      // Admission enrolls the reader.
      await admissionWorker().runPass();
      const enrolled = await prisma.automationEnrollment.findMany({
        where: { automationId: flow1.automationId, subscriberId: r1.id },
      });
      expect(enrolled).toHaveLength(1);
    });

    it('fires on dynamic refreshes (manual & scheduled), skips unchanged refreshes, and ignores initial fill, backfill, duplicate & history', async () => {
      const paidRule = allRules({ field: 'tier', operator: 'is', value: 'PAID' });
      const initialReader = await mkSubscriber(pubA, { tier: 'PAID' });
      const laterReader = await mkSubscriber(pubA, { tier: 'FREE' });
      const unsubReader = await mkSubscriber(pubA, { tier: 'FREE', status: 'UNSUBSCRIBED' });

      // 1. Initial fill on create never fires (even if we check changes).
      const dyn = await segments.create(actorFor(pubA), {
        name: `Dyn ${++seq}`,
        description: '',
        type: 'DYNAMIC',
        rules: paidRule as never,
      });

      // 2. Uninitialized static segment backfill never fires.
      const rawStatic = await prisma.segment.create({
        data: {
          publicationId: pubA,
          name: `Legacy Static ${++seq}`,
          type: 'STATIC',
          rules: paidRule as Prisma.InputJsonObject,
          calculatedAt: null,
        },
      });
      const flowStatic = await activateDirect(pubA, { type: 'SEGMENT_JOINED', segmentId: rawStatic.id });
      await initializeStaticSegments(prisma, membership, true, () => {});
      expect(await prisma.automationSignal.count({ where: { automationId: flowStatic.automationId } })).toBe(0);

      // 3. Activate automation AFTER initial fill of dyn: existing members & history never fire.
      const flowDyn = await activateDirect(pubA, { type: 'SEGMENT_JOINED', segmentId: dyn.id }, { reEntry: 'EVERY_TIME' });
      const flowOnce = await activateDirect(pubA, { type: 'SEGMENT_JOINED', segmentId: dyn.id }, { reEntry: 'ONCE' });

      // Unchanged recalculate emits 0 signals.
      await segments.recalculate(actorFor(pubA), dyn.id);
      expect(await prisma.automationSignal.count({ where: { automationId: flowDyn.automationId } })).toBe(0);

      // Make laterReader & unsubReader match the rule, then recalculate.
      await prisma.subscriber.updateMany({
        where: { id: { in: [laterReader.id, unsubReader.id] } },
        data: { tier: 'PAID' },
      });
      await segments.recalculate(actorFor(pubA), dyn.id);

      // Only the active newly joined reader gets a signal; initialReader (already in) and unsubReader (inactive) do not.
      const afterFirst = await prisma.automationSignal.findMany({
        where: { automationId: flowDyn.automationId },
      });
      expect(afterFirst.map((s) => s.subscriberId)).toEqual([laterReader.id]);

      // Unchanged refresh again -> still 1 signal.
      await segments.recalculate(actorFor(pubA), dyn.id);
      expect(await prisma.automationSignal.count({ where: { automationId: flowDyn.automationId } })).toBe(1);

      // Admit and complete the first run.
      await admissionWorker().runPass();
      await executionWorker().runPass();

      // Leave the segment, then rejoin via scheduled SegmentRefreshService.run().
      await prisma.subscriber.update({ where: { id: laterReader.id }, data: { tier: 'FREE' } });
      await segments.recalculate(actorFor(pubA), dyn.id);
      await prisma.subscriber.update({ where: { id: laterReader.id }, data: { tier: 'PAID' } });
      await prisma.segment.update({
        where: { id: dyn.id },
        data: { recalculateAfter: new Date(Date.now() - 10_000) },
      });
      await refreshWorker.run();

      const afterRejoin = await prisma.automationSignal.findMany({
        where: { automationId: flowDyn.automationId, subscriberId: laterReader.id },
        orderBy: { createdAt: 'asc' },
      });
      expect(afterRejoin).toHaveLength(2);
      expect(afterRejoin[0].eventKey).not.toBe(afterRejoin[1].eventKey);

      await admissionWorker().runPass();
      // EVERY_TIME gets a second enrollment; ONCE skips the second signal as already_enrolled.
      expect(
        await prisma.automationEnrollment.count({
          where: { automationId: flowDyn.automationId, subscriberId: laterReader.id },
        }),
      ).toBe(2);
      const onceSignals = await prisma.automationSignal.findMany({
        where: { automationId: flowOnce.automationId, subscriberId: laterReader.id },
        orderBy: { createdAt: 'asc' },
      });
      expect(onceSignals).toHaveLength(2);
      expect(onceSignals[0].status).toBe('ADMITTED');
      expect(onceSignals[1].status).toBe('SKIPPED');
      expect(onceSignals[1].skipReason).toBe('already_enrolled');

      // Duplicate segment never fires signals.
      const dup = await segments.duplicate(actorFor(pubA), dyn.id);
      expect(dup._count.members).toBe(3);
      expect(await prisma.automationSignal.count({ where: { automationId: flowDyn.automationId } })).toBe(2);
      expect(initialReader.id).toBeTruthy();
    });

    it('leaves zero signals when a segment membership diff transaction rolls back', async () => {
      const paidRule = allRules({ field: 'tier', operator: 'is', value: 'PAID' });
      const dyn = await segments.create(actorFor(pubA), {
        name: `Rollback Seg ${++seq}`,
        description: '',
        type: 'DYNAMIC',
        rules: paidRule as never,
      });
      const flow = await activateDirect(pubA, { type: 'SEGMENT_JOINED', segmentId: dyn.id });
      const r = await mkSubscriber(pubA, { tier: 'PAID' });

      await expect(
        prisma.$transaction(async (tx) => {
          await lockAutomationRegistryShared(tx, pubA);
          await tx.$queryRaw(
            membershipDiffQuery(pubA, dyn.id, paidRule as never, new Date(), { emitSignals: true }),
          );
          throw new Error('force rollback');
        }),
      ).rejects.toThrow('force rollback');

      expect(await prisma.segmentMember.count({ where: { segmentId: dyn.id, subscriberId: r.id } })).toBe(0);
      expect(await prisma.automationSignal.count({ where: { automationId: flow.automationId } })).toBe(0);
    });
  });

  describe('STARTS_PAYING & STOPS_PAYING', () => {
    it('covers any-plan vs selected-plan, trial, past_due, scheduled cancel, final cancel, and payload hygiene', async () => {
      const planA = await mkPlan(pubA, `Plan A ${++seq}`);
      const planB = await mkPlan(pubA, `Plan B ${++seq}`);

      const startsAny = await activateDirect(pubA, { type: 'STARTS_PAYING', planId: null });
      const startsA = await activateDirect(pubA, { type: 'STARTS_PAYING', planId: planA.id });
      const startsB = await activateDirect(pubA, { type: 'STARTS_PAYING', planId: planB.id });
      const stopsAny = await activateDirect(pubA, { type: 'STOPS_PAYING', planId: null });
      const stopsA = await activateDirect(pubA, { type: 'STOPS_PAYING', planId: planA.id });
      const stopsB = await activateDirect(pubA, { type: 'STOPS_PAYING', planId: planB.id });
      const otherPubStarts = await activateDirect(pubB, { type: 'STARTS_PAYING', planId: null });

      const r = await mkSubscriber(pubA);
      const session = `sess-${randomUUID()}`;
      await prisma.readerSession.create({
        data: { subscriberId: r.id, tokenHash: app.get(TokenService).hash(session), expiresAt: FUTURE_END },
      });

      const checkout = await prisma.readerCheckout.create({
        data: {
          publicationId: pubA,
          subscriberId: r.id,
          planId: planA.id,
          planName: planA.name,
          billingPeriod: 'MONTHLY',
          priceCents: 1200,
          currency: 'USD',
          trialDays: 7,
          stripeAccountId,
        },
      });
      const subId = `sub_${runId}_trial_${++seq}`;
      const state = subState({ status: 'TRIALING', trialEndsAt: FUTURE_END });
      stripe.subscriptions.set(subId, { account: stripeAccountId, checkoutId: checkout.id, state });

      // 1. FREE -> TRIALING fires STARTS_PAYING (any + Plan A, not Plan B or pubB).
      await deliverWebhook({
        type: 'checkout.session.completed',
        data: {
          object: {
            object: 'checkout.session',
            subscription: subId,
            metadata: { publinn_checkout_id: checkout.id },
          },
        },
      }).expect(200);

      expect(await prisma.automationSignal.count({ where: { automationId: startsAny.automationId, subscriberId: r.id } })).toBe(1);
      expect(await prisma.automationSignal.count({ where: { automationId: startsA.automationId, subscriberId: r.id } })).toBe(1);
      expect(await prisma.automationSignal.count({ where: { automationId: startsB.automationId, subscriberId: r.id } })).toBe(0);
      expect(await prisma.automationSignal.count({ where: { automationId: otherPubStarts.automationId } })).toBe(0);

      // 2. Duplicate webhook -> still 1 signal.
      await deliverWebhook({
        type: 'customer.subscription.updated',
        data: { object: { object: 'subscription', id: subId } },
      }).expect(200);
      expect(await prisma.automationSignal.count({ where: { automationId: startsAny.automationId, subscriberId: r.id } })).toBe(1);

      // 3. TRIALING -> ACTIVE -> PAST_DUE -> no new STARTS/STOPS signals.
      state.status = 'ACTIVE';
      await readerSubs.sync(stripeAccountId, subId);
      state.status = 'PAST_DUE';
      await readerSubs.sync(stripeAccountId, subId);
      expect(await prisma.automationSignal.count({ where: { automationId: startsAny.automationId, subscriberId: r.id } })).toBe(1);
      expect(await prisma.automationSignal.count({ where: { automationId: stopsAny.automationId, subscriberId: r.id } })).toBe(0);

      // 4. Scheduled cancellation via ReaderPlanService.cancel does NOT end access.
      state.status = 'ACTIVE';
      await readerSubs.sync(stripeAccountId, subId);
      const savedSub = await prisma.readerSubscription.findUniqueOrThrow({ where: { stripeSubscriptionId: subId } });
      await request(app.getHttpServer())
        .post(`/v1/public/sites/${slugA}/session/plan/cancel`)
        .set('X-Reader-Session', session)
        .send({ planId: savedSub.id })
        .expect(204);
      expect(await prisma.automationSignal.count({ where: { automationId: stopsAny.automationId, subscriberId: r.id } })).toBe(0);
      expect(await prisma.automationSignal.count({ where: { automationId: stopsA.automationId, subscriberId: r.id } })).toBe(0);

      // 5. Final cancellation (CANCELED) fires STOPS_PAYING (any + Plan A, not Plan B).
      state.status = 'CANCELED';
      state.endedAt = new Date();
      await readerSubs.sync(stripeAccountId, subId);
      expect(await prisma.automationSignal.count({ where: { automationId: stopsAny.automationId, subscriberId: r.id } })).toBe(1);
      expect(await prisma.automationSignal.count({ where: { automationId: stopsA.automationId, subscriberId: r.id } })).toBe(1);
      expect(await prisma.automationSignal.count({ where: { automationId: stopsB.automationId, subscriberId: r.id } })).toBe(0);

      // 6. Verify exact key format and allowed context fields (no amounts, currency, Stripe IDs or account IDs).
      const finalSub = await prisma.readerSubscription.findUniqueOrThrow({ where: { stripeSubscriptionId: subId } });
      const allSignals = await prisma.automationSignal.findMany({
        where: { subscriberId: r.id },
        orderBy: [{ sourceKind: 'asc' }, { eventKey: 'asc' }],
      });
      expect(allSignals).toHaveLength(4);
      const expectedKeys = new Set([
        `starts_paying:${finalSub.id}:any:1`,
        `starts_paying:${finalSub.id}:${planA.id}:1`,
        `stops_paying:${finalSub.id}:any:${finalSub.transitionSeq}`,
        `stops_paying:${finalSub.id}:${planA.id}:${finalSub.transitionSeq}`,
      ]);
      for (const s of allSignals) {
        expect(s.eventKey).toMatch(/^(starts|stops)_paying:[0-9a-f-]{36}:(any|[0-9a-f-]{36}):\d+$/);
        expect(expectedKeys.has(s.eventKey)).toBe(true);
        expect(s.context).toBeNull();
      }
    });

    it('handles overlapping subscriptions, plan upgrades, out-of-order webhooks, card recovery and rollback', async () => {
      const planA = await mkPlan(pubA, `Overlap A ${++seq}`);
      const planB = await mkPlan(pubA, `Overlap B ${++seq}`);

      const startsAny = await activateDirect(pubA, { type: 'STARTS_PAYING', planId: null });
      const startsA = await activateDirect(pubA, { type: 'STARTS_PAYING', planId: planA.id });
      const startsB = await activateDirect(pubA, { type: 'STARTS_PAYING', planId: planB.id });
      const stopsAny = await activateDirect(pubA, { type: 'STOPS_PAYING', planId: null });
      const stopsA = await activateDirect(pubA, { type: 'STOPS_PAYING', planId: planA.id });
      const stopsB = await activateDirect(pubA, { type: 'STOPS_PAYING', planId: planB.id });

      const r = await mkSubscriber(pubA);

      const mkSub = async (planId: string, status: SubscriptionState['status']) => {
        const checkout = await prisma.readerCheckout.create({
          data: {
            publicationId: pubA,
            subscriberId: r.id,
            planId,
            planName: 'Plan',
            billingPeriod: 'MONTHLY',
            priceCents: 1500,
            currency: 'USD',
            trialDays: 0,
            stripeAccountId,
          },
        });
        const id = `sub_${runId}_ov_${++seq}`;
        const st = subState({ status });
        stripe.subscriptions.set(id, { account: stripeAccountId, checkoutId: checkout.id, state: st });
        await readerSubs.sync(stripeAccountId, id);
        return { id, state: st };
      };

      // Start Plan A -> startsAny=1, startsA=1.
      const subA = await mkSub(planA.id, 'ACTIVE');
      expect(await prisma.automationSignal.count({ where: { automationId: startsAny.automationId, subscriberId: r.id } })).toBe(1);
      expect(await prisma.automationSignal.count({ where: { automationId: startsA.automationId, subscriberId: r.id } })).toBe(1);

      // Upgrade: start Plan B while Plan A is still active -> startsB=1, startsAny stays 1!
      const subB = await mkSub(planB.id, 'ACTIVE');
      expect(await prisma.automationSignal.count({ where: { automationId: startsAny.automationId, subscriberId: r.id } })).toBe(1);
      expect(await prisma.automationSignal.count({ where: { automationId: startsB.automationId, subscriberId: r.id } })).toBe(1);

      // Cancel Plan A while Plan B stays active -> stopsA=1, stopsAny=0, stopsB=0!
      subA.state.status = 'CANCELED';
      subA.state.endedAt = new Date();
      await readerSubs.sync(stripeAccountId, subA.id);
      expect(await prisma.automationSignal.count({ where: { automationId: stopsA.automationId, subscriberId: r.id } })).toBe(1);
      expect(await prisma.automationSignal.count({ where: { automationId: stopsAny.automationId, subscriberId: r.id } })).toBe(0);
      expect(await prisma.automationSignal.count({ where: { automationId: stopsB.automationId, subscriberId: r.id } })).toBe(0);

      // Out-of-order stale webhook: older read sees CANCELED while newer sync already restored/kept ACTIVE -> stale answer rejected!
      const subB2 = await mkSub(planB.id, 'ACTIVE'); // overlapping second sub on Plan B
      subB.state.status = 'CANCELED';
      await readerSubs.sync(stripeAccountId, subB.id);
      // Still has subB2 on Plan B -> neither stopsB nor stopsAny fires!
      expect(await prisma.automationSignal.count({ where: { automationId: stopsB.automationId, subscriberId: r.id } })).toBe(0);
      expect(await prisma.automationSignal.count({ where: { automationId: stopsAny.automationId, subscriberId: r.id } })).toBe(0);

      // Stale out-of-order webhook: sync1 reads CANCELED, pauses while sync2 reads ACTIVE and commits with newer checkedAt.
      subB2.state.status = 'CANCELED';
      stripe.whileReading = async () => {
        await sleep(5);
        subB2.state.status = 'ACTIVE';
        await readerSubs.sync(stripeAccountId, subB2.id);
      };
      await readerSubs.sync(stripeAccountId, subB2.id);
      expect(await prisma.automationSignal.count({ where: { automationId: stopsAny.automationId, subscriberId: r.id } })).toBe(0);
      expect(await prisma.automationSignal.count({ where: { automationId: stopsB.automationId, subscriberId: r.id } })).toBe(0);

      // Now genuinely transition subB2 to UNPAID -> stopsAny=1, stopsB=1.
      await sleep(5);
      subB2.state.status = 'UNPAID';
      await readerSubs.sync(stripeAccountId, subB2.id);
      expect(await prisma.automationSignal.count({ where: { automationId: stopsAny.automationId, subscriberId: r.id } })).toBe(1);
      expect(await prisma.automationSignal.count({ where: { automationId: stopsB.automationId, subscriberId: r.id } })).toBe(1);

      // Card recovery via ReaderPlanService.cardSaved (UNPAID -> ACTIVE) fires STARTS_PAYING again with a distinct transition key!
      const session = `sess-card-${randomUUID()}`;
      await prisma.readerSession.create({
        data: { subscriberId: r.id, tokenHash: app.get(TokenService).hash(session), expiresAt: FUTURE_END },
      });
      const savedB2 = await prisma.readerSubscription.findUniqueOrThrow({ where: { stripeSubscriptionId: subB2.id } });
      await request(app.getHttpServer())
        .post(`/v1/public/sites/${slugA}/session/plan/card/saved`)
        .set('X-Reader-Session', session)
        .send({ planId: savedB2.id })
        .expect(204);
      expect(await prisma.automationSignal.count({ where: { automationId: startsAny.automationId, subscriberId: r.id } })).toBe(2);
      expect(await prisma.automationSignal.count({ where: { automationId: startsB.automationId, subscriberId: r.id } })).toBe(2);
    });

    it('rolls back subscription/invoice state, tier, transitionSeq and signals when a real sync fails after capturing a signal', async () => {
      const plan = await mkPlan(pubA, `Rollback Real ${++seq}`);
      const startsFlow = await activateDirect(pubA, { type: 'STARTS_PAYING', planId: plan.id });
      const ppFlow = await activateDirect(pubA, { type: 'PAYMENT_PROBLEM' });

      // 1. Real ReaderSubscriptionsService.sync rollback after STARTS_PAYING signal insert.
      const rSub = await mkSubscriber(pubA);
      const subCheckout = await prisma.readerCheckout.create({
        data: {
          publicationId: pubA,
          subscriberId: rSub.id,
          planId: plan.id,
          planName: plan.name,
          billingPeriod: 'MONTHLY',
          priceCents: 1200,
          currency: 'USD',
          trialDays: 0,
          stripeAccountId,
        },
      });
      const subId = `sub_${runId}_rb_${++seq}`;
      stripe.subscriptions.set(subId, {
        account: stripeAccountId,
        checkoutId: subCheckout.id,
        state: subState({ status: 'ACTIVE' }),
      });

      const trigSub = `rb_sub_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
      await prisma.$executeRawUnsafe(`
        CREATE OR REPLACE FUNCTION ${trigSub}() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF NEW.subscriber_id = '${rSub.id}'::uuid THEN
            RAISE EXCEPTION 'simulated post-signal failure in subscription sync';
          END IF;
          RETURN NEW;
        END;
        $$;
        CREATE TRIGGER ${trigSub}
        AFTER INSERT ON automation_signals
        FOR EACH ROW EXECUTE FUNCTION ${trigSub}();
      `);
      try {
        await expect(readerSubs.sync(stripeAccountId, subId)).rejects.toThrow(
          'simulated post-signal failure in subscription sync',
        );
      } finally {
        await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS ${trigSub} ON automation_signals`);
        await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS ${trigSub}()`);
      }

      expect(await prisma.readerSubscription.findUnique({ where: { stripeSubscriptionId: subId } })).toBeNull();
      expect((await prisma.subscriber.findUniqueOrThrow({ where: { id: rSub.id } })).tier).toBe('FREE');
      expect(
        await prisma.automationSignal.count({
          where: { automationId: startsFlow.automationId, subscriberId: rSub.id },
        }),
      ).toBe(0);

      // Also verify update rollback (transitionSeq + status + tier + signal all roll back).
      await readerSubs.sync(stripeAccountId, subId);
      const savedBefore = await prisma.readerSubscription.findUniqueOrThrow({
        where: { stripeSubscriptionId: subId },
      });
      const stopsFlow = await activateDirect(pubA, { type: 'STOPS_PAYING', planId: plan.id });
      await sleep(5);
      stripe.subscriptions.get(subId)!.state.status = 'CANCELED';

      const trigStop = `rb_stop_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
      await prisma.$executeRawUnsafe(`
        CREATE OR REPLACE FUNCTION ${trigStop}() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF NEW.subscriber_id = '${rSub.id}'::uuid AND NEW.source_kind = 'STOPS_PAYING' THEN
            RAISE EXCEPTION 'simulated post-signal failure on subscription stop';
          END IF;
          RETURN NEW;
        END;
        $$;
        CREATE TRIGGER ${trigStop}
        AFTER INSERT ON automation_signals
        FOR EACH ROW EXECUTE FUNCTION ${trigStop}();
      `);
      try {
        await expect(readerSubs.sync(stripeAccountId, subId)).rejects.toThrow(
          'simulated post-signal failure on subscription stop',
        );
      } finally {
        await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS ${trigStop} ON automation_signals`);
        await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS ${trigStop}()`);
      }

      const savedAfter = await prisma.readerSubscription.findUniqueOrThrow({
        where: { stripeSubscriptionId: subId },
      });
      expect(savedAfter.status).toBe('ACTIVE');
      expect(savedAfter.transitionSeq).toBe(savedBefore.transitionSeq);
      expect((await prisma.subscriber.findUniqueOrThrow({ where: { id: rSub.id } })).tier).toBe('PAID');
      expect(
        await prisma.automationSignal.count({
          where: { automationId: stopsFlow.automationId, subscriberId: rSub.id },
        }),
      ).toBe(0);

      // 2. Real ReaderPaymentsService.sync rollback after PAYMENT_PROBLEM signal insert.
      const rPay = await mkSubscriber(pubA);
      const payCheckout = await prisma.readerCheckout.create({
        data: {
          publicationId: pubA,
          subscriberId: rPay.id,
          planId: plan.id,
          planName: plan.name,
          billingPeriod: 'MONTHLY',
          priceCents: 1200,
          currency: 'USD',
          trialDays: 0,
          stripeAccountId,
        },
      });
      const paySubId = `sub_${runId}_rbpay_${++seq}`;
      stripe.subscriptions.set(paySubId, {
        account: stripeAccountId,
        checkoutId: payCheckout.id,
        state: subState({ status: 'PAST_DUE' }),
      });
      await readerSubs.sync(stripeAccountId, paySubId);
      const invId = `in_${runId}_rbpay_${++seq}`;
      stripe.setInvoice(paySubId, { id: invId, status: 'open', attempt_count: 1 });

      const trigPay = `rb_pay_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
      await prisma.$executeRawUnsafe(`
        CREATE OR REPLACE FUNCTION ${trigPay}() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF NEW.subscriber_id = '${rPay.id}'::uuid AND NEW.source_kind = 'PAYMENT_PROBLEM' THEN
            RAISE EXCEPTION 'simulated post-signal failure in invoice sync';
          END IF;
          RETURN NEW;
        END;
        $$;
        CREATE TRIGGER ${trigPay}
        AFTER INSERT ON automation_signals
        FOR EACH ROW EXECUTE FUNCTION ${trigPay}();
      `);
      try {
        await expect(readerPayments.sync(stripeAccountId, paySubId)).rejects.toThrow(
          'simulated post-signal failure in invoice sync',
        );
      } finally {
        await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS ${trigPay} ON automation_signals`);
        await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS ${trigPay}()`);
      }

      const subAfterPayRb = await prisma.readerSubscription.findUniqueOrThrow({
        where: { stripeSubscriptionId: paySubId },
      });
      expect(subAfterPayRb.paymentsCheckedAt).toBeNull();
      expect(await prisma.readerPayment.findUnique({ where: { stripeInvoiceId: invId } })).toBeNull();
      expect(
        await prisma.automationSignal.count({
          where: { automationId: ppFlow.automationId, subscriberId: rPay.id },
        }),
      ).toBe(0);
    });

    it('breaks same-millisecond Stripe read ties without letting an older answer win, uses lock-acceptance occurredAt, and ignores mid-sync plan deletion', async () => {
      const plan = await mkPlan(pubA, `TiePlan ${++seq}`);
      const startsAny = await activateDirect(pubA, { type: 'STARTS_PAYING', planId: null });
      const stopsPlan = await activateDirect(pubA, { type: 'STOPS_PAYING', planId: plan.id });

      const r = await mkSubscriber(pubA);
      const checkout = await prisma.readerCheckout.create({
        data: {
          publicationId: pubA,
          subscriberId: r.id,
          planId: plan.id,
          planName: plan.name,
          billingPeriod: 'MONTHLY',
          priceCents: 1200,
          currency: 'USD',
          trialDays: 0,
          stripeAccountId,
        },
      });
      const subId = `sub_${runId}_tie_${++seq}`;
      const st = subState({ status: 'ACTIVE' });
      stripe.subscriptions.set(subId, { account: stripeAccountId, checkoutId: checkout.id, state: st });

      // 1. Signal occurredAt must be acceptance time under lock, NOT askedAt before Stripe responded.
      stripe.whileReading = async () => {
        await sleep(30);
      };
      await readerSubs.sync(stripeAccountId, subId);
      const createdSub = await prisma.readerSubscription.findUniqueOrThrow({
        where: { stripeSubscriptionId: subId },
      });
      const [startSig] = await prisma.automationSignal.findMany({
        where: { automationId: startsAny.automationId, subscriberId: r.id },
      });
      expect(startSig.occurredAt.getTime()).toBeGreaterThan(createdSub.checkedAt.getTime());

      // 2a. Same-millisecond tie (newer commits first): Call 1 reads ACTIVE at T, pauses;
      // Call 2 reads CANCELED at identical T and commits first. Call 1 must NOT overwrite
      // CANCELED with ACTIVE; it re-reads Stripe and advances checkedAt.
      const tiedAt = new Date(createdSub.checkedAt.getTime() + 100);
      const afterTie = new Date(tiedAt.getTime() + 1);
      const timestamps = [tiedAt, tiedAt, afterTie];
      const readsBeforeNewerFirst = stripe.readSubscriptionCalls;
      const nowSpy = vi
        .spyOn(readerSubs as unknown as { now(): Date }, 'now')
        .mockImplementation(() => timestamps.shift() ?? new Date(afterTie.getTime() + 10));

      try {
        stripe.whileReading = async () => {
          st.status = 'CANCELED';
          st.endedAt = tiedAt;
          await readerSubs.sync(stripeAccountId, subId);
        };
        await readerSubs.sync(stripeAccountId, subId);
      } finally {
        nowSpy.mockRestore();
      }

      const afterTieSub = await prisma.readerSubscription.findUniqueOrThrow({
        where: { stripeSubscriptionId: subId },
      });
      expect(stripe.readSubscriptionCalls - readsBeforeNewerFirst).toBe(3);
      expect(afterTieSub.checkedAt.getTime()).toBe(afterTie.getTime());
      expect(afterTieSub.status).toBe('CANCELED');
      expect((await prisma.subscriber.findUniqueOrThrow({ where: { id: r.id } })).tier).toBe('FREE');
      // Still only 1 STARTS_PAYING signal (the stale same-ms ACTIVE read did NOT overwrite or re-fire).
      expect(
        await prisma.automationSignal.count({
          where: { automationId: startsAny.automationId, subscriberId: r.id },
        }),
      ).toBe(1);
      expect(
        await prisma.automationSignal.count({
          where: { automationId: stopsPlan.automationId, subscriberId: r.id },
        }),
      ).toBe(1);

      // 2b. Same-millisecond tie (older commits first): Call 1 reads newer CANCELED at T,
      // pauses; an older ACTIVE read commits first at identical T. Call 1 must re-read Stripe,
      // advance checkedAt, save CANCELED and fire STOPS_PAYING.
      const rOlder = await mkSubscriber(pubA);
      const olderCheckout = await prisma.readerCheckout.create({
        data: {
          publicationId: pubA,
          subscriberId: rOlder.id,
          planId: plan.id,
          planName: plan.name,
          billingPeriod: 'MONTHLY',
          priceCents: 1200,
          currency: 'USD',
          trialDays: 0,
          stripeAccountId,
        },
      });
      const olderSubId = `sub_${runId}_tie_old_${++seq}`;
      const olderState = subState({ status: 'TRIALING' });
      stripe.subscriptions.set(olderSubId, {
        account: stripeAccountId,
        checkoutId: olderCheckout.id,
        state: olderState,
      });
      await readerSubs.sync(stripeAccountId, olderSubId);
      const initialOlderSub = await prisma.readerSubscription.findUniqueOrThrow({
        where: { stripeSubscriptionId: olderSubId },
      });

      const tiedOlderAt = new Date(initialOlderSub.checkedAt.getTime() + 100);
      const afterOlderTie = new Date(tiedOlderAt.getTime() + 1);
      const olderTimestamps = [tiedOlderAt, tiedOlderAt, afterOlderTie];
      const readsBeforeOlderFirst = stripe.readSubscriptionCalls;
      const olderNowSpy = vi
        .spyOn(readerSubs as unknown as { now(): Date }, 'now')
        .mockImplementation(() => olderTimestamps.shift() ?? new Date(afterOlderTie.getTime() + 10));

      try {
        olderState.status = 'CANCELED';
        olderState.endedAt = tiedOlderAt;
        stripe.whileReading = async () => {
          // Simulate an older ACTIVE snapshot committing at the exact same millisecond first.
          olderState.status = 'ACTIVE';
          olderState.endedAt = null;
          await readerSubs.sync(stripeAccountId, olderSubId);
          // Restore Stripe's real current state so the re-read sees CANCELED.
          olderState.status = 'CANCELED';
          olderState.endedAt = tiedOlderAt;
        };
        await readerSubs.sync(stripeAccountId, olderSubId);
      } finally {
        olderNowSpy.mockRestore();
      }

      const subAfterOlderTie = await prisma.readerSubscription.findUniqueOrThrow({
        where: { stripeSubscriptionId: olderSubId },
      });
      expect(stripe.readSubscriptionCalls - readsBeforeOlderFirst).toBe(3);
      expect(subAfterOlderTie.checkedAt.getTime()).toBe(afterOlderTie.getTime());
      expect(subAfterOlderTie.status).toBe('CANCELED');
      expect((await prisma.subscriber.findUniqueOrThrow({ where: { id: rOlder.id } })).tier).toBe('FREE');
      expect(
        await prisma.automationSignal.count({
          where: { automationId: stopsPlan.automationId, subscriberId: rOlder.id },
        }),
      ).toBe(1);

      // 2c. Exhausted subscription same-ms tie retries throw a retryable 503 stripe_sync_conflict.
      const readsBeforeSubExhaust = stripe.readSubscriptionCalls;
      const pinnedSubSpy = vi
        .spyOn(readerSubs as unknown as { now(): Date }, 'now')
        .mockReturnValue(subAfterOlderTie.checkedAt);
      try {
        olderState.status = 'ACTIVE';
        olderState.endedAt = null;
        let subErr: unknown;
        try {
          await readerSubs.sync(stripeAccountId, olderSubId);
        } catch (err) {
          subErr = err;
        }
        expect(subErr).toBeInstanceOf(HttpException);
        expect((subErr as HttpException).getStatus()).toBe(503);
        expect((subErr as HttpException).getResponse()).toMatchObject({
          code: 'stripe_sync_conflict',
        });
      } finally {
        pinnedSubSpy.mockRestore();
      }
      expect(stripe.readSubscriptionCalls - readsBeforeSubExhaust).toBe(4);
      expect(
        (await prisma.readerSubscription.findUniqueOrThrow({
          where: { stripeSubscriptionId: olderSubId },
        })).status,
      ).toBe('CANCELED');

      // 3a. Mid-sync plan deletion on INCOMPLETE -> ACTIVE: any-plan STARTS_PAYING fires,
      // selected-plan STARTS_PAYING for the deleted plan does NOT fire.
      const planDelStart = await mkPlan(pubA, `DelStartPlan ${++seq}`);
      const startsDelPlan = await activateDirect(pubA, {
        type: 'STARTS_PAYING',
        planId: planDelStart.id,
      });
      const rDelStart = await mkSubscriber(pubA);
      const delStartCheckout = await prisma.readerCheckout.create({
        data: {
          publicationId: pubA,
          subscriberId: rDelStart.id,
          planId: planDelStart.id,
          planName: planDelStart.name,
          billingPeriod: 'MONTHLY',
          priceCents: 1200,
          currency: 'USD',
          trialDays: 0,
          stripeAccountId,
        },
      });
      const delStartSubId = `sub_${runId}_pdel_start_${++seq}`;
      const delStartState = subState({ status: 'INCOMPLETE' });
      stripe.subscriptions.set(delStartSubId, {
        account: stripeAccountId,
        checkoutId: delStartCheckout.id,
        state: delStartState,
      });
      await readerSubs.sync(stripeAccountId, delStartSubId);
      await sleep(5);

      // Delete the plan on a separate connection right after beforeSubs snapshot, before the update.
      const realTransaction = prisma.$transaction.bind(prisma);
      let deletedDuringStart = false;
      const startTxSpy = vi
        .spyOn(prisma, '$transaction')
        .mockImplementation(((fn: unknown, opts?: unknown) => {
          if (typeof fn !== 'function' || deletedDuringStart) {
            return (realTransaction as (...args: unknown[]) => unknown)(fn, opts);
          }
          return (realTransaction as (...args: unknown[]) => unknown)(async (tx: Prisma.TransactionClient) => {
            const origFindMany = tx.readerSubscription.findMany.bind(tx.readerSubscription);
            const wrappedTx = new Proxy(tx, {
              get(target, prop, receiver) {
                if (prop !== 'readerSubscription') return Reflect.get(target, prop, receiver);
                return new Proxy(target.readerSubscription, {
                  get(subTarget, subProp, subReceiver) {
                    if (subProp !== 'findMany') return Reflect.get(subTarget, subProp, subReceiver);
                    return async (...args: Parameters<typeof origFindMany>) => {
                      const rows = await origFindMany(...args);
                      if (!deletedDuringStart) {
                        deletedDuringStart = true;
                        await prisma.paidPlan.delete({ where: { id: planDelStart.id } });
                      }
                      return rows;
                    };
                  },
                });
              },
            });
            return (fn as (client: Prisma.TransactionClient) => Promise<unknown>)(wrappedTx);
          }, opts);
        }) as typeof prisma.$transaction);
      try {
        delStartState.status = 'ACTIVE';
        await readerSubs.sync(stripeAccountId, delStartSubId);
      } finally {
        startTxSpy.mockRestore();
      }

      const subAfterDelStart = await prisma.readerSubscription.findUniqueOrThrow({
        where: { stripeSubscriptionId: delStartSubId },
      });
      expect(deletedDuringStart).toBe(true);
      expect(subAfterDelStart.status).toBe('ACTIVE');
      expect(subAfterDelStart.planId).toBeNull();
      expect(
        await prisma.automationSignal.count({
          where: { automationId: startsAny.automationId, subscriberId: rDelStart.id },
        }),
      ).toBe(1);
      expect(
        await prisma.automationSignal.count({
          where: { automationId: startsDelPlan.automationId, subscriberId: rDelStart.id },
        }),
      ).toBe(0);

      // 3b. Single entitlement snapshot: deleting a PaidPlan mid-sync (setting reader_subscriptions.plan_id = NULL)
      // must NOT emit a false STOPS_PAYING while the subscription remains ACTIVE.
      const planDel = await mkPlan(pubA, `DelPlan ${++seq}`);
      const stopsDel = await activateDirect(pubA, { type: 'STOPS_PAYING', planId: planDel.id });
      const rDel = await mkSubscriber(pubA);
      const delCheckout = await prisma.readerCheckout.create({
        data: {
          publicationId: pubA,
          subscriberId: rDel.id,
          planId: planDel.id,
          planName: planDel.name,
          billingPeriod: 'MONTHLY',
          priceCents: 1200,
          currency: 'USD',
          trialDays: 0,
          stripeAccountId,
        },
      });
      const delSubId = `sub_${runId}_pdel_${++seq}`;
      const delState = subState({ status: 'ACTIVE' });
      stripe.subscriptions.set(delSubId, {
        account: stripeAccountId,
        checkoutId: delCheckout.id,
        state: delState,
      });
      await readerSubs.sync(stripeAccountId, delSubId);
      await sleep(5);

      let deletedDuringActive = false;
      const activeTxSpy = vi
        .spyOn(prisma, '$transaction')
        .mockImplementation(((fn: unknown, opts?: unknown) => {
          if (typeof fn !== 'function' || deletedDuringActive) {
            return (realTransaction as (...args: unknown[]) => unknown)(fn, opts);
          }
          return (realTransaction as (...args: unknown[]) => unknown)(async (tx: Prisma.TransactionClient) => {
            const origFindMany = tx.readerSubscription.findMany.bind(tx.readerSubscription);
            const wrappedTx = new Proxy(tx, {
              get(target, prop, receiver) {
                if (prop !== 'readerSubscription') return Reflect.get(target, prop, receiver);
                return new Proxy(target.readerSubscription, {
                  get(subTarget, subProp, subReceiver) {
                    if (subProp !== 'findMany') return Reflect.get(subTarget, subProp, subReceiver);
                    return async (...args: Parameters<typeof origFindMany>) => {
                      const rows = await origFindMany(...args);
                      if (!deletedDuringActive) {
                        deletedDuringActive = true;
                        await prisma.paidPlan.delete({ where: { id: planDel.id } });
                      }
                      return rows;
                    };
                  },
                });
              },
            });
            return (fn as (client: Prisma.TransactionClient) => Promise<unknown>)(wrappedTx);
          }, opts);
        }) as typeof prisma.$transaction);
      try {
        delState.cancelAtPeriodEnd = true;
        await readerSubs.sync(stripeAccountId, delSubId);
      } finally {
        activeTxSpy.mockRestore();
      }

      const subAfterPlanDelete = await prisma.readerSubscription.findUniqueOrThrow({
        where: { stripeSubscriptionId: delSubId },
      });
      expect(deletedDuringActive).toBe(true);
      expect(subAfterPlanDelete.status).toBe('ACTIVE');
      expect(subAfterPlanDelete.planId).toBeNull();
      expect(
        await prisma.automationSignal.count({
          where: { automationId: stopsDel.automationId, subscriberId: rDel.id },
        }),
      ).toBe(0);
    });

    it('breaks same-millisecond invoice read ties in both commit orders, throws 503 when retries run out, and migration marks all open attempted invoices', async () => {
      const plan = await mkPlan(pubA, `InvTiePlan ${++seq}`);
      const ppFlow = await activateDirect(pubA, { type: 'PAYMENT_PROBLEM' });

      // 1a. Newer invoice read commits first at T, older read arrives second at T -> re-reads,
      // advances paymentsCheckedAt, keeps attemptCount = 1 and single PAYMENT_PROBLEM signal.
      const rA = await mkSubscriber(pubA);
      const coA = await prisma.readerCheckout.create({
        data: {
          publicationId: pubA,
          subscriberId: rA.id,
          planId: plan.id,
          planName: plan.name,
          billingPeriod: 'MONTHLY',
          priceCents: 1200,
          currency: 'USD',
          trialDays: 0,
          stripeAccountId,
        },
      });
      const subIdA = `sub_${runId}_inv_tie_a_${++seq}`;
      stripe.subscriptions.set(subIdA, {
        account: stripeAccountId,
        checkoutId: coA.id,
        state: subState({ status: 'PAST_DUE' }),
      });
      await readerSubs.sync(stripeAccountId, subIdA);
      const invIdA = `in_${runId}_tie_a_${++seq}`;
      stripe.setInvoice(subIdA, { id: invIdA, status: 'open', attempt_count: 0 });

      const baseTime = new Date(Date.now() + 500);
      const afterTimeA = new Date(baseTime.getTime() + 1);
      const payTsA = [baseTime, baseTime, afterTimeA];
      const readsBeforeA = stripe.readPaymentsCalls;
      const paySpyA = vi
        .spyOn(readerPayments as unknown as { now(): Date }, 'now')
        .mockImplementation(() => payTsA.shift() ?? new Date(afterTimeA.getTime() + 10));

      try {
        stripe.whileReadingPayments = async () => {
          stripe.setInvoice(subIdA, { id: invIdA, status: 'open', attempt_count: 1 });
          await readerPayments.sync(stripeAccountId, subIdA);
        };
        await readerPayments.sync(stripeAccountId, subIdA);
      } finally {
        paySpyA.mockRestore();
      }

      const subRowA = await prisma.readerSubscription.findUniqueOrThrow({
        where: { stripeSubscriptionId: subIdA },
      });
      const payRowA = await prisma.readerPayment.findUniqueOrThrow({
        where: { stripeInvoiceId: invIdA },
      });
      expect(stripe.readPaymentsCalls - readsBeforeA).toBe(3);
      expect(subRowA.paymentsCheckedAt?.getTime()).toBe(afterTimeA.getTime());
      expect(payRowA.attemptCount).toBe(1);
      expect(
        await prisma.automationSignal.count({
          where: { automationId: ppFlow.automationId, subscriberId: rA.id },
        }),
      ).toBe(1);

      // 1b. Older invoice read (attempt_count: 0) commits first at T, newer read (attempt_count: 1)
      // arrives second at identical T -> re-reads, advances paymentsCheckedAt, saves attemptCount = 1
      // and fires PAYMENT_PROBLEM.
      const rB = await mkSubscriber(pubA);
      const coB = await prisma.readerCheckout.create({
        data: {
          publicationId: pubA,
          subscriberId: rB.id,
          planId: plan.id,
          planName: plan.name,
          billingPeriod: 'MONTHLY',
          priceCents: 1200,
          currency: 'USD',
          trialDays: 0,
          stripeAccountId,
        },
      });
      const subIdB = `sub_${runId}_inv_tie_b_${++seq}`;
      stripe.subscriptions.set(subIdB, {
        account: stripeAccountId,
        checkoutId: coB.id,
        state: subState({ status: 'PAST_DUE' }),
      });
      await readerSubs.sync(stripeAccountId, subIdB);
      const invIdB = `in_${runId}_tie_b_${++seq}`;
      stripe.setInvoice(subIdB, { id: invIdB, status: 'open', attempt_count: 1 });

      const tiedTimeB = new Date(afterTimeA.getTime() + 100);
      const afterTimeB = new Date(tiedTimeB.getTime() + 1);
      const payTsB = [tiedTimeB, tiedTimeB, afterTimeB];
      const readsBeforeB = stripe.readPaymentsCalls;
      const paySpyB = vi
        .spyOn(readerPayments as unknown as { now(): Date }, 'now')
        .mockImplementation(() => payTsB.shift() ?? new Date(afterTimeB.getTime() + 10));

      try {
        stripe.whileReadingPayments = async () => {
          stripe.setInvoice(subIdB, { id: invIdB, status: 'open', attempt_count: 0 });
          await readerPayments.sync(stripeAccountId, subIdB);
          stripe.setInvoice(subIdB, { id: invIdB, status: 'open', attempt_count: 1 });
        };
        await readerPayments.sync(stripeAccountId, subIdB);
      } finally {
        paySpyB.mockRestore();
      }

      const subRowB = await prisma.readerSubscription.findUniqueOrThrow({
        where: { stripeSubscriptionId: subIdB },
      });
      const payRowB = await prisma.readerPayment.findUniqueOrThrow({
        where: { stripeInvoiceId: invIdB },
      });
      expect(stripe.readPaymentsCalls - readsBeforeB).toBe(3);
      expect(subRowB.paymentsCheckedAt?.getTime()).toBe(afterTimeB.getTime());
      expect(payRowB.attemptCount).toBe(1);
      expect(
        await prisma.automationSignal.count({
          where: { automationId: ppFlow.automationId, subscriberId: rB.id },
        }),
      ).toBe(1);

      // 1c. Exhausted invoice same-ms tie retries throw a retryable 503 stripe_sync_conflict.
      const readsBeforePayExhaust = stripe.readPaymentsCalls;
      const pinnedPaySpy = vi
        .spyOn(readerPayments as unknown as { now(): Date }, 'now')
        .mockReturnValue(subRowB.paymentsCheckedAt!);
      try {
        stripe.setInvoice(subIdB, { id: invIdB, status: 'open', attempt_count: 2 });
        let payErr: unknown;
        try {
          await readerPayments.sync(stripeAccountId, subIdB);
        } catch (err) {
          payErr = err;
        }
        expect(payErr).toBeInstanceOf(HttpException);
        expect((payErr as HttpException).getStatus()).toBe(503);
        expect((payErr as HttpException).getResponse()).toMatchObject({
          code: 'stripe_sync_conflict',
        });
      } finally {
        pinnedPaySpy.mockRestore();
      }
      expect(stripe.readPaymentsCalls - readsBeforePayExhaust).toBe(4);
      expect(
        (await prisma.readerPayment.findUniqueOrThrow({ where: { stripeInvoiceId: invIdB } }))
          .attemptCount,
      ).toBe(1);

      // 2. Migration backfill marks every existing OPEN invoice with attempt_count > 0 regardless
      // of subscription status (e.g. ACTIVE), so it never fires when the subscription later goes PAST_DUE,
      // while later syncs still apply the full PAST_DUE + OPEN + attempt_count > 0 check.
      const rMig = await mkSubscriber(pubA);
      const coMig = await prisma.readerCheckout.create({
        data: {
          publicationId: pubA,
          subscriberId: rMig.id,
          planId: plan.id,
          planName: plan.name,
          billingPeriod: 'MONTHLY',
          priceCents: 1200,
          currency: 'USD',
          trialDays: 0,
          stripeAccountId,
        },
      });
      const subIdMig = `sub_${runId}_mig_${++seq}`;
      const migState = subState({ status: 'ACTIVE' });
      stripe.subscriptions.set(subIdMig, {
        account: stripeAccountId,
        checkoutId: coMig.id,
        state: migState,
      });
      await readerSubs.sync(stripeAccountId, subIdMig);
      const oldInvId = `in_${runId}_mig_old_${++seq}`;
      const unattemptedInvId = `in_${runId}_mig_zero_${++seq}`;
      stripe.setInvoice(subIdMig, { id: oldInvId, status: 'open', attempt_count: 1 });
      stripe.setInvoice(subIdMig, { id: unattemptedInvId, status: 'open', attempt_count: 0 });
      await readerPayments.sync(stripeAccountId, subIdMig);

      // Before migration backfill, subscription was ACTIVE so neither invoice was marked yet.
      expect(
        (await prisma.readerPayment.findUniqueOrThrow({ where: { stripeInvoiceId: oldInvId } }))
          .paymentProblemAt,
      ).toBeNull();

      // Run the exact UPDATE statement from migration 20261230051100_reader_payment_problem_at.
      const migrationSql = readFileSync(
        new URL(
          '../prisma/migrations/20261230051100_reader_payment_problem_at/migration.sql',
          import.meta.url,
        ),
        'utf8',
      );
      const backfillUpdate = migrationSql.slice(migrationSql.indexOf('UPDATE '));
      await prisma.$executeRawUnsafe(backfillUpdate);

      const oldInvAfterMig = await prisma.readerPayment.findUniqueOrThrow({
        where: { stripeInvoiceId: oldInvId },
      });
      const zeroInvAfterMig = await prisma.readerPayment.findUniqueOrThrow({
        where: { stripeInvoiceId: unattemptedInvId },
      });
      expect(oldInvAfterMig.paymentProblemAt?.getTime()).toBe(oldInvAfterMig.checkedAt.getTime());
      expect(zeroInvAfterMig.paymentProblemAt).toBeNull();

      // Later sync moves subscription to PAST_DUE: old pre-migration invoice must NOT fire.
      await sleep(5);
      migState.status = 'PAST_DUE';
      await readerSubs.sync(stripeAccountId, subIdMig);
      expect(
        await prisma.automationSignal.count({
          where: { automationId: ppFlow.automationId, subscriberId: rMig.id },
        }),
      ).toBe(0);

      // When the previously unattempted invoice fails after migration, later sync DOES mark and fire it.
      await sleep(5);
      stripe.setInvoice(subIdMig, { id: unattemptedInvId, status: 'open', attempt_count: 1 });
      await readerPayments.sync(stripeAccountId, subIdMig);
      expect(
        await prisma.automationSignal.count({
          where: { automationId: ppFlow.automationId, subscriberId: rMig.id },
        }),
      ).toBe(1);
    });

    it('never fires for pre-activation subscriptions on repeated webhooks or daily reconciliation', async () => {
      const plan = await mkPlan(pubA, `PreAct ${++seq}`);
      const r = await mkSubscriber(pubA);
      const checkout = await prisma.readerCheckout.create({
        data: {
          publicationId: pubA,
          subscriberId: r.id,
          planId: plan.id,
          planName: plan.name,
          billingPeriod: 'MONTHLY',
          priceCents: 1000,
          currency: 'USD',
          trialDays: 0,
          stripeAccountId,
        },
      });
      const subId = `sub_${runId}_pre_${++seq}`;
      stripe.subscriptions.set(subId, { account: stripeAccountId, checkoutId: checkout.id, state: subState({ status: 'ACTIVE' }) });
      await readerSubs.sync(stripeAccountId, subId);

      // Activate AFTER the reader is already paying.
      const flow = await activateDirect(pubA, { type: 'STARTS_PAYING', planId: null });

      // Repeated webhook & daily sync must emit 0 signals.
      await readerSubs.sync(stripeAccountId, subId);
      await prisma.readerSubscription.update({
        where: { stripeSubscriptionId: subId },
        data: { nextCheckAt: new Date(Date.now() - 10_000) },
      });
      await paymentsSync.run({ publicationId: pubA });
      expect(await prisma.automationSignal.count({ where: { automationId: flow.automationId, subscriberId: r.id } })).toBe(0);
    });

    it('captures STARTS_PAYING when ReaderCheckoutService.reuse syncs a completed checkout and deduplicates the late webhook', async () => {
      const plan = await mkPlan(pubA, `CheckoutReuse ${++seq}`);
      const startsPlan = await activateDirect(pubA, { type: 'STARTS_PAYING', planId: plan.id });
      const r = await mkSubscriber(pubA);
      const token = await app.get(ReaderCheckoutService).offer(pubA, r.id);
      expect(token).toBeTruthy();

      // Open checkout page.
      await request(app.getHttpServer())
        .post(`/v1/public/sites/${slugA}/checkout`)
        .send({ token, planId: plan.id, period: 'MONTHLY' })
        .expect(200);

      const checkout = await prisma.readerCheckout.findFirstOrThrow({
        where: { publicationId: pubA, subscriberId: r.id },
      });
      const subId = `sub_${runId}_reuse_${++seq}`;
      stripe.subscriptions.set(subId, {
        account: stripeAccountId,
        checkoutId: checkout.id,
        state: subState({ status: 'ACTIVE' }),
      });
      const page = stripe.pages.get(checkout.stripeSessionId!)!;
      page.status = 'complete';
      page.subscriptionId = subId;

      // Second checkout call hits ReaderCheckoutService.reuse -> subscriptions.sync -> 409 already_subscribed.
      await request(app.getHttpServer())
        .post(`/v1/public/sites/${slugA}/checkout`)
        .send({ token, planId: plan.id, period: 'MONTHLY' })
        .expect(409);

      expect(
        await prisma.automationSignal.count({
          where: { automationId: startsPlan.automationId, subscriberId: r.id },
        }),
      ).toBe(1);

      // Late Stripe webhook for the same subscription must NOT emit a second signal.
      await deliverWebhook({
        type: 'checkout.session.completed',
        data: {
          object: {
            object: 'checkout.session',
            subscription: subId,
            metadata: { publinn_checkout_id: checkout.id },
          },
        },
      }).expect(200);
      expect(
        await prisma.automationSignal.count({
          where: { automationId: startsPlan.automationId, subscriberId: r.id },
        }),
      ).toBe(1);
    });
  });

  describe('PAYMENT_PROBLEM', () => {
    it('fires once per failed invoice in both arrival orders, skips 0-attempt/retries/pre-activation, and rechecks resolution at admission', async () => {
      const plan = await mkPlan(pubA, `Problem Plan ${++seq}`);
      const flow = await activateDirect(pubA, { type: 'PAYMENT_PROBLEM' });

      const createActiveSub = async () => {
        const r = await mkSubscriber(pubA);
        const checkout = await prisma.readerCheckout.create({
          data: {
            publicationId: pubA,
            subscriberId: r.id,
            planId: plan.id,
            planName: plan.name,
            billingPeriod: 'MONTHLY',
            priceCents: 1500,
            currency: 'USD',
            trialDays: 0,
            stripeAccountId,
          },
        });
        const subId = `sub_${runId}_pp_${++seq}`;
        const st = subState({ status: 'ACTIVE' });
        stripe.subscriptions.set(subId, { account: stripeAccountId, checkoutId: checkout.id, state: st });
        await readerSubs.sync(stripeAccountId, subId);
        return { r, subId, state: st };
      };

      // --- Arrival order 1: invoice (OPEN, attemptCount=1) first, then subscription PAST_DUE ---
      const order1 = await createActiveSub();
      stripe.setInvoice(order1.subId, { id: `in_${runId}_ord1_${++seq}`, status: 'open', attempt_count: 1 });
      await readerPayments.sync(stripeAccountId, order1.subId);
      // Subscription is still ACTIVE -> no signal yet.
      expect(await prisma.automationSignal.count({ where: { automationId: flow.automationId, subscriberId: order1.r.id } })).toBe(0);

      order1.state.status = 'PAST_DUE';
      await readerSubs.sync(stripeAccountId, order1.subId);
      const sigs1 = await prisma.automationSignal.findMany({
        where: { automationId: flow.automationId, subscriberId: order1.r.id },
      });
      expect(sigs1).toHaveLength(1);
      const payment1 = await prisma.readerPayment.findFirstOrThrow({
        where: { subscription: { stripeSubscriptionId: order1.subId } },
      });
      expect(sigs1[0].eventKey).toBe(`payment_problem:${payment1.id}`);
      expect(sigs1[0].context).toEqual({ paymentId: payment1.id });

      // Check unresolved helper & payload hygiene.
      expect(
        await isPaymentProblemUnresolved(prisma, {
          publicationId: pubA,
          subscriberId: order1.r.id,
          paymentId: payment1.id,
        }),
      ).toBe(true);
      expect(
        await isPaymentProblemUnresolved(prisma, {
          publicationId: pubB,
          subscriberId: order1.r.id,
          paymentId: payment1.id,
        }),
      ).toBe(false);

      // Admission enrolls because problem is still unresolved.
      await drainAdmission();
      expect((await prisma.automationSignal.findUniqueOrThrow({ where: { id: sigs1[0].id } })).status).toBe('ADMITTED');

      // --- Arrival order 2: subscription PAST_DUE first, open invoice with 0 attempts (no fire), then attemptCount=1 (fires once), then retries (no duplicate) ---
      const order2 = await createActiveSub();
      order2.state.status = 'PAST_DUE';
      await readerSubs.sync(stripeAccountId, order2.subId);
      expect(await prisma.automationSignal.count({ where: { automationId: flow.automationId, subscriberId: order2.r.id } })).toBe(0);

      const inv2Id = `in_${runId}_ord2_${++seq}`;
      stripe.setInvoice(order2.subId, { id: inv2Id, status: 'open', attempt_count: 0 });
      await readerPayments.sync(stripeAccountId, order2.subId);
      // attemptCount === 0 must NOT fire.
      expect(await prisma.automationSignal.count({ where: { automationId: flow.automationId, subscriberId: order2.r.id } })).toBe(0);

      await sleep(5);
      stripe.setInvoice(order2.subId, { id: inv2Id, status: 'open', attempt_count: 1 });
      await readerPayments.sync(stripeAccountId, order2.subId);
      expect(await prisma.automationSignal.count({ where: { automationId: flow.automationId, subscriberId: order2.r.id } })).toBe(1);

      // Retry attemptCount=2 + repeated subscription webhook -> still 1 signal!
      await sleep(5);
      stripe.setInvoice(order2.subId, { id: inv2Id, status: 'open', attempt_count: 2 });
      await readerPayments.sync(stripeAccountId, order2.subId);
      await readerSubs.sync(stripeAccountId, order2.subId);
      expect(await prisma.automationSignal.count({ where: { automationId: flow.automationId, subscriberId: order2.r.id } })).toBe(1);

      // Pay the invoice BEFORE admission -> unresolved becomes false -> admission skips with payment_problem_resolved!
      await sleep(5);
      stripe.setInvoice(order2.subId, { id: inv2Id, status: 'paid', attempt_count: 2 });
      order2.state.status = 'ACTIVE';
      await readerPayments.sync(stripeAccountId, order2.subId);
      await readerSubs.sync(stripeAccountId, order2.subId);

      const payment2 = await prisma.readerPayment.findUniqueOrThrow({ where: { stripeInvoiceId: inv2Id } });
      expect(
        await isPaymentProblemUnresolved(prisma, {
          publicationId: pubA,
          subscriberId: order2.r.id,
          paymentId: payment2.id,
        }),
      ).toBe(false);

      await drainAdmission();
      const [sig2] = await prisma.automationSignal.findMany({
        where: { automationId: flow.automationId, subscriberId: order2.r.id },
      });
      expect(sig2.status).toBe('SKIPPED');
      expect(sig2.skipReason).toBe('payment_problem_resolved');
      expect(
        await prisma.automationEnrollment.count({
          where: { automationId: flow.automationId, subscriberId: order2.r.id },
        }),
      ).toBe(0);

      // --- Pre-activation failed invoice must NOT fire when retried OR when returning to PAST_DUE after activation ---
      const pre = await createActiveSub();
      const preInvId = `in_${runId}_pre_${++seq}`;
      pre.state.status = 'PAST_DUE';
      await readerSubs.sync(stripeAccountId, pre.subId);
      stripe.setInvoice(pre.subId, { id: preInvId, status: 'open', attempt_count: 1 });
      await readerPayments.sync(stripeAccountId, pre.subId);
      const prePayment = await prisma.readerPayment.findUniqueOrThrow({ where: { stripeInvoiceId: preInvId } });
      expect(prePayment.paymentProblemAt).not.toBeNull();

      // Activate a brand-new PAYMENT_PROBLEM automation AFTER the invoice already failed.
      const lateFlow = await activateDirect(pubA, { type: 'PAYMENT_PROBLEM' });
      await sleep(5);
      stripe.setInvoice(pre.subId, { id: preInvId, status: 'open', attempt_count: 2 });
      await readerPayments.sync(stripeAccountId, pre.subId);
      // Bounce ACTIVE -> PAST_DUE while the pre-activation invoice is still OPEN with attempts > 0!
      await sleep(5);
      pre.state.status = 'ACTIVE';
      await readerSubs.sync(stripeAccountId, pre.subId);
      await sleep(5);
      pre.state.status = 'PAST_DUE';
      await readerSubs.sync(stripeAccountId, pre.subId);
      expect(await prisma.automationSignal.count({ where: { automationId: lateFlow.automationId, subscriberId: pre.r.id } })).toBe(0);

      // --- Inactive reader's failed invoice is still stamped with paymentProblemAt so resubscribe + retry never fires ---
      const inactive = await createActiveSub();
      await prisma.subscriber.update({ where: { id: inactive.r.id }, data: { status: 'UNSUBSCRIBED' } });
      const inactiveInvId = `in_${runId}_inact_${++seq}`;
      inactive.state.status = 'PAST_DUE';
      await readerSubs.sync(stripeAccountId, inactive.subId);
      stripe.setInvoice(inactive.subId, { id: inactiveInvId, status: 'open', attempt_count: 1 });
      await readerPayments.sync(stripeAccountId, inactive.subId);
      const inactivePayment = await prisma.readerPayment.findUniqueOrThrow({
        where: { stripeInvoiceId: inactiveInvId },
      });
      expect(inactivePayment.paymentProblemAt).not.toBeNull();
      expect(await prisma.automationSignal.count({ where: { automationId: flow.automationId, subscriberId: inactive.r.id } })).toBe(0);

      await prisma.subscriber.update({ where: { id: inactive.r.id }, data: { status: 'ACTIVE' } });
      await sleep(5);
      inactive.state.status = 'ACTIVE';
      await readerSubs.sync(stripeAccountId, inactive.subId);
      await sleep(5);
      inactive.state.status = 'PAST_DUE';
      await readerSubs.sync(stripeAccountId, inactive.subId);
      expect(await prisma.automationSignal.count({ where: { automationId: flow.automationId, subscriberId: inactive.r.id } })).toBe(0);

      // --- PAYMENT_PROBLEM signal occurredAt is lock-acceptance time, not askedAt, with exact key/context ---
      const timing = await createActiveSub();
      const timingInvId = `in_${runId}_time_${++seq}`;
      timing.state.status = 'PAST_DUE';
      await readerSubs.sync(stripeAccountId, timing.subId);
      stripe.setInvoice(timing.subId, { id: timingInvId, status: 'open', attempt_count: 1 });
      stripe.whileReadingPayments = async () => {
        await sleep(30);
      };
      await readerPayments.sync(stripeAccountId, timing.subId);
      const timingPay = await prisma.readerPayment.findUniqueOrThrow({ where: { stripeInvoiceId: timingInvId } });
      const [timingSig] = await prisma.automationSignal.findMany({
        where: { automationId: flow.automationId, subscriberId: timing.r.id },
      });
      expect(timingSig.eventKey).toBe(`payment_problem:${timingPay.id}`);
      expect(timingSig.context).toEqual({ paymentId: timingPay.id });
      expect(Object.keys(timingSig.context as Record<string, unknown>)).toEqual(['paymentId']);
      expect(timingSig.occurredAt.getTime()).toBeGreaterThan(timingPay.checkedAt.getTime());
    });
  });

  describe('Concurrency & lock order', () => {
    it('forces both orders of the refresh/activation race and asserts exact signal counts (0 before, 1 after)', async () => {
      const paidRule = allRules({ field: 'tier', operator: 'is', value: 'PAID' });

      // --- Order 1: refresh acquires shared registry lock FIRST, then activation starts concurrently ---
      const dyn1 = await segments.create(actorFor(pubA), {
        name: `Race Order 1 ${++seq}`,
        description: '',
        type: 'DYNAMIC',
        rules: paidRule as never,
      });
      const draft1 = await createReadyDraft(pubA, { type: 'SEGMENT_JOINED', segmentId: dyn1.id });
      const r1 = await mkSubscriber(pubA, { tier: 'PAID' });

      const rulesSvc = app.get(SegmentRulesService);
      const realValidate = rulesSvc.validateReferences.bind(rulesSvc);
      const refreshInTx = deferred();
      const releaseRefresh = deferred();
      let pausedOnce = false;
      const validateSpy = vi.spyOn(rulesSvc, 'validateReferences').mockImplementation(async (...args) => {
        const res = await realValidate(...args);
        if (!pausedOnce) {
          pausedOnce = true;
          refreshInTx.resolve();
          await releaseRefresh.promise;
        }
        return res;
      });

      const refreshPromise1 = segments.recalculate(actorFor(pubA), dyn1.id);
      await refreshInTx.promise;

      // Activation starts while refresh holds lockAutomationRegistryShared + segment lock.
      const activatePromise1 = activation.activate(actorFor(pubA), draft1.automationId, randomUUID(), {
        expectedRevision: draft1.revision,
        confirmationId: draft1.confirmationId,
        audience: 'FUTURE',
      });
      await sleep(40);
      releaseRefresh.resolve();
      const [ref1, act1] = await Promise.allSettled([refreshPromise1, activatePromise1]);
      validateSpy.mockRestore();
      expect(ref1.status).toBe('fulfilled');
      expect(act1.status).toBe('fulfilled');
      // Refresh committed BEFORE activation opened -> exact count MUST be 0.
      expect(
        await prisma.automationSignal.count({
          where: { automationId: draft1.automationId, subscriberId: r1.id },
        }),
      ).toBe(0);

      // --- Order 2: activation acquires exclusive registry lock FIRST, then refresh starts concurrently ---
      const dyn2 = await segments.create(actorFor(pubA), {
        name: `Race Order 2 ${++seq}`,
        description: '',
        type: 'DYNAMIC',
        rules: paidRule as never,
      });
      const draft2 = await createReadyDraft(pubA, { type: 'SEGMENT_JOINED', segmentId: dyn2.id });
      const r2 = await mkSubscriber(pubA, { tier: 'PAID' });

      const readinessSvc = app.get(AutomationReadinessService);
      const realCheck = readinessSvc.check.bind(readinessSvc);
      const activateInTx = deferred();
      const releaseActivate = deferred();
      const checkSpy = vi.spyOn(readinessSvc, 'check').mockImplementationOnce(async (...args) => {
        const res = await realCheck(...args);
        activateInTx.resolve();
        await releaseActivate.promise;
        return res;
      });

      const activatePromise2 = activation.activate(actorFor(pubA), draft2.automationId, randomUUID(), {
        expectedRevision: draft2.revision,
        confirmationId: draft2.confirmationId,
        audience: 'FUTURE',
      });
      await activateInTx.promise;

      // Refresh starts while activation holds lockAutomationRegistryExclusive.
      const refreshPromise2 = segments.recalculate(actorFor(pubA), dyn2.id);
      await sleep(40);
      releaseActivate.resolve();
      const [act2, ref2] = await Promise.allSettled([activatePromise2, refreshPromise2]);
      checkSpy.mockRestore();
      expect(act2.status).toBe('fulfilled');
      expect(ref2.status).toBe('fulfilled');
      // Activation committed BEFORE refresh acquired shared lock -> exact count MUST be 1.
      expect(
        await prisma.automationSignal.count({
          where: { automationId: draft2.automationId, subscriberId: r2.id },
        }),
      ).toBe(1);
    });

    it(
      'bounds welcome-settings exclusive lock wait with 409 busy and lets Stripe sync survive a >5s shared hold',
      async () => {
        const plan = await mkPlan(pubA, `Contend Plan ${++seq}`);
        const starts = await activateDirect(pubA, { type: 'STARTS_PAYING', planId: plan.id });
        const r = await mkSubscriber(pubA);
        const checkout = await prisma.readerCheckout.create({
          data: {
            publicationId: pubA,
            subscriberId: r.id,
            planId: plan.id,
            planName: plan.name,
            billingPeriod: 'MONTHLY',
            priceCents: 1200,
            currency: 'USD',
            trialDays: 0,
            stripeAccountId,
          },
        });
        const subId = `sub_${runId}_hold_${++seq}`;
        stripe.subscriptions.set(subId, {
          account: stripeAccountId,
          checkoutId: checkout.id,
          state: subState({ status: 'ACTIVE' }),
        });

        const pubs = app.get(PublicationsService);
        const holdAcquired = deferred();
        const releaseHold = deferred();
        // Simulate a long (~5.3s, > Prisma's 5s default tx timeout) shared holder like a 50k segment refresh.
        const longHolder = prisma.$transaction(
          async (tx) => {
            await lockAutomationRegistryShared(tx, pubA);
            holdAcquired.resolve();
            await releaseHold.promise;
          },
          { timeout: 15_000 },
        );
        await holdAcquired.promise;

        // Welcome save requests exclusive lock while shared lock is held; Stripe sync queues behind it.
        const welcomePromise = pubs.saveWelcomeEmail(pubA, {
          enabled: false,
          subject: 'Hello',
          body: 'Welcome',
        });
        await sleep(50);
        const stripeSyncPromise = readerSubs.sync(stripeAccountId, subId);

        // Welcome save must bound its wait (~3.5s) and fail with 409 busy instead of blocking Stripe indefinitely.
        await expect(welcomePromise).rejects.toMatchObject({
          status: 409,
          response: { code: 'busy' },
        });

        // Hold past Prisma's 5s default tx timeout, then release: Stripe sync still completes cleanly!
        await sleep(2_000);
        releaseHold.resolve();
        await longHolder;
        await stripeSyncPromise;

        expect(
          await prisma.automationSignal.count({
            where: { automationId: starts.automationId, subscriberId: r.id },
          }),
        ).toBe(1);
      },
      20_000,
    );

    it('handles overlapping Stripe subscription, invoice, activation, admission and bulk actions with zero deadlocks', async () => {
      const plan = await mkPlan(pubA, `Race Plan ${++seq}`);
      const seg = await segments.create(actorFor(pubA), { name: `Race Bulk ${++seq}`, description: '', type: 'MANUAL' });
      const ppFlow = await activateDirect(pubA, { type: 'PAYMENT_PROBLEM' });
      const startDraft = await createReadyDraft(pubA, { type: 'STARTS_PAYING', planId: plan.id });

      const r = await mkSubscriber(pubA);
      await prisma.segmentMember.create({ data: { publicationId: pubA, segmentId: seg.id, subscriberId: r.id } });
      const checkout = await prisma.readerCheckout.create({
        data: {
          publicationId: pubA,
          subscriberId: r.id,
          planId: plan.id,
          planName: plan.name,
          billingPeriod: 'MONTHLY',
          priceCents: 1500,
          currency: 'USD',
          trialDays: 0,
          stripeAccountId,
        },
      });
      const subId = `sub_${runId}_race_${++seq}`;
      const st = subState({ status: 'ACTIVE' });
      stripe.subscriptions.set(subId, { account: stripeAccountId, checkoutId: checkout.id, state: st });
      await readerSubs.sync(stripeAccountId, subId);

      // Prepare both PAST_DUE and OPEN attemptCount=1, then fire all five paths concurrently!
      st.status = 'PAST_DUE';
      stripe.setInvoice(subId, { id: `in_${runId}_race_${++seq}`, status: 'open', attempt_count: 1 });

      const results = await Promise.allSettled([
        readerSubs.sync(stripeAccountId, subId),
        readerPayments.sync(stripeAccountId, subId),
        activation.activate(actorFor(pubA), startDraft.automationId, randomUUID(), {
          expectedRevision: startDraft.revision,
          confirmationId: startDraft.confirmationId,
          audience: 'FUTURE',
        }),
        admissionWorker().runPass(),
        segments.bulkAction(actorFor(pubA), seg.id, { action: 'tag', tag: `race-tag-${seq}` }),
      ]);

      for (const res of results) {
        expect(res.status).toBe('fulfilled');
      }

      // Regardless of arrival/commit order, PAYMENT_PROBLEM produced exactly 1 signal!
      const ppSignals = await prisma.automationSignal.findMany({
        where: { automationId: ppFlow.automationId, subscriberId: r.id },
      });
      expect(ppSignals).toHaveLength(1);
    });
  });

  describe('50,000-reader bulk segment action & signal scale', () => {
    it(
      'bulk tags 50,000 readers, refreshes a dynamic segment set-wise with 50,000 SEGMENT_JOINED signals, and cleans up cleanly',
      async () => {
        const COUNT = 50_000;
        const tagName = `vip50k-${++seq}`;
        await prisma.tag.create({ data: { publicationId: pubA, name: tagName } });
        const sourceSeg = await segments.create(actorFor(pubA), { name: `Bulk 50k Source ${++seq}`, description: '', type: 'MANUAL' });
        const targetRule = allRules({ field: 'tag', operator: 'has', value: tagName });
        const targetSeg = await segments.create(actorFor(pubA), {
          name: `Bulk 50k Target ${++seq}`,
          description: '',
          type: 'DYNAMIC',
          rules: targetRule as never,
        });
        const flow = await activateDirect(pubA, { type: 'SEGMENT_JOINED', segmentId: targetSeg.id });

        // Seed 50,000 active readers directly into pubA and sourceSeg in SQL.
        await prisma.$executeRaw`
          WITH inserted AS (
            INSERT INTO subscribers (id, publication_id, email, status, tier, source, updated_at)
            SELECT
              gen_random_uuid(),
              ${pubA}::uuid,
              'bulk50k-' || ${seq}::text || '-' || g::text || '@' || ${runId} || '.test',
              'ACTIVE'::"SubscriberStatus",
              'FREE'::"SubscriberTier",
              'IMPORT'::"SubscriberSource",
              now()
            FROM generate_series(1, ${COUNT}) g
            RETURNING id
          )
          INSERT INTO segment_members (publication_id, segment_id, subscriber_id)
          SELECT ${pubA}::uuid, ${sourceSeg.id}::uuid, id FROM inserted
        `;
        // Reflect realistic table statistics (normally kept fresh by autovacuum).
        await prisma.$executeRawUnsafe('ANALYZE subscribers, segment_members');

        const tagged = await segments.bulkAction(actorFor(pubA), sourceSeg.id, {
          action: 'tag',
          tag: tagName,
        });
        await prisma.$executeRawUnsafe('ANALYZE subscriber_tags');
        expect(tagged.count).toBe(COUNT);

        const refreshed = await segments.recalculate(actorFor(pubA), targetSeg.id);
        expect(refreshed._count.members).toBe(COUNT);

        const signalCount = await prisma.automationSignal.count({
          where: { automationId: flow.automationId, sourceKind: 'SEGMENT_JOINED' },
        });
        expect(signalCount).toBe(COUNT);

        // Unchanged refresh must insert 0 additional signals.
        await segments.recalculate(actorFor(pubA), targetSeg.id);
        expect(
          await prisma.automationSignal.count({
            where: { automationId: flow.automationId },
          }),
        ).toBe(COUNT);

        // Bulk unsubscribe on 50,000 readers bumps consent epochs cleanly without deadlocks.
        const unsub = await segments.bulkAction(actorFor(pubA), targetSeg.id, {
          action: 'unsubscribe',
          confirmed: true,
        });
        expect(unsub.count).toBe(COUNT);

        // Clean up the 50,000 seeded rows cleanly so afterAll stays fast.
        await prisma.$executeRawUnsafe(
          'ANALYZE automation_signals, segment_membership_changes, segment_members, subscriber_tags',
        );
        await prisma.$executeRaw`DELETE FROM automation_signals WHERE publication_id = ${pubA}::uuid AND automation_id = ${flow.automationId}::uuid`;
        await prisma.$executeRaw`DELETE FROM segment_membership_changes WHERE publication_id = ${pubA}::uuid AND segment_id IN (${sourceSeg.id}::uuid, ${targetSeg.id}::uuid)`;
        await prisma.$executeRaw`DELETE FROM segment_members WHERE publication_id = ${pubA}::uuid AND segment_id IN (${sourceSeg.id}::uuid, ${targetSeg.id}::uuid)`;
        await prisma.$executeRaw`DELETE FROM subscriber_tags WHERE publication_id = ${pubA}::uuid AND subscriber_id IN (SELECT id FROM subscribers WHERE publication_id = ${pubA}::uuid AND email LIKE ${`bulk50k-${seq}-%`})`;
        await prisma.$executeRaw`DELETE FROM subscribers WHERE publication_id = ${pubA}::uuid AND email LIKE ${`bulk50k-${seq}-%`}`;
      },
      120_000,
    );
  });
});
