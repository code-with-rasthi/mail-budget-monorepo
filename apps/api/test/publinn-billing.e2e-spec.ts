import { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { validateEnv } from '../src/config/env.js';
import type { MemberRole } from '../src/generated/prisma/client.js';
import { PrismaModule } from '../src/prisma/prisma.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { PublinnBillingModule } from '../src/publinn-billing/publinn-billing.module.js';
import { PublinnBillingService } from '../src/publinn-billing/publinn-billing.service.js';
import { PublinnStripe } from '../src/publinn-billing/publinn-stripe.js';
import { PublinnSubscriptionsService } from '../src/publinn-billing/publinn-subscriptions.service.js';
import { PlanCatalog } from '../src/publinn-plans/plan-catalog.js';
import { PUBLINN_PLANS, type PublinnPlansSettings } from '../src/publinn-plans/publinn-plans.service.js';
import { setupApp } from '../src/setup.js';
import { PUBLINN_SECRET, PublinnStripeStandIn, sign } from './publinn-stripe-stand-in.js';
import { testPlans } from './publinn-test-plans.js';

const origin = process.env.WEB_ORIGIN ?? 'http://localhost:3000';
// Seed: free, 4 subscribers. Tree: 7.50, 6 subscribers. Grove: 20, 9 subscribers. Forest: on request.
const runId = `bil${Date.now().toString(36)}`;
const DAY = 86_400_000;
const FAKE_QUOTE = `1800000000.${'a'.repeat(16)}.${'a'.repeat(32)}`;
const BILLING = '/v1/account/publinn-billing';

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
  let billing: PublinnBillingService;
  let count = 0;

  async function launch(own: PublinnPlansSettings, gateway?: PublinnStripe) {
    let builder = Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard).useValue({ canActivate: () => true })
      .overrideProvider(PUBLINN_PLANS).useValue(own);
    if (gateway) builder = builder.overrideProvider(PublinnStripe).useValue(gateway);
    const started = setupApp((await builder.compile()).createNestApplication({ bodyParser: false }));
    await started.init();
    return started as INestApplication<App>;
  }

  beforeAll(async () => {
    app = await launch(settings, stripe);
    prisma = app.get(PrismaService);
    subscriptions = app.get(PublinnSubscriptionsService);
    billing = app.get(PublinnBillingService);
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
      request(to.getHttpServer())[method](path).set('Cookie', cookie).set('Origin', origin).send(body);
    return {
      id: res.body.id as string, email, send,
      post: (path: string, body?: object) => send('post', BILLING + path, body),
      preview: (planId: string) => send('get', `${BILLING}/change?planId=${planId}`),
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
  const actions = async (who: Person, id: string) =>
    Object.fromEntries((await view(who, id)).plans.map((p: { id: string; action: string }) => [p.id, p.action]));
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

  /** An owner who pays for this plan. */
  async function payer(planId = 'tree', readers = 0) {
    const owner = await person();
    const pub = await site(owner, readers);
    const { url } = (await owner.post('/checkout', { planId }).expect(200)).body;
    const sub = stripe.pay(url);
    await tell(sub);
    return { owner, pub, sub };
  }
  async function change(owner: Person, planId: string) {
    const { body } = await owner.preview(planId).expect(200);
    return owner.post('/change', { planId, quote: body.quote });
  }

  describe('buying', () => {
    it('gives the plan only after Stripe confirmed it, to all publications of the owner', async () => {
      const owner = await person();
      const [first, second] = [await site(owner), await site(owner)];
      expect(await actions(owner, first)).toEqual({ seed: null, tree: 'buy', grove: 'buy', forest: null });
      const { url } = (await owner.post('/checkout', { planId: 'tree' }).expect(200)).body;
      const page = stripe.pages.get(url.split('/').at(-1)!)!;
      expect(page.plan).toMatchObject({ priceCents: 750, currency: 'EUR' });
      expect(page.successUrl).toMatch(/\/dashboard\/settings\?tab=billing&paid=1$/);
      expect((await owner.post('/refresh').expect(200)).body).toEqual({ paid: false });

      const sub = stripe.pay(url);
      expect((await view(owner, first)).plan.id).toBe('seed');
      await tell(sub);
      for (const pub of [first, second]) {
        const seen = await view(owner, pub);
        expect(seen.plan).toEqual({ id: 'tree', name: 'Tree' });
        expect(seen.billing.subscription).toMatchObject({ planName: 'Tree', price: '€7.50', paymentFailed: false });
      }
      expect(await actions(owner, first)).toEqual({ seed: 'cancel', tree: null, grove: 'upgrade', forest: null });
    });

    it('asks Stripe itself when the owner is back before the message', async () => {
      const owner = await person();
      const pub = await site(owner);
      const { url } = (await owner.post('/checkout', { planId: 'tree' })).body;
      stripe.pay(url);
      stripe.down = true;
      await owner.post('/refresh').expect(502);
      expect((await view(owner, pub)).plan.id).toBe('seed');
      stripe.down = false;
      expect((await owner.post('/refresh').expect(200)).body).toEqual({ paid: true });
      expect((await view(owner, pub)).plan.id).toBe('tree');
    });

    it('opens one payment page for double clicks, and closes it for another plan', async () => {
      const owner = await person();
      await site(owner);
      const clicks = await Promise.all([1, 2, 3].map(() => owner.post('/checkout', { planId: 'tree' })));
      expect(new Set(clicks.map(({ body }) => body.url)).size).toBe(1);
      const other = (await owner.post('/checkout', { planId: 'grove' }).expect(200)).body.url;
      expect(() => stripe.pay(clicks[0].body.url)).toThrow('closed');
      stripe.pay(other);
      // Another tab, before Stripe's message.
      expect((await owner.post('/checkout', { planId: 'tree' }).expect(409)).body.code).toBe('already_paying');
      expect((await owner.post('/checkout', { planId: 'tree' }).expect(409)).body.code).toBe('already_paying');
      expect(await prisma.publinnSubscription.count({ where: { userId: owner.id } })).toBe(1);
    });

    it.each(['seed', 'forest', 'moss'])('refuses the plan %s, which has no price', async (planId) => {
      const owner = await person();
      await site(owner);
      expect((await owner.post('/checkout', { planId }).expect(409)).body.code).toBe('plan_unavailable');
    });

    it('never takes a price from the browser', async () => {
      const owner = await person();
      await site(owner);
      await owner.post('/checkout', { planId: 'tree', priceCents: 1 }).expect(400);
    });

    it('tries again after Stripe was down', async () => {
      const owner = await person();
      await site(owner);
      stripe.down = true;
      await owner.post('/checkout', { planId: 'tree' }).expect(502);
      stripe.down = false;
      await owner.post('/checkout', { planId: 'tree' }).expect(200);
    });
  });

  describe('who may do what', () => {
    it.each<MemberRole>(['ADMIN', 'EDITOR', 'WRITER'])('%s neither sees nor changes the owner’s billing', async (role) => {
      const { owner, pub, sub } = await payer();
      const member = await person();
      await prisma.publicationMember.create({ data: { publicationId: pub, userId: member.id, role } });
      const seen = await member.send('get', `/v1/publications/${pub}/publinn-plan`);
      if (role === 'WRITER') expect(seen.status).toBe(403);
      else expect(seen.body.plan.id).toBe('tree');
      expect(seen.body.billing).toBeUndefined();
      expect(seen.body.plans).toBeUndefined();

      await member.post('/checkout', { planId: 'tree' }).expect(403);
      await member.preview('seed').expect(409);
      await member.post('/change', { planId: 'seed', quote: FAKE_QUOTE }).expect(409);
      for (const path of ['/keep', '/pay', '/portal']) await member.post(path).expect(409);
      expect((await member.post('/refresh').expect(200)).body).toEqual({ paid: false });
      expect(stripe.get(sub)).toMatchObject({ status: 'active', cancelAtPeriodEnd: false });
      expect((await view(owner, pub)).billing.subscription).toBeTruthy();
    });

    it('needs a signed-in person', async () => {
      const http = request(app.getHttpServer());
      for (const path of ['checkout', 'refresh', 'change', 'keep', 'pay', 'portal'])
        await http.post(`${BILLING}/${path}`).expect(401);
      await http.get(`${BILLING}/change?planId=tree`).expect(401);
    });

    it('a transfer moves neither the plan nor the payment, and the payer can still stop', async () => {
      const { owner, pub, sub } = await payer();
      const next = await person();
      await prisma.publicationMember.create({ data: { publicationId: pub, userId: next.id, role: 'ADMIN' } });
      await owner.send('post', `/v1/publications/${pub}/transfer-ownership`, { userId: next.id }).expect((r) => {
        if (r.status >= 300) throw new Error(JSON.stringify(r.body));
      });
      const forNext = await view(next, pub);
      expect(forNext).toMatchObject({ isOwner: true, plan: { id: 'seed' }, billing: { subscription: null } });
      const forOld = await view(owner, pub);
      expect(forOld).toMatchObject({ isOwner: false, plan: { id: 'seed' }, billing: { subscription: { planName: 'Tree' } } });
      expect((await row(sub)).userId).toBe(owner.id);
      await change(owner, 'seed').then((res) => expect(res.status).toBe(200));
      expect(stripe.get(sub).cancelAtPeriodEnd).toBe(true);
    });
  });

  describe('upgrade', () => {
    it('shows the amount, charges it once and starts at once', async () => {
      const { owner, pub, sub } = await payer();
      const { body } = await owner.preview('grove').expect(200);
      expect(body).toMatchObject({ action: 'upgrade', planName: 'Grove', payNow: '€12.50', price: '€20', startsAt: null });
      const both = await Promise.all([1, 2].map(() => owner.post('/change', { planId: 'grove', quote: body.quote })));
      expect(both.map(({ status }) => status).toSorted((a, b) => a - b)).toEqual([200, 409]);
      expect(stripe.paid(sub)).toEqual([750, 1250]);
      expect((await view(owner, pub)).plan.id).toBe('grove');
    });

    it('keeps the old plan and leaves nothing to pay when the card is declined', async () => {
      const { owner, pub, sub } = await payer();
      stripe.card = 'declined';
      const failed = await change(owner, 'grove');
      expect(failed.status).toBe(402);
      expect(failed.body.code).toBe('payment_failed');
      expect((await view(owner, pub)).plan.id).toBe('tree');
      expect((await row(sub)).pendingPlanId).toBeNull();
      expect(stripe.get(sub).invoices.at(-1)!.status).toBe('void');
      stripe.card = 'pays';
      expect((await change(owner, 'grove')).status).toBe(200);
      expect((await view(owner, pub)).plan.id).toBe('grove');
    });

    it('waits when the bank wants a confirmation', async () => {
      const { owner, pub, sub } = await payer();
      stripe.card = 'asks the bank';
      const { payUrl } = (await change(owner, 'grove')).body;
      expect(payUrl).toMatch(/in_/);
      expect(await view(owner, pub)).toMatchObject({
        plan: { id: 'tree' }, billing: { subscription: { pendingPlanName: 'Grove' } },
      });
      expect((await owner.post('/pay').expect(200)).body.url).toBe(payUrl);
      stripe.finishPayment(sub);
      await deliver({ id: 'in_1', parent: { subscription_details: { subscription: sub } } }, 'invoice.paid').expect(200);
      expect((await view(owner, pub)).plan.id).toBe('grove');
    });

    it('refuses when the price in the file changed since it was shown', async () => {
      const { owner, sub } = await payer();
      const { body } = await owner.preview('grove').expect(200);
      const file = plansFile();
      file.plans[2].monthlyPrice = 30;
      const before = settings.catalog;
      // The services share this object, as after a restart.
      Object.assign(before, new PlanCatalog(file));
      const res = await owner.post('/change', { planId: 'grove', quote: body.quote });
      Object.assign(before, new PlanCatalog(plansFile()));
      expect(res.body.code).toBe('quote_changed');
      expect(stripe.paid(sub)).toEqual([750]);
    });

    it('refuses an old or made-up quote', async () => {
      const { owner } = await payer();
      const now = Math.floor(Date.now() / 1000);
      for (const at of [now, now - 3600, now + 3600]) {
        const res = await owner.post('/change', { planId: 'grove', quote: `${at}.${'0'.repeat(16)}.${'0'.repeat(32)}` });
        expect(res.body.code).toBe('quote_changed');
      }
    });
  });

  describe('downgrade and cancel', () => {
    it('moves to the smaller plan when the month ends', async () => {
      const { owner, pub, sub } = await payer('grove', 7);
      const { body } = await owner.preview('tree').expect(200);
      expect(body).toMatchObject({ action: 'downgrade', payNow: null, price: '€7.50' });
      expect(new Date(body.startsAt).getTime()).toBe(stripe.get(sub).periodEnd * 1000);
      expect(body.notes.join()).toMatch(/You have 7 subscribers, but Tree holds up to 6\. Emails .* pause/);
      await owner.post('/change', { planId: 'tree', quote: body.quote }).expect(200);
      const seen = await view(owner, pub);
      expect(seen.plan.id).toBe('grove');
      expect(seen.billing.subscription.next).toMatchObject({ planName: 'Tree', price: '€7.50' });
      expect(await actions(owner, pub)).toEqual({ seed: 'cancel', tree: null, grove: null, forest: null });
      stripe.nextMonth(sub);
      await tell(sub);
      expect(await view(owner, pub)).toMatchObject({ plan: { id: 'tree' }, subscribers: { state: 'over' } });
      expect(stripe.paid(sub)).toEqual([2000, 750]);
    });

    it('can be undone before that', async () => {
      const { owner, pub, sub } = await payer('grove');
      await change(owner, 'tree');
      await owner.post('/keep').expect(204);
      expect((await view(owner, pub)).billing.subscription.next).toBeNull();
      stripe.nextMonth(sub);
      await tell(sub);
      expect((await view(owner, pub)).plan.id).toBe('grove');
    });

    it('cancels when the month ends, and can be undone', async () => {
      const { owner, pub, sub } = await payer('tree', 5);
      const { body } = await owner.preview('seed').expect(200);
      expect(body).toMatchObject({ action: 'cancel', planName: 'Seed', price: null });
      expect(body.notes).toHaveLength(2);
      await owner.post('/change', { planId: 'seed', quote: body.quote }).expect(200);
      expect((await view(owner, pub)).plan.id).toBe('tree');
      expect((await view(owner, pub)).billing.subscription.cancelsAt).toBeTruthy();
      await owner.post('/keep').expect(204);
      expect((await view(owner, pub)).billing.subscription.cancelsAt).toBeNull();

      await change(owner, 'seed');
      stripe.nextMonth(sub);
      await deliver({ id: sub, metadata: {} }, 'customer.subscription.deleted').expect(200);
      const after = await view(owner, pub);
      expect(after).toMatchObject({ plan: { id: 'seed' }, billing: { subscription: null }, subscribers: { state: 'over' } });
      expect(stripe.paid(sub)).toEqual([750]);
      // Invoices stay reachable, and they can come back.
      await owner.post('/portal').expect(200);
      await owner.post('/checkout', { planId: 'grove' }).expect(200);
    });

    it('cancelling also forgets a smaller plan and an unfinished upgrade', async () => {
      const a = await payer('grove');
      await change(a.owner, 'tree');
      await change(a.owner, 'seed');
      expect(stripe.get(a.sub)).toMatchObject({ later: null, cancelAtPeriodEnd: true });
      const b = await payer('tree');
      stripe.card = 'asks the bank';
      await change(b.owner, 'grove');
      await change(b.owner, 'seed');
      expect(stripe.get(b.sub)).toMatchObject({ pending: null, cancelAtPeriodEnd: true });
      expect(await row(b.sub)).toMatchObject({ pendingPlanId: null, planId: 'tree' });
    });
  });

  describe('a failed renewal', () => {
    it('keeps the plan with a notice, and recovers', async () => {
      const { owner, pub, sub } = await payer();
      stripe.card = 'declined';
      stripe.nextMonth(sub);
      await deliver({ id: 'in_1', parent: { subscription_details: { subscription: sub } } }, 'invoice.payment_failed').expect(200);
      const seen = await view(owner, pub);
      expect(seen.plan.id).toBe('tree');
      expect(seen.billing.subscription).toMatchObject({ paymentFailed: true, retryAt: expect.any(String) });
      expect(await actions(owner, pub)).toEqual({ seed: 'cancel', tree: null, grove: null, forest: null });
      expect((await owner.post('/pay').expect(200)).body.url).toMatch(/in_/);
      stripe.finishPayment(sub);
      await tell(sub);
      expect((await view(owner, pub)).billing.subscription.paymentFailed).toBe(false);
    });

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
      await owner.post('/checkout', { planId: 'tree' }).expect(200);
    });

    it('can be cancelled at once, because that month was not paid', async () => {
      const { owner, pub, sub } = await payer();
      stripe.card = 'declined';
      stripe.nextMonth(sub);
      await tell(sub);
      const { body } = await owner.preview('seed').expect(200);
      expect(body.startsAt).toBeNull();
      await owner.post('/change', { planId: 'seed', quote: body.quote }).expect(200);
      expect((await view(owner, pub)).plan.id).toBe('seed');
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
      const sub = stripe.pay((await owner.post('/checkout', { planId: 'tree' })).body.url);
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
      stripe.pay((await owner.post('/checkout', { planId: 'tree' })).body.url);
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

  describe('a plan from the lead', () => {
    const give = (owner: Person, planId: string, stopPaying = false, apply = true) =>
      billing.give({ email: owner.email, planId }, { apply, stopPaying });

    it('comes first, and closes the way to buying', async () => {
      const owner = await person();
      const pub = await site(owner);
      const { url } = (await owner.post('/checkout', { planId: 'tree' })).body;
      await give(owner, 'grove');
      expect(() => stripe.pay(url)).toThrow('closed');
      expect(await view(owner, pub)).toMatchObject({ plan: { id: 'grove' }, billing: { given: true, subscription: null } });
      expect(Object.values(await actions(owner, pub)).every((a) => a === null)).toBe(true);
      await owner.post('/checkout', { planId: 'tree' }).expect(409);
      // Taken back: they can buy again.
      await give(owner, 'seed');
      expect((await actions(owner, pub)).tree).toBe('buy');
    });

    it('is not given to somebody who pays without ending that payment', async () => {
      const { owner, pub, sub } = await payer();
      expect((await give(owner, 'grove', false, false)).paying).toMatchObject({ planName: 'Tree', price: '€7.50' });
      await expect(give(owner, 'grove')).rejects.toThrow('--stop-paying');
      expect((await view(owner, pub)).plan.id).toBe('tree');
      await give(owner, 'grove', true);
      expect(stripe.get(sub).status).toBe('canceled');
      expect(await view(owner, pub)).toMatchObject({ plan: { id: 'grove' }, billing: { given: true, subscription: null } });
    });

    it('notices a payment made on the page a moment before', async () => {
      const owner = await person();
      const pub = await site(owner);
      const sub = stripe.pay((await owner.post('/checkout', { planId: 'tree' })).body.url);
      await expect(give(owner, 'grove')).rejects.toThrow('--stop-paying');
      expect((await view(owner, pub)).plan.id).toBe('tree');
      expect(stripe.get(sub).status).toBe('active');
    });

    it('saves the plan also when Stripe fails, and the owner can stop paying', async () => {
      const { owner, pub, sub } = await payer();
      const end = stripe.end.bind(stripe);
      stripe.end = () => Promise.reject(new Error('Stripe is down'));
      await expect(give(owner, 'grove', true)).rejects.toThrow('down');
      stripe.end = end;
      expect(await view(owner, pub)).toMatchObject({ plan: { id: 'grove' }, billing: { given: true, subscription: { planName: 'Tree' } } });
      expect((await actions(owner, pub)).seed).toBe('cancel');
      const { body } = await owner.preview('seed').expect(200);
      expect(body).toMatchObject({ planName: 'Grove', notes: [] });
      await give(owner, 'grove', true);
      expect(stripe.get(sub).status).toBe('canceled');
    });

    it('works in the command, which starts without the rest of the app', async () => {
      const command = await Test.createTestingModule({
        imports: [ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }), PrismaModule, PublinnBillingModule],
      }).compile();
      const { owner } = await payer();
      const input = { email: owner.email };
      expect((await command.get(PublinnBillingService).give(input, { apply: false, stopPaying: false })).paying)
        .toMatchObject({ price: '€7.50' });
      await command.close();
    });

    it('back to the start plan leaves a paid plan alone', async () => {
      const { owner, pub, sub } = await payer();
      expect((await give(owner, 'seed')).after!.id).toBe('tree');
      expect((await view(owner, pub)).plan.id).toBe('tree');
      expect(stripe.get(sub).status).toBe('active');
    });
  });

  describe('switched off', () => {
    it.each([{ enabled: false }, { paymentsReady: false }])('with %o nothing can be bought or changed', async (off) => {
      const { owner, pub } = await payer();
      const fresh = await person();
      const other = await site(fresh);
      const closed = await launch({ ...settings, ...off }, stripe);
      const send = (who: Person, path: string, body?: object) => who.send('post', BILLING + path, body, closed);
      await send(fresh, '/checkout', { planId: 'tree' }).expect(404);
      await send(owner, '/change', { planId: 'seed', quote: FAKE_QUOTE }).expect(404);
      for (const path of ['/keep', '/pay', '/portal']) await send(owner, path).expect(404);
      const seen = await fresh.send('get', `/v1/publications/${other}/publinn-plan`, undefined, closed);
      if ('enabled' in off) expect(seen.status).toBe(404);
      else {
        expect(seen.body.billing).toMatchObject({ ready: false, subscription: null });
        expect(seen.body.plans.every((p: { action: unknown }) => p.action === null)).toBe(true);
        // What was paid for still counts.
        const paid = await owner.send('get', `/v1/publications/${pub}/publinn-plan`, undefined, closed);
        expect(paid.body.plan.id).toBe('tree');
      }
      await closed.close();
    });

    it('without a Stripe key the webhook refuses everything', async () => {
      const bare = await launch(settings);
      await request(bare.getHttpServer()).post('/v1/stripe/publinn-webhook').send({}).expect(503);
      await bare.close();
    });
  });
});
