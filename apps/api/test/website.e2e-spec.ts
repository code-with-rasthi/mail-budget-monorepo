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

  it('lists Cloudline in the website catalog', async () => {
    const res = await as(dee).get('/v1/templates?kind=website').expect(200);
    const cloudline = res.body.items.find(
      (t: { catalogKey: string }) => t.catalogKey === 'cloudline',
    );
    expect(cloudline).toMatchObject({ kind: 'WEB', name: 'Cloudline' });
    expect(cloudline.allowedBlockTypes.page).toContain('ArticleBody');
    cloudlineId = cloudline.id;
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

  it('another publication cannot see this website', async () => {
    const eve = await signUp('eve');
    await as(eve).get(`${base}/website`).expect(404);
  });
});
