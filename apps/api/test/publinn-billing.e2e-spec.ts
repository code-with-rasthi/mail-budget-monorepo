import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { PublinnStripe } from '../src/publinn-billing/publinn-stripe.js';
import { PublinnSubscriptionsService } from '../src/publinn-billing/publinn-subscriptions.service.js';
import { PlanCatalog } from '../src/publinn-plans/plan-catalog.js';
import { PUBLINN_PLANS, type PublinnPlansSettings } from '../src/publinn-plans/publinn-plans.service.js';
import { setupApp } from '../src/setup.js';
import { PUBLINN_SECRET, PublinnStripeStandIn, sign } from './publinn-stripe-stand-in.js';
import { testPlans } from './publinn-test-plans.js';

// Seed: free, 4 subscribers. Tree: 7.50, 6 subscribers. Grove: 20, 9 subscribers. Forest: on request.
const runId = `bil${Date.now().toString(36)}`;
const DAY = 86_400_000;

function plansFile(treePrice = 7.5) {
  const file = testPlans();
  const [seed, tree, forest] = file.plans;
  tree.monthlyPrice = treePrice;
  const grove = { ...tree, id: 'grove', name: 'Grove', monthlyPrice: 20, subscribers: 9 };
  return { ...file, plans: [seed, tree, grove, forest] };
}

describe('Paying for a Publinn plan (e2e)', () => {
  const stripe = new PublinnStripeStandIn();
  const settings: PublinnPlansSettings = {
    enabled: true, paymentsReady: true, contactEmail: null, catalog: new PlanCatalog(plansFile()),
  };
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let subscriptions: PublinnSubscriptionsService;
  let count = 0;

  async function launch(own: PublinnPlansSettings, gateway?: PublinnStripe) {
    let builder = Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard).useValue({ canActivate: () => true })
      .overrideProvider(PUBLINN_PLANS).useValue(own);
    if (gateway) builder = builder.overrideProvider(PublinnStripe).useValue(gateway);
    const started = setupApp((await builder.compile()).createNestApplication());
    await started.init();
    return started as INestApplication<App>;
  }

  beforeAll(async () => {
    app = await launch(settings, stripe);
    prisma = app.get(PrismaService);
    subscriptions = app.get(PublinnSubscriptionsService);
  });
  afterEach(() => {
    Object.assign(settings, { enabled: true, paymentsReady: true });
    stripe.card = 'pays';
    stripe.down = false;
    stripe.whileReading = null;
  });
  afterAll(async () => {
    if (!app) return;
    const mine = { user: { email: { endsWith: `@${runId}.test` } } };
    await prisma.publinnSubscription.deleteMany({ where: mine });
    await prisma.publinnCheckout.deleteMany({ where: mine });
    await prisma.publication.deleteMany({ where: { slug: { startsWith: runId } } });
    await prisma.user.deleteMany({ where: mine.user });
    await app.close();
  });

  async function person() {
    const email = `p${count++}@${runId}.test`;
    const res = await request(app.getHttpServer())
      .post('/v1/auth/signup').send({ email, password: 'a-long-enough-password', name: 'Pat' }).expect(201);
    const cookie = (res.headers['set-cookie'] as unknown as string[])
      .find((c) => c.startsWith('mb_access='))!.split(';')[0];
    const send = (method: 'get' | 'post', path: string, body?: object, to = app) =>
      request(to.getHttpServer())[method](path).set('Cookie', cookie).send(body);
    return {
      id: res.body.id as string, email, send,
    };
  }
  type Person = Awaited<ReturnType<typeof person>>;
  async function site(owner: Person, readers = 0) {
    const slug = `${runId}-${count++}`;
    const { body } = await owner.send('post', '/v1/publications', { name: slug, slug }).expect(201);
    await prisma.subscriber.createMany({
      data: Array.from({ length: readers }, () => ({
        publicationId: body.id, email: `r${count++}@${runId}.test`, status: 'ACTIVE' as const,
      })),
    });
    return body.id as string;
  }
  const view = async (who: Person, id: string) =>
    (await who.send('get', `/v1/publications/${id}/publinn-plan`).expect(200)).body;
  const row = (id: string) =>
    prisma.publinnSubscription.findUniqueOrThrow({ where: { stripeSubscriptionId: id } });

  function deliver(object: object, type = 'customer.subscription.updated', extra: object = {}, secret = PUBLINN_SECRET) {
    const payload = JSON.stringify({
      id: 'evt_1', object: 'event', livemode: false, type, data: { object }, ...extra,
    });
    return request(app.getHttpServer())
      .post('/v1/stripe/publinn-webhook')
      .set('Content-Type', 'application/json')
      .set('Stripe-Signature', sign(payload, secret))
      .send(payload);
  }
  const tell = (id: string) =>
    deliver({ id, metadata: { publinn_plan_checkout_id: stripe.get(id).checkoutId } }).expect(200);

  /** A payment page, saved the way buying does it. */
  async function openPage(owner: Person, planId = 'tree') {
    const plan = settings.catalog.forSale(planId)!;
    const { priceCents, currency } = plan;
    const { id: checkoutId } = await prisma.publinnCheckout.create({
      data: { userId: owner.id, planId, priceCents, currency },
    });
    const page = await stripe.openPage({
      checkoutId, plan, customerId: await stripe.createCustomer(owner.id, owner.email),
      expiresAt: new Date(), successUrl: '', cancelUrl: '',
    });
    await prisma.publinnCheckout.update({ where: { id: checkoutId }, data: { stripeSessionId: page.id } });
    return page.url;
  }
  /** An owner who pays for this plan. */
  async function payer(planId = 'tree', readers = 0) {
    const owner = await person();
    const pub = await site(owner, readers);
    const sub = stripe.pay(await openPage(owner, planId));
    await tell(sub);
    return { owner, pub, sub };
  }

  describe('a failed renewal', () => {
    it.each(['unpaid', 'canceled', 'past_due'] as const)('ends the plan when Stripe gives up and leaves it %s', async (status) => {
      const { owner, pub, sub } = await payer();
      stripe.card = 'declined';
      stripe.nextMonth(sub, { retryInDays: null });
      stripe.get(sub).status = status;
      if (status === 'past_due') {
        // Still inside the time in which Stripe may only be late with its next try.
        await tell(sub);
        expect((await view(owner, pub)).plan.id).toBe('tree');
        stripe.get(sub).invoices.at(-1)!.created -= 15 * 86_400;
      }
      await tell(sub);
      expect((await view(owner, pub))).toMatchObject({ plan: { id: 'seed' }, billing: { subscription: null } });
      expect(stripe.get(sub).status).toBe('canceled');
      expect(stripe.get(sub).invoices.at(-1)!.status).toBe('void');
    });

    it('uses the card chosen in Stripe’s portal for the next payment', async () => {
      const { owner, sub } = await payer();
      stripe.chosenCards.set(`cus_${owner.id}`, 'pm_new');
      await deliver({ id: `cus_${owner.id}` }, 'customer.updated').expect(200);
      expect(stripe.get(sub).card).toBe('pm_new');
    });
  });

  describe('messages', () => {
    it('may repeat, also at the same moment', async () => {
      const owner = await person();
      await site(owner);
      const sub = stripe.pay(await openPage(owner));
      await Promise.all([1, 2, 3].map(() => tell(sub)));
      await tell(sub);
      expect(await prisma.publinnSubscription.count({ where: { userId: owner.id } })).toBe(1);
    });

    it('an older answer never replaces a newer one', async () => {
      const { sub } = await payer();
      stripe.whileReading = async () => {
        stripe.nextMonth(sub);
        stripe.get(sub).cancelAtPeriodEnd = true;
        await subscriptions.sync(sub);
      };
      await tell(sub); // read before the change, saved after it
      expect((await row(sub)).cancelsAt).not.toBeNull();
    });

    it('refuses forged ones, and those signed for the reader payments endpoint', async () => {
      const { sub } = await payer();
      stripe.get(sub).cancelAtPeriodEnd = true;
      await deliver({ id: sub, metadata: {} }, undefined, {}, 'whsec_wrong').expect(400);
      await request(app.getHttpServer()).post('/v1/stripe/publinn-webhook').send({ id: sub }).expect(400);
      expect((await row(sub)).cancelsAt).toBeNull();
    });

    it('ignores connected accounts, live messages and other sales', async () => {
      const { sub } = await payer();
      stripe.get(sub).cancelAtPeriodEnd = true;
      const about = { id: sub, metadata: {} };
      await deliver(about, undefined, { account: 'acct_reader' }).expect(200);
      await deliver(about, undefined, { livemode: true }).expect(200);
      expect((await row(sub)).cancelsAt).toBeNull();
      stripe.subscriptions.set('sub_other', { ...stripe.get(sub), id: 'sub_other', checkoutId: undefined });
      await deliver({ id: 'sub_other', metadata: {} }).expect(200);
      expect(await prisma.publinnSubscription.count({ where: { stripeSubscriptionId: 'sub_other' } })).toBe(0);
    });

    it('never touches reader payments', async () => {
      const before = await prisma.readerSubscription.count();
      const { sub } = await payer();
      await deliver({ id: `cs_${sub}`, subscription: sub, metadata: {} }, 'checkout.session.completed').expect(200);
      expect(await prisma.readerSubscription.count()).toBe(before);
    });
  });

  describe('the daily check', () => {
    it('finds a payment nobody told us about', async () => {
      const owner = await person();
      const pub = await site(owner);
      stripe.pay(await openPage(owner));
      await subscriptions.run({ userId: owner.id });
      expect((await view(owner, pub)).plan.id).toBe('seed');
      await prisma.publinnCheckout.updateMany({
        where: { userId: owner.id }, data: { createdAt: new Date(Date.now() - 2 * 3_600_000) },
      });
      await subscriptions.run({ userId: owner.id });
      expect((await view(owner, pub)).plan.id).toBe('tree');
    });

    it('repairs a missed message, and tries again in an hour when Stripe is down', async () => {
      const { owner, sub } = await payer();
      stripe.get(sub).status = 'canceled';
      stripe.get(sub).endedAt = Math.floor(Date.now() / 1000);
      const due = () => prisma.publinnSubscription.updateMany({ where: { userId: owner.id }, data: { nextCheckAt: new Date(0) } });
      await subscriptions.run({ userId: owner.id });
      expect((await row(sub)).status).toBe('ACTIVE'); // not due yet
      await due();
      stripe.down = true;
      await subscriptions.run({ userId: owner.id });
      const wait = (await row(sub)).nextCheckAt!.getTime() - Date.now();
      expect(wait).toBeGreaterThan(DAY / 26);
      expect(wait).toBeLessThan(DAY / 23);
      stripe.down = false;
      await due();
      await subscriptions.run({ userId: owner.id });
      expect(await row(sub)).toMatchObject({ status: 'CANCELED', nextCheckAt: null });
    });

    it('stops charging an account that was deleted', async () => {
      const { owner, pub, sub } = await payer();
      await prisma.publication.delete({ where: { id: pub } });
      await prisma.user.delete({ where: { id: owner.id } });
      const { id } = await row(sub);
      await tell(sub); // the same sync as the daily check
      expect(stripe.get(sub).status).toBe('canceled');
      expect(await row(sub)).toMatchObject({ userId: null, status: 'CANCELED' });
      await prisma.publinnSubscription.delete({ where: { id } });
      await prisma.publinnCheckout.deleteMany({ where: { id: stripe.get(sub).checkoutId } });
    });
  });

  it('a new price in the file is for new buyers; a payer keeps theirs', async () => {
    const old = await payer();
    const newer = settings.catalog;
    Object.assign(newer, new PlanCatalog(plansFile(9)));
    try {
      const seen = await view(old.owner, old.pub);
      expect(seen.billing.subscription.price).toBe('€7.50');
      expect(seen.plans[1].price).toBe('€9');
      stripe.nextMonth(old.sub);
      await tell(old.sub);
      expect(stripe.paid(old.sub)).toEqual([750, 750]);
      const { sub } = await payer();
      expect((await row(sub)).priceCents).toBe(900);
    } finally {
      Object.assign(newer, new PlanCatalog(plansFile()));
    }
  });

  describe('switched off', () => {
    it('without a Stripe key the webhook refuses everything', async () => {
      const bare = await launch(settings);
      await request(bare.getHttpServer()).post('/v1/stripe/publinn-webhook').send({}).expect(503);
      await bare.close();
    });
  });
});
