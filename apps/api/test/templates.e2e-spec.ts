import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';

const runId = `tpl${Date.now().toString(36)}`;

interface TestUser {
  id: string;
  email: string;
  cookie: string;
}

interface Design {
  name: string;
  body: {
    root: { props: object };
    content: { type: string; props: Record<string, unknown> }[];
  };
  email: {
    root: { props: object };
    content: { type: string; props: Record<string, unknown> }[];
  };
}

describe('Templates (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let ada: TestUser; // owner
  let dee: TestUser; // writer
  let pubId: string;
  let base: string;
  let blankId: string;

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
      .post('/v1/publications', { name: `${runId} Letters` })
      .expect(201);
    pubId = pub.body.id;
    base = `/v1/publications/${pubId}`;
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

  describe('catalog', () => {
    it('lists the built-in newsletter templates to any signed-in user', async () => {
      const res = await as(dee).get('/v1/templates?kind=email').expect(200);
      const keys = res.body.items.map(
        (t: { catalogKey: string }) => t.catalogKey,
      );
      expect(keys.filter((key: string) => key !== 'blank').sort()).toEqual([
        'aera-newsletter',
        'avenue-newsletter',
        'daily-edit-newsletter',
        'forma-newsletter',
        'journia-newsletter',
        'logoipsum-newsletter',
        'veeera-newsletter',
      ]);
      expect(res.body.items[0]).not.toHaveProperty('design');
      expect(res.body.items[0].allowedBlockTypes.email).toContain(
        'EmailArticleBody',
      );
      blankId = res.body.items.find(
        (t: { catalogKey: string }) => t.catalogKey === 'blank',
      ).id;

      const one = await as(dee).get(`/v1/templates/${blankId}`).expect(200);
      expect(
        one.body.design.email.content.map((b: { type: string }) => b.type),
      ).toContain('EmailSection');
    });

    it('creates a post with its own copy of the Logoipsum newsletter', async () => {
      const { body } = await as(dee).get('/v1/templates?kind=email').expect(200);
      const logoipsum = body.items.find(
        (t: { catalogKey: string }) => t.catalogKey === 'logoipsum-newsletter',
      );
      const design = await as(dee)
        .get(`/v1/templates/${logoipsum.id}`)
        .expect(200);
      const post = await as(dee)
        .post(`${base}/posts`, {
          title: 'Logoipsum issue',
          emailTemplateId: logoipsum.id,
        })
        .expect(201);
      expect(post.body.body).toEqual(design.body.design.body);
      expect(post.body.emailLayout).toEqual(design.body.design.email);
      expect(post.body.emailTemplateVersionId).not.toBeNull();
    });

    it('creates an editable draft from the Journia newsletter catalog entry', async () => {
      const { body: catalog } = await as(dee).get('/v1/templates?kind=email').expect(200);
      const template = catalog.items.find((item: { catalogKey: string }) => item.catalogKey === 'journia-newsletter');
      const { body } = await as(dee).get(`/v1/templates/${template.id}`).expect(200);
      const { body: draft } = await as(dee).post(`${base}/posts`, {
        title: 'Journia draft', emailTemplateId: template.id,
      }).expect(201);
      expect(draft.body).toEqual(body.design.body);
      expect(draft.emailLayout).toEqual(body.design.email);
      expect(draft.emailTemplateVersionId).not.toBeNull();
    });

    it('needs sign-in', async () => {
      await request(app.getHttpServer()).get('/v1/templates').expect(401);
    });

    it('does not show publication templates as catalog entries', async () => {
      const own = await as(ada)
        .post(`${base}/templates`, { fromTemplateId: blankId, name: 'Private' })
        .expect(201);
      await as(ada).get(`/v1/templates/${own.body.id}`).expect(404);
      await as(ada).delete(`${base}/templates/${own.body.id}`).expect(204);
    });
  });

  describe('saved email sections', () => {
    const makeSection = () => ({
      id: crypto.randomUUID(),
      name: '  Main story  ',
      includeContent: true,
      section: { type: 'EmailSection', props: { id: 'story', name: 'Story', style: { padding: 24 }, content: [
        { type: 'EmailText', props: { id: 'intro', name: 'Intro', style: {}, text: 'An authored introduction' } },
      ] } },
    });

    it('saves and retries a named section, scoped to the publication library', async () => {
      const path = `${base}/email-sections`;
      const payload = makeSection();
      const created = await as(ada).post(path, payload).expect(201);
      expect(created.body).toMatchObject({ ...payload, name: 'Main story' });
      const retried = await as(ada).post(path, payload).expect(201);
      expect(retried.body).toEqual(created.body);
      const list = await as(dee).get(path).expect(200);
      expect(list.body.items).toEqual([created.body]);
      const { body: other } = await as(ada).post('/v1/publications', { name: `${runId} Other library` }).expect(201);
      expect((await as(ada).get(`/v1/publications/${other.id}/email-sections`).expect(200)).body.items).toEqual([]);
      await as(ada).post(`/v1/publications/${other.id}/email-sections`, payload).expect(409);
      const templates = await as(ada).get(`${base}/templates`).expect(200);
      expect(templates.body.items.some((item: { id: string }) => item.id === created.body.id)).toBe(false);
    });

    it('is open to everyone in the publication, and rejects non-section or unsafe content', async () => {
      const path = `${base}/email-sections`;
      await request(app.getHttpServer()).get(path).expect(401);
      await as(dee).post(path, makeSection()).expect(201);
      const { body: other } = await as(ada).post('/v1/publications', { name: `${runId} Not dee's` }).expect(201);
      await as(dee).get(`/v1/publications/${other.id}/email-sections`).expect(404);
      await as(dee).post(`/v1/publications/${other.id}/email-sections`, makeSection()).expect(404);
      const payload = makeSection();
      await as(ada).post(path, { ...payload, section: { ...payload.section, type: 'EmailArticleBody' } }).expect(400);
      await as(ada).post(path, { ...payload, section: { ...payload.section, props: { ...payload.section.props, content: [
        ...payload.section.props.content,
        { type: 'EmailImage', props: { id: 'picture', name: 'Bad URL', style: {}, src: 'javascript:alert(1)' } },
      ] } } }).expect(400);
    });
  });

  it('saves email settings and uses the default template for new posts', async () => {
    const { body: publication } = await as(ada)
      .post('/v1/publications', { name: `${runId} Sender defaults` })
      .expect(201);
    const workspace = `/v1/publications/${publication.id}`;
    const settings = workspace + '/email-settings';
    const { body: catalog } = await as(ada).get('/v1/templates?kind=email').expect(200);
    const { id } = catalog.items.find((item: { catalogKey: string }) => item.catalogKey === 'forma-newsletter');
    await as(dee).patch(base + '/email-settings', { fromName: 'Reader' }).expect(403);
    await as(ada).patch(settings, { fromEmail: 'sender@example.test' }).expect(400);
    await as(ada).patch(settings, { fromName: 'Name\nBcc: test@example.test' }).expect(400);
    await as(ada).patch(settings, { defaultTemplateId: pubId }).expect(400);
    const values = {
      fromName: 'The Morning', replyToEmail: 'reply@example.test',
      defaultTemplateId: id, trackClicks: false, showReadOnline: false,
    };
    await as(ada).patch(settings, values).expect(200);
    expect((await as(ada).get(settings).expect(200)).body).toMatchObject(values);
    const { body: post } = await as(ada).post(workspace + '/posts', { title: 'Morning issue' }).expect(201);
    expect(post.emailTemplateId).toBe(id);
    expect(post.emailTemplateVersionId).not.toBeNull();
    const { body: explicit } = await as(ada)
      .post(workspace + '/posts', { title: 'No template', emailTemplateId: null }).expect(201);
    expect(explicit.emailTemplateId).toBeNull();
  });

  describe('reply address', () => {
    const create = async (name: string) => {
      const { body } = await as(ada)
        .post('/v1/publications', { name: `${runId} ${name}` })
        .expect(201);
      return { id: body.id as string, settings: `/v1/publications/${body.id}/email-settings` };
    };
    const replyTo = async (settings: string) =>
      (await as(ada).get(settings).expect(200)).body.replyToEmail;

    it('starts as the account email of whoever creates the publication', async () => {
      const { body: me } = await as(ada).get('/v1/auth/me').expect(200);
      const { settings } = await create('Replies');
      expect(await replyTo(settings)).toBe(me.email);
    });

    it('can be changed or cleared, and stays empty once cleared', async () => {
      const { settings } = await create('Cleared replies');
      await as(ada).patch(settings, { replyToEmail: 'desk@example.test' }).expect(200);
      expect(await replyTo(settings)).toBe('desk@example.test');
      await as(ada).patch(settings, { replyToEmail: null }).expect(200);
      expect(await replyTo(settings)).toBeNull();
      await as(ada).patch(settings, { fromName: 'New name' }).expect(200);
      expect(await replyTo(settings)).toBeNull();
    });

    it('is not filled in for publications that already existed', async () => {
      const { id, settings } = await create('Older');
      // Made before the default: no address, or no settings row at all.
      await prisma.emailSettings.update({ where: { publicationId: id }, data: { replyToEmail: null } });
      expect(await replyTo(settings)).toBeNull();
      await prisma.emailSettings.delete({ where: { publicationId: id } });
      expect(await replyTo(settings)).toBeNull();
      await as(ada).patch(settings, { trackOpens: false }).expect(200);
      expect(await replyTo(settings)).toBeNull();
    });
  });

  describe('publication templates', () => {
    let id: string;
    let revision: number;
    let saved: Design;

    it('copies a catalog template as version 1', async () => {
      const { body: blank } = await as(ada).get(`/v1/templates/${blankId}`).expect(200);
      expect(blank.version).toEqual(expect.any(Number));
      const res = await as(ada)
        .post(`${base}/templates`, {
          fromTemplateId: blankId,
          name: 'Monday letter',
        })
        .expect(201);
      expect(res.body).toMatchObject({
        name: 'Monday letter',
        version: 1,
        revision: 1,
        hasUnsavedChanges: false,
        draft: null,
        source: { templateId: blankId, catalogKey: 'blank', version: blank.version },
      });
      ({ id, revision } = res.body);
      saved = res.body.saved;
    });

    it('contributors create and edit templates but cannot delete them', async () => {
      await as(dee).get(`${base}/templates/${id}`).expect(200);
      const own = await as(dee)
        .post(`${base}/templates`, { fromTemplateId: blankId, name: 'By dee' })
        .expect(201);
      const url = `${base}/templates/${own.body.id}`;
      const draft = await as(dee)
        .put(`${url}/draft`, { revision: own.body.revision, ...own.body.saved, name: 'By dee 2' })
        .expect(200);
      await as(dee).post(`${url}/save`, { revision: draft.body.revision }).expect(200);
      await as(dee).delete(url).expect(403);
      await as(ada).delete(url).expect(204);
    });

    it('autosaves a draft without touching the saved version', async () => {
      const draft = structuredClone(saved);
      draft.name = 'Monday letter v2';
      draft.email.content[0].props.name = 'MONDAY';
      const res = await as(ada)
        .put(`${base}/templates/${id}/draft`, { revision, ...draft })
        .expect(200);
      expect(res.body).toMatchObject({
        version: 1,
        revision: revision + 1,
        hasUnsavedChanges: true,
        draftName: 'Monday letter v2',
        name: 'Monday letter',
      });
      expect(res.body.saved.email.content[0].props.name).not.toBe('MONDAY');
      revision = res.body.revision;
    });

    it('rejects a stale draft write with the latest template', async () => {
      const res = await as(ada)
        .put(`${base}/templates/${id}/draft`, {
          revision: revision - 1,
          ...saved,
        })
        .expect(409);
      expect(res.body).toMatchObject({
        code: 'version_conflict',
        details: { currentRevision: revision },
      });
      expect(res.body.details.current.draft.name).toBe('Monday letter v2');
    });

    it('a draft equal to the saved version is dropped', async () => {
      const res = await as(ada)
        .put(`${base}/templates/${id}/draft`, { revision, ...saved })
        .expect(200);
      expect(res.body).toMatchObject({ hasUnsavedChanges: false, draft: null });
      revision = res.body.revision;
    });

    it('save checks the full rules and commits a new version', async () => {
      const broken = structuredClone(saved);
      broken.email.content = broken.email.content.filter(
        (b) => b.type !== 'EmailSection',
      );
      revision = (
        await as(ada)
          .put(`${base}/templates/${id}/draft`, { revision, ...broken })
          .expect(200)
      ).body.revision;
      const refused = await as(ada)
        .post(`${base}/templates/${id}/save`, { revision })
        .expect(400);
      expect(refused.body).toMatchObject({
        code: 'cannot_save_template',
        message: 'Add an Unsubscribe widget to the email layout',
      });

      const fixed = structuredClone(saved);
      fixed.email.content[0].props.name = 'TUESDAY';
      revision = (
        await as(ada)
          .put(`${base}/templates/${id}/draft`, { revision, ...fixed })
          .expect(200)
      ).body.revision;
      const res = await as(ada)
        .post(`${base}/templates/${id}/save`, { revision })
        .expect(200);
      expect(res.body).toMatchObject({
        version: 2,
        hasUnsavedChanges: false,
        draft: null,
      });
      expect(res.body.saved.email.content[0].props.name).toBe('TUESDAY');
      revision = res.body.revision;

      const versions = await as(dee)
        .get(`${base}/templates/${id}/versions`)
        .expect(200);
      expect(
        versions.body.items.map((v: { version: number }) => v.version),
      ).toEqual([2, 1]);
    });

    it('discarding a draft restores the saved version', async () => {
      const draft = structuredClone(saved);
      draft.name = 'Scratch';
      revision = (
        await as(ada)
          .put(`${base}/templates/${id}/draft`, { revision, ...draft })
          .expect(200)
      ).body.revision;
      const res = await as(ada)
        .delete(`${base}/templates/${id}/draft?revision=${revision}`)
        .expect(200);
      expect(res.body).toMatchObject({
        hasUnsavedChanges: false,
        name: 'Monday letter',
      });
      revision = res.body.revision;
    });

    it('new posts copy the saved version; later saves leave them alone', async () => {
      const post = await as(dee)
        .post(`${base}/posts`, { title: 'From template', emailTemplateId: id })
        .expect(201);
      expect(post.body.emailLayout.content[0].props.name).toBe('TUESDAY');
      expect(post.body.emailTemplateVersionId).not.toBeNull();

      const next = structuredClone(saved);
      next.email.content[0].props.name = 'WEDNESDAY';
      revision = (
        await as(ada)
          .put(`${base}/templates/${id}/draft`, { revision, ...next })
          .expect(200)
      ).body.revision;
      revision = (
        await as(ada)
          .post(`${base}/templates/${id}/save`, { revision })
          .expect(200)
      ).body.revision;

      const again = await as(dee)
        .get(`${base}/posts/${post.body.id}`)
        .expect(200);
      expect(again.body.emailLayout.content[0].props.name).toBe('TUESDAY');
    });

    it('is invisible to other publications', async () => {
      const outsider = await signUp('eve');
      await as(outsider).get(`${base}/templates/${id}`).expect(404);
      const theirs = await as(outsider)
        .post('/v1/publications', { name: `${runId} Elsewhere` })
        .expect(201);
      const res = await as(outsider)
        .post(`/v1/publications/${theirs.body.id}/templates`, {
          fromTemplateId: id,
        })
        .expect(400);
      expect(res.body.code).toBe('invalid_template');
    });

    it('archiving hides it from lists and new posts; existing posts keep their copy', async () => {
      await as(ada).delete(`${base}/templates/${id}`).expect(204);
      const list = await as(ada).get(`${base}/templates`).expect(200);
      expect(list.body.items.map((t: { id: string }) => t.id)).not.toContain(
        id,
      );
      const res = await as(ada)
        .post(`${base}/posts`, { title: 'x', emailTemplateId: id })
        .expect(400);
      expect(res.body.code).toBe('invalid_template');
    });
  });
});
