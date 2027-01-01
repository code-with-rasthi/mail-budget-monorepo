import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';

const runId = `p${Date.now().toString(36)}`;
const emailFor = (name: string) => `${name}@${runId}.test`;

interface TestUser {
  id: string;
  email: string;
  cookie: string;
}

const style = { color: '#243247' };
const textBlock = (id: string, html = '<p>Hello</p>') => ({
  type: 'BodyText',
  props: { id, name: 'Text', style, html },
});
const body = (...blocks: unknown[]) => ({
  root: { props: {} },
  content: blocks,
});

describe('Posts and categories (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let ada: TestUser; // owner
  let cy: TestUser; // member
  let dee: TestUser; // contributor
  let pubId: string;
  let base: string;

  const as = (user: TestUser) => ({
    get: (url: string) =>
      request(app.getHttpServer()).get(url).set('Cookie', user.cookie),
    post: (url: string, data?: object) =>
      request(app.getHttpServer())
        .post(url)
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
    const res = await request(app.getHttpServer())
      .post('/v1/auth/signup')
      .send({ email: emailFor(name), password: 'a-long-enough-password', name })
      .expect(201);
    const access = (res.headers['set-cookie'] as unknown as string[]).find(
      (c) => c.startsWith('mb_access='),
    )!;
    return {
      id: res.body.id,
      email: emailFor(name),
      cookie: access.split(';')[0],
    };
  }

  async function addMember(user: TestUser, role: string) {
    await prisma.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() } });
    const invite = await as(ada)
      .post(`${base}/invitations`, { email: user.email, role })
      .expect(201);
    const token = new URL(invite.body.acceptUrl).pathname.split('/').pop();
    await as(user).post('/v1/invitations/accept', { token }).expect(200);
  }

  async function authorIdOf(user: TestUser): Promise<string> {
    const res = await as(ada).get(`${base}/authors`).expect(200);
    const found = res.body.items.find(
      (a: { userId: string | null }) => a.userId === user.id,
    );
    if (found) return found.id;
    const created = await as(ada).post(`${base}/authors`, {
      displayName: user.email.split('@')[0],
      userId: user.id,
    });
    return created.body.id;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = setupApp(moduleRef.createNestApplication());
    await app.init();
    prisma = app.get(PrismaService);
    [ada, cy, dee] = await Promise.all(['ada', 'cy', 'dee'].map(signUp));
    const pub = await as(ada)
      .post('/v1/publications', { name: `${runId} Gazette` })
      .expect(201);
    pubId = pub.body.id;
    base = `/v1/publications/${pubId}`;
    await addMember(cy, 'EDITOR');
    await addMember(dee, 'WRITER');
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

  describe('categories', () => {
    let techId: string;

    it('members create categories with generated, unique slugs', async () => {
      const first = await as(cy)
        .post(`${base}/categories`, { name: 'Tech News' })
        .expect(201);
      expect(first.body).toMatchObject({
        name: 'Tech News',
        slug: 'tech-news',
      });
      techId = first.body.id;
      const second = await as(cy)
        .post(`${base}/categories`, { name: 'Tech  News!' })
        .expect(201);
      expect(second.body.slug).toBe('tech-news-2');
      const taken = await as(cy)
        .post(`${base}/categories`, { name: 'Other', slug: 'tech-news' })
        .expect(409);
      expect(taken.body.code).toBe('slug_taken');
    });

    it('contributors can read but not manage categories', async () => {
      const list = await as(dee).get(`${base}/categories`).expect(200);
      expect(list.body.items).toContainEqual(
        expect.objectContaining({ name: 'Tech News', postCount: 0 }),
      );
      await as(dee).post(`${base}/categories`, { name: 'Mine' }).expect(403);
    });

    it('refuses to delete a category in use', async () => {
      const post = await as(cy)
        .post(`${base}/posts`, { title: 'Uses tech', categoryIds: [techId] })
        .expect(201);
      const res = await as(cy)
        .delete(`${base}/categories/${techId}`)
        .expect(409);
      expect(res.body.code).toBe('category_in_use');
      await as(cy).delete(`${base}/posts/${post.body.id}`).expect(204);
    });

    it('deleted posts no longer hold a category', async () => {
      const spare = await as(cy)
        .post(`${base}/categories`, { name: 'Short lived' })
        .expect(201);
      const post = await as(cy)
        .post(`${base}/posts`, {
          title: 'Gone soon',
          categoryIds: [spare.body.id],
        })
        .expect(201);
      await as(cy).delete(`${base}/posts/${post.body.id}`).expect(204);
      await as(cy).delete(`${base}/categories/${spare.body.id}`).expect(204);
    });
  });

  describe('drafts', () => {
    let postId: string;

    it('without an author profile, a draft starts with no byline', async () => {
      const res = await as(cy)
        .post(`${base}/posts`, { title: 'No byline yet' })
        .expect(201);
      expect(res.body).toMatchObject({ authorIds: [], byline: '' });
      await as(cy).delete(`${base}/posts/${res.body.id}`).expect(204);
    });

    it('a contributor starts a draft with their own byline and a slug from the title', async () => {
      const res = await as(dee)
        .post(`${base}/posts`, { title: 'Café Weekly: Issue #1' })
        .expect(201);
      expect(res.body).toMatchObject({
        status: 'DRAFT',
        version: 1,
        title: 'Café Weekly: Issue #1',
        emailSubject: 'Café Weekly: Issue #1',
        emailPreheader: '',
        slug: 'cafe-weekly-issue-1',
        body: { root: { props: {} }, content: [] },
        byline: 'dee',
        published: null,
        hasUnpublishedChanges: false,
      });
      expect(res.body.authorIds).toEqual([await authorIdOf(dee)]);
      postId = res.body.id;
    });

    it('saves with the current version and bumps it', async () => {
      const res = await as(dee)
        .patch(`${base}/posts/${postId}`, {
          version: 1,
          body: body(textBlock('t1')),
          excerpt: 'First issue',
          emailSubject: 'Issue #1',
          emailPreheader: 'Old preview',
        })
        .expect(200);
      expect(res.body).toMatchObject({
        version: 2,
        excerpt: 'First issue',
        emailSubject: 'Café Weekly: Issue #1',
        emailPreheader: 'First issue',
      });
      expect(res.body.body.content).toHaveLength(1);
    });

    it('rejects a stale save with the latest post, and writes nothing', async () => {
      const res = await as(dee)
        .patch(`${base}/posts/${postId}`, { version: 1, title: 'Overwrite!' })
        .expect(409);
      expect(res.body).toMatchObject({
        code: 'version_conflict',
        details: { currentVersion: 2 },
      });
      expect(res.body.details.current.title).toBe('Café Weekly: Issue #1');
    });

    it('validates the document and points at the bad block', async () => {
      const res = await as(dee)
        .patch(`${base}/posts/${postId}`, {
          version: 2,
          body: body({ type: 'Iframe', props: { id: 'x' } }),
        })
        .expect(400);
      expect(res.body.code).toBe('validation_failed');
      expect(res.body.fieldErrors).toEqual([
        expect.objectContaining({ path: 'body.content.0.type' }),
      ]);
    });

    it('accepts large documents (over Express’s 100kb default)', async () => {
      const big = body(
        textBlock('big', `<p>${'x'.repeat(90_000)}</p>`),
        textBlock('big2', `<p>${'y'.repeat(90_000)}</p>`),
      );
      await as(dee)
        .patch(`${base}/posts/${postId}`, { version: 2, body: big })
        .expect(200);
    });

    it('a contributor credits other active authors, but not archived ones', async () => {
      const cyAuthor = await authorIdOf(cy);
      const deeAuthor = await authorIdOf(dee);
      const archive = (status: string) =>
        as(cy).patch(`${base}/authors/${cyAuthor}`, { status }).expect(200);
      await archive('ARCHIVED');
      const blocked = await as(dee)
        .patch(`${base}/posts/${postId}`, {
          version: 3,
          authorIds: [deeAuthor, cyAuthor],
        })
        .expect(403);
      expect(blocked.body.code).toBe('author_not_assignable');
      await archive('ACTIVE');

      const res = await as(dee)
        .patch(`${base}/posts/${postId}`, {
          version: 3,
          authorIds: [deeAuthor, cyAuthor],
        })
        .expect(200);
      expect(res.body.byline).toBe('dee & cy');
      await as(dee)
        .patch(`${base}/posts/${postId}`, { version: 4, title: 'Issue #1' })
        .expect(200);
    });

    it('a contributor edits other people’s drafts but deletes only their own', async () => {
      const other = await as(cy)
        .post(`${base}/posts`, { title: 'Member draft' })
        .expect(201);
      const all = await as(dee).get(`${base}/posts`).expect(200);
      expect(all.body.items.map((post: { id: string }) => post.id).sort()).toEqual(
        [postId, other.body.id].sort(),
      );
      await as(dee).get(`${base}/posts/${other.body.id}`).expect(200);
      await as(dee)
        .patch(`${base}/posts/${other.body.id}`, {
          version: 1,
          title: 'Edited together',
        })
        .expect(200);
      await as(dee).post(`${base}/posts/${other.body.id}/request-review`).expect(200);
      await as(dee).delete(`${base}/posts/${other.body.id}`).expect(403);
      const own = await as(dee).post(`${base}/posts`, { title: 'Mine to delete' }).expect(201);
      await as(dee).delete(`${base}/posts/${own.body.id}`).expect(204);
    });

    it('rejects references to another publication', async () => {
      const otherPub = await as(cy)
        .post('/v1/publications', { name: `${runId} Other` })
        .expect(201);
      const foreign = await as(cy)
        .post(`/v1/publications/${otherPub.body.id}/categories`, {
          name: 'Elsewhere',
        })
        .expect(201);
      const res = await as(cy)
        .patch(`${base}/posts/${postId}`, {
          version: 5,
          categoryIds: [foreign.body.id],
        })
        .expect(400);
      expect(res.body.code).toBe('invalid_category');
    });
  });

  it('rejects unsafe social profile URLs in a post email layout', async () => {
    for (const x of ['javascript:alert(1)', 'data:image/svg+xml,invalid']) {
      const { body: error } = await as(ada).post(`${base}/posts`, {
        title: 'Newsletter URL validation',
        emailLayout: {
          root: { props: { layoutVersion: 2 } },
          content: [{
            type: 'EmailSocialLinks',
            props: { id: 'social', style, display: 'Icons only', iconTone: 'Dark', iconSize: 16, profiles: { x } },
          }],
        },
      }).expect(400);
      expect(error.fieldErrors).toEqual([{
        path: 'emailLayout.content.0.props.profiles.x',
        message: 'Use a valid profile URL',
      }]);
    }
  });

  describe('review and publishing', () => {
    let postId: string;
    let version: number;

    beforeAll(async () => {
      const res = await as(dee)
        .post(`${base}/posts`, {
          title: 'Ready to go',
          excerpt: 'A long preview. '.repeat(30).trim(),
          body: body(textBlock('p1', '<p>v1</p>')),
        })
        .expect(201);
      postId = res.body.id;
      version = res.body.version;
    });

    it('saves an incomplete email draft and requires unsubscribe only for email publishing', async () => {
      const post = await as(ada)
        .post(`${base}/posts`, {
          title: 'Web only story',
          body: body(textBlock('story')),
          sendEmail: true,
          emailLayout: {
            root: { props: { layoutVersion: 2 } },
            content: [{
              type: 'EmailArticleBody',
              props: { id: 'article', style, showTitle: false, showMeta: false },
            }],
          },
        })
        .expect(201);
      const path = `${base}/posts/${post.body.id}`;
      const blocked = await as(ada)
        .post(path + '/publish', { version: post.body.version, email: false })
        .expect(400);
      expect(JSON.stringify(blocked.body)).toContain('Unsubscribe');
      const web = await as(ada)
        .patch(path, { version: post.body.version, sendEmail: false })
        .expect(200);
      await as(ada).post(path + '/publish', { version: web.body.version, email: false }).expect(200);
      await as(ada).delete(path).expect(204);
    });

    it('contributors cannot publish but can ask for review', async () => {
      await as(dee)
        .post(`${base}/posts/${postId}/publish`, { version, email: false })
        .expect(403);
      const res = await as(dee)
        .post(`${base}/posts/${postId}/request-review`)
        .expect(200);
      expect(res.body.reviewRequestedAt).not.toBeNull();
      const queue = await as(cy).get(`${base}/posts?inReview=true`).expect(200);
      expect(queue.body.items.map((p: { id: string }) => p.id)).toContain(
        postId,
      );
    });

    it('publishing needs the current version', async () => {
      const res = await as(cy)
        .post(`${base}/posts/${postId}/publish`, { version: version + 5, email: false })
        .expect(409);
      expect(res.body.code).toBe('version_conflict');
    });

    it('publishes an immutable snapshot', async () => {
      // Simulate an old draft saved before email fields came from the post.
      await prisma.post.update({
        where: { id: postId },
        data: { emailSubject: 'Old subject', emailPreheader: 'Old preview' },
      });
      const res = await as(cy)
        .post(`${base}/posts/${postId}/publish`, { version, email: false })
        .expect(200);
      expect(res.body).toMatchObject({
        status: 'PUBLISHED',
        emailSubject: 'Ready to go',
        emailPreheader: 'A long preview. '.repeat(30).trim(),
        reviewRequestedAt: null,
        hasUnpublishedChanges: false,
        published: { sourceVersion: version },
      });
      expect(res.body.publishedAt).not.toBeNull();
      const published = await as(dee).get(`${base}/posts?status=PUBLISHED`).expect(200);
      expect(published.body.items.map((p: { id: string }) => p.id)).toEqual([postId]);
    });

    it('later edits stay in the draft until republished', async () => {
      // A contributor's own post is read-only for them once it has been live.
      await as(dee).get(`${base}/posts/${postId}`).expect(200);
      await as(dee)
        .patch(`${base}/posts/${postId}`, { version, title: 'Sneaky' })
        .expect(403);
      await as(dee).post(`${base}/posts/${postId}/request-review`).expect(403);
      await as(dee).post(`${base}/posts/${postId}/unpublish`).expect(403);
      await as(dee).delete(`${base}/posts/${postId}`).expect(403);
      const edited = await as(cy)
        .patch(`${base}/posts/${postId}`, {
          version,
          title: 'Ready to go (updated)',
          excerpt: '',
          body: body(textBlock('p1', '<p>v2</p>')),
        })
        .expect(200);
      expect(edited.body.hasUnpublishedChanges).toBe(true);
      expect(edited.body.emailSubject).toBe('Ready to go (updated)');
      expect(edited.body.emailPreheader).toBe('');

      const live = await prisma.postVersion.findUniqueOrThrow({
        where: { id: edited.body.published.versionId },
      });
      expect(live.title).toBe('Ready to go');
      expect(live.emailSubject).toBe(live.title);
      expect(live.emailPreheader).toBe('A long preview. '.repeat(30).trim());
      expect(JSON.stringify(live.body)).toContain('v1');
      expect(live.authors).toEqual([
        expect.objectContaining({ displayName: 'dee' }),
      ]);
      version = edited.body.version;
    });

    it('unpublish, then publishing the same version again reuses its snapshot', async () => {
      const republished = await as(cy)
        .post(`${base}/posts/${postId}/publish`, { version, email: false })
        .expect(200);
      const versionId = republished.body.published.versionId;
      const firstPublishedAt = republished.body.publishedAt;

      const off = await as(cy)
        .post(`${base}/posts/${postId}/unpublish`)
        .expect(200);
      expect(off.body.status).toBe('ARCHIVED');
      await as(dee)
        .patch(`${base}/posts/${postId}`, { version, title: 'Sneaky' })
        .expect(403);
      await as(dee).delete(`${base}/posts/${postId}`).expect(403);
      await as(cy).post(`${base}/posts/${postId}/unpublish`).expect(409);

      const again = await as(cy)
        .post(`${base}/posts/${postId}/publish`, { version, email: false })
        .expect(200);
      expect(again.body.published.versionId).toBe(versionId);
      expect(again.body.publishedAt).toBe(firstPublishedAt);
      expect(await prisma.postVersion.count({ where: { postId } })).toBe(2);
    });

    it('explains what blocks publishing', async () => {
      const empty = await as(cy)
        .post(`${base}/posts`, { title: '', authorIds: [] })
        .expect(201);
      const res = await as(cy)
        .post(`${base}/posts/${empty.body.id}/publish`, { version: 1, email: false })
        .expect(400);
      expect(res.body.code).toBe('cannot_publish');
      expect(res.body.fieldErrors.map((e: { path: string }) => e.path)).toEqual(
        ['title', 'body', 'authorIds'],
      );
    });
  });

  describe('listing and deleting', () => {
    it('filters, searches and paginates', async () => {
      const page1 = await as(cy).get(`${base}/posts?limit=2`).expect(200);
      expect(page1.body.items).toHaveLength(2);
      expect(page1.body.items[0]).not.toHaveProperty('body'); // summaries only
      const page2 = await as(cy)
        .get(`${base}/posts?limit=2&cursor=${page1.body.nextCursor}`)
        .expect(200);
      const ids = [...page1.body.items, ...page2.body.items].map(
        (p: { id: string }) => p.id,
      );
      expect(new Set(ids).size).toBe(ids.length);

      const published = await as(cy)
        .get(`${base}/posts?status=PUBLISHED`)
        .expect(200);
      expect(
        published.body.items.every(
          (p: { status: string }) => p.status === 'PUBLISHED',
        ),
      ).toBe(true);
      const search = await as(cy).get(`${base}/posts?q=ready to`).expect(200);
      expect(search.body.items.map((p: { title: string }) => p.title)).toEqual([
        'Ready to go (updated)',
      ]);
      const mine = await as(dee).get(`${base}/posts?mine=true`).expect(200);
      expect(mine.body.items.length).toBeGreaterThan(0);
    });

    it('deleting frees the slug and hides the post', async () => {
      const post = await as(cy)
        .post(`${base}/posts`, { title: 'Temporary', slug: 'temporary' })
        .expect(201);
      await as(cy).delete(`${base}/posts/${post.body.id}`).expect(204);
      await as(cy).get(`${base}/posts/${post.body.id}`).expect(404);
      await as(cy)
        .post(`${base}/posts`, { title: 'Temporary', slug: 'temporary' })
        .expect(201);
    });

    it('a post is invisible from another publication', async () => {
      const outsider = await signUp('eve');
      const posts = await as(cy).get(`${base}/posts?limit=1`).expect(200);
      await as(outsider)
        .get(`${base}/posts/${posts.body.items[0].id}`)
        .expect(404);
    });
  });
});
