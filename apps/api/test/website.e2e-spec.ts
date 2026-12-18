import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';

const runId = `web${Date.now().toString(36)}`;

interface TestUser {
  id: string;
  email: string;
  cookie: string;
}

interface Snapshot {
  pages: { path: string; title: string; data: { content: unknown[] } }[];
  parts: { header: unknown; footer: unknown; articleLayout: unknown };
}

const style = {};
const heading = (id: string, text: string) => ({
  type: 'Heading',
  props: { id, style, text },
});

describe('Website (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let ada: TestUser; // owner
  let dee: TestUser; // writer
  let base: string;
  let cloudlineId: string;

  const as = (user: TestUser) => ({
    get: (url: string) =>
      request(app.getHttpServer()).get(url).set('Cookie', user.cookie),
    post: (url: string, data?: object) =>
      request(app.getHttpServer())
        .post(url)
        .set('Cookie', user.cookie)
        .send(data),
    put: (url: string, data: object) =>
      request(app.getHttpServer())
        .put(url)
        .set('Cookie', user.cookie)
        .send(data),
    patch: (url: string, data: object) =>
      request(app.getHttpServer())
        .patch(url)
        .set('Cookie', user.cookie)
        .send(data),
    delete: (url: string) =>
      request(app.getHttpServer()).delete(url).set('Cookie', user.cookie),
  });

  async function signUp(name: string): Promise<TestUser> {
    const email = `${name}@${runId}.test`;
    const res = await request(app.getHttpServer())
      .post('/v1/auth/signup')
      .send({ email, password: 'a-long-enough-password', name })
      .expect(201);
    const access = (res.headers['set-cookie'] as unknown as string[]).find(
      (c) => c.startsWith('mb_access='),
    )!;
    return { id: res.body.id, email, cookie: access.split(';')[0] };
  }

  const overview = async () =>
    (await as(ada).get(`${base}/website`).expect(200)).body;
  const live = async (): Promise<Snapshot> => {
    const v = await prisma.websiteVersion.findFirstOrThrow({
      where: { website: { publication: { slug: { startsWith: runId } } } },
      orderBy: { createdAt: 'desc' },
    });
    return v.snapshot as unknown as Snapshot;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = setupApp(moduleRef.createNestApplication());
    await app.init(); // seeds the catalog
    prisma = app.get(PrismaService);
    [ada, dee] = await Promise.all(['ada', 'dee'].map(signUp));
    const pub = await as(ada)
      .post('/v1/publications', { name: `${runId} Site` })
      .expect(201);
    base = `/v1/publications/${pub.body.id}`;
    const invite = await as(ada)
      .post(`${base}/invitations`, { email: dee.email, role: 'WRITER' })
      .expect(201);
    await as(dee)
      .post('/v1/invitations/accept', {
        token: new URL(invite.body.acceptUrl).pathname.split('/').pop(),
      })
      .expect(200);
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

  it('lists Aera, Cloudline, Forma, and Logoipsum in the website catalog', async () => {
    const res = await as(dee).get('/v1/templates?kind=website').expect(200);
    expect(res.body.items.map((template: { catalogKey: string }) => template.catalogKey).sort())
      .toEqual(['aera', 'cloudline', 'forma', 'logoipsum']);
    const aera = res.body.items.find(
      (t: { catalogKey: string }) => t.catalogKey === 'aera',
    );
    expect(aera).toMatchObject({ kind: 'WEB', name: 'Aera' });
    const { body: aeraTemplate } = await as(dee).get(`/v1/templates/${aera.id}`).expect(200);
    expect(aeraTemplate.website.pages.map((page: { path: string }) => page.path)).toEqual([
      '/', '/newsletter', '/about', '/contact', '/privacy', '/advertise',
    ]);
    const { body: aeraPublication } = await as(ada)
      .post('/v1/publications', { name: `${runId} Aera` })
      .expect(201);
    const { body: applied } = await as(ada)
      .post(`/v1/publications/${aeraPublication.id}/website/apply-template`, { templateId: aera.id })
      .expect(200);
    expect(applied.pages.map((page: { path: string }) => page.path)).toEqual([
      '/', '/newsletter', '/about', '/contact', '/privacy', '/advertise',
    ]);
    const cloudline = res.body.items.find(
      (t: { catalogKey: string }) => t.catalogKey === 'cloudline',
    );
    expect(cloudline).toMatchObject({ kind: 'WEB', name: 'Cloudline' });
    expect(cloudline.allowedBlockTypes.page).toContain('ArticleBody');
    cloudlineId = cloudline.id;

    const logoipsum = res.body.items.find(
      (t: { catalogKey: string }) => t.catalogKey === 'logoipsum',
    );
    expect(logoipsum).toMatchObject({ kind: 'WEB', name: 'Logoipsum' });
    const { body } = await as(dee).get(`/v1/templates/${logoipsum.id}`).expect(200);
    expect(body.website.pages.map((page: { path: string }) => page.path)).toEqual([
      '/', '/about', '/newsletter', '/contact', '/privacy', '/advertise',
    ]);
  });

  it('applies Forma as a separate website and saves edits to its team carousel', async () => {
    const { body: catalog } = await as(ada).get('/v1/templates?kind=website').expect(200);
    const forma = catalog.items.find((item: { catalogKey: string }) => item.catalogKey === 'forma');
    expect(forma).toMatchObject({ name: 'Forma', kind: 'WEB' });
    expect(forma.allowedBlockTypes.page).toContain('TeamCarousel');

    const { body: publication } = await as(ada)
      .post('/v1/publications', { name: `${runId} Forma` })
      .expect(201);
    const website = `/v1/publications/${publication.id}/website`;
    const { body: applied } = await as(ada)
      .post(`${website}/apply-template`, { templateId: forma.id })
      .expect(200);
    expect(applied.pages.map((page: { path: string }) => page.path)).toEqual([
      '/', '/journal', '/about', '/advertise', '/contact', '/privacy',
    ]);

    const about = applied.pages.find((page: { path: string }) => page.path === '/about');
    const pageUrl = `${website}/pages/${about.id}`;
    const { body: page } = await as(ada).get(pageUrl).expect(200);
    const carousel = page.data.content
      .flatMap((block: { props: { content?: { type: string }[] } }) => block.props.content ?? [])
      .find((block: { type: string }) => block.type === 'TeamCarousel');
    expect(carousel.props.items[2].name).toBe('Alexander Morgan');
    carousel.props.items[2].role = 'Editorial director';
    await as(ada).patch(pageUrl, { version: page.version, data: page.data }).expect(200);
    const { body: saved } = await as(ada).get(pageUrl).expect(200);
    expect(saved.data).toEqual(page.data);
  });

  it('creates a blank unpublished website once and keeps the saved draft on retry', async () => {
    await as(dee).post(`${base}/website`).expect(403);
    const { body: publication } = await as(ada)
      .post('/v1/publications', { name: `${runId} Blank Site` })
      .expect(201);
    const owner = `/v1/publications/${publication.id}/website`;
    const attempts = await Promise.all([as(ada).post(owner), as(ada).post(owner)]);
    expect(attempts.map(({ status }) => status).sort()).toEqual([201, 409]);

    const { body: website } = await as(ada).get(owner).expect(200);
    expect(website).toMatchObject({ template: null, published: null, hasUnpublishedChanges: true });
    expect(website.pages).toMatchObject([{ title: 'Home', path: '/', type: 'HOME' }]);
    const home = `${owner}/pages/${website.pages[0].id}`;
    const { body: page } = await as(ada).get(home).expect(200);
    expect(page.data.content.map(({ type }: { type: string }) => type)).toEqual([
      'SitePart', 'Section', 'SitePart',
    ]);
    expect(page.data.content[1].props.content).toEqual([]);
    for (const part of ['header', 'footer']) {
      const { body } = await as(ada).get(`${owner}/parts/${part}`).expect(200);
      expect(body.data.content).toEqual([]);
    }
    const { body: article } = await as(ada).get(`${owner}/parts/article-layout`).expect(200);
    expect(article.data.content.map(({ type }: { type: string }) => type)).toContain('ArticleBody');
    await as(ada).patch(home, { version: page.version, data: page.data }).expect(200);
    await as(ada).post(owner).expect(409);
    expect((await as(ada).get(home).expect(200)).body.version).toBe(page.version + 1);
    await request(app.getHttpServer())
      .get('/v1/public/sites').query({ host: `${publication.slug}.mailbudget.app` }).expect(404);
  });

  it('has no website until a template is applied', async () => {
    const res = await as(ada).get(`${base}/website`).expect(404);
    expect(res.body.code).toBe('website_not_found');
  });

  it('writers cannot apply templates', async () => {
    await as(dee)
      .post(`${base}/website/apply-template`, { templateId: cloudlineId })
      .expect(403);
  });

  it('applying Cloudline copies its pages and parts (without the QA page)', async () => {
    const catalog = await as(ada)
      .get(`/v1/templates/${cloudlineId}`)
      .expect(200);
    const res = await as(ada)
      .post(`${base}/website/apply-template`, { templateId: cloudlineId })
      .expect(200);
    expect(res.body).toMatchObject({
      template: { catalogKey: 'cloudline', version: catalog.body.version },
      published: null,
      hasUnpublishedChanges: true,
    });
    const paths = res.body.pages.map((p: { path: string }) => p.path);
    expect(paths).toEqual([
      '/',
      '/about',
      '/newsletter',
      '/services',
      '/advertise',
      '/sponsor',
      '/contact',
      '/privacy',
    ]);
    expect(res.body.pages[0].type).toBe('HOME');
    expect(res.body.parts.map((p: { part: string }) => p.part).sort()).toEqual([
      'article-layout',
      'footer',
      'header',
    ]);
  });

  it('applying again needs replace: true', async () => {
    const res = await as(ada)
      .post(`${base}/website/apply-template`, { templateId: cloudlineId })
      .expect(409);
    expect(res.body.code).toBe('website_exists');
  });

  it('only accepts website templates', async () => {
    const email = await as(ada).get('/v1/templates?kind=email').expect(200);
    const res = await as(ada)
      .post(`${base}/website/apply-template`, {
        templateId: email.body.items[0].id,
        replace: true,
      })
      .expect(400);
    expect(res.body.code).toBe('invalid_template');
  });

  describe('pages', () => {
    let aboutId: string;
    let homeId: string;

    beforeAll(async () => {
      const o = await overview();
      aboutId = o.pages.find((p: { path: string }) => p.path === '/about').id;
      homeId = o.pages.find((p: { path: string }) => p.path === '/').id;
    });

    it('any member can read a page with its document', async () => {
      const res = await as(dee)
        .get(`${base}/website/pages/${aboutId}`)
        .expect(200);
      expect(res.body).toMatchObject({
        title: 'About',
        path: '/about',
        version: 1,
      });
      expect(res.body.data.content.length).toBeGreaterThan(0);
    });

    it('saves with the current version; a stale save gets the latest page', async () => {
      const page = (await as(ada).get(`${base}/website/pages/${aboutId}`)).body;
      const data = {
        ...page.data,
        content: [heading('h1', 'About us'), ...page.data.content],
      };
      const saved = await as(ada)
        .patch(`${base}/website/pages/${aboutId}`, {
          version: 1,
          data,
          title: 'About us',
        })
        .expect(200);
      expect(saved.body).toMatchObject({ version: 2, title: 'About us' });

      const stale = await as(ada)
        .patch(`${base}/website/pages/${aboutId}`, {
          version: 1,
          title: 'Nope',
        })
        .expect(409);
      expect(stale.body).toMatchObject({
        code: 'version_conflict',
        details: { currentVersion: 2 },
      });
      expect(stale.body.details.current.title).toBe('About us');
    });

    it('validates documents and URLs', async () => {
      const bad = {
        root: { props: {} },
        content: [
          { type: 'Image', props: { id: 'i', style, src: 'javascript:x' } },
        ],
      };
      const res = await as(ada)
        .patch(`${base}/website/pages/${aboutId}`, { version: 2, data: bad })
        .expect(400);
      expect(res.body.fieldErrors[0].path).toBe('data.content.0.props.src');

      await as(ada)
        .patch(`${base}/website/pages/${aboutId}`, {
          version: 2,
          path: '/contact',
        })
        .expect(409);
      await as(ada)
        .patch(`${base}/website/pages/${aboutId}`, {
          version: 2,
          path: '/admin',
        })
        .expect(400);
      await as(ada)
        .patch(`${base}/website/pages/${homeId}`, {
          version: 1,
          path: '/start',
        })
        .expect(400);
    });

    it('creates pages with a free URL, or as a copy', async () => {
      const blank = await as(ada)
        .post(`${base}/website/pages`, { title: 'About' })
        .expect(201);
      expect(blank.body).toMatchObject({
        path: '/about-2',
        data: { content: [] },
      });

      const copy = await as(ada)
        .post(`${base}/website/pages`, {
          title: 'Team',
          copyFromPageId: aboutId,
        })
        .expect(201);
      expect(copy.body.path).toBe('/team');
      expect(copy.body.data.content[0].props.text).toBe('About us');
      await as(ada)
        .delete(`${base}/website/pages/${blank.body.id}`)
        .expect(204);
    });

    it('cannot delete the home page', async () => {
      const res = await as(ada)
        .delete(`${base}/website/pages/${homeId}`)
        .expect(409);
      expect(res.body.code).toBe('cannot_delete_home');
    });

    it('reorders pages', async () => {
      const ids = (await overview()).pages.map((p: { id: string }) => p.id);
      const res = await as(ada)
        .put(`${base}/website/pages/order`, { pageIds: [...ids].reverse() })
        .expect(200);
      expect(res.body.pages.map((p: { id: string }) => p.id)).toEqual(
        [...ids].reverse(),
      );
      await as(ada)
        .put(`${base}/website/pages/order`, { pageIds: ids.slice(1) })
        .expect(400);
      await as(ada)
        .put(`${base}/website/pages/order`, { pageIds: ids })
        .expect(200);
    });

    it('writers cannot change pages', async () => {
      await as(dee)
        .patch(`${base}/website/pages/${aboutId}`, { version: 2, title: 'x' })
        .expect(403);
      await as(dee).post(`${base}/website/pages`, { title: 'x' }).expect(403);
    });
  });

  describe('parts', () => {
    it('saves the header with its own version', async () => {
      const header = (
        await as(dee).get(`${base}/website/parts/header`).expect(200)
      ).body;
      expect(header).toMatchObject({ part: 'header', version: 1 });
      const data = {
        ...header.data,
        content: [heading('hh', 'NEW HEADER'), ...header.data.content],
      };
      const res = await as(ada)
        .put(`${base}/website/parts/header`, { version: 1, data })
        .expect(200);
      expect(res.body.version).toBe(2);
      await as(ada)
        .put(`${base}/website/parts/header`, { version: 1, data })
        .expect(409);
      await as(ada).get(`${base}/website/parts/sidebar`).expect(400);
    });
  });

  describe('publishing', () => {
    it('publishes every draft together as version 1', async () => {
      const before = await overview();
      const stale = await as(ada)
        .post(`${base}/website/publish`, { revision: before.revision - 1 })
        .expect(409);
      expect(stale.body).toMatchObject({
        code: 'version_conflict',
        details: { currentRevision: before.revision },
      });

      const res = await as(ada)
        .post(`${base}/website/publish`, { revision: before.revision })
        .expect(200);
      expect(res.body).toMatchObject({
        revision: before.revision,
        hasUnpublishedChanges: false,
        published: { number: 1, sourceRevision: before.revision },
      });
      expect(res.body.firstPublishedAt).not.toBeNull();

      const snapshot = await live();
      expect(snapshot.pages.map((p) => p.path)).toContain('/team');
      expect(JSON.stringify(snapshot.parts.header)).toContain('NEW HEADER');
      expect(snapshot.parts.articleLayout).not.toBeNull();
    });

    it('publishing the same revision again changes nothing', async () => {
      const o = await overview();
      const res = await as(ada)
        .post(`${base}/website/publish`, { revision: o.revision })
        .expect(200);
      expect(res.body.published.number).toBe(1);
    });

    it('later edits stay in drafts until published again', async () => {
      const o = await overview();
      const team = o.pages.find((p: { path: string }) => p.path === '/team');
      await as(ada).delete(`${base}/website/pages/${team.id}`).expect(204);
      const after = await overview();
      expect(after.hasUnpublishedChanges).toBe(true);
      expect((await live()).pages.map((p) => p.path)).toContain('/team');

      await as(ada)
        .post(`${base}/website/publish`, { revision: after.revision })
        .expect(200);
      expect((await live()).pages.map((p) => p.path)).not.toContain('/team');
      const versions = await as(dee)
        .get(`${base}/website/versions`)
        .expect(200);
      expect(
        versions.body.items.map((v: { number: number }) => v.number),
      ).toEqual([2, 1]);
    });

    it('replacing with the template resets drafts but keeps the live site', async () => {
      const res = await as(ada)
        .post(`${base}/website/apply-template`, {
          templateId: cloudlineId,
          replace: true,
        })
        .expect(200);
      expect(res.body).toMatchObject({
        hasUnpublishedChanges: true,
        published: { number: 2 },
      });
      const header = (await as(ada).get(`${base}/website/parts/header`)).body;
      expect(JSON.stringify(header.data)).not.toContain('NEW HEADER');
      expect(JSON.stringify((await live()).parts.header)).toContain(
        'NEW HEADER',
      );
    });

    it('writers cannot publish', async () => {
      const o = await overview();
      await as(dee)
        .post(`${base}/website/publish`, { revision: o.revision })
        .expect(403);
    });
  });

  it('serves a published Logoipsum website and only its public post snapshots to signed-out readers', async () => {
    const { body: publication } = await as(ada)
      .post('/v1/publications', { name: `${runId} Public Logoipsum` })
      .expect(201);
    const owner = `/v1/publications/${publication.id}`;
    const host = `${publication.slug}.mailbudget.app`;
    const publicSite = () => request(app.getHttpServer()).get('/v1/public/sites').query({ host });
    const publicArticle = (slug: string, on = host) =>
      request(app.getHttpServer()).get(`/v1/public/sites/posts/${slug}`).query({ host: on });
    const { body: catalog } = await as(ada).get('/v1/templates?kind=website').expect(200);
    const template = catalog.items.find((item: { catalogKey: string }) => item.catalogKey === 'logoipsum');
    const { body: draft } = await as(ada)
      .post(`${owner}/website/apply-template`, { templateId: template.id })
      .expect(200);
    await publicSite().expect(404);
    await as(ada).post(`${owner}/website/publish`, { revision: draft.revision }).expect(200);

    const body = {
      root: { props: {} },
      content: [{
        type: 'BodyText',
        props: { id: 'public-story', html: '<p>Published body from PostgreSQL</p>', style: {} },
      }],
    };
    const create = (title: string, slug: string, publishOnWeb = true) =>
      as(ada).post(`${owner}/posts`, { title, slug, body, publishOnWeb }).expect(201);
    const { body: story } = await create('Published story', 'published-story');
    const { body: emailOnly } = await create('Email only story', 'email-only', false);
    await create('Private draft', 'private-draft');
    const publish = (id: string, version: number) =>
      as(ada).post(`${owner}/posts/${id}/publish`, { version }).expect(200);
    const { body: livePost } = await publish(story.id, story.version);
    await publish(emailOnly.id, emailOnly.version);

    const site = (await publicSite().expect(200)).body;
    const page = (path: string) =>
      site.website.pages.find((candidate: { path: string }) => candidate.path === path);
    expect(page('/').title).toBe('Logoipsum Home');
    expect(page('/newsletter').title).toBe('Newsletter archive');
    expect(site.posts.map((post: { slug: string }) => post.slug)).toEqual(['published-story']);
    expect(site.posts[0]).not.toHaveProperty('body');
    expect(site.posts[0]).not.toHaveProperty('emailLayout');
    expect(JSON.stringify(site.website.parts.header)).toContain(`"pageId":"${page('/about').id}"`);

    const { body: edited } = await as(ada).patch(`${owner}/posts/${story.id}`, {
      version: livePost.version,
      slug: 'unpublished-rename',
      title: 'A private edit',
      publishOnWeb: false,
    }).expect(200);
    const article = (await publicArticle('published-story').expect(200)).body;
    expect(article).toMatchObject({ title: 'Published story', body });
    expect(article).not.toHaveProperty('emailLayout');
    await publicArticle('unpublished-rename').expect(404);
    await publicArticle('email-only').expect(404);
    await publicArticle('private-draft').expect(404);
    await publicArticle('published-story', `${runId}-site.mailbudget.app`).expect(404);
    await publish(story.id, edited.version);
    await publicArticle('published-story').expect(404);
    await publicArticle('unpublished-rename').expect(404);
  });

  it('records anonymous website signups once per publication and protects the subscriber list', async () => {
    const { body: publication } = await as(ada)
      .post('/v1/publications', { name: `${runId} Signup Logoipsum` })
      .expect(201);
    const owner = `/v1/publications/${publication.id}`;
    const list = `${owner}/subscribers`;
    const subscribe = (email: string) => request(app.getHttpServer())
      .post(`/v1/public/sites/${publication.slug}/subscribe`).send({ email });
    const { body: catalog } = await as(ada).get('/v1/templates?kind=website').expect(200);
    const template = catalog.items.find((item: { catalogKey: string }) => item.catalogKey === 'logoipsum');
    const { body: draft } = await as(ada)
      .post(`${owner}/website/apply-template`, { templateId: template.id }).expect(200);
    await subscribe('reader@example.test').expect(404);
    await as(ada).post(`${owner}/website/publish`, { revision: draft.revision }).expect(200);
    await subscribe('invalid').expect(400);
    await as(ada).put(`${owner}/welcome-email`, {
      enabled: true, subject: 'Welcome', body: 'Thanks for subscribing.',
    }).expect(200);

    await Promise.all([
      subscribe(' Reader@Example.Test ').expect(204),
      subscribe('reader@example.test').expect(204),
    ]);

    expect(await prisma.emailSend.count({ where: { publicationId: publication.id } })).toBe(0);
    await request(app.getHttpServer()).get(list).expect(401);
    await as(dee).get(list).expect(404);
    await as(dee).get(`${base}/subscribers`).expect(403);
    expect((await as(ada).get(`${base}/subscribers`).expect(200)).body.total).toBe(0);
    const { body: readers } = await as(ada).get(list).query({ tier: 'FREE', limit: 1 }).expect(200);
    expect(readers.total).toBe(1);
    expect(readers.items).toHaveLength(1);
    expect(readers.items[0]).toMatchObject({
      email: 'reader@example.test', status: 'ACTIVE', source: 'WEBSITE', tier: 'FREE',
    });
    expect((await as(ada).get(list).query({ tier: 'PAID' }).expect(200)).body.items).toEqual([]);

    await prisma.subscriber.update({
      where: { id: readers.items[0].id },
      data: { status: 'UNSUBSCRIBED' },
    });
    await subscribe('reader@example.test').expect(204);
    expect((await as(ada).get(list).expect(200)).body.items[0].status).toBe('UNSUBSCRIBED');

    await prisma.subscriber.create({
      data: {
        publicationId: publication.id,
        email: 'older-reader@example.test',
        subscribedAt: new Date(Date.now() - 60 * 86_400_000),
      },
    });
    await as(dee).get(`${base}/subscribers/summary`).expect(403);
    const { body: summary } = await as(ada).get(`${list}/summary`).expect(200);
    expect(summary).toMatchObject({ active: 1, total: 2 });
    const counts = (period: string): number[] =>
      summary.growth[period].map(({ count }: { count: number }) => count);
    expect(counts('30d')).toHaveLength(30);
    expect(counts('90d')).toHaveLength(13);
    expect(counts('12m')).toHaveLength(12);
    expect(counts('30d').filter(Boolean)).toEqual([1]);
    expect(counts('90d').filter(Boolean)).toEqual([1, 1]);
    expect(counts('12m').filter(Boolean)).toEqual([1, 1]);
    const otherSummary = await as(ada).get(`${base}/subscribers/summary`).expect(200);
    expect(otherSummary.body).toMatchObject({ active: 0, total: 0 });
  });

  it('another publication cannot see this website', async () => {
    const eve = await signUp('eve');
    await as(eve).get(`${base}/website`).expect(404);
  });
});
