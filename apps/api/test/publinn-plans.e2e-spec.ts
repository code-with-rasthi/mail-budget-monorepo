import { INestApplication } from '@nestjs/common';
import { InMemoryMailTransport, MailTransport } from '@nestjs/mail';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { DomainsService } from '../src/domains/domains.service.js';
import {
  NewsletterRenderer,
  type RenderInput,
} from '../src/email/newsletter-renderer.js';
import { NewslettersService } from '../src/email/newsletters.service.js';
import { WelcomeEmailsService } from '../src/email/welcome-emails.service.js';
import type { MemberRole } from '../src/generated/prisma/client.js';
import { StripeAccountsService } from '../src/payments/stripe-accounts.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { PlanCatalog } from '../src/publinn-plans/plan-catalog.js';
import {
  PUBLINN_PLANS,
  PublinnPlansService,
  type PublinnPlansSettings,
} from '../src/publinn-plans/publinn-plans.service.js';
import { setupApp } from '../src/setup.js';
import { testPlans } from './publinn-test-plans.js';

// Seed: 4 subscribers and no features. Tree: 6 and most features. Forest: a limit per account.
const runId = `pub${Date.now().toString(36)}`;
const LIMIT = 'publinn_plan_limit';
const renderer = {
  render: (input: RenderInput) =>
    Promise.resolve({
      html: `<p>${input.post.title}</p><a href="{{unsubscribe_url}}">Unsubscribe</a>`,
      subject: input.post.title,
      preheader: '',
    }),
  renderWelcome: () =>
    Promise.resolve({
      html: '<p>Hi</p><a href="{{unsubscribe_url}}">Unsubscribe</a>',
      subject: 'Welcome',
      preheader: '',
    }),
};

async function start(enabled: boolean) {
  const settings: PublinnPlansSettings = {
    enabled,
    contactEmail: 'plans@example.test',
    catalog: new PlanCatalog(testPlans()),
  };
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideGuard(ThrottlerGuard)
    .useValue({ canActivate: () => true })
    .overrideProvider(NewsletterRenderer)
    .useValue(renderer)
    .overrideProvider(PUBLINN_PLANS)
    .useValue(settings)
    .compile();
  const app: INestApplication<App> = setupApp(
    moduleRef.createNestApplication({ bodyParser: false }),
  );
  await app.init();
  // Stripe itself is tested elsewhere.
  app.get(StripeAccountsService).isReady = () => Promise.resolve(true);
  return app;
}

describe('Publinn plans (e2e)', () => {
  let on: INestApplication<App>;
  let off: INestApplication<App>; // the same database, with plans switched off
  let prisma: PrismaService;

  let people = 0;
  async function person() {
    const email = `p${people++}@${runId}.test`;
    const res = await request(on.getHttpServer())
      .post('/v1/auth/signup')
      .send({ email, password: 'a-long-enough-password', name: 'Pat' })
      .expect(201);
    const cookie = (res.headers['set-cookie'] as unknown as string[])
      .find((c) => c.startsWith('mb_access='))!
      .split(';')[0];
    const send = (
      method: 'get' | 'post' | 'put' | 'patch' | 'delete',
      path: string,
      body?: object,
      app = on,
    ) =>
      request(app.getHttpServer())
        [method](`/v1/publications${path}`)
        .set('Cookie', cookie)
        .set('Origin', process.env.WEB_ORIGIN ?? 'http://localhost:3000')
        .send(body);
    return { id: res.body.id as string, email, send };
  }
  type Person = Awaited<ReturnType<typeof person>>;

  let sites = 0;
  async function site(owner: Person) {
    const slug = `${runId}-${sites++}`;
    const { body } = await owner
      .send('post', '', { name: slug, slug })
      .expect(201);
    return { id: body.id as string, slug, path: `/${body.id as string}` };
  }
  type Site = Awaited<ReturnType<typeof site>>;
  /** Puts the website online, so readers can sign up there. */
  async function publish(owner: Person, pub: Site) {
    const { body } = await owner
      .send('post', `${pub.path}/website`)
      .expect(201);
    await owner
      .send('post', `${pub.path}/website/publish`, { revision: body.revision })
      .expect(200);
  }
  const connectStripe = (owner: Person) =>
    prisma.stripeAccount.create({
      data: {
        userId: owner.id,
        stripeAccountId: `acct_${owner.id}`,
        country: 'US',
        status: 'READY',
        checkedAt: new Date(),
      },
    });

  /** A new owner with one publication, on this plan, with this many active subscribers. */
  async function account(
    planId: string | null,
    readers = 0,
    subscriberLimit: number | null = null,
  ) {
    const owner = await person();
    const pub = await site(owner);
    if (planId) await setPlan(owner, planId, subscriberLimit);
    await fill(pub, readers);
    return { owner, pub };
  }
  const setPlan = (
    owner: Person,
    planId: string,
    subscriberLimit: number | null = null,
  ) =>
    prisma.publinnAccountPlan.upsert({
      where: { userId: owner.id },
      create: { userId: owner.id, planId, subscriberLimit },
      update: { planId, subscriberLimit },
    });
  let readers = 0;
  const fill = (
    pub: Site,
    count: number,
    status: 'ACTIVE' | 'UNSUBSCRIBED' = 'ACTIVE',
  ) =>
    prisma.subscriber.createMany({
      data: Array.from({ length: count }, () => ({
        publicationId: pub.id,
        email: `r${readers++}@${runId}.test`,
        status,
      })),
    });
  const active = (pub: Site) =>
    prisma.subscriber.count({
      where: { publicationId: pub.id, status: 'ACTIVE' },
    });
  const join = (pub: Site, role: MemberRole, user: Person) =>
    prisma.publicationMember.create({
      data: { publicationId: pub.id, userId: user.id, role },
    });
  const view = async (who: Person, pub: Site) =>
    (await who.send('get', `${pub.path}/publinn-plan`).expect(200)).body;
  const refused = (body: { code: string; message: string }, plan: string) => {
    expect(body.code).toBe(LIMIT);
    expect(body.message).toContain(plan);
  };

  const csv = (count: number) => ({
    csv: [
      'email',
      ...Array.from({ length: count }, () => `i${readers++}@${runId}.test`),
    ].join('\n'),
    format: 'generic',
    mode: 'audience',
    mapping: { email: 0 },
  });
  const preview = async (who: Person, pub: Site, input: object, app = on) =>
    (
      await who
        .send('post', `${pub.path}/subscriber-transfers/preview`, input, app)
        .expect(200)
    ).body;
  const commit = (
    who: Person,
    pub: Site,
    id: string,
    input: object,
    app = on,
  ) =>
    who.send(
      'post',
      `${pub.path}/subscriber-transfers/${id}/commit`,
      { ...input, confirmed: true },
      app,
    );

  async function post(who: Person, pub: Site) {
    const { body } = await who
      .send('post', `${pub.path}/posts`, {
        title: 'Hello',
        body: {
          root: { props: {} },
          content: [
            {
              type: 'BodyText',
              props: { id: 'p1', name: 'Text', style: {}, html: '<p>Hi</p>' },
            },
          ],
        },
      })
      .expect(201);
    return body as { id: string; version: number };
  }
  const sendPost = (
    who: Person,
    pub: Site,
    { id, version }: { id: string; version: number },
    fields = {},
    app = on,
  ) =>
    who.send(
      'post',
      `${pub.path}/posts/${id}/send`,
      { version, audience: 'EVERYONE', ...fields },
      app,
    );
  /** Runs one send as if its time had come. */
  async function run(sendId: string) {
    await prisma.emailSend.update({
      where: { id: sendId },
      data: {
        scheduledAt: new Date(Date.now() - 1000),
        status: 'SENDING',
        lockedUntil: new Date(Date.now() + 60_000),
      },
    });
    await (
      on.get(NewslettersService) as unknown as {
        run(id: string): Promise<boolean>;
      }
    ).run(sendId);
    return prisma.emailSend.findUniqueOrThrow({ where: { id: sendId } });
  }
  const tomorrow = () => ({
    scheduledAt: new Date(Date.now() + 86_400_000).toISOString(),
    timeZone: 'Asia/Karachi',
  });

  beforeAll(async () => {
    [on, off] = await Promise.all([start(true), start(false)]);
    prisma = on.get(PrismaService);
  });
  afterAll(async () => {
    const mine = { slug: { startsWith: runId } };
    await prisma.post.deleteMany({ where: { publication: mine } });
    await prisma.publication.deleteMany({ where: mine });
    await prisma.stripeAccount.deleteMany({
      where: { user: { email: { endsWith: `@${runId}.test` } } },
    });
    await prisma.user.deleteMany({
      where: { email: { endsWith: `@${runId}.test` } },
    });
    await Promise.all([on.close(), off.close()]);
  });

  it('changes nothing while plans are switched off', async () => {
    const { owner, pub } = await account('seed', 5);
    await connectStripe(owner);
    const { body } = await owner
      .send('get', pub.path, undefined, off)
      .expect(200);
    expect(body.publinnPlansEnabled).toBe(false);
    await owner
      .send('get', `${pub.path}/publinn-plan`, undefined, off)
      .expect(404);
    await owner
      .send(
        'post',
        `${pub.path}/domains`,
        { hostname: `off.${runId}.example` },
        off,
      )
      .expect(201);
    await owner
      .send(
        'post',
        `${pub.path}/sending-domains`,
        { address: `a@off.${runId}.example` },
        off,
      )
      .expect(201);
    const plan = await owner
      .send(
        'post',
        `${pub.path}/paid-plans`,
        { name: 'Plus', monthlyCents: 500, yearlyCents: 5000 },
        off,
      )
      .expect(201);
    await owner
      .send(
        'post',
        `${pub.path}/paid-plans/${plan.body.id}/live`,
        undefined,
        off,
      )
      .expect(200);
    const input = csv(3);
    const checked = await preview(owner, pub, input, off);
    expect(checked).toMatchObject({ ready: 3, issues: [] });
    expect(checked).not.toHaveProperty('planLimit');
    const done = await commit(owner, pub, checked.id, input, off).expect(200);
    expect(done.body).toEqual({ applied: 3, skipped: 0, issues: [] });
    const audience = await owner
      .send(
        'post',
        `${pub.path}/posts/audience/preview`,
        {
          audience: 'EVERYONE',
          emailIncludeSegments: [],
          emailExcludeSegments: [],
        },
        off,
      )
      .expect(200);
    expect(audience.body).toEqual({ count: 8 });
    await sendPost(owner, pub, await post(owner, pub), {}, off).expect(200);
  });

  describe('features', () => {
    const attempts = (pub: Site): [string, object][] =>
      [
        ['domains', { hostname: `x${sites}.${runId}.example` }],
        ['sending-domains', { address: `hi@x${sites}.${runId}.example` }],
        ['paid-plans', { name: 'Plus', monthlyCents: 500, yearlyCents: 5000 }],
      ].map(([path, body]) => [
        `${pub.path}/${path as string}`,
        body as object,
      ]);

    it('are refused without the plan, for the owner and for an admin alike', async () => {
      const { owner, pub } = await account(null);
      const admin = await person();
      await join(pub, 'ADMIN', admin);
      // The admin's own larger plan doesn't matter here.
      await setPlan(admin, 'tree');
      for (const who of [owner, admin])
        for (const [path, body] of attempts(pub))
          refused(
            (await who.send('post', path, body).expect(403)).body,
            'Tree',
          );
      // Someone whose role never allowed it hears that, not that they should upgrade.
      const member = await person();
      await join(pub, 'EDITOR', member);
      for (const [path, body] of attempts(pub))
        expect(
          (await member.send('post', path, body).expect(403)).body.code,
        ).toBe('forbidden');
    });

    it('come with a plan that has them', async () => {
      const { owner, pub } = await account('tree');
      for (const [path, body] of attempts(pub))
        await owner.send('post', path, body).expect(201);
    });

    it('keep working after a downgrade; only new ones are refused', async () => {
      const { owner, pub } = await account('tree');
      await connectStripe(owner);
      const hostname = `kept.${runId}.example`;
      const domain = await owner
        .send('post', `${pub.path}/domains`, { hostname })
        .expect(201);
      const sender = await owner
        .send('post', `${pub.path}/sending-domains`, {
          address: `a@${hostname}`,
        })
        .expect(201);
      const [live, draft] = await Promise.all(
        ['One', 'Two'].map((name) =>
          owner
            .send('post', `${pub.path}/paid-plans`, {
              name,
              monthlyCents: 500,
              yearlyCents: 5000,
            })
            .expect(201),
        ),
      );
      await owner
        .send('post', `${pub.path}/paid-plans/${live.body.id}/live`)
        .expect(200);

      await setPlan(owner, 'seed');
      const checked = await owner
        .send('post', `${pub.path}/domains/${domain.body.id}/check`)
        .expect(200);
      expect(checked.body.status).toBe('VERIFIED');
      await owner
        .send('post', `${pub.path}/sending-domains/${sender.body.id}/check`)
        .expect(200);
      expect(
        (await owner.send('get', `${pub.path}/domains`).expect(200)).body
          .domains,
      ).toHaveLength(1);
      const plans = (
        await owner.send('get', `${pub.path}/paid-plans`).expect(200)
      ).body.items;
      expect(
        plans.find(({ id }: { id: string }) => id === live.body.id).status,
      ).toBe('LIVE');
      await owner
        .send('patch', `${pub.path}/paid-plans/${live.body.id}`, {
          name: 'New name',
        })
        .expect(200);
      refused(
        (
          await owner
            .send('post', `${pub.path}/paid-plans/${draft.body.id}/live`)
            .expect(403)
        ).body,
        'Tree',
      );
    });

    it('asks no provider when refused', async () => {
      const { owner, pub } = await account(null);
      const hosting = (
        on.get(DomainsService) as unknown as {
          hosting: { create: () => unknown };
        }
      ).hosting;
      const create = vi.spyOn(hosting, 'create');
      await owner
        .send('post', `${pub.path}/domains`, {
          hostname: `no.${runId}.example`,
        })
        .expect(403);
      expect(create).not.toHaveBeenCalled();
      create.mockRestore();
    });
  });

  describe('importing', () => {
    it('adds as many as fit and says how many didn’t', async () => {
      const { owner, pub } = await account('seed', 2);
      const input = csv(5);
      const checked = await preview(owner, pub, input);
      expect(checked).toMatchObject({ total: 5, ready: 2 });
      expect(checked.issues.map(({ code }: { code: string }) => code)).toEqual([
        'limit',
        'limit',
        'limit',
      ]);
      expect(checked.planLimit).toContain('Tree');
      const { body } = await commit(owner, pub, checked.id, input).expect(200);
      expect(body.applied).toBe(2);
      expect(await active(pub)).toBe(4);
    });

    it('counts every publication of the owner together, and only active readers', async () => {
      const { owner, pub } = await account('seed', 2);
      const second = await site(owner);
      await fill(second, 1);
      await fill(second, 9, 'UNSUBSCRIBED');
      const deleted = await site(owner);
      await fill(deleted, 9);
      await prisma.publication.update({
        where: { id: deleted.id },
        data: { deletedAt: new Date() },
      });
      // Someone else's publication where they only help doesn't count.
      const { pub: elsewhere } = await account(null, 3);
      await join(elsewhere, 'ADMIN', owner);
      expect((await view(owner, pub)).subscribers).toMatchObject({
        used: 3,
        publications: 2,
        limit: 4,
      });
      expect((await preview(owner, pub, csv(5))).ready).toBe(1);
    });

    it('never goes over the limit when imports run at the same time', async () => {
      const { owner, pub } = await account('tree');
      const second = await site(owner);
      const jobs = await Promise.all(
        [pub, second, pub, second].map(async (target) => {
          const input = csv(4);
          return {
            target,
            input,
            id: (await preview(owner, target, input)).id as string,
          };
        }),
      );
      // Each preview saw enough room for all of its rows.
      const done = await Promise.all(
        jobs.map(({ target, id, input }) => commit(owner, target, id, input)),
      );
      expect(done.map(({ status }) => status)).toEqual([200, 200, 200, 200]);
      expect((await active(pub)) + (await active(second))).toBe(6);
      const applied = done.map(({ body }) => body.applied as number);
      expect(applied.reduce((sum, n) => sum + n, 0)).toBe(6);
      const left = done.flatMap(
        ({ body }) => body.issues as { code: string }[],
      );
      expect(left).toHaveLength(10);
      expect(left.every(({ code }) => code === 'limit')).toBe(true);
    });

    it('takes no place for an address that signed up after the preview', async () => {
      const { owner, pub } = await account('seed', 1);
      const input = csv(3);
      const { id } = await preview(owner, pub, input);
      await prisma.subscriber.create({
        data: { publicationId: pub.id, email: input.csv.split('\n')[1] },
      });
      const { body } = await commit(owner, pub, id, input).expect(200);
      expect(body.applied).toBe(2);
      expect(body.issues).toEqual([{ row: 1, code: 'changed' }]);
    });

    it('still blocks addresses while full', async () => {
      const { owner, pub } = await account('seed', 5);
      const input = { ...csv(3), mode: 'suppression' };
      const { id, ready } = await preview(owner, pub, input);
      expect(ready).toBe(3);
      expect(
        (await commit(owner, pub, id, input).expect(200)).body.applied,
      ).toBe(3);
    });
  });

  describe('over the limit', () => {
    const subscribe = (pub: Site, email: string) =>
      request(on.getHttpServer())
        .post(`/v1/public/sites/${pub.slug}/subscribe`)
        .send({ email })
        .expect(204);

    it('saves sign-ups, and warns before and at the limit', async () => {
      const { owner, pub } = await account('seed', 1);
      await publish(owner, pub);
      const states: string[] = [];
      for (let i = 0; i < 4; i++) {
        await subscribe(pub, `new${i}@${pub.slug}.${runId}.test`);
        states.push((await view(owner, pub)).subscribers.state);
      }
      expect(states).toEqual(['near', 'near', 'reached', 'over']);
      expect(await active(pub)).toBe(5);
    });

    it('sends at the limit, and refuses above it', async () => {
      const { owner, pub } = await account('seed', 4);
      await sendPost(owner, pub, await post(owner, pub)).expect(200);
      await fill(pub, 1);
      const draft = await post(owner, pub);
      const count = await owner
        .send('post', `${pub.path}/posts/audience/preview`, {
          audience: 'EVERYONE',
          emailIncludeSegments: [],
          emailExcludeSegments: [],
        })
        .expect(200);
      expect(count.body).toMatchObject({
        count: 5,
        paused: expect.stringContaining('Tree'),
      });
      refused((await sendPost(owner, pub, draft).expect(403)).body, 'Tree');
      refused(
        (await sendPost(owner, pub, draft, tomorrow()).expect(403)).body,
        'Tree',
      );
      const kept = await prisma.post.findUniqueOrThrow({
        where: { id: draft.id },
      });
      expect(kept.status).toBe('DRAFT');
      await setPlan(owner, 'tree');
      await sendPost(owner, pub, draft).expect(200);
    });

    it('stops a scheduled post before anyone gets it, and lets it be sent again later', async () => {
      const { owner, pub } = await account('seed', 4);
      const draft = await post(owner, pub);
      const { body } = await sendPost(owner, pub, draft, tomorrow()).expect(
        200,
      );
      await fill(pub, 1);
      const stopped = await run(body.id);
      expect(stopped.status).toBe('FAILED');
      expect(stopped.lastError).toContain('paused');
      expect(
        await prisma.emailDelivery.count({ where: { sendId: body.id } }),
      ).toBe(0);
      const again = await prisma.post.findUniqueOrThrow({
        where: { id: draft.id },
      });
      expect(again.status).toBe('DRAFT');
      await setPlan(owner, 'tree');
      const second = await sendPost(owner, pub, {
        id: draft.id,
        version: again.version,
      }).expect(200);
      expect((await run(second.body.id)).status).toBe('SENT');
      expect(
        await prisma.emailDelivery.count({ where: { sendId: second.body.id } }),
      ).toBe(5);
    });

    it('finishes a send that already reached some readers', async () => {
      const { owner, pub } = await account('seed', 4);
      const { body } = await sendPost(
        owner,
        pub,
        await post(owner, pub),
      ).expect(200);
      expect((await run(body.id)).status).toBe('SENT');
      const [missed] = await prisma.emailDelivery.findMany({
        where: { sendId: body.id },
        take: 1,
      });
      await prisma.emailDelivery.update({
        where: {
          sendId_subscriberId: {
            sendId: body.id,
            subscriberId: missed.subscriberId,
          },
        },
        data: { messageId: null, sentAt: null, error: 'Refused' },
      });
      await prisma.emailSend.update({
        where: { id: body.id },
        data: { status: 'FAILED' },
      });
      await fill(pub, 1);
      await owner
        .send('post', `${pub.path}/email-sends/${body.id}/retry`)
        .expect(200);
      expect((await run(body.id)).status).toBe('SENT');
      expect(
        await prisma.emailDelivery.count({
          where: { sendId: body.id, error: null },
        }),
      ).toBe(5);
    });

    it('holds welcome emails, and drops them after some days', async () => {
      const { owner, pub } = await account('seed', 4);
      await publish(owner, pub);
      await owner
        .send('put', `${pub.path}/mailing-address`, {
          address: {
            street: '18 Test Lane',
            city: 'Melbourne',
            region: 'VIC',
            postalCode: '3175',
            country: 'Australia',
          },
        })
        .expect(200);
      const names = ['held', 'old'].map(
        (name) => `${name}@${pub.slug}.${runId}.test`,
      );
      for (const name of names) await subscribe(pub, name);
      await prisma.emailSettings.update({
        where: { publicationId: pub.id },
        data: { welcomeEmailEnabled: true },
      });
      // Queued by hand and not due yet, and handled one by one: other test files work
      // through the same queue at the same time.
      await prisma.welcomeEmail.createMany({
        data: (
          await prisma.subscriber.findMany({
            where: { publicationId: pub.id, email: { in: names } },
            select: { id: true },
          })
        ).map(({ id }) => ({
          subscriberId: id,
          publicationId: pub.id,
          nextAttemptAt: new Date(Date.now() + 86_400_000),
        })),
      });
      const mails = () =>
        prisma.welcomeEmail.findMany({
          where: { publicationId: pub.id },
          include: { subscriber: { select: { email: true } } },
          orderBy: { subscriber: { email: 'asc' } },
        });
      const [held, old] = await mails();
      await prisma.welcomeEmail.update({
        where: { subscriberId: old.subscriberId },
        data: { createdAt: new Date(Date.now() - 5 * 86_400_000) },
      });
      const work = async () => {
        const { attempts } = await prisma.welcomeEmail.update({
          where: { subscriberId: held.subscriberId },
          data: { attempts: { increment: 1 } },
        });
        await on
          .get(WelcomeEmailsService)
          ['process']({ subscriberId: held.subscriberId, attempts });
      };
      await work();
      const [first, second] = await mails();
      expect(first).toMatchObject({ status: 'QUEUED', attempts: 0 });
      expect(first.nextAttemptAt.getTime()).toBeGreaterThan(
        Date.now() + 60_000,
      );
      // Looked at again soon, not only tomorrow.
      expect(first.nextAttemptAt.getTime()).toBeLessThan(
        Date.now() + 3_600_000,
      );
      expect(second.status).toBe('CANCELED');

      await setPlan(owner, 'tree');
      await work();
      expect((await mails())[0].status).toBe('SENT');
      expect(
        (on.get(MailTransport) as InMemoryMailTransport).filter({
          to: names[0],
        }),
      ).toHaveLength(1);
      expect(
        (on.get(MailTransport) as InMemoryMailTransport).filter({
          to: names[1],
        }),
      ).toHaveLength(0);
    });

    it('doesn’t stop emails because of our own mistake with a plan id', async () => {
      const { owner, pub } = await account('moss', 9);
      const seen = await view(owner, pub);
      expect(seen).toMatchObject({
        plan: { id: 'seed' },
        subscribers: { state: 'reached' },
      });
      await sendPost(owner, pub, await post(owner, pub)).expect(200);
      expect((await preview(owner, pub, csv(2))).ready).toBe(0);
      await owner
        .send('post', `${pub.path}/domains`, { hostname: `m.${runId}.example` })
        .expect(403);
    });
  });

  it('follows the new owner after a transfer, and disconnects nothing', async () => {
    const { owner, pub } = await account('tree', 5);
    const next = await person();
    await join(pub, 'ADMIN', next);
    await owner
      .send('post', `${pub.path}/domains`, { hostname: `t.${runId}.example` })
      .expect(201);
    await owner
      .send('post', `${pub.path}/transfer-ownership`, { userId: next.id })
      .expect((res) => {
        expect([200, 201, 204]).toContain(res.status);
      });
    expect(await view(next, pub)).toMatchObject({
      plan: { id: 'seed' },
      isOwner: true,
      subscribers: { state: 'over', used: 5 },
    });
    expect(
      (await next.send('get', `${pub.path}/domains`).expect(200)).body.domains,
    ).toHaveLength(1);
    await sendPost(next, pub, await post(owner, pub)).expect(403);
    // The old owner is an Admin now and sees the new owner's plan, without the numbers.
    const old = await view(owner, pub);
    expect(old).toMatchObject({ plan: { id: 'seed' }, isOwner: false });
    expect(old.subscribers).not.toHaveProperty('used');
  });

  it('shows the owner everything, and the team only what matters to them', async () => {
    const { owner, pub } = await account('seed', 3);
    const full = await view(owner, pub);
    expect(full).toMatchObject({
      contactEmail: 'plans@example.test',
      subscribers: { used: 3, publications: 1, limit: 4, state: 'near' },
    });
    expect(full.plans.map(({ name }: { name: string }) => name)).toEqual([
      'Seed',
      'Tree',
      'Forest',
    ]);
    for (const role of ['ADMIN', 'EDITOR'] as const) {
      const who = await person();
      await join(pub, role, who);
      const seen = await view(who, pub);
      expect(Object.keys(seen).sort()).toEqual([
        'isOwner',
        'plan',
        'refused',
        'subscribers',
      ]);
      expect(seen.subscribers).toEqual({
        state: 'ok',
        limit: 4,
        message: null,
      });
      expect(seen.refused.ownWebsiteDomain).toContain('Tree');
    }
    const writer = await person();
    await join(pub, 'WRITER', writer);
    await writer.send('get', `${pub.path}/publinn-plan`).expect(403);
  });

  it('lets the lead set a plan, after a dry run', async () => {
    const { owner, pub } = await account(null, 5);
    const plans = on.get(PublinnPlansService);
    const input = {
      email: owner.email.toUpperCase(),
      planId: 'forest',
      subscriberLimit: 50,
    };
    const saved = () =>
      prisma.publinnAccountPlan.findUnique({ where: { userId: owner.id } });
    expect(await plans.assign(input, false)).toMatchObject({
      before: { id: 'seed' },
      after: { id: 'forest', subscriberLimit: 50 },
      used: 5,
    });
    expect(await saved()).toBeNull();
    await plans.assign(input, true);
    expect(await view(owner, pub)).toMatchObject({
      plan: { id: 'forest' },
      subscribers: { limit: 50, state: 'ok' },
    });
    await plans.assign({ email: owner.email, planId: 'tree' }, true);
    expect(await saved()).toMatchObject({
      planId: 'tree',
      subscriberLimit: null,
    });
    for (const [wrong, message] of [
      [{ email: 'nobody@example.test' }, 'No account'],
      [{ email: owner.email, planId: 'moss' }, 'seed, tree, forest'],
      [{ email: owner.email, planId: 'forest' }, '--subscribers'],
      [
        { email: owner.email, planId: 'tree', subscriberLimit: 9 },
        'fixed limit',
      ],
    ] as const)
      await expect(plans.assign(wrong, true)).rejects.toThrow(message);
  });
});
