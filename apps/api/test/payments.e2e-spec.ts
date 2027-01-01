import { INestApplication } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import Stripe from 'stripe';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import type { Env } from '../src/config/env.js';
import { StripeGateway } from '../src/payments/stripe-gateway.js';
import type { StripeState } from '../src/payments/stripe-state.js';
import { apiError } from '../src/common/errors.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';

const origin = process.env.WEB_ORIGIN ?? 'http://localhost:3000';
const runId = `pay${Date.now().toString(36)}`;
const WEBHOOK_SECRET = 'whsec_only_for_tests';
const signer = new Stripe('sk_test_only_for_tests').webhooks;

const NEEDS: StripeState = { status: 'NEEDS_INFORMATION', informationDue: true };
const READY: StripeState = { status: 'READY', informationDue: false };

/** Stripe's side, in memory. Signatures are checked by the real code. */
class FakeStripe extends StripeGateway {
  accounts = new Map<string, StripeState>();
  keys = new Map<string, string>();
  links: { id: string; returnUrl: string; refreshUrl: string }[] = [];
  down = false;
  /** Runs while Stripe is "answering", to test answers that arrive late. */
  whileReading: (() => Promise<void>) | null = null;

  constructor() {
    super({
      get: (name: string) =>
        name === 'STRIPE_SECRET_KEY' ? 'sk_test_only_for_tests' : WEBHOOK_SECRET,
    } as unknown as ConfigService<Env, true>);
  }
  override async createAccount(_userId: string, _country: string, key: string) {
    const id = this.keys.get(key) ?? `acct_${runId}_${this.keys.size}`;
    this.keys.set(key, id);
    await new Promise((resolve) => setTimeout(resolve, 30));
    if (!this.accounts.has(id)) this.accounts.set(id, NEEDS);
    return id;
  }
  override async readState(id: string) {
    if (this.down) throw apiError(502, 'stripe_unavailable', 'Down');
    const state = this.accounts.get(id)!;
    const during = this.whileReading;
    this.whileReading = null;
    await during?.();
    return state;
  }
  override async onboardingLink(id: string, urls: { returnUrl: string; refreshUrl: string }) {
    this.links.push({ id, ...urls });
    return `https://connect.stripe.test/${id}/${this.links.length}`;
  }
  payoutAccounts: string[] = [];
  override async readPayout(account: string) {
    this.payoutAccounts.push(account);
    if (this.down) throw apiError(502, 'stripe_unavailable', 'Down');
    return {
      payout: { amount: 1250, currency: 'USD', arrivesAt: new Date('2027-01-01T00:00:00Z') },
      balance: [{ currency: 'USD', amount: -50 }],
    };
  }
  override async readSubscription() {
    return null;
  }
  override async readPayments() {
    return null;
  }
}

async function start(stripe?: StripeGateway) {
  let builder = Test.createTestingModule({ imports: [AppModule] })
    .overrideGuard(ThrottlerGuard)
    .useValue({ canActivate: () => true });
  if (stripe) builder = builder.overrideProvider(StripeGateway).useValue(stripe);
  const app: INestApplication<App> = setupApp(
    (await builder.compile()).createNestApplication({ bodyParser: false }),
  );
  await app.init();
  return app;
}

describe('Paid plans and Stripe (e2e)', () => {
  const stripe = new FakeStripe();
  let app: INestApplication<App>;
  let prisma: PrismaService;

  async function person(server: INestApplication<App>, name: string) {
    const res = await request(server.getHttpServer())
      .post('/v1/auth/signup')
      .send({ email: `${name}@${runId}.test`, password: 'a-long-enough-password', name })
      .expect(201);
    const cookie = (res.headers['set-cookie'] as unknown as string[])
      .find((c) => c.startsWith('mb_access='))!
      .split(';')[0];
    const send = (method: 'get' | 'post' | 'patch' | 'delete', path: string, body?: object) =>
      request(server.getHttpServer())[method](`/v1/publications${path}`).set('Cookie', cookie).set('Origin', origin).send(body);
    return { id: res.body.id as string, send };
  }
  type Person = Awaited<ReturnType<typeof person>>;

  let count = 0;
  async function site(owner: Person) {
    const slug = `${runId}-${count++}`;
    const res = await owner.send('post', '', { name: slug, slug }).expect(201);
    return `/${res.body.id as string}`;
  }
  /** A new owner with a publication, connected to Stripe in this state. */
  async function connected(name: string, state: StripeState) {
    const owner = await person(app, name);
    const base = await site(owner);
    await owner.send('post', `${base}/payments/connect`, { country: 'US' }).expect(200);
    const { stripeAccountId } = await prisma.stripeAccount.findUniqueOrThrow({
      where: { userId: owner.id },
    });
    stripe.accounts.set(stripeAccountId, state);
    return { owner, base, stripeAccountId };
  }
  const complete = { name: 'Plus', monthlyCents: 500, yearlyCents: 5000 };

  function deliver(event: object, { secret = WEBHOOK_SECRET, tamper = '' } = {}) {
    const payload = JSON.stringify({ id: 'evt_1', object: 'event', livemode: false, ...event });
    return request(app.getHttpServer())
      .post('/v1/stripe/webhook')
      .set('Content-Type', 'application/json')
      .set('Stripe-Signature', signer.generateTestHeaderString({ payload, secret }))
      .send(payload + tamper);
  }
  const savedStatus = async (userId: string) =>
    (await prisma.stripeAccount.findUniqueOrThrow({ where: { userId } })).status;

  beforeAll(async () => {
    app = await start(stripe);
    prisma = app.get(PrismaService);
  });
  afterEach(() => {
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

  describe('plans', () => {
    let owner: Person;
    let base: string;
    beforeAll(async () => {
      owner = await person(app, 'planner');
      base = await site(owner);
    });

    it('keeps several plans, and a new one never replaces another', async () => {
      const first = await owner
        .send('post', `${base}/paid-plans`, {
          ...complete, benefits: ['No ads'], trialDays: 14,
        })
        .expect(201);
      const second = await owner.send('post', `${base}/paid-plans`, {}).expect(201);
      expect(second.body).toMatchObject({
        name: '', monthlyCents: null, yearlyCents: null, currency: 'USD', benefits: [],
        trialDays: 0, status: 'DRAFT',
      });
      await owner.send('patch', `${base}/paid-plans/${second.body.id}`, { name: ' Pro ' }).expect(200);
      const list = await owner.send('get', `${base}/paid-plans`).expect(200);
      expect(list.body.items).toHaveLength(2);
      expect(list.body.items[0]).toEqual(first.body);
      expect(list.body.items[1]).toMatchObject({ id: second.body.id, name: 'Pro' });
      await owner.send('delete', `${base}/paid-plans/${second.body.id}`).expect(204);
      await owner.send('delete', `${base}/paid-plans/${second.body.id}`).expect(404);
    });

    it.each([
      { monthlyCents: 4.5 }, { monthlyCents: -1 }, { yearlyCents: 100_000_000 }, { currency: 'EUR' },
      { trialDays: 30 }, { benefits: ['a', 'a'] }, { name: 'x'.repeat(81) }, { status: 'LIVE' },
    ])('refuses %j', async (body) => {
      const res = await owner.send('post', `${base}/paid-plans`, body).expect(400);
      expect(res.body.code).toBe('validation_failed');
    });

    it('keeps other publications out', async () => {
      const { body: plan } = await owner.send('post', `${base}/paid-plans`, complete).expect(201);
      const other = await site(owner);
      for (const [method, path] of [
        ['patch', ''], ['post', '/live'], ['post', '/draft'], ['delete', ''],
      ] as const)
        await owner.send(method, `${other}/paid-plans/${plan.id}${path}`, { name: 'x' }).expect(404);
      const stranger = await person(app, 'stranger');
      await stranger.send('get', `${base}/paid-plans`).expect(404);
      await stranger.send('get', `${base}/payments`).expect(404);
    });
  });

  describe('connecting Stripe', () => {
    it('makes one account per owner, even for a double click and a second publication', async () => {
      const owner = await person(app, 'clicker');
      const [one, two] = [await site(owner), await site(owner)];
      const before = await owner.send('get', `${one}/payments`).expect(200);
      expect(before.body).toMatchObject({ available: true, status: 'NOT_CONNECTED', country: null });

      const missing = await owner.send('post', `${one}/payments/connect`, {}).expect(400);
      expect(missing.body.code).toBe('country_required');

      const planId = '01900000-0000-7000-8000-000000000001';
      const clicks = await Promise.all([
        owner.send('post', `${one}/payments/connect`, { country: 'AU', planId }),
        owner.send('post', `${one}/payments/connect`, { country: 'AU', planId }),
      ]);
      expect(clicks.map((r) => r.status)).toEqual([200, 200]);
      // Later clicks continue the same account; the country is no longer asked.
      const again = await owner.send('post', `${two}/payments/connect`, {}).expect(200);
      expect(again.body).toEqual({ url: expect.stringContaining('https://connect.stripe.test/') });

      const { stripeAccountId } = await prisma.stripeAccount.findUniqueOrThrow({
        where: { userId: owner.id },
      });
      const links = stripe.links.slice(-3);
      expect(new Set(links.map((l) => l.id))).toEqual(new Set([stripeAccountId]));
      expect(links[0].returnUrl).toMatch(
        new RegExp(`/dashboard/paid-plans\\?stripe=return&plan=${planId}$`),
      );
      expect(links[0].refreshUrl).toContain('stripe=refresh');
      const other = await owner.send('get', `${two}/payments`).expect(200);
      expect(other.body).toMatchObject({ status: 'NEEDS_INFORMATION', country: 'AU' });
    });

    it('reads the state from Stripe, and shows the last known one when Stripe is down', async () => {
      const { owner, base, stripeAccountId } = await connected('reader', NEEDS);
      const status = async () => (await owner.send('get', `${base}/payments`).expect(200)).body.status;
      expect(await status()).toBe('NEEDS_INFORMATION');
      stripe.accounts.set(stripeAccountId, READY);
      expect(await status()).toBe('READY');
      stripe.down = true;
      expect(await status()).toBe('READY');
    });

    it('starts again with a new account after the old one was closed', async () => {
      const { owner, base, stripeAccountId } = await connected('closer', {
        status: 'CLOSED', informationDue: false,
      });
      const status = await owner.send('get', `${base}/payments`).expect(200);
      expect(status.body).toMatchObject({ status: 'NOT_CONNECTED', country: null });
      await owner.send('post', `${base}/payments/connect`, { country: 'US' }).expect(200);
      expect(stripe.links.at(-1)!.id).not.toBe(stripeAccountId);
    });
  });

  describe('going live', () => {
    it('needs a complete plan and a ready Stripe account', async () => {
      const { owner, base, stripeAccountId } = await connected('seller', NEEDS);
      const draft = await owner.send('post', `${base}/paid-plans`, { name: 'Plus', monthlyCents: 99 }).expect(201);
      const path = `${base}/paid-plans/${draft.body.id}`;

      const incomplete = await owner.send('post', `${path}/live`).expect(400);
      expect(incomplete.body.code).toBe('plan_incomplete');
      expect(incomplete.body.fieldErrors.map((e: { path: string }) => e.path)).toEqual([
        'monthlyCents', 'yearlyCents',
      ]);
      await owner.send('patch', path, complete).expect(200);
      const early = await owner.send('post', `${path}/live`).expect(409);
      expect(early.body.code).toBe('stripe_not_ready');

      stripe.accounts.set(stripeAccountId, READY);
      stripe.down = true;
      await owner.send('post', `${path}/live`).expect(502);
      stripe.down = false;
      const live = await owner.send('post', `${path}/live`).expect(200);
      expect(live.body.status).toBe('LIVE');

      // A live plan stays complete and can't be deleted.
      await owner.send('patch', path, { name: 'Better' }).expect(200);
      await owner.send('patch', path, { name: '', monthlyCents: null }).expect(400);
      await owner.send('delete', path).expect(409);
      const list = await owner.send('get', `${base}/paid-plans`).expect(200);
      expect(list.body.items[0]).toMatchObject({ name: 'Better', monthlyCents: 500, status: 'LIVE' });

      await owner.send('post', `${path}/draft`).expect(200);
      await owner.send('delete', path).expect(204);
    });

    it('refuses without a Stripe account', async () => {
      const owner = await person(app, 'unconnected');
      const base = await site(owner);
      const { body } = await owner.send('post', `${base}/paid-plans`, complete).expect(201);
      const res = await owner.send('post', `${base}/paid-plans/${body.id}/live`).expect(409);
      expect(res.body.code).toBe('stripe_not_ready');
    });

    it('goes back to draft when the publication gets a new owner', async () => {
      const { owner, base } = await connected('leaver', READY);
      const { body } = await owner.send('post', `${base}/paid-plans`, complete).expect(201);
      await owner.send('post', `${base}/paid-plans/${body.id}/live`).expect(200);
      const next = await person(app, 'successor');
      await prisma.publicationMember.create({
        data: { publicationId: base.slice(1), userId: next.id, role: 'ADMIN' },
      });
      await next.send('post', `${base}/payments/connect`, { country: 'US' }).expect(403);
      await owner.send('post', `${base}/transfer-ownership`, { userId: next.id }).expect((r) => {
        expect(r.status).toBeLessThan(300);
      });
      const list = await next.send('get', `${base}/paid-plans`).expect(200);
      expect(list.body.items[0].status).toBe('DRAFT');
      // The money follows the owner: the old owner's account no longer counts.
      expect((await next.send('get', `${base}/payments`)).body.status).toBe('NOT_CONNECTED');
      await next.send('post', `${base}/paid-plans/${body.id}/live`).expect(409);
      await owner.send('post', `${base}/payments/connect`, { country: 'US' }).expect(403);
    });
  });

  it('only shows payouts from the current owner’s account and keeps Stripe errors separate', async () => {
    const { owner, base, stripeAccountId } = await connected('payee', READY);
    const path = `${base}/payments/payout`;
    const next = await person(app, 'new-payee');
    await prisma.publicationMember.create({
      data: { publicationId: base.slice(1), userId: next.id, role: 'ADMIN' },
    });
    await next.send('get', path).expect(403);
    const answer = await owner.send('get', path).expect('Cache-Control', 'private, no-store').expect(200);
    expect(answer.body).toEqual({
      payout: { amount: 1250, currency: 'USD', arrivesAt: '2027-01-01T00:00:00.000Z' },
      balance: [{ currency: 'USD', amount: -50 }],
    });
    expect(stripe.payoutAccounts).toEqual([stripeAccountId]);

    stripe.down = true;
    const outage = await owner.send('get', path).expect(502);
    expect(outage.body.code).toBe('stripe_unavailable');
    await owner.send('get', `${base}/payments/overview`).expect(200);
    await owner.send('post', `${base}/transfer-ownership`, { userId: next.id }).expect(200);
    await owner.send('get', path).expect(403);
    await next.send('get', path).expect(200, { payout: null, balance: [] });
  });

  describe('webhook', () => {
    it('refuses a bad signature, a changed body and no signature', async () => {
      const { owner, stripeAccountId } = await connected('signer', READY);
      const event = { type: 'account.updated', account: stripeAccountId };
      const bad = await deliver(event, { secret: 'whsec_wrong' }).expect(400);
      expect(bad.body.code).toBe('invalid_signature');
      await deliver(event, { tamper: ' ' }).expect(400);
      await request(app.getHttpServer()).post('/v1/stripe/webhook').send(event).expect(400);
      expect(await savedStatus(owner.id)).toBe('NEEDS_INFORMATION');
    });

    it('takes the state from Stripe, so repeats and old events do no harm', async () => {
      const { owner, stripeAccountId } = await connected('repeater', READY);
      const event = { type: 'account.updated', account: stripeAccountId };
      await deliver(event).expect(200);
      expect(await savedStatus(owner.id)).toBe('READY');
      await deliver(event).expect(200);
      // An old event that still says "not ready" in its own data.
      await deliver({ ...event, id: 'evt_0', data: { object: { charges_enabled: false } } }).expect(200);
      expect(await savedStatus(owner.id)).toBe('READY');
    });

    it('ignores a late answer when a newer one is already saved', async () => {
      const { owner, stripeAccountId } = await connected('racer', NEEDS);
      const event = { type: 'capability.updated', account: stripeAccountId };
      stripe.whileReading = async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        stripe.accounts.set(stripeAccountId, READY);
        await deliver(event).expect(200);
      };
      await deliver(event).expect(200);
      expect(await savedStatus(owner.id)).toBe('READY');
    });

    it('asks Stripe to send it again when the state can’t be read', async () => {
      const { stripeAccountId } = await connected('retrier', READY);
      stripe.down = true;
      await deliver({ type: 'account.updated', account: stripeAccountId }).expect(502);
    });

    it('closes a disconnected account, for good', async () => {
      const { owner, base, stripeAccountId } = await connected('quitter', READY);
      await deliver({ type: 'account.application.deauthorized', account: stripeAccountId }).expect(200);
      expect(await savedStatus(owner.id)).toBe('CLOSED');
      await owner.send('get', `${base}/payments/payout`).expect(200, { payout: null, balance: [] });
      await deliver({ type: 'account.updated', account: stripeAccountId }).expect(200);
      expect(await savedStatus(owner.id)).toBe('CLOSED');
    });

    it('accepts and ignores events that are not for us', async () => {
      const { owner, stripeAccountId } = await connected('ignorer', READY);
      await deliver({ type: 'account.updated', account: 'acct_someone_else' }).expect(200);
      await deliver({ type: 'account.updated' }).expect(200);
      await deliver({ type: 'charge.succeeded', account: stripeAccountId }).expect(200);
      await deliver({ type: 'account.updated', account: stripeAccountId, livemode: true }).expect(200);
      expect(await savedStatus(owner.id)).toBe('NEEDS_INFORMATION');
    });
  });

  it('says payments are unavailable while Stripe is not configured', async () => {
    const plain = await start();
    try {
      const owner = await person(plain, 'plain');
      const base = await site(owner);
      const publication = await owner.send('get', base).expect(200);
      expect(publication.body.paymentsAvailable).toBe(false);
      const status = await owner.send('get', `${base}/payments`).expect(200);
      expect(status.body).toMatchObject({ available: false, status: 'NOT_CONNECTED' });
      await prisma.stripeAccount.create({
        data: { userId: owner.id, stripeAccountId: `acct_plain_${runId}`, country: 'US', checkedAt: new Date() },
      });
      await owner.send('get', `${base}/payments/payout`).expect(200, { payout: null, balance: [] });
      const connect = await owner.send('post', `${base}/payments/connect`, { country: 'US' }).expect(503);
      expect(connect.body.code).toBe('payments_unavailable');
      await owner.send('post', `${base}/paid-plans`, complete).expect(201);
      await request(plain.getHttpServer()).post('/v1/stripe/webhook').send({}).expect(503);
    } finally {
      await plain.close();
    }
  });
});
