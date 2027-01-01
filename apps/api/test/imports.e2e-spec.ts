import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { editorModule } from '../src/documents/editor-source.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';

const runId = `imp${Date.now().toString(36)}`;

interface TestUser {
  id: string;
  email: string;
  cookie: string;
}

type Library = {
  version: 1;
  authors: Record<string, unknown>[];
  records: Record<string, unknown>[];
};

describe('Imports (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let ada: TestUser; // owner
  let cy: TestUser; // editor
  let workspace: unknown;
  let library: Library;
  let realPosts: number;
  let placeholders: number;

  const as = (user: TestUser) => ({
    get: (url: string) =>
      request(app.getHttpServer()).get(url).set('Cookie', user.cookie),
    post: (url: string, data?: object) =>
      request(app.getHttpServer())
        .post(url)
        .set('Cookie', user.cookie)
        .send(data),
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

  async function newPublication(name: string) {
    const pub = await as(ada)
      .post('/v1/publications', { name: `${runId} ${name}` })
      .expect(201);
    return {
      id: pub.body.id as string,
      base: `/v1/publications/${pub.body.id}`,
    };
  }

  const clone = <T>(v: T): T => structuredClone(v);

  /** Older browser data still has the local "Services HTML test" page. */
  const withQaPage = (ws: unknown) => {
    const copy = clone(ws) as { pages: Record<string, unknown>[] };
    copy.pages.push({
      ...copy.pages[0],
      id: 'qa',
      name: 'Services HTML test',
      path: '/services-html-test',
    });
    return copy;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = setupApp(moduleRef.createNestApplication({ bodyParser: false }));
    await app.init();
    prisma = app.get(PrismaService);
    [ada, cy] = await Promise.all(['ada', 'cy'].map(signUp));

    // The editor's own default browser data.
    workspace = (
      await editorModule<{ createDefaultWorkspace: () => unknown }>(
        'components/editor/workspace-defaults.ts',
      )
    ).createDefaultWorkspace();
    library = (
      await editorModule<{ cloudlinePreviewLibrary: Library }>(
        'content/fixtures.ts',
      )
    ).cloudlinePreviewLibrary;
    placeholders = library.records.filter((r) => r.placeholder === true).length;
    realPosts = library.records.length - placeholders;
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

  describe('the editor defaults', () => {
    let pub: { id: string; base: string };

    beforeAll(async () => {
      pub = await newPublication('Defaults');
      await prisma.user.update({ where: { id: cy.id }, data: { emailVerifiedAt: new Date() } });
      const res = await as(ada)
        .post(`${pub.base}/invitations`, { email: cy.email, role: 'EDITOR' })
        .expect(201);
      await as(cy)
        .post('/v1/invitations/accept', {
          token: new URL(res.body.acceptUrl).pathname.split('/').pop(),
        })
        .expect(200);
    });

    it('only owners and admins can import', async () => {
      await as(cy)
        .post(`${pub.base}/imports`, { source: { library } })
        .expect(403);
    });

    it('a dry run reports everything and saves nothing', async () => {
      const res = await as(ada)
        .post(`${pub.base}/imports`, {
          source: { workspace: withQaPage(workspace), library },
          options: { dryRun: true },
        })
        .expect(200);
      expect(res.body).toMatchObject({
        importId: null,
        dryRun: true,
        website: { status: 'imported', pages: 8 },
        posts: {
          created: realPosts,
          published: 0,
          placeholdersSkipped: placeholders,
          skipped: [],
        },
        templates: { created: 0, skipped: [] },
      });
      expect(res.body.authors.created).toBeGreaterThan(0);
      expect(res.body.warnings).toContainEqual({
        item: 'page /services-html-test',
        message: 'Skipped the local QA page',
      });

      expect(
        await prisma.post.count({ where: { publicationId: pub.id } }),
      ).toBe(0);
      expect(
        await prisma.website.count({ where: { publicationId: pub.id } }),
      ).toBe(0);
      expect(
        await prisma.importRun.count({ where: { publicationId: pub.id } }),
      ).toBe(0);
    });

    it('imports the workspace and the real posts as drafts with new ids', async () => {
      const res = await as(ada)
        .post(`${pub.base}/imports`, { source: { workspace, library } })
        .expect(200);
      expect(res.body.importId).toEqual(expect.any(String));
      expect(res.body.posts.created).toBe(realPosts);
      expect(
        res.body.warnings.some((w: { message: string }) =>
          /imported as a draft/.test(w.message),
        ),
      ).toBe(true);

      const site = await as(ada).get(`${pub.base}/website`).expect(200);
      expect(site.body.pages.map((p: { path: string }) => p.path)).toEqual([
        '/',
        '/about',
        '/newsletter',
        '/services',
        '/advertise',
        '/sponsor',
        '/contact',
        '/privacy',
      ]);
      expect(site.body.template).toMatchObject({ catalogKey: 'cloudline' });

      const posts = await as(ada)
        .get(`${pub.base}/posts?limit=100`)
        .expect(200);
      expect(posts.body.items).toHaveLength(realPosts);
      const first = library.records.find((r) => r.placeholder === false)!;
      const draft = first.draft as {
        title: string;
        slug: string;
        image: string;
        category: string;
        author: string;
      };
      const imported = posts.body.items.find(
        (p: { title: string }) => p.title === draft.title,
      );
      expect(imported).toMatchObject({
        status: 'DRAFT',
        slug: draft.slug,
        coverUrl: draft.image,
      });
      expect(imported.id).not.toBe(first.id);
      expect(imported.byline).toBe(draft.author.replace(' / ', ' & '));
      expect(imported.categories.map((c: { name: string }) => c.name)).toEqual([
        draft.category,
      ]);

      const full = await as(ada)
        .get(`${pub.base}/posts/${imported.id}`)
        .expect(200);
      expect(full.body.body.content.length).toBeGreaterThan(0);
    });

    it('importing again skips what was imported', async () => {
      const res = await as(ada)
        .post(`${pub.base}/imports`, { source: { workspace, library } })
        .expect(200);
      expect(res.body.website.status).toBe('skipped');
      expect(res.body.posts.created).toBe(0);
      expect(res.body.posts.skipped).toHaveLength(realPosts);
      expect(res.body.posts.skipped[0].reason).toBe('Already imported');
      expect(res.body.authors.created).toBe(0);
      expect(
        await prisma.post.count({ where: { publicationId: pub.id } }),
      ).toBe(realPosts);
    });

    it('lists real import runs', async () => {
      const res = await as(ada).get(`${pub.base}/imports`).expect(200);
      expect(res.body.items).toHaveLength(2);
      expect(res.body.items[0]).not.toHaveProperty('source');
    });
  });

  it('keepPublished publishes the browser’s published copies', async () => {
    const pub = await newPublication('Published');
    const res = await as(ada)
      .post(`${pub.base}/imports`, {
        source: { library },
        options: { keepPublished: true },
      })
      .expect(200);
    expect(res.body.posts).toMatchObject({
      created: realPosts,
      published: realPosts,
    });
    const posts = await as(ada)
      .get(`${pub.base}/posts?status=PUBLISHED&limit=100`)
      .expect(200);
    expect(posts.body.items).toHaveLength(realPosts);
    expect(posts.body.items[0].published).toMatchObject({ sourceVersion: 1 });
    expect(
      await prisma.postVersion.count({
        where: { post: { publicationId: pub.id } },
      }),
    ).toBe(realPosts);
  });

  describe('authors with the same name', () => {
    let pub: { id: string; base: string };
    let existingId: string;
    const sample = () => {
      const lib = clone(library);
      lib.records = lib.records
        .filter((r) => r.placeholder === false)
        .slice(0, 1);
      return lib;
    };

    beforeAll(async () => {
      pub = await newPublication('Names');
      const name = (library.authors[0] as { displayName: string }).displayName;
      existingId = (
        await as(ada)
          .post(`${pub.base}/authors`, { displayName: name })
          .expect(201)
      ).body.id;
    });

    it('are never merged silently; the report lists them', async () => {
      const res = await as(ada)
        .post(`${pub.base}/imports`, {
          source: { library: sample() },
          options: { dryRun: true },
        })
        .expect(200);
      expect(res.body.ambiguousAuthors[0]).toMatchObject({
        sourceId: library.authors[0].id,
        candidates: [{ id: existingId }],
      });
    });

    it('authorMap links them to the existing profile', async () => {
      const res = await as(ada)
        .post(`${pub.base}/imports`, {
          source: { library: sample() },
          options: {
            authorMap: { [library.authors[0].id as string]: existingId },
          },
        })
        .expect(200);
      expect(res.body.authors.mapped).toBe(1);
      expect(res.body.ambiguousAuthors).toEqual([]);
      const posts = await as(ada).get(`${pub.base}/posts`).expect(200);
      expect(posts.body.items[0].authorIds).toContain(existingId);
    });

    it('a bad authorMap fails the whole import', async () => {
      const other = await newPublication('Elsewhere');
      const foreign = (
        await as(ada)
          .post(`${other.base}/authors`, { displayName: 'Stranger' })
          .expect(201)
      ).body.id;
      const lib = clone(library);
      lib.records = [];
      const res = await as(ada)
        .post(`${other.base}/imports`, {
          source: { library: { ...lib, authors: lib.authors } },
          options: {
            authorMap: { [library.authors[0].id as string]: existingId },
          },
        })
        .expect(400);
      expect(res.body.code).toBe('invalid_author_map');
      expect(
        await prisma.importRun.count({ where: { publicationId: other.id } }),
      ).toBe(0);
      expect(foreign).toBeTruthy();
    });
  });

  it('reports broken items and blanks unsafe links without failing the rest', async () => {
    const pub = await newPublication('Messy');
    const lib = clone(library);
    const [good, broken, unsafe] = lib.records.filter(
      (r) => r.placeholder === false,
    );
    (broken.draft as { body: unknown }).body = {
      root: { props: {} },
      content: [{ type: 'Script', props: { id: 'x' } }],
    };
    const unsafeDraft = unsafe.draft as {
      body: { content: { props: Record<string, unknown> }[] };
      image: string;
    };
    unsafeDraft.body.content.unshift({
      type: 'BodyButton',
      props: {
        id: 'evil',
        name: 'Button',
        style: {},
        label: 'Click',
        href: 'javascript:alert(1)',
      },
    } as never);
    unsafeDraft.image = 'data:image/png;base64,AAAA';
    lib.records = [good, broken, unsafe];

    const res = await as(ada)
      .post(`${pub.base}/imports`, { source: { library: lib } })
      .expect(200);
    expect(res.body.posts.created).toBe(2);
    expect(res.body.posts.skipped).toEqual([
      {
        sourceId: broken.id,
        title: (broken.draft as { title: string }).title,
        reason: expect.stringMatching(/^Body: .*Script/),
      },
    ]);
    const messages = res.body.warnings
      .map((w: { message: string }) => w.message)
      .join('\n');
    expect(messages).toMatch(
      /Removed a link or image .* at content\.0\.props\.href/,
    );
    expect(messages).toMatch(/cover image can't be kept/);
  });

  it('accepts libraries larger than the usual 2 MB limit', async () => {
    const pub = await newPublication('Large');
    const good = library.records.find((r) => r.placeholder === false)!;
    const text = (i: number) => ({
      type: 'BodyText',
      props: {
        id: `t${i}`,
        name: 'Text',
        style: {},
        html: `<p>${'x'.repeat(90_000)}</p>`,
      },
    });
    const records = Array.from({ length: 30 }, (_, i) => {
      const r = clone(good);
      r.id = `big-${i}`;
      (r.draft as Record<string, unknown>).id = `big-${i}`;
      (r.draft as Record<string, unknown>).slug = `big-${i}`;
      (r.draft as { body: unknown }).body = {
        root: { props: {} },
        content: [text(i)],
      };
      return r;
    });
    const res = await as(ada)
      .post(`${pub.base}/imports`, {
        source: { library: { ...library, records } },
        options: { dryRun: true },
      })
      .expect(200);
    expect(res.body.posts.created).toBe(30);
  });
});
