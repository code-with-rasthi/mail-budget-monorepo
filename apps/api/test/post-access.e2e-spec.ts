import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import type { Env } from '../src/config/env.js';
import { StripeGateway } from '../src/payments/stripe-gateway.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';

const runId = `acc${Date.now().toString(36)}`;
const SECRET = 'HIDDENPART';
const body = {
  root: { props: {} },
  content: [
    ['p1', 'The public opening.'],
    ['p2', 'word '.repeat(80)],
    ['p3', SECRET],
  ].map(([id, html]) => ({ type: 'BodyText', props: { id, name: 'Text', style: {}, html: `<p>${html}</p>` } })),
};

/** Switched on, and never asked anything here. */
class StripeOn extends StripeGateway {
  constructor() {
    super({ get: () => 'sk_test_only_for_tests' } as unknown as ConfigService<Env, true>);
  }
}

describe('Who can read a post (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let owner: string;
  let contributor: string;
  let slug: string;
  let pubId: string;
  let base: string;
  let host: string;

  const api = () => request(app.getHttpServer());
  const call = (cookie: string, method: 'get' | 'post' | 'patch', url: string, data?: object) =>
    api()[method](url).set('Cookie', cookie).send(data);
  async function account(name: string) {
    const res = await api()
      .post('/v1/auth/signup')
      .send({ email: `${name}@${runId}.test`, password: 'a-long-enough-password', name })
      .expect(201);
    const cookie = (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('mb_access='))!;
    const user = await prisma.user.findUniqueOrThrow({ where: { email: `${name}@${runId}.test` } });
    return { cookie: cookie.split(';')[0], id: user.id };
  }
  const create = async (data: object) =>
    (await call(owner, 'post', `${base}/posts`, { title: `Post ${Math.random()}`, body, ...data }).expect(201)).body;
  const publish = (post: { id: string; version: number }) =>
    call(owner, 'post', `${base}/posts/${post.id}/publish`, { version: post.version, email: false });
  const read = (postSlug: string) => api().get(`/v1/public/sites/posts/${postSlug}?host=${host}`);
  const plan = (status: 'LIVE' | 'DRAFT') => prisma.paidPlan.updateMany({ where: { publicationId: pubId }, data: { status } });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .overrideProvider(StripeGateway)
      .useValue(new StripeOn())
      .compile();
    app = setupApp(moduleRef.createNestApplication({ bodyParser: false }));
    await app.init();
    prisma = app.get(PrismaService);

    const ada = await account('owner');
    const cy = await account('contributor');
    owner = ada.cookie;
    contributor = cy.cookie;
    const pub = (await call(owner, 'post', '/v1/publications', { name: `${runId} Site` }).expect(201)).body;
    pubId = pub.id;
    slug = pub.slug;
    host = `${slug}.mailbudget.app`;
    base = `/v1/publications/${pubId}`;
    await prisma.publicationMember.create({ data: { publicationId: pubId, userId: cy.id, role: 'WRITER' } });
    await prisma.stripeAccount.create({
      data: { userId: ada.id, stripeAccountId: `acct_${runId}`, country: 'US', checkedAt: new Date(), status: 'READY' },
    });
    await prisma.paidPlan.create({
      data: { publicationId: pubId, name: 'Plus', monthlyCents: 800, yearlyCents: 8000, status: 'LIVE' },
    });
    const catalog = await call(owner, 'get', '/v1/templates?kind=website').expect(200);
    const template = catalog.body.items.find((t: { catalogKey: string }) => t.catalogKey === 'cloudline');
    await call(owner, 'post', `${base}/website/apply-template`, { templateId: template.id }).expect(200);
    const { revision } = (await call(owner, 'get', `${base}/website`).expect(200)).body;
    await call(owner, 'post', `${base}/website/publish`, { revision }).expect(200);
  });
  afterEach(() => plan('LIVE'));
  afterAll(async () => {
    const mine = { email: { endsWith: `@${runId}.test` } };
    await prisma.publication.deleteMany({ where: { slug: { startsWith: runId } } });
    await prisma.stripeAccount.deleteMany({ where: { user: mine } });
    await prisma.user.deleteMany({ where: mine });
    await app.close();
  });

  it('is free for everyone unless someone chooses otherwise', async () => {
    const post = await create({});
    expect(post.audience).toBe('EVERYONE');
    await publish(post).expect(200);
    const res = await read(post.slug).expect(200);
    expect(res.body).toMatchObject({ audience: 'EVERYONE', locked: false });
    expect(res.text).toContain(SECRET);
  });

  it.each(['FREE', 'PAID'])('gives strangers only the opening of a %s post, everywhere', async (audience) => {
    const post = await create({ audience });
    await publish(post).expect(200);
    const one = await read(post.slug).expect(200);
    expect(one.body).toMatchObject({ audience, locked: true });
    expect(one.text).toContain('The public opening.');
    expect(one.text).not.toContain(SECRET);
    const site = await api().get(`/v1/public/sites?host=${host}`).expect(200);
    expect(site.body.posts).toContainEqual(expect.objectContaining({ id: post.id, audience }));
    expect(site.text).not.toContain(SECRET);
  });

  it('tells the editor whether Paid can be chosen', async () => {
    const choices = async () => (await call(owner, 'get', `${base}/posts/access`).expect(200)).body;
    expect(await choices()).toEqual({ paidPlanForSale: true });
    await plan('DRAFT');
    expect(await choices()).toEqual({ paidPlanForSale: false });
  });

  it('follows the published copy, not the draft', async () => {
    const post = await create({ audience: 'PAID' });
    await publish(post).expect(200);
    const draft = (await call(owner, 'patch', `${base}/posts/${post.id}`, { version: post.version, audience: 'EVERYONE' }).expect(200)).body;
    expect(draft).toMatchObject({ audience: 'EVERYONE', published: { audience: 'PAID' }, hasUnpublishedChanges: true });
    expect((await read(post.slug).expect(200)).text).not.toContain(SECRET);
    await publish(draft).expect(200);
    expect((await read(post.slug).expect(200)).text).toContain(SECRET);
  });

  it('needs a plan on sale to make a post paid', async () => {
    const paid = await create({ audience: 'PAID' });
    const free = await create({});
    await plan('DRAFT');
    const refused = { code: 'paid_plan_required' };
    expect((await call(owner, 'post', `${base}/posts`, { title: 'No', audience: 'PAID' }).expect(409)).body).toMatchObject(refused);
    const change = { version: free.version, audience: 'PAID' };
    expect((await call(owner, 'patch', `${base}/posts/${free.id}`, change).expect(409)).body).toMatchObject(refused);
    // Chosen while there was a plan, published or sent after it went away.
    expect((await publish(paid).expect(409)).body).toMatchObject(refused);
    const later = { version: paid.version, audience: 'EVERYONE', scheduledAt: new Date(Date.now() + 86_400_000).toISOString(), timeZone: 'UTC' };
    expect((await call(owner, 'post', `${base}/posts/${paid.id}/send`, later).expect(409)).body).toMatchObject(refused);
    // Signing in needs no plan.
    await create({ audience: 'FREE' });
  });

  it('keeps a paid post locked, and correctable, after the last plan goes away', async () => {
    const post = await create({ audience: 'PAID' });
    await publish(post).expect(200);
    await plan('DRAFT');
    const draft = (await call(owner, 'patch', `${base}/posts/${post.id}`, { version: post.version, title: 'Fixed typo' }).expect(200)).body;
    await publish(draft).expect(200);
    const res = await read(post.slug).expect(200);
    expect(res.body).toMatchObject({ title: 'Fixed typo', locked: true });
    expect(res.text).not.toContain(SECRET);
  });

  it('is not up to contributors', async () => {
    await call(contributor, 'post', `${base}/posts`, { title: 'Mine', audience: 'FREE' }).expect(403);
    const { body: mine } = await call(contributor, 'post', `${base}/posts`, { title: 'Mine' }).expect(201);
    await call(contributor, 'patch', `${base}/posts/${mine.id}`, { version: mine.version, audience: 'FREE' }).expect(403);
  });

  it('keeps a locked post’s address taken', async () => {
    const first = await create({ audience: 'FREE' });
    await publish(first).expect(200);
    const renamed = (await call(owner, 'patch', `${base}/posts/${first.id}`, { version: first.version, slug: `moved-${runId}` }).expect(200)).body;
    const second = await create({ slug: first.slug });
    expect((await publish(second).expect(409)).body.code).toBe('published_slug_taken');
    await publish(renamed).expect(200);
    await publish(second).expect(200);
  });

  it('hides posts published before this was saved with them', async () => {
    const post = await create({});
    await publish(post).expect(200);
    await prisma.postVersion.updateMany({ where: { postId: post.id }, data: { audience: null } });
    await read(post.slug).expect(404);
  });
});
