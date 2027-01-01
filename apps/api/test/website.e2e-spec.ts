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
    await prisma.user.update({ where: { id: dee.id }, data: { emailVerifiedAt: new Date() } });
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

  it('lists the built-in website designs in the catalog', async () => {
    const res = await as(dee).get('/v1/templates?kind=website').expect(200);
    expect(res.body.items.map((template: { catalogKey: string }) => template.catalogKey).sort())
      .toEqual(['aera', 'avenue', 'cloudline', 'daily-edit', 'forma', 'journia', 'logoipsum', 'noma', 'veeera']);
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

  it('applies The Daily Edit with editable archive settings and shared parts', async () => {
    const { body: catalog } = await as(ada).get('/v1/templates?kind=website').expect(200);
    const template = catalog.items.find((item: { catalogKey: string }) => item.catalogKey === 'daily-edit');
    expect(template).toMatchObject({ name: 'The Daily Edit', kind: 'WEB' });
    const { body: publication } = await as(ada)
      .post('/v1/publications', { name: `${runId} Daily Edit` })
      .expect(201);
    const website = `/v1/publications/${publication.id}/website`;
    const { body: applied } = await as(ada)
      .post(`${website}/apply-template`, { templateId: template.id })
      .expect(200);
    expect(applied.pages.map((page: { path: string }) => page.path)).toEqual([
      '/', '/newsletter', '/services', '/about', '/advertise',
    ]);
    expect(applied.parts.map((part: { part: string }) => part.part).sort()).toEqual([
      'article-layout', 'footer', 'header',
    ]);
    const { body: archive } = await as(ada).get(`${website}/pages/${applied.pages[1].id}`).expect(200);
    expect(archive.data.content[2].props.content[0].props.content[0].props.content[0]).toMatchObject({
      type: 'Posts', props: { layout: 'alternating', dataSource: 'shared-demo', archive: { showSearch: true, showLoadMore: true } },
    });
  });

  it('applies Avenue with its editable hero and shared layouts', async () => {
    const { body: catalog } = await as(ada).get('/v1/templates?kind=website').expect(200);
    const avenue = catalog.items.find((item: { catalogKey: string }) => item.catalogKey === 'avenue');
    expect(avenue).toMatchObject({ name: 'Avenue', kind: 'WEB' });
    const { body: publication } = await as(ada)
      .post('/v1/publications', { name: `${runId} Avenue` })
      .expect(201);
    const website = `/v1/publications/${publication.id}/website`;
    const { body: applied } = await as(ada)
      .post(`${website}/apply-template`, { templateId: avenue.id })
      .expect(200);
    expect(applied.pages.map((page: { path: string }) => page.path)).toEqual([
      '/', '/newsletter', '/advertise', '/about', '/contact', '/privacy',
    ]);
    expect(applied.parts.map((part: { part: string }) => part.part).sort()).toEqual([
      'article-layout', 'footer', 'header',
    ]);
    const { body: home } = await as(ada).get(`${website}/pages/${applied.pages[0].id}`).expect(200);
    expect(home.data.content[1].props.content).toContainEqual(expect.objectContaining({
      type: 'Carousel',
      props: expect.objectContaining({
        source: 'posts',
        dataSource: 'shared-demo',
        settings: expect.objectContaining({ layout: 'arc' }),
      }),
    }));
  });

  it('applies Noma with a separate editable archive and shared parts', async () => {
    const { body: catalog } = await as(ada).get('/v1/templates?kind=website').expect(200);
    const template = catalog.items.find((item: { catalogKey: string }) => item.catalogKey === 'noma');
    expect(template).toMatchObject({ name: 'Noma', kind: 'WEB' });
    const { body: publication } = await as(ada)
      .post('/v1/publications', { name: `${runId} Noma` }).expect(201);
    const website = `/v1/publications/${publication.id}/website`;
    const { body: draft } = await as(ada)
      .post(`${website}/apply-template`, { templateId: template.id }).expect(200);
    expect(draft.pages.map((page: { path: string }) => page.path)).toEqual([
      '/', '/newsletter', '/advertise', '/about', '/contact', '/privacy',
    ]);
    expect(draft.parts.map((part: { part: string }) => part.part).sort()).toEqual([
      'article-layout', 'footer', 'header',
    ]);
    const archiveUrl = `${website}/pages/${draft.pages[1].id}`;
    const { body: archive } = await as(ada).get(archiveUrl).expect(200);
    const posts = archive.data.content[2].props.content[0];
    expect(posts).toMatchObject({ type: 'Posts', props: {
      layout: 'archive-grid', dataSource: 'shared-demo', archive: { showSearch: true, initialCount: 9 },
    } });
    posts.props.archive.searchPlaceholder = 'Search Noma QA';
    await as(ada).patch(archiveUrl, { version: archive.version, data: archive.data }).expect(200);
    const { body: saved } = await as(ada).get(archiveUrl).expect(200);
    expect(saved.data.content[2].props.content[0].props.archive.searchPlaceholder).toBe('Search Noma QA');
  });

  it('applies Veeera with an editable archive and shared article layout', async () => {
    const { body: catalog } = await as(ada).get('/v1/templates?kind=website').expect(200);
    const template = catalog.items.find((item: { catalogKey: string }) => item.catalogKey === 'veeera');
    expect(template).toMatchObject({ name: 'Veeera', kind: 'WEB' });
    const { body: publication } = await as(ada)
      .post('/v1/publications', { name: runId + ' Veeera' }).expect(201);
    const website = '/v1/publications/' + publication.id + '/website';
    const { body: draft } = await as(ada)
      .post(website + '/apply-template', { templateId: template.id }).expect(200);
    expect(draft.pages.map((page: { path: string }) => page.path)).toEqual([
      '/', '/newsletter', '/about', '/advertise', '/privacy', '/terms',
    ]);
    const archive = draft.pages.find((page: { path: string }) => page.path === '/newsletter');
    const archiveUrl = website + '/pages/' + archive.id;
    const { body: page } = await as(ada).get(archiveUrl).expect(200);
    expect(JSON.stringify(page.data)).toContain('"dataSource":"shared-demo"');
    page.data.root.props.title = 'My editable newsletter archive';
    await as(ada).patch(archiveUrl, { version: page.version, data: page.data }).expect(200);
    const { body: saved } = await as(ada).get(archiveUrl).expect(200);
    expect(saved.data.root.props.title).toBe('My editable newsletter archive');
    const { body: article } = await as(ada).get(website + '/parts/article-layout').expect(200);
    expect(JSON.stringify(article.data)).toContain('"type":"ArticleBody"');
  });

  it('applies Journia with editable archive controls, contact form, and shared parts', async () => {
    const { body: catalog } = await as(ada).get('/v1/templates?kind=website').expect(200);
    const template = catalog.items.find((item: { catalogKey: string }) => item.catalogKey === 'journia');
    expect(template).toMatchObject({ name: 'Journia', kind: 'WEB' });
    const { body: publication } = await as(ada)
      .post('/v1/publications', { name: `${runId} Journia` }).expect(201);
    const website = `/v1/publications/${publication.id}/website`;
    const { body: draft } = await as(ada)
      .post(`${website}/apply-template`, { templateId: template.id }).expect(200);
    expect(draft.pages.map((page: { path: string }) => page.path)).toEqual([
      '/', '/newsletter', '/about', '/advertise', '/privacy', '/terms',
    ]);
    expect(draft.parts.map((part: { part: string }) => part.part).sort()).toEqual([
      'article-layout', 'footer', 'header',
    ]);
    const archiveUrl = `${website}/pages/${draft.pages[1].id}`;
    const { body: archive } = await as(ada).get(archiveUrl).expect(200);
    const posts = archive.data.content[2].props.content[0];
    expect(posts).toMatchObject({ type: 'Posts', props: {
      layout: 'archive-grid', cardAppearance: 'overlay', dataSource: 'shared-demo',
      archive: { showSearch: true, showCategoryFilter: true, showLoadMore: true },
    } });
    posts.props.archive.searchPlaceholder = 'Search my newsletter';
    await as(ada).patch(archiveUrl, { version: archive.version, data: archive.data }).expect(200);
    const { body: saved } = await as(ada).get(archiveUrl).expect(200);
    expect(saved.data.content[2].props.content[0].props.archive.searchPlaceholder).toBe('Search my newsletter');
    const { body: advertising } = await as(ada).get(`${website}/pages/${draft.pages[3].id}`).expect(200);
    expect(JSON.stringify(advertising.data)).toContain('"type":"Form"');
    const { body: header } = await as(ada).get(`${website}/parts/header`).expect(200);
    expect(JSON.stringify(header.data)).toContain('"type":"Account"');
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
    const { body: header } = await as(ada).get(`${website}/parts/header`).expect(200);
    expect(header.data.content[0].props.style).toMatchObject({
      paddingTop: 12,
      paddingBottom: 12,
    });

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

  it('publishes a shared sign-in modal with its button and menu links, keeping later edits private', async () => {
    const { body: publication } = await as(ada)
      .post('/v1/publications', { name: `${runId} Modal Site` }).expect(201);
    const owner = `/v1/publications/${publication.id}/website`;
    const part = `${owner}/parts/header`;
    const publicSite = () => request(app.getHttpServer()).get('/v1/public/sites')
      .query({ host: `${publication.slug}.mailbudget.app` }).expect(200);
    await as(ada).post(owner).expect(201);
    const { body: header } = await as(ada).get(part).expect(200);
    const href = '#publinn-sign-in-modal';
    const title = heading('welcome', 'Welcome back');
    const modal = {
      root: { props: { title: 'Sign-in modal', appearance: {
        width: 520, padding: 20, gap: 12, radius: 8, borderWidth: 1, opacity: 40,
        background: '#FFFFFF', borderColor: '#E2E8F0', backdrop: '#17263D',
      } } },
      content: [
        title,
        { type: 'SubscriberSignInForm', props: {
          id: 'locked-sign-in-form', name: 'Sign-in form', style, placeholder: 'Your email',
          label: 'Continue', layout: 'stacked', showIcon: false, compact: false,
        } },
      ],
    };
    const data = {
      root: { props: { ...header.data.root.props, signInModal: modal } },
      content: [
        { type: 'Button', props: { id: 'button', style: { url: href, label: 'Sign in' } } },
        { type: 'Menu', props: { id: 'menu', style, items: [{ label: 'My account', href }] } },
      ],
    };
    const { body: saved } = await as(ada).put(part, { version: header.version, data }).expect(200);
    expect((await as(ada).get(part).expect(200)).body.data).toEqual(data);
    const { body: { revision } } = await as(ada).get(owner).expect(200);
    await as(ada).post(`${owner}/publish`, { revision }).expect(200);
    expect((await publicSite()).body.website.parts.header).toEqual(data);
    title.props.text = 'Draft only';
    await as(ada).put(part, { version: saved.version, data }).expect(200);
    expect((await publicSite()).body.website.parts.header.root.props.signInModal.content[0].props.text)
      .toBe('Welcome back');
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

  it('creates one editable onboarding draft for concurrent first enables', async () => {
    const { body: publication } = await as(ada)
      .post('/v1/publications', { name: `${runId} Onboarding` })
      .expect(201);
    const website = `/v1/publications/${publication.id}/website`;
    const settings = `${website}/subscriber-onboarding`;
    expect((await as(ada).get(settings).expect(200)).body).toEqual({
      enabled: false,
      page: null,
    });
    await as(ada).put(settings, { enabled: false }).expect(200);
    await as(ada).get(website).expect(404);

    const [first, retry] = await Promise.all([
      as(ada).put(settings, { enabled: true }).expect(200),
      as(ada).put(settings, { enabled: true }).expect(200),
    ]);
    expect(first.body).toMatchObject({
      enabled: true,
      page: { title: 'Subscriber onboarding', path: '/subscriber-onboarding' },
    });
    expect(retry.body).toEqual(first.body);
    const { id } = first.body.page;
    const { body: draft } = await as(ada)
      .get(`${website}/pages/${id}`)
      .expect(200);
    expect(draft.data.content[0].props.content[1]).toMatchObject({
      type: 'Form',
      props: {
        formMode: 'multi-step',
        formSteps: [
          { id: 'name', title: 'Name' },
          { id: 'interests', title: 'Interests' },
        ],
        fields: [
          { id: 'full-name', stepId: 'name', type: 'text' },
          { id: 'interests', stepId: 'interests', type: 'multi-select' },
        ],
      },
    });
    const { body: overview } = await as(ada).get(website).expect(200);
    expect(overview.published).toBeNull();
    expect(overview.pages.map((page: { path: string }) => page.path)).toEqual([
      '/',
      '/subscriber-onboarding',
    ]);
    await request(app.getHttpServer())
      .get('/v1/public/sites')
      .query({ host: `${publication.slug}.mailbudget.app` })
      .expect(404)
      .expect(({ body }) => expect(body.code).toBe('site_not_published'));
  });

  it('preserves authored onboarding drafts across toggles and clears the setting on page deletion', async () => {
    const { body: publication } = await as(ada)
      .post('/v1/publications', { name: `${runId} Existing onboarding` })
      .expect(201);
    const website = `/v1/publications/${publication.id}/website`;
    const settings = `${website}/subscriber-onboarding`;
    await as(dee).get(`${base}/website/subscriber-onboarding`).expect(403);
    await as(dee)
      .put(`${base}/website/subscriber-onboarding`, { enabled: true })
      .expect(403);
    await as(ada).post(website).expect(201);
    await as(ada)
      .post(`${website}/pages`, { title: 'Subscriber onboarding' })
      .expect(201);
    const current = (await as(ada).get(website).expect(200)).body;
    await as(ada)
      .post(`${website}/publish`, { revision: current.revision })
      .expect(200);
    const { body: enabled } = await as(ada)
      .put(settings, { enabled: true })
      .expect(200);
    expect(enabled.page.path).toBe('/subscriber-onboarding-2');
    await request(app.getHttpServer())
      .get('/v1/public/sites')
      .query({ host: `${publication.slug}.mailbudget.app` })
      .expect(200)
      .expect(({ body }) => {
        expect(body.website.pages).not.toEqual(
          expect.arrayContaining([expect.objectContaining({ id: enabled.page.id })]),
        );
        expect(body.website.onboarding).toBeNull();
      });
    const pageUrl = `${website}/pages/${enabled.page.id}`;
    const { body: draft } = await as(ada).get(pageUrl).expect(200);
    draft.data.content[0].props.content[1].props.fields[0].label =
      'Preferred name';
    const { body: edited } = await as(ada)
      .patch(pageUrl, {
        version: draft.version,
        title: 'Get to know our readers',
        path: '/new-reader',
        data: draft.data,
      })
      .expect(200);
    const revision = (await as(ada).get(website).expect(200)).body.revision;

    expect(
      (await as(ada).put(settings, { enabled: false }).expect(200)).body,
    ).toMatchObject({
      enabled: false,
      page: { id: edited.id, title: edited.title, path: '/new-reader' },
    });
    expect(
      (await as(ada).put(settings, { enabled: true }).expect(200)).body,
    ).toMatchObject({
      enabled: true,
      page: { id: edited.id, title: edited.title },
    });
    expect((await as(ada).get(pageUrl).expect(200)).body.data).toEqual(
      edited.data,
    );
    expect((await as(ada).get(website).expect(200)).body.revision).toBe(
      revision,
    );

    await as(ada).delete(pageUrl).expect(204);
    expect((await as(ada).get(settings).expect(200)).body).toEqual({
      enabled: false,
      page: null,
    });
    const { body: recreated } = await as(ada)
      .put(settings, { enabled: true })
      .expect(200);
    expect(recreated.page.id).not.toBe(edited.id);
    await as(ada)
      .post(`${website}/apply-template`, {
        templateId: cloudlineId,
        replace: true,
      })
      .expect(200);
    expect((await as(ada).get(settings).expect(200)).body).toEqual({
      enabled: false,
      page: null,
    });
  });

  it('maps the published onboarding form to Name and one stable Interests field', async () => {
    const { body: publication } = await as(ada)
      .post('/v1/publications', {
        name: `${runId} Published onboarding fields`,
      })
      .expect(201);
    const website = `/v1/publications/${publication.id}/website`;
    const {
      body: { page },
    } = await as(ada)
      .put(`${website}/subscriber-onboarding`, { enabled: true })
      .expect(200);
    const pageUrl = `${website}/pages/${page.id}`;
    const { body: draft } = await as(ada).get(pageUrl).expect(200);
    const { body: copy } = await as(ada)
      .post(`${website}/pages`, { title: 'Form copy', data: draft.data })
      .expect(201);

    const fields = () =>
      prisma.subscriberCustomField.findMany({
        where: { publicationId: publication.id },
      });
    const liveForm = (pageId: string) =>
      prisma.form.findFirstOrThrow({
        where: { publicationId: publication.id, pageId },
        include: { currentVersion: true },
      });
    const publish = async () => {
      const {
        body: { revision },
      } = await as(ada).get(website).expect(200);
      await as(ada).post(`${website}/publish`, { revision }).expect(200);
    };
    expect(await fields()).toEqual([]);

    const subscriber = await prisma.subscriber.create({
      data: {
        publicationId: publication.id,
        email: `reader@${runId}.test`,
        name: 'Existing name',
      },
    });
    await publish();
    const definitions = await fields();
    expect(definitions).toHaveLength(1);
    const [interests] = definitions;
    expect(interests).toMatchObject({
      key: 'interests',
      label: 'Interests',
      type: 'MULTI_SELECT',
      options: expect.arrayContaining([
        { id: 'business', label: 'Business', archived: false },
      ]),
    });
    const form = await liveForm(page.id);
    const mapping = {
      fields: {
        'full-name': { kind: 'built-in', key: 'name' },
        interests: { kind: 'custom', fieldId: interests.id },
      },
    };
    expect(form.currentVersion?.definition).toMatchObject({
      subscriberOnboarding: mapping,
    });
    expect(
      (await liveForm(copy.id)).currentVersion?.definition,
    ).not.toHaveProperty('subscriberOnboarding');

    await request(app.getHttpServer())
      .post(`/v1/public/forms/${form.id}/submissions`)
      .send({ values: { 'full-name': 'Replacement', interests: ['business'] } })
      .expect(409);
    expect(
      await prisma.formSubmission.count({ where: { formId: form.id } }),
    ).toBe(0);
    expect(
      (
        await prisma.subscriber.findUniqueOrThrow({
          where: { id: subscriber.id },
        })
      ).name,
    ).toBe('Existing name');
    await publish();
    expect((await liveForm(page.id)).currentVersionId).toBe(
      form.currentVersionId,
    );
    expect(await fields()).toEqual(definitions);

    const questions = draft.data.content[0].props.content[1].props.fields;
    questions[0].label = 'Preferred name';
    questions[1].label = 'Topics you read';
    questions[1].choices = [
      { id: 'business', label: 'Business news' },
      { id: 'science', label: 'Science' },
    ];
    await as(ada)
      .patch(pageUrl, { version: draft.version, data: draft.data })
      .expect(200);
    expect(await fields()).toEqual(definitions);
    await publish();
    const updated = await fields();
    expect(updated).toHaveLength(1);
    expect(updated[0]).toMatchObject({
      id: interests.id,
      options: expect.arrayContaining([
        { id: 'business', label: 'Business news', archived: false },
        { id: 'science', label: 'Science', archived: false },
        { id: 'art-design', label: 'Art & Design', archived: true },
      ]),
    });
    const versioned = await liveForm(page.id);
    expect(versioned.currentVersionId).not.toBe(form.currentVersionId);
    expect(versioned.currentVersion?.definition).toMatchObject({
      subscriberOnboarding: mapping,
    });
  });

  it('applies the split onboarding template to the same draft and preserves form mappings', async () => {
    const { body: publication } = await as(ada)
      .post('/v1/publications', { name: `${runId} Split onboarding` })
      .expect(201);
    const website = `/v1/publications/${publication.id}/website`;
    const settings = `${website}/subscriber-onboarding`;
    const {
      body: { page },
    } = await as(ada).put(settings, { enabled: true }).expect(200);
    const pageUrl = `${website}/pages/${page.id}`;
    const { body: before } = await as(ada).get(pageUrl).expect(200);
    const form = before.data.content[0].props.content[1];
    form.props.formSteps[0].description = 'An authored description.';
    form.props.fields[0].label = 'Preferred name';
    before.data.content[0].props.content.push({
      type: 'Text',
      props: { id: 'author-note', text: 'An authored note.', style: {} },
    });
    const { body: edited } = await as(ada)
      .patch(pageUrl, { version: before.version, data: before.data })
      .expect(200);
    const preset = `${settings}/template`;
    await as(ada)
      .put(preset, { template: 'split-image', version: before.version })
      .expect(409);
    const { body: applied } = await as(ada)
      .put(preset, { template: 'split-image', version: edited.version })
      .expect(200);
    expect(applied.page).toMatchObject({
      id: page.id,
      path: page.path,
      template: 'split-image',
      version: edited.version + 1,
    });
    expect((await as(ada).get(settings).expect(200)).body).toEqual(applied);
    const { body: after } = await as(ada).get(pageUrl).expect(200);
    expect(after.data.root.props).toMatchObject({
      showHeader: false,
      showFooter: false,
    });
    const [left, right] = after.data.content[0].props.content;
    expect(left).toMatchObject({
      type: 'Container',
      props: {
        style: {
          backgroundImage: '/templates/onboarding/onboarding-sidebar.png',
        },
        content: [{ type: 'Image', props: { name: 'Placeholder logo' } }],
      },
    });
    const styled = right.props.content.find(
      (block: { type: string }) => block.type === 'Form',
    );
    expect(
      right.props.content.map((block: { type: string }) => block.type),
    ).toEqual(['Form', 'Text']);
    expect(styled.props).toMatchObject({
      id: form.props.id,
      formSteps: [
        {
          id: 'name',
          title: 'Let’s get to know you.',
          description: 'An authored description.',
        },
        { id: 'interests', title: 'What interests you?' },
      ],
      fields: [
        { id: 'full-name', label: 'Preferred name' },
        { id: 'interests', choices: form.props.fields[1].choices },
      ],
      stepHeading: { showTitle: true, showDescription: true },
      stepButtons: {
        backIcon: 'arrow-left',
        nextIcon: 'arrow-right',
        finishIcon: 'arrow-right',
      },
      stepButtonStyle: { layout: 'spread' },
    });

    const { body: same } = await as(ada)
      .put(preset, { template: 'split-image', version: after.version })
      .expect(200);
    expect(same).toEqual(applied);
    const {
      body: { revision },
    } = await as(ada).get(website).expect(200);
    await as(ada).post(`${website}/publish`, { revision }).expect(200);
    const published = await prisma.form.findFirstOrThrow({
      where: { pageId: page.id, blockId: form.props.id },
      include: { currentVersion: true },
    });
    expect(published.currentVersion?.definition).toMatchObject({
      subscriberOnboarding: {
        fields: {
          'full-name': { kind: 'built-in', key: 'name' },
          interests: { kind: 'custom', fieldId: expect.any(String) },
        },
      },
    });
  });

  it('contributors cannot apply templates', async () => {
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

    it('reads a page with its document', async () => {
      const res = await as(ada)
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

    it('contributors cannot change pages', async () => {
      await as(dee)
        .patch(`${base}/website/pages/${aboutId}`, { version: 2, title: 'x' })
        .expect(403);
      await as(dee).post(`${base}/website/pages`, { title: 'x' }).expect(403);
    });
  });

  describe('parts', () => {
    it('saves the header with its own version', async () => {
      const header = (
        await as(ada).get(`${base}/website/parts/header`).expect(200)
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
      const versions = await as(ada)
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

    it('contributors cannot publish', async () => {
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
      as(ada).post(`${owner}/posts/${id}/publish`, { version, email: false }).expect(200);
    const { body: livePost } = await publish(story.id, story.version);
    // Published by its email, without a place on the website.
    await as(ada).post(`${owner}/posts/${emailOnly.id}/publish`, { version: emailOnly.version, email: false }).expect(409);
    const { body: webFirst } = await as(ada).patch(`${owner}/posts/${emailOnly.id}`, { version: emailOnly.version, publishOnWeb: true }).expect(200);
    await publish(emailOnly.id, webFirst.version);
    const { body: offWeb } = await as(ada).patch(`${owner}/posts/${emailOnly.id}`, { version: webFirst.version, publishOnWeb: false }).expect(200);
    await publish(emailOnly.id, offWeb.version);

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

  it('saves a publication mailing address through its existing email settings', async () => {
    const address = { street: '18 Test Lane', city: 'Melbourne', region: 'VIC', postalCode: '3175', country: 'Australia' };
    await as(dee).put(`${base}/mailing-address`, { address }).expect(403);
    await as(ada).put(`${base}/mailing-address`, { address: { ...address, city: '' } }).expect(400);
    await as(ada).put(`${base}/mailing-address`, { address }).expect(200);
    expect((await as(ada).get(base).expect(200)).body).toMatchObject({
      mailingAddress: '18 Test Lane\nMelbourne, VIC 3175\nAustralia',
      mailingAddressFields: address,
    });
    await as(ada).put(`${base}/mailing-address`, { address: null }).expect(200);
    expect((await as(ada).get(base).expect(200)).body).toMatchObject({
      mailingAddress: null, mailingAddressFields: null,
    });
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
    expect((await as(ada).get(list).query({ q: 'READER@EXAMPLE' }).expect(200)).body.total).toBe(1);
    expect((await as(ada).get(list).query({ q: '%' }).expect(200)).body.total).toBe(0);
    expect((await as(ada).get(list).query({ q: 'reader', tier: 'PAID' }).expect(200)).body.total).toBe(0);

    const subscriberId = readers.items[0].id;
    const link = `${list}/${subscriberId}/unsubscribe-link`;
    await request(app.getHttpServer()).post(link).expect(401);
    await as(dee).post(link).expect(404);
    await as(ada).post(`${base}/subscribers/${subscriberId}/unsubscribe-link`).expect(404);
    const { body: { url } } = await as(ada).post(link).expect(200);
    const publicLink = new URL(url);
    expect(publicLink.pathname).toBe('/unsubscribe');
    const token = publicLink.searchParams.get('token')!;
    const unsubscribe = (value: string) => request(app.getHttpServer())
      .post('/v1/public/unsubscribe').send({ token: value });
    const [header, payload, signature] = token.split('.');
    const altered = `${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`;
    await unsubscribe(`${header}.${payload}.${altered}`).expect(404);
    await request(app.getHttpServer()).get('/v1/public/unsubscribe').query({ token }).expect(404);
    expect((await as(ada).get(list).expect(200)).body.items[0].status).toBe('ACTIVE');

    await unsubscribe(token).expect(204);
    const state = await prisma.subscriber.findUniqueOrThrow({ where: { id: subscriberId } });
    expect(state).toMatchObject({ status: 'UNSUBSCRIBED', unsubscribedAt: expect.any(Date) });
    await unsubscribe(token).expect(204);
    const repeated = await prisma.subscriber.findUniqueOrThrow({ where: { id: subscriberId } });
    expect(repeated.unsubscribedAt).toEqual(state.unsubscribedAt);
    // Someone who unsubscribed can come back through the form.
    await subscribe('reader@example.test').expect(204);
    expect((await as(ada).get(list).expect(200)).body.items[0].status).toBe('ACTIVE');

    await prisma.subscriber.create({
      data: {
        publicationId: publication.id,
        email: 'older-reader@example.test',
        subscribedAt: new Date(Date.now() - 60 * 86_400_000),
      },
    });
    await as(dee).get(`${base}/subscribers/summary`).expect(403);
    const { body: summary } = await as(ada).get(`${list}/summary`).expect(200);
    expect(summary).toMatchObject({ active: 2, total: 2 });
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

  it('offers the live onboarding path after signup only while onboarding is enabled and published', async () => {
    const { body: publication } = await as(ada)
      .post('/v1/publications', { name: `${runId} Signup onboarding` })
      .expect(201);
    const website = `/v1/publications/${publication.id}/website`;
    const settings = `${website}/subscriber-onboarding`;
    const publicSite = `/v1/public/sites/${publication.slug}`;
    const header = 'x-subscriber-onboarding-path';
    const subscribe = (email: string) =>
      request(app.getHttpServer())
        .post(`${publicSite}/subscribe`)
        .set('Origin', process.env.WEB_ORIGIN ?? 'http://localhost:3000')
        .send({ email });
    const publish = async () => {
      const { body } = await as(ada).get(website).expect(200);
      await as(ada)
        .post(`${website}/publish`, { revision: body.revision })
        .expect(200);
    };

    await as(ada).post(website).expect(201);
    await publish();
    const {
      body: { page },
    } = await as(ada).put(settings, { enabled: true }).expect(200);
    const pageUrl = `${website}/pages/${page.id}`;
    expect(
      (await subscribe('before-publish@example.test').expect(204)).headers[
        header
      ],
    ).toBeUndefined();

    const publishedPath = '/welcome/new-reader';
    const { body: edited } = await as(ada)
      .patch(pageUrl, { version: page.version, path: publishedPath })
      .expect(200);
    await publish();
    const email = 'onboarding-reader@example.test';
    await subscribe(email)
      .expect(204)
      .expect(header, publishedPath)
      .expect(
        'Access-Control-Expose-Headers',
        'X-Subscriber-Onboarding-Path, X-Subscriber-Onboarding-Token, X-Subscriber-Checkout-Token',
      );
    await subscribe(email).expect(204).expect(header, publishedPath);
    expect(
      (await subscribe('invalid').expect(400)).headers[header],
    ).toBeUndefined();
    await request(app.getHttpServer())
      .get('/v1/public/sites')
      .query({ host: `${publication.slug}.mailbudget.app` })
      .expect(200)
      .expect(({ body }) => {
        expect(body.website.pages).toContainEqual(
          expect.objectContaining({ id: page.id, path: publishedPath }),
        );
        expect(body.website.onboarding).toEqual({
          pageId: page.id,
          formBlockId: 'subscriber-onboarding-form',
        });
      });

    const renamedPath = '/welcome/reader-profile';
    await as(ada)
      .patch(pageUrl, { version: edited.version, path: renamedPath })
      .expect(200);
    await subscribe('before-rename@example.test')
      .expect(204)
      .expect(header, publishedPath);
    await publish();
    await subscribe('after-rename@example.test')
      .expect(204)
      .expect(header, renamedPath);

    await as(ada).put(settings, { enabled: false }).expect(200);
    expect(
      (await subscribe('after-disable@example.test').expect(204)).headers[
        header
      ],
    ).toBeUndefined();
    const subscribers = await prisma.subscriber.findMany({
      where: { publicationId: publication.id },
    });
    expect(
      subscribers.filter((subscriber) => subscriber.email === email),
    ).toHaveLength(1);
    expect(
      subscribers.every(
        (subscriber) =>
          subscriber.name === null && subscriber.metadata === null,
      ),
    ).toBe(true);
  });

  it('saves the published onboarding answers to the just-created subscriber once', async () => {
    const { body: publication } = await as(ada)
      .post('/v1/publications', { name: `${runId} Save onboarding` })
      .expect(201);
    const website = `/v1/publications/${publication.id}/website`;
    const settings = `${website}/subscriber-onboarding`;
    const {
      body: { page },
    } = await as(ada).put(settings, { enabled: true }).expect(200);
    const {
      body: { revision },
    } = await as(ada).get(website).expect(200);
    await as(ada).post(`${website}/publish`, { revision }).expect(200);

    const publicSite = `/v1/public/sites/${publication.slug}`;
    await request(app.getHttpServer())
      .get('/v1/public/sites')
      .query({ host: `${publication.slug}.mailbudget.app` })
      .expect(200)
      .expect(({ body }) => {
        expect(body.website.pages).toContainEqual(
          expect.objectContaining({ id: page.id, path: page.path }),
        );
        expect(body.website.onboarding).toEqual({
          pageId: page.id,
          formBlockId: 'subscriber-onboarding-form',
        });
      });
    const signup = (email: string) =>
      request(app.getHttpServer())
        .post(`${publicSite}/subscribe`)
        .send({ email })
        .expect(204);
    const submit = (
      token: string,
      values: Record<string, unknown>,
      site = publicSite,
    ) =>
      request(app.getHttpServer())
        .post(`${site}/subscribe/onboarding`)
        .send({ token, values });

    const email = 'fresh-onboarding@example.test';
    const header = 'x-subscriber-onboarding-token';
    const signupResponse = await signup(email);
    const token = signupResponse.headers[header] as string;
    expect(token).toBeTruthy();
    const duplicate = (await signup(email)).headers[header] as string;
    expect(duplicate).toHaveLength(token.length);
    const subscriber = await prisma.subscriber.findUniqueOrThrow({
      where: { publicationId_email: { publicationId: publication.id, email } },
    });
    await prisma.subscriber.update({
      where: { id: subscriber.id },
      data: { metadata: { existing: 'preserved' } },
    });

    const values = {
      'full-name': '  Riley Example  ',
      interests: ['technology', 'art-design'],
    };
    await submit(duplicate, values).expect(401);
    await submit(`a${token}`, values).expect(401);
    await submit(token, values, '/v1/public/sites/another-publication').expect(
      409,
    );
    await submit(token, { ...values, interests: ['retired-choice'] }).expect(
      400,
    );
    expect(
      await prisma.subscriber.findUnique({ where: { id: subscriber.id } }),
    ).toMatchObject({
      name: null,
      metadata: { existing: 'preserved' },
    });

    await submit(token, values).expect(204);
    await submit(token, {
      'full-name': 'Second attempt',
      interests: ['culture'],
    }).expect(204);
    const interests = await prisma.subscriberCustomField.findUniqueOrThrow({
      where: {
        publicationId_key: { publicationId: publication.id, key: 'interests' },
      },
    });
    expect(
      await prisma.subscriber.findUnique({ where: { id: subscriber.id } }),
    ).toMatchObject({
      name: 'Riley Example',
      metadata: {
        existing: 'preserved',
        customFields: { [interests.id]: ['technology', 'art-design'] },
        onboardingCompletedAt: expect.any(String),
      },
    });
    const interestsUrl = `/v1/publications/${publication.id}/subscribers/${subscriber.id}/interests`;
    await request(app.getHttpServer()).get(interestsUrl).expect(401);
    await as(ada)
      .get(`${base}/subscribers/${subscriber.id}/interests`)
      .expect(404);
    await as(ada)
      .get(interestsUrl)
      .expect(200, { interests: ['Technology', 'Art & Design'] });

    const pageUrl = `${website}/pages/${page.id}`;
    const { body: draft } = await as(ada).get(pageUrl).expect(200);
    const field = draft.data.content[0].props.content[1].props.fields[1];
    field.choices = field.choices
      .filter((choice: { id: string }) => choice.id !== 'art-design')
      .map((choice: { id: string; label: string }) =>
        choice.id === 'technology' ? { ...choice, label: 'Tech news' } : choice,
      );
    await as(ada)
      .patch(pageUrl, { version: draft.version, data: draft.data })
      .expect(200);
    const {
      body: { revision: updatedRevision },
    } = await as(ada).get(website).expect(200);
    await as(ada)
      .post(`${website}/publish`, { revision: updatedRevision })
      .expect(200);
    await as(ada)
      .get(interestsUrl)
      .expect(200, { interests: ['Tech news', 'Art & Design'] });

    expect(
      await prisma.formSubmission.count({
        where: { publicationId: publication.id },
      }),
    ).toBe(0);

    const pending = (await signup('pending-onboarding@example.test')).headers[
      header
    ] as string;
    await as(ada).put(settings, { enabled: false }).expect(200);
    await submit(pending, values).expect(409);
    const pendingSubscriber = await prisma.subscriber.findUniqueOrThrow({
      where: {
        publicationId_email: {
          publicationId: publication.id,
          email: 'pending-onboarding@example.test',
        },
      },
    });
    expect(pendingSubscriber).toMatchObject({ name: null, metadata: null });
    await as(ada)
      .get(
        `/v1/publications/${publication.id}/subscribers/${pendingSubscriber.id}/interests`,
      )
      .expect(200, { interests: [] });
  });

  it('another publication cannot see this website', async () => {
    const eve = await signUp('eve');
    await as(eve).get(`${base}/website`).expect(404);
  });
});
