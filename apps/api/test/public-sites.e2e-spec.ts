import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';

const runId = `pub${Date.now().toString(36)}`;

const style = {};
const body = (html: string) => ({
  root: { props: {} },
  content: [
    { type: 'BodyText', props: { id: 'p1', name: 'Text', style, html } },
  ],
});

describe('Public sites (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let cookie: string;
  let base: string;
  let slug: string;
  let pubId: string;

  const api = () => request(app.getHttpServer());
  const as = {
    get: (url: string) => api().get(url).set('Cookie', cookie),
    post: (url: string, data?: object) =>
      api().post(url).set('Cookie', cookie).send(data),
  };
  const site = (host: string) =>
    api().get(`/v1/public/sites?host=${encodeURIComponent(host)}`);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = setupApp(moduleRef.createNestApplication());
    await app.init();
    prisma = app.get(PrismaService);

    const res = await api()
      .post('/v1/auth/signup')
      .send({
        email: `owner@${runId}.test`,
        password: 'a-long-enough-password',
        name: 'Owner',
      })
      .expect(201);
    cookie = (res.headers['set-cookie'] as unknown as string[])
      .find((c) => c.startsWith('mb_access='))!
      .split(';')[0];
    const pub = await as
      .post('/v1/publications', { name: `${runId} Site` })
      .expect(201);
    pubId = pub.body.id;
    slug = pub.body.slug;
    base = `/v1/publications/${pubId}`;
  });

  afterAll(async () => {
    await prisma.publication.deleteMany({
      where: { slug: { startsWith: runId } },
    });
    await prisma.user.deleteMany({
      where: { email: { endsWith: `@${runId}.test` } },
    });
    await app.close();
  });

  it('answers 404 for hosts that are not sites, without saying why', async () => {
    for (const host of [
      'app.mailbudget.app',
      'localhost:3000',
      'nobody-here.mailbudget.app',
      'unknown.example.com',
    ]) {
      const res = await site(host).expect(404);
      expect(res.body.code).toBe('site_not_found');
    }
  });

  it('says a publication without a published website is not published yet', async () => {
    const res = await site(`${slug}.mailbudget.app`).expect(404);
    expect(res.body.code).toBe('site_not_published');
  });

  it('serves a published web post only after its website is published', async () => {
    const { body: publication } = await as
      .post('/v1/publications', { name: `${runId} Before launch` })
      .expect(201);
    const path = `/v1/publications/${publication.id}`;
    const { body: website } = await as.post(`${path}/website`).expect(201);
    const post = await as
      .post(`${path}/posts`, {
        title: 'Before website launch',
        body: body('<p>Not live yet</p>'),
      })
      .expect(201);
    await as
      .post(`${path}/posts/${post.body.id}/publish`, {
        version: post.body.version,
        email: false,
      })
      .expect(200);
    const postUrl = `/v1/public/sites/posts/${post.body.slug}?host=${publication.slug}.mailbudget.app`;
    const hidden = await api().get(postUrl).expect(404);
    expect(hidden.body.code).toBe('site_not_published');

    await as
      .post(`${path}/website/publish`, { revision: website.revision })
      .expect(200);
    const live = await api().get(postUrl).expect(200);
    expect(live.body.title).toBe('Before website launch');
  });

  it('serves the published website at <slug>.<root> and <slug>.localhost', async () => {
    const catalog = await as.get('/v1/templates?kind=website').expect(200);
    const cloudline = catalog.body.items.find(
      (t: { catalogKey: string }) => t.catalogKey === 'cloudline',
    );
    await as
      .post(`${base}/website/apply-template`, { templateId: cloudline.id })
      .expect(200);
    const { revision } = (await as.get(`${base}/website`).expect(200)).body;
    await as.post(`${base}/website/publish`, { revision }).expect(200);

    const res = await site(`${slug.toUpperCase()}.mailbudget.app:443`).expect(
      200,
    );
    expect(res.body).toMatchObject({
      publication: { id: pubId, slug },
      host: `${slug}.mailbudget.app`,
      redirectTo: null,
      website: { version: 1 },
      posts: [],
    });
    // The reply address starts as the owner's account email: never on the website.
    expect(res.text).not.toContain(`owner@${runId}.test`);
    expect(
      res.body.website.pages.map((p: { path: string }) => p.path),
    ).toContain('/');
    expect(res.body.website.parts).toHaveProperty('header');
    // Menu links copied from the template point at this site's own pages.
    const pageIds = new Set(
      res.body.website.pages.map((p: { id: string }) => p.id),
    );
    const linked = [
      ...JSON.stringify(res.body.website.parts.header).matchAll(
        /"pageId":"([^"]+)"/g,
      ),
    ].map((m) => m[1]);
    expect(linked.length).toBeGreaterThan(0);
    for (const id of linked) expect(pageIds.has(id)).toBe(true);
    await site(`${slug}.localhost:3000`).expect(200);
  });

  it('lists only published web posts, and serves one by slug', async () => {
    const created = await as
      .post(`${base}/posts`, {
        title: 'Hello readers',
        body: body('<p>Live</p>'),
      })
      .expect(201);
    const draft = await as
      .post(`${base}/posts`, { title: 'Secret draft', body: body('<p>No</p>') })
      .expect(201);
    await as
      .post(`${base}/posts/${created.body.id}/publish`, {
        version: created.body.version,
        email: false,
      })
      .expect(200);

    const res = await site(`${slug}.mailbudget.app`).expect(200);
    expect(res.body.posts.map((p: { title: string }) => p.title)).toEqual([
      'Hello readers',
    ]);
    const post = res.body.posts[0];
    expect(post).not.toHaveProperty('body');

    const one = await api()
      .get(`/v1/public/sites/posts/${post.slug}?host=${slug}.mailbudget.app`)
      .expect(200);
    expect(one.body).toMatchObject({ title: 'Hello readers', slug: post.slug });
    expect(JSON.stringify(one.body.body)).toContain('Live');

    await api()
      .get(
        `/v1/public/sites/posts/${draft.body.slug}?host=${slug}.mailbudget.app`,
      )
      .expect(404);
  });

  it('lets site hosts call the public routes, and only the app call the rest', async () => {
    const origin = `https://${slug}.mailbudget.app`;
    const preflight = (path: string) =>
      api()
        .options(path)
        .set('Origin', origin)
        .set('Access-Control-Request-Method', 'POST');
    const open = await preflight(`/v1/public/sites/${slug}/subscribe`);
    expect(open.headers['access-control-allow-origin']).toBe(origin);
    expect(open.headers['access-control-allow-credentials']).toBeUndefined();
    const closed = await preflight('/v1/publications');
    expect(closed.headers['access-control-allow-origin']).not.toBe(origin);
  });

  it('serves a verified custom domain, and sends the subdomain there', async () => {
    const hostname = `news.${runId}.example`;
    await prisma.domain.create({
      data: {
        publicationId: pubId,
        hostname,
        purpose: 'WEBSITE',
        status: 'PENDING',
      },
    });
    await site(hostname).expect(404); // not verified yet
    await prisma.domain.update({
      where: { hostname_purpose: { hostname, purpose: 'WEBSITE' } },
      data: { status: 'VERIFIED', verifiedAt: new Date() },
    });

    const res = await site(hostname).expect(200);
    expect(res.body).toMatchObject({ host: hostname, redirectTo: null });
    const sub = await site(`${slug}.mailbudget.app`).expect(200);
    expect(sub.body.redirectTo).toBe(hostname);
  });
});
