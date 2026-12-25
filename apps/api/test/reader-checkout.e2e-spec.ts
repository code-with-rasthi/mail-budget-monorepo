import { INestApplication } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import Stripe from 'stripe';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { apiError } from '../src/common/errors.js';
import type { Env } from '../src/config/env.js';
import { CheckoutTokens } from '../src/payments/checkout-tokens.js';
import type { SubscriptionState } from '../src/payments/reader-subscription-state.js';
import { StripeGateway, type CheckoutPage } from '../src/payments/stripe-gateway.js';
import type { StripeState } from '../src/payments/stripe-state.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';

const runId = `chk${Date.now().toString(36)}`;
const WEBHOOK_SECRET = 'whsec_only_for_tests';
const signer = new Stripe('sk_test_only_for_tests').webhooks;
const TOKEN = 'x-subscriber-checkout-token';
const READY: StripeState = { status: 'READY', informationDue: false };

type Page = CheckoutPage & {
  account: string; status: 'open' | 'complete' | 'expired'; subscriptionId: string | null;
};

/** Stripe's side, in memory. Signatures are checked by the real code. */
class FakeStripe extends StripeGateway {
  state: StripeState = READY;
  pages = new Map<string, Page>();
  subscriptions = new Map<string, { account: string; checkoutId?: string; state: SubscriptionState }>();
  down = false;
  /** Runs while Stripe is "answering", to test answers that arrive late. */
  whileReading: (() => Promise<void>) | null = null;

  constructor() {
    super({
      get: (name: string) =>
        name === 'STRIPE_SECRET_KEY' ? 'sk_test_only_for_tests' : WEBHOOK_SECRET,
    } as unknown as ConfigService<Env, true>);
  }
  private check() {
    if (this.down) throw apiError(502, 'stripe_unavailable', 'Down');
  }
  override async readState() {
    this.check();
    return this.state;
  }
  override async createCheckout(account: string, page: CheckoutPage) {
    const id = `cs_${page.checkoutId}`;
    await new Promise((resolve) => setTimeout(resolve, 30));
    this.check();
    if (!this.pages.has(id))
      this.pages.set(id, { ...page, account, status: 'open', subscriptionId: null });
    return { id, url: `https://checkout.stripe.test/${id}` };
  }
  override async readCheckout(_account: string, id: string) {
    this.check();
    const { status, subscriptionId } = this.pages.get(id)!;
    return { status, subscriptionId, url: `https://checkout.stripe.test/${id}` };
  }
  override async expireCheckout(_account: string, id: string) {
    const page = this.pages.get(id)!;
    if (page.status === 'open') page.status = 'expired';
  }
  override async readSubscription(account: string, id: string) {
    this.check();
    const found = this.subscriptions.get(id);
    const answer = found?.account === account ? { ...found, state: { ...found.state } } : null;
    const during = this.whileReading;
    this.whileReading = null;
    await during?.();
    return answer;
  }

  /** The reader pays on this page. Stripe has not told us yet. */
  pay(url: string) {
    const page = this.pages.get(url.split('/').at(-1)!)!;
    if (page.status !== 'open') throw new Error('This page is closed');
    page.status = 'complete';
    page.subscriptionId = `sub_${page.checkoutId}`;
    const ends = new Date(Date.now() + 30 * 86_400_000);
    this.subscriptions.set(page.subscriptionId, {
      account: page.account,
      checkoutId: page.checkoutId,
      state: {
        stripeCustomerId: `cus_${page.checkoutId}`, billingPeriod: page.billingPeriod,
        priceCents: page.priceCents, currency: page.currency,
        status: page.trialDays ? 'TRIALING' : 'ACTIVE', trialEndsAt: page.trialDays ? ends : null,
        currentPeriodEnd: ends, cancelAtPeriodEnd: false, cancelsAt: null, endedAt: null,
      },
    });
    return { id: page.subscriptionId, account: page.account, checkoutId: page.checkoutId };
  }
}
type Paid = ReturnType<FakeStripe['pay']>;

describe('Reader checkout (e2e)', () => {
  const stripe = new FakeStripe();
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let count = 0;

  const http = () => request(app.getHttpServer());

  /** A published website whose owner sells one live plan. */
  async function site(plan: { trialDays?: number; status?: 'LIVE' | 'DRAFT' } | null = {}) {
    const slug = `${runId}-${count++}`;
    const stripeAccountId = `acct_${slug}`;
    const owner = await prisma.user.create({
      data: { email: `${slug}@${runId}.test`, name: 'Owner' },
    });
    await prisma.stripeAccount.create({
      data: { userId: owner.id, stripeAccountId, country: 'US', checkedAt: new Date(0), ...READY },
    });
    const { id } = await prisma.publication.create({
      data: { name: slug, slug, members: { create: { userId: owner.id, role: 'OWNER' } } },
    });
    const website = await prisma.website.create({ data: { publicationId: id } });
    const version = await prisma.websiteVersion.create({
      data: { websiteId: website.id, number: 1, sourceRevision: 1, snapshot: { pages: [], parts: {} } },
    });
    await prisma.website.update({
      where: { id: website.id },
      data: { publishedVersionId: version.id },
    });
    const planId = plan
      ? (
          await prisma.paidPlan.create({
            data: {
              publicationId: id, name: 'Plus', monthlyCents: 800, yearlyCents: 8000,
              benefits: ['No ads'], status: 'LIVE', ...plan,
            },
          })
        ).id
      : '';
    return { id, slug, planId, stripeAccountId };
  }
  type Site = Awaited<ReturnType<typeof site>>;

  const signUp = async ({ slug }: Site, email = `r${count++}@${runId}.test`) => {
    const res = await http().post(`/v1/public/sites/${slug}/subscribe`).send({ email }).expect(204);
    return { email, token: res.headers[TOKEN] as string };
  };
  const start = (at: Site, token: string, body: object = {}) =>
    http()
      .post(`/v1/public/sites/${at.slug}/checkout`)
      .send({ token, planId: at.planId, period: 'MONTHLY', ...body });
  const reader = (at: Site, email: string) =>
    prisma.subscriber.findUniqueOrThrow({
      where: { publicationId_email: { publicationId: at.id, email } },
      include: { subscriptions: true, checkouts: true },
    });
  const paidPage = async (at: Site, body: object = {}) => {
    const { email, token } = await signUp(at);
    const { url } = (await start(at, token, body).expect(200)).body;
    return { email, token, paid: stripe.pay(url) };
  };

  function deliver(paid: Paid, type = 'customer.subscription.updated', account = paid.account) {
    const metadata = { publinn_checkout_id: paid.checkoutId };
    const object =
      type === 'checkout.session.completed'
        ? { id: `cs_${paid.checkoutId}`, subscription: paid.id, metadata }
        : { id: paid.id, metadata };
    const payload = JSON.stringify({
      id: 'evt_1', object: 'event', livemode: false, type, account, data: { object },
    });
    return http()
      .post('/v1/stripe/webhook')
      .set('Content-Type', 'application/json')
      .set('Stripe-Signature', signer.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET }))
      .send(payload);
  }
  const change = (paid: Paid, state: Partial<SubscriptionState>) =>
    Object.assign(stripe.subscriptions.get(paid.id)!.state, state);

  async function launch(gateway?: StripeGateway) {
    let builder = Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true });
    if (gateway) builder = builder.overrideProvider(StripeGateway).useValue(gateway);
    const started = setupApp((await builder.compile()).createNestApplication());
    await started.init();
    return started as INestApplication<App>;
  }

  beforeAll(async () => {
    app = await launch(stripe);
    prisma = app.get(PrismaService);
  });
  afterEach(() => {
    stripe.state = READY;
    stripe.down = false;
    stripe.whileReading = null;
  });
  afterAll(async () => {
    if (!app) return;
    const mine = { email: { endsWith: `@${runId}.test` } };
    await prisma.publication.deleteMany({ where: { slug: { startsWith: runId } } });
    await prisma.stripeAccount.deleteMany({ where: { user: mine } });
    await prisma.user.deleteMany({ where: mine });
    await app.close();
  });

  describe('after a sign-up', () => {
    it.each([
      ['there is no plan', null, READY],
      ['the plan is a draft', { status: 'DRAFT' as const }, READY],
      ['Stripe is not ready', {}, { status: 'IN_REVIEW' as const, informationDue: false }],
    ])('changes nothing when %s', async (_name, plan, state) => {
      const at = await site(plan);
      await prisma.stripeAccount.updateMany({
        where: { stripeAccountId: at.stripeAccountId },
        data: state,
      });
      const { email, token } = await signUp(at);
      expect(token).toBeUndefined();
      expect((await reader(at, email)).tier).toBe('FREE');
      const plans = await http().get(`/v1/public/sites/${at.slug}/plans`).expect(200);
      expect(plans.body).toEqual({ items: [] });
    });

    it('changes nothing while payments are not set up on the server', async () => {
      const at = await site();
      const plain = await launch();
      try {
        const res = await request(plain.getHttpServer())
          .post(`/v1/public/sites/${at.slug}/subscribe`)
          .send({ email: `plain@${runId}.test` })
          .expect(204);
        expect(res.headers[TOKEN]).toBeUndefined();
      } finally {
        await plain.close();
      }
    });

    it('offers the live plans, with nothing private in them', async () => {
      const at = await site({ trialDays: 7 });
      expect((await signUp(at)).token).toEqual(expect.any(String));
      const { body } = await http().get(`/v1/public/sites/${at.slug}/plans`).expect(200);
      expect(body.items).toEqual([
        {
          id: at.planId, name: 'Plus', monthlyCents: 800, yearlyCents: 8000, currency: 'USD',
          benefits: ['No ads'], trialDays: 7,
        },
      ]);
    });

    it('gives a known address a token that looks the same but opens nothing', async () => {
      const at = await site();
      const first = await signUp(at);
      const again = await signUp(at, first.email);
      expect(again.token).toHaveLength(first.token.length);
      const known = await start(at, again.token).expect(401);
      const forged = await start(at, 'not-a-token').expect(401);
      expect(known.body).toEqual(forged.body);
      const status = await http()
        .post(`/v1/public/sites/${at.slug}/checkout/status`)
        .send({ token: again.token })
        .expect(200);
      expect(status.body).toEqual({ paid: false });
      expect((await reader(at, first.email)).checkouts).toEqual([]);
    });
  });

  describe('opening the payment page', () => {
    it.each([
      ['MONTHLY', 0, 800],
      ['YEARLY', 0, 8000],
      ['MONTHLY', 7, 800],
      ['YEARLY', 14, 8000],
    ] as const)('sells %s with %i free days', async (period, trialDays, priceCents) => {
      const at = await site({ trialDays });
      const { email, token } = await signUp(at);
      const { body } = await start(at, token, { period }).expect(200);
      const page = stripe.pages.get(body.url.split('/').at(-1))!;
      expect(page).toMatchObject({
        account: at.stripeAccountId, planName: 'Plus', billingPeriod: period, priceCents,
        currency: 'USD', trialDays, feePercent: 0, email,
        successUrl: `http://${at.slug}.localhost:3000/subscribe/done`,
        cancelUrl: `http://${at.slug}.localhost:3000/subscribe/plan`,
      });
      expect((await reader(at, email)).tier).toBe('FREE');
    });

    it('comes back to the publication’s own domain once it is verified', async () => {
      const at = await site();
      const hostname = `${at.slug}.example.test`;
      await prisma.domain.create({
        data: { publicationId: at.id, hostname, purpose: 'WEBSITE', status: 'VERIFIED', verifiedAt: new Date() },
      });
      const { token } = await signUp(at);
      const { body } = await start(at, token).set('Origin', 'https://evil.test').expect(200);
      expect(stripe.pages.get(body.url.split('/').at(-1))!.successUrl).toBe(
        `https://${hostname}/subscribe/done`,
      );
    });

    it('takes no price from the browser', async () => {
      const at = await site();
      const { token } = await signUp(at);
      const res = await start(at, token, { priceCents: 1 }).expect(400);
      expect(res.body.code).toBe('validation_failed');
    });

    it('refuses an expired token and one from another publication', async () => {
      const [at, other] = [await site(), await site()];
      const { email, token } = await signUp(at);
      const { id } = await reader(at, email);
      const old = await app.get(CheckoutTokens).issue(at.id, id, new Date(Date.now() - 1000));
      for (const res of [await start(at, old), await start(other, token)]) {
        expect(res.status).toBe(401);
        expect(res.body.code).toBe('invalid_checkout_session');
      }
    });

    it('refuses a plan that went back to draft, or belongs to someone else', async () => {
      const [at, other] = [await site(), await site()];
      const { token } = await signUp(at);
      await start(at, token, { planId: other.planId }).expect(409);
      await prisma.paidPlan.update({ where: { id: at.planId }, data: { status: 'DRAFT' } });
      const res = await start(at, token).expect(409);
      expect(res.body.code).toBe('plan_unavailable');
    });

    it('refuses when Stripe says the account is not ready, and works again after an outage', async () => {
      const at = await site();
      const { email, token } = await signUp(at);
      stripe.down = true;
      await start(at, token).expect(502);
      stripe.down = false;
      await start(at, token).expect(200);
      expect((await reader(at, email)).checkouts.filter((c) => !c.closedAt)).toHaveLength(1);
      stripe.state = { status: 'NEEDS_INFORMATION', informationDue: true };
      expect((await start(at, token).expect(409)).body.code).toBe('plan_unavailable');
    });

    it('opens one page for a double click and for a second try', async () => {
      const at = await site();
      const { email, token } = await signUp(at);
      const clicks = await Promise.all([start(at, token), start(at, token), start(at, token)]);
      const again = await start(at, token);
      expect([...clicks, again].map((r) => r.status)).toEqual([200, 200, 200, 200]);
      expect(new Set([...clicks, again].map((r) => r.body.url)).size).toBe(1);
      expect((await reader(at, email)).checkouts).toHaveLength(1);
    });

    it('closes the first page when the reader changes their mind', async () => {
      const at = await site();
      const { token } = await signUp(at);
      const monthly = (await start(at, token).expect(200)).body.url;
      const yearly = (await start(at, token, { period: 'YEARLY' }).expect(200)).body.url;
      expect(() => stripe.pay(monthly)).toThrow('closed');
      stripe.pay(yearly);
    });

    it('opens a new page after the old one expired', async () => {
      const at = await site();
      const { token } = await signUp(at);
      const old = (await start(at, token).expect(200)).body.url;
      stripe.pages.get(old.split('/').at(-1))!.status = 'expired';
      const next = (await start(at, token).expect(200)).body.url;
      expect(next).not.toBe(old);
    });

    it('never sells twice, even before Stripe’s message arrives', async () => {
      const at = await site();
      const { email, token } = await paidPage(at);
      const [same, other] = [
        await start(at, token), await start(at, token, { period: 'YEARLY' }),
      ];
      expect([same.body.code, other.body.code]).toEqual(['already_subscribed', 'already_subscribed']);
      const { subscriptions, tier } = await reader(at, email);
      expect(subscriptions).toHaveLength(1);
      expect(tier).toBe('PAID');
    });
  });

  describe('Stripe’s messages', () => {
    it.each(['checkout.session.completed', 'customer.subscription.created'])(
      'marks the reader paid on %s, and only then',
      async (type) => {
        const at = await site({ trialDays: 7 });
        const { email, token, paid } = await paidPage(at, { period: 'YEARLY' });
        const status = () =>
          http().post(`/v1/public/sites/${at.slug}/checkout/status`).send({ token }).expect(200);
        // The result page alone changes nothing.
        expect((await status()).body).toEqual({ paid: false });
        expect((await reader(at, email)).tier).toBe('FREE');

        await deliver(paid, type).expect(200);
        expect((await status()).body).toEqual({ paid: true });
        const { tier, subscriptions, checkouts } = await reader(at, email);
        expect(tier).toBe('PAID');
        expect(subscriptions).toEqual([
          expect.objectContaining({
            publicationId: at.id, planId: at.planId, planName: 'Plus',
            stripeAccountId: at.stripeAccountId, stripeSubscriptionId: paid.id,
            stripeCustomerId: `cus_${paid.checkoutId}`, billingPeriod: 'YEARLY', priceCents: 8000,
            currency: 'USD', status: 'TRIALING', trialEndsAt: expect.any(Date),
            currentPeriodEnd: expect.any(Date), cancelAtPeriodEnd: false,
          }),
        ]);
        expect(checkouts[0].closedAt).not.toBeNull();
      },
    );

    it('saves one subscription for messages that repeat or arrive together', async () => {
      const at = await site();
      const { email, paid } = await paidPage(at);
      const answers = await Promise.all([
        deliver(paid, 'checkout.session.completed'),
        deliver(paid, 'customer.subscription.created'),
        deliver(paid, 'customer.subscription.created'),
      ]);
      expect(answers.map((r) => r.status)).toEqual([200, 200, 200]);
      await deliver(paid).expect(200);
      expect((await reader(at, email)).subscriptions).toHaveLength(1);
    });

    it('stays paid while a payment is retried, and is free once it ends', async () => {
      const at = await site();
      const { email, paid } = await paidPage(at);
      const tierAfter = async (state: Partial<SubscriptionState>, type?: string) => {
        change(paid, state);
        await deliver(paid, type).expect(200);
        return (await reader(at, email)).tier;
      };
      expect(await tierAfter({})).toBe('PAID');
      expect(await tierAfter({ status: 'PAST_DUE' })).toBe('PAID');
      expect(await tierAfter({ status: 'ACTIVE', cancelAtPeriodEnd: true })).toBe('PAID');
      expect(
        await tierAfter({ status: 'CANCELED', endedAt: new Date() }, 'customer.subscription.deleted'),
      ).toBe('FREE');
      // An old message, delivered late, still reads what is true now.
      await deliver(paid, 'customer.subscription.created').expect(200);
      expect((await reader(at, email)).tier).toBe('FREE');
    });

    it('ignores a late answer when a newer one is already saved', async () => {
      const at = await site();
      const { email, paid } = await paidPage(at);
      await deliver(paid).expect(200);
      stripe.whileReading = async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        change(paid, { status: 'CANCELED' });
        await deliver(paid, 'customer.subscription.deleted').expect(200);
      };
      await deliver(paid).expect(200);
      expect((await reader(at, email)).tier).toBe('FREE');
    });

    it('ignores another Stripe account, even one that copies our ids', async () => {
      const [at, other] = [await site(), await site()];
      const { email, paid } = await paidPage(at);
      const copy = { ...paid, id: 'sub_copy', account: other.stripeAccountId };
      stripe.subscriptions.set('sub_copy', {
        ...stripe.subscriptions.get(paid.id)!, account: other.stripeAccountId,
      });
      await deliver(copy).expect(200);
      expect((await reader(at, email)).tier).toBe('FREE');

      await deliver(paid).expect(200);
      // The same subscription id, claimed by the wrong account.
      stripe.subscriptions.get(paid.id)!.account = other.stripeAccountId;
      change(paid, { status: 'CANCELED' });
      await deliver(paid, undefined, other.stripeAccountId).expect(200);
      const after = await reader(at, email);
      expect([after.tier, after.subscriptions.length]).toEqual(['PAID', 1]);
    });

    it('ignores what the owner sells elsewhere, and asks again after an outage', async () => {
      const at = await site();
      const { email, paid } = await paidPage(at);
      await deliver({ ...paid, id: 'sub_other', checkoutId: undefined as never }).expect(200);
      stripe.down = true;
      await deliver(paid).expect(502);
      stripe.down = false;
      await deliver(paid).expect(200);
      expect((await reader(at, email)).tier).toBe('PAID');
    });

    it('does not sign anyone up for emails again', async () => {
      const at = await site();
      const { email, paid } = await paidPage(at);
      const { id } = await reader(at, email);
      const unsubscribedAt = new Date('2026-01-01T00:00:00Z');
      await prisma.subscriber.update({
        where: { id },
        data: { status: 'UNSUBSCRIBED', unsubscribedAt },
      });
      await deliver(paid).expect(200);
      expect(await reader(at, email)).toMatchObject({
        tier: 'PAID', status: 'UNSUBSCRIBED', unsubscribedAt,
      });
    });

    it('keeps the record when the plan changes, and when plan or reader is deleted', async () => {
      const at = await site();
      const { email, paid } = await paidPage(at);
      await deliver(paid).expect(200);
      await prisma.paidPlan.update({
        where: { id: at.planId },
        data: { monthlyCents: 9900, name: 'New', status: 'DRAFT' },
      });
      await deliver(paid).expect(200);
      expect((await reader(at, email)).subscriptions[0]).toMatchObject({
        priceCents: 800, planName: 'Plus',
      });
      await prisma.paidPlan.delete({ where: { id: at.planId } });
      const { id, tier, subscriptions } = await reader(at, email);
      expect([tier, subscriptions[0].planId]).toEqual(['PAID', null]);

      await prisma.subscriber.delete({ where: { id } });
      change(paid, { status: 'PAST_DUE' });
      await deliver(paid).expect(200);
      const left = await prisma.readerSubscription.findUniqueOrThrow({
        where: { stripeSubscriptionId: paid.id },
      });
      expect([left.subscriberId, left.status]).toEqual([null, 'PAST_DUE']);
    });
  });
});
