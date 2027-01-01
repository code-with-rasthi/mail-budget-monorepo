import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import Stripe from 'stripe';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { TokenService } from '../src/auth/token.service.js';
import { apiError } from '../src/common/errors.js';
import type { Env } from '../src/config/env.js';
import type { SubscriptionState } from '../src/payments/reader-subscription-state.js';
import { tierFor } from '../src/payments/reader-subscription-state.js';
import { StripeGateway, type CardPage } from '../src/payments/stripe-gateway.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';

const runId = `rpl${Date.now().toString(36)}`;
const WEBHOOK_SECRET = 'whsec_only_for_tests';
const signer = new Stripe('sk_test_only_for_tests').webhooks;
const ENDS = new Date(Date.now() + 20 * 86_400_000);

/** Stripe's side, in memory. What each call does at Stripe is in stripe-gateway.spec.ts. */
class FakeStripe extends StripeGateway {
  subscriptions = new Map<string, { account: string; state: SubscriptionState }>();
  pages: (CardPage & { account: string })[] = [];
  cancelCalls = 0;
  cardCalls = 0;
  down = false;

  constructor() {
    super({
      get: (name: string) => (name === 'STRIPE_SECRET_KEY' ? 'sk_test_only_for_tests' : WEBHOOK_SECRET),
    } as unknown as ConfigService<Env, true>);
  }
  private on(account: string, id: string) {
    if (this.down) throw apiError(502, 'stripe_unavailable', 'Down');
    const found = this.subscriptions.get(id);
    if (found?.account !== account) throw new Error('Asked the wrong Stripe account');
    return found.state;
  }
  override async readSubscription(account: string, id: string) {
    if (this.subscriptions.get(id)?.account !== account) return null;
    return { state: { ...this.on(account, id) } };
  }
  override async readPayments(account: string, id: string) {
    this.on(account, id);
    return [];
  }
  override async cancelAtPeriodEnd(account: string, id: string) {
    const state = this.on(account, id);
    this.cancelCalls++;
    Object.assign(state, { cancelAtPeriodEnd: true, cancelsAt: state.currentPeriodEnd });
  }
  override async openCardPage(account: string, page: CardPage) {
    this.on(account, page.subscriptionId);
    this.pages.push({ ...page, account });
    return `https://checkout.stripe.test/${this.pages.length}`;
  }
  override async useNewCard(account: string, id: string) {
    const state = this.on(account, id);
    this.cardCalls++;
    if (state.status === 'PAST_DUE' || state.status === 'UNPAID') state.status = 'ACTIVE';
  }
}

describe('Reader’s own plan (e2e)', () => {
  const stripe = new FakeStripe();
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let count = 0;

  const http = () => request(app.getHttpServer());

  async function site() {
    const slug = `${runId}-${count++}`;
    const stripeAccountId = `acct_${slug}`;
    const owner = await prisma.user.create({ data: { email: `${slug}@${runId}.test`, name: 'Owner' } });
    await prisma.stripeAccount.create({
      data: { userId: owner.id, stripeAccountId, country: 'US', checkedAt: new Date(), status: 'READY' },
    });
    const { id } = await prisma.publication.create({
      data: { name: `Site ${slug}`, slug, members: { create: { userId: owner.id, role: 'OWNER' } } },
    });
    return { id, slug, stripeAccountId };
  }
  type Site = Awaited<ReturnType<typeof site>>;

  /** A signed-in reader, with a subscription in the given state or none. */
  async function reader(at: Site, state: Partial<SubscriptionState> | null = {}, tier?: 'PAID') {
    const { id } = await prisma.subscriber.create({
      data: {
        publicationId: at.id, email: `r${count++}@${runId}.test`,
        tier: tier ?? (state ? tierFor([state.status ?? 'ACTIVE']) : 'FREE'),
      },
    });
    const session = `session-${randomUUID()}`;
    await prisma.readerSession.create({
      data: { subscriberId: id, tokenHash: app.get(TokenService).hash(session), expiresAt: ENDS },
    });
    let planId = randomUUID() as string;
    const stripeId = `sub_${id}`;
    if (state) {
      const saved: SubscriptionState = {
        stripeCustomerId: `cus_${id}`, billingPeriod: 'MONTHLY', priceCents: 2000, currency: 'USD', status: 'ACTIVE',
        trialEndsAt: null, currentPeriodEnd: ENDS, cancelAtPeriodEnd: false, cancelsAt: null, endedAt: null, ...state,
      };
      stripe.subscriptions.set(stripeId, { account: at.stripeAccountId, state: { ...saved } });
      ({ id: planId } = await prisma.readerSubscription.create({
        data: {
          ...saved, publicationId: at.id, subscriberId: id, planName: 'Gold',
          stripeAccountId: at.stripeAccountId, stripeSubscriptionId: stripeId, checkedAt: new Date(0),
        },
      }));
    }
    const post = (action: string, body: object = { planId }, where = at) =>
      http().post(`/v1/public/sites/${where.slug}/session/plan/${action}`).set('X-Reader-Session', session).send(body);
    const account = async () =>
      (await http().get(`/v1/public/sites/${at.slug}/session`).set('X-Reader-Session', session).expect(200)).body;
    return { id, planId, stripeId, post, account, atStripe: () => stripe.subscriptions.get(stripeId)!.state };
  }

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard).useValue({ canActivate: () => true })
      .overrideProvider(StripeGateway).useValue(stripe)
      .compile();
    app = setupApp(module.createNestApplication({ bodyParser: false })) as INestApplication<App>;
    await app.init();
    prisma = app.get(PrismaService);
  });
  beforeEach(() => {
    Object.assign(stripe, { pages: [], cancelCalls: 0, cardCalls: 0, down: false });
  });
  afterAll(async () => {
    const mine = { email: { endsWith: `@${runId}.test` } };
    await prisma.publication.deleteMany({ where: { slug: { startsWith: runId } } });
    await prisma.stripeAccount.deleteMany({ where: { user: mine } });
    await prisma.user.deleteMany({ where: mine });
    await app.close();
  });

  describe('what My account shows', () => {
    it.each([
      ['monthly', {}, { status: 'ACTIVE', priceCents: 2000, billingPeriod: 'MONTHLY', renewsAt: ENDS.toISOString() }],
      ['yearly', { billingPeriod: 'YEARLY', priceCents: 9900 }, { billingPeriod: 'YEARLY', priceCents: 9900 }],
      ['in the free days', { status: 'TRIALING', trialEndsAt: ENDS }, { status: 'TRIALING', renewsAt: ENDS.toISOString() }],
      ['already cancelled', { cancelAtPeriodEnd: true, cancelsAt: ENDS }, { cancelsAt: ENDS.toISOString(), renewsAt: null }],
      ['after a failed payment', { status: 'PAST_DUE' }, { paymentFailed: true }],
      ['after Stripe gave up', { status: 'UNPAID' }, { paymentFailed: true }],
      ['with a date that has passed', { currentPeriodEnd: new Date(0) }, { renewsAt: null }],
    ] as [string, Partial<SubscriptionState>, object][])('a plan %s', async (_name, state, expected) => {
      const { account, planId } = await reader(await site(), state);
      expect((await account()).plan).toMatchObject({ id: planId, name: 'Gold', currency: 'USD', canManage: true, ...expected });
    });

    it('no plan for a free reader, one given access by the owner, and one whose plan ended', async () => {
      const at = await site();
      expect(await (await reader(at, null)).account()).toMatchObject({ tier: 'FREE', plan: null });
      expect(await (await reader(at, null, 'PAID')).account()).toMatchObject({ tier: 'PAID', plan: null });
      expect(await (await reader(at, { status: 'CANCELED' })).account()).toMatchObject({ tier: 'FREE', plan: null });
    });

    it('nothing about the owner’s Stripe account', async () => {
      const { account } = await reader(await site());
      expect(JSON.stringify(await account())).not.toMatch(/acct_|cus_|sub_/);
    });
  });

  describe('cancelling', () => {
    it('keeps the reader Paid until the period ends, without waiting for Stripe’s message', async () => {
      const { post, account } = await reader(await site());
      await post('cancel').expect(204);
      expect(await account()).toMatchObject({ tier: 'PAID', plan: { status: 'ACTIVE', cancelsAt: ENDS.toISOString() } });
    });

    it('is fine with a double click and with asking again', async () => {
      const { post, account } = await reader(await site());
      await Promise.all([post('cancel').expect(204), post('cancel').expect(204)]);
      const calls = stripe.cancelCalls;
      await post('cancel').expect(204);
      expect(stripe.cancelCalls).toBe(calls);
      expect((await account()).plan.cancelsAt).toBe(ENDS.toISOString());
    });

    it('keeps an earlier end date that the owner set at Stripe', async () => {
      const { post, account, atStripe } = await reader(await site());
      const sooner = new Date(Date.now() + 86_400_000);
      Object.assign(atStripe(), { cancelAtPeriodEnd: true, cancelsAt: sooner });
      await post('cancel').expect(204);
      expect(stripe.cancelCalls).toBe(0);
      expect((await account()).plan.cancelsAt).toBe(sooner.toISOString());
    });

    it('shows the truth when the plan had already ended at Stripe', async () => {
      const { post, account, atStripe } = await reader(await site());
      Object.assign(atStripe(), { status: 'CANCELED', endedAt: new Date() });
      await post('cancel').expect(204);
      expect(stripe.cancelCalls).toBe(0);
      expect(await account()).toMatchObject({ tier: 'FREE', plan: null });
    });

    it('changes nothing while Stripe is down', async () => {
      const { post, account } = await reader(await site());
      stripe.down = true;
      await post('cancel').expect(502);
      expect((await account()).plan.cancelsAt).toBeNull();
    });
  });

  describe('changing the card', () => {
    it('opens Stripe’s page on the owner’s account, and comes back to the website', async () => {
      const at = await site();
      const { post, id, stripeId } = await reader(at);
      expect((await post('card').expect(200)).body.url).toMatch(/^https:\/\/checkout\.stripe\.test/);
      const origin = `http://${at.slug}.localhost:3000`;
      expect(stripe.pages).toEqual([{
        account: at.stripeAccountId, subscriptionId: stripeId, customerId: `cus_${id}`, publicationName: `Site ${at.slug}`,
        successUrl: `${origin}/my-account?card=updated`, cancelUrl: `${origin}/my-account`,
      }]);
    });

    it('comes back to the website’s own domain', async () => {
      const at = await site();
      const hostname = `news.${at.slug}.example`;
      await prisma.domain.create({
        data: { publicationId: at.id, hostname, purpose: 'WEBSITE', status: 'VERIFIED', verifiedAt: new Date() },
      });
      await (await reader(at)).post('card').expect(200);
      expect(stripe.pages[0].successUrl).toBe(`https://${hostname}/my-account?card=updated`);
    });

    it.each(['PAST_DUE', 'UNPAID'] as const)('gives access back after a %s payment goes through', async (status) => {
      const { post, account } = await reader(await site(), { status });
      await post('card/saved').expect(204);
      expect(await account()).toMatchObject({ tier: 'PAID', plan: { status: 'ACTIVE', paymentFailed: false } });
    });

    it('works from Stripe’s message alone, only on the right account', async () => {
      const at = await site();
      const { account, stripeId } = await reader(at, { status: 'PAST_DUE' });
      const deliver = (from: string) => {
        const payload = JSON.stringify({
          id: 'evt_1', object: 'event', livemode: false, type: 'checkout.session.completed', account: from,
          data: { object: { id: 'cs_1', mode: 'setup', subscription: null, metadata: { publinn_subscription_id: stripeId } } },
        });
        return http().post('/v1/stripe/webhook').set('Content-Type', 'application/json')
          .set('Stripe-Signature', signer.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET })).send(payload);
      };
      await deliver('acct_other').expect(200);
      expect(stripe.cardCalls).toBe(0);
      await deliver(at.stripeAccountId).expect(200);
      expect((await account()).plan.status).toBe('ACTIVE');
    });

    it('is refused for a plan that has ended', async () => {
      const { post } = await reader(await site(), { status: 'CANCELED' });
      expect((await post('card').expect(404)).body.code).toBe('plan_not_found');
    });
  });

  it.each(['cancel', 'card', 'card/saved'])('%s works only for the signed-in reader’s own plan', async (action) => {
    const at = await site();
    const [mine, other] = [await reader(at), await reader(at)];
    await mine.post(action, { planId: other.planId }).expect(404);
    await mine.post(action, { planId: 'made-up' }).expect(400);
    await mine.post(action, undefined, await site()).expect(401);
    await http().post(`/v1/public/sites/${at.slug}/session/plan/${action}`).send({ planId: mine.planId }).expect(401);
    expect([stripe.cancelCalls, stripe.cardCalls, stripe.pages.length]).toEqual([0, 0, 0]);
  });

  it('shows the plan but changes nothing once the owner has disconnected Stripe', async () => {
    const at = await site();
    const { post, account } = await reader(at);
    await prisma.stripeAccount.update({ where: { stripeAccountId: at.stripeAccountId }, data: { status: 'CLOSED' } });
    expect((await account()).plan).toMatchObject({ name: 'Gold', priceCents: 2000, canManage: false });
    for (const action of ['cancel', 'card', 'card/saved'])
      expect((await post(action).expect(409)).body.code).toBe('plan_not_manageable');
  });
});
