import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';

const origin = process.env.WEB_ORIGIN ?? 'http://localhost:3000';
const runId = `frm${Date.now().toString(36)}`;

interface TestUser {
  id: string;
  email: string;
  cookie: string;
}

interface Field {
  id: string;
  type: string;
  label: string;
  required: boolean;
  options: string[];
}

interface Block {
  type: string;
  props: Record<string, unknown> & { id: string };
}

/** Finds the first Form block in a page document. */
function findForm(value: unknown): Block | undefined {
  if (Array.isArray(value)) {
    for (const v of value) {
      const found = findForm(v);
      if (found) return found;
    }
  } else if (value && typeof value === 'object') {
    const node = value as Block;
    if (node.type === 'Form') return node;
    for (const v of Object.values(value)) {
      const found = findForm(v);
      if (found) return found;
    }
  }
  return undefined;
}

/** A response that satisfies every required field of the form. */
function validValues(fields: Field[]): Record<string, string | boolean> {
  const values: Record<string, string | boolean> = {};
  for (const f of fields) {
    if (!f.required) continue;
    values[f.id] =
      f.type === 'checkbox'
        ? true
        : f.type === 'email'
          ? 'visitor@example.com'
          : f.type === 'url'
            ? 'https://example.com'
            : f.type === 'tel'
              ? '+1 555 010 2000'
              : f.type === 'select'
                ? f.options[0]
                : 'Hello';
  }
  return values;
}

describe('Forms (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let ada: TestUser; // owner
  let cy: TestUser; // editor
  let dee: TestUser; // writer
  let base: string;
  let formId: string;
  let fields: Field[];
  let servicesPageId: string;

  const as = (user: TestUser) => ({
    get: (url: string) =>
      request(app.getHttpServer()).get(url).set('Cookie', user.cookie),
    post: (url: string, data?: object) =>
      request(app.getHttpServer())
        .post(url)
        .set('Cookie', user.cookie)
        .set('Origin', origin)
        .send(data),
    patch: (url: string, data: object) =>
      request(app.getHttpServer())
        .patch(url)
        .set('Cookie', user.cookie)
        .set('Origin', origin)
        .send(data),
    delete: (url: string) =>
      request(app.getHttpServer()).delete(url).set('Cookie', user.cookie).set('Origin', origin),
  });
  const visitor = (id: string, data: object, key?: string) => {
    const req = request(app.getHttpServer()).post(
      `/v1/public/forms/${id}/submissions`,
    );
    return (key ? req.set('Idempotency-Key', key) : req).send(data);
  };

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

  async function invite(user: TestUser, role: string) {
    await prisma.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() } });
    const res = await as(ada)
      .post(`${base}/invitations`, { email: user.email, role })
      .expect(201);
    await as(user)
      .post('/v1/invitations/accept', {
        token: new URL(res.body.acceptUrl).pathname.split('/').pop(),
      })
      .expect(200);
  }

  async function publish() {
    const { revision } = (await as(ada).get(`${base}/website`).expect(200))
      .body;
    return (
      await as(ada).post(`${base}/website/publish`, { revision }).expect(200)
    ).body;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = setupApp(moduleRef.createNestApplication({ bodyParser: false }));
    await app.init();
    prisma = app.get(PrismaService);
    [ada, cy, dee] = await Promise.all(['ada', 'cy', 'dee'].map(signUp));
    const pub = await as(ada)
      .post('/v1/publications', { name: `${runId} Studio` })
      .expect(201);
    base = `/v1/publications/${pub.body.id}`;
    await invite(cy, 'EDITOR');
    await invite(dee, 'WRITER');
    const catalog = await as(ada).get('/v1/templates?kind=website').expect(200);
    const cloudline = catalog.body.items.find(
      (t: { catalogKey: string }) => t.catalogKey === 'cloudline',
    );
    const site = await as(ada)
      .post(`${base}/website/apply-template`, { templateId: cloudline.id })
      .expect(200);
    servicesPageId = site.body.pages.find(
      (p: { path: string }) => p.path === '/services',
    ).id;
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

  it('has no forms until the website is published', async () => {
    const res = await as(ada).get(`${base}/forms`).expect(200);
    expect(res.body.items).toEqual([]);
  });

  it('publishing registers each Form block as a versioned form', async () => {
    const site = await publish();
    const res = await as(cy).get(`${base}/forms`).expect(200);
    expect(res.body.items.length).toBeGreaterThan(0);
    const form = res.body.items.find(
      (f: { page: { path: string } }) => f.page.path === '/services',
    );
    expect(form).toMatchObject({
      isLive: true,
      acceptingSubmissions: true,
      version: 1,
      submissionCount: 0,
    });
    formId = form.id;

    const detail = await as(cy).get(`${base}/forms/${formId}`).expect(200);
    fields = detail.body.definition.fields;
    expect(fields.length).toBeGreaterThan(0);

    // The published snapshot maps the block to the form, for the public site.
    const version = await prisma.websiteVersion.findUniqueOrThrow({
      where: { id: site.published.versionId },
    });
    const forms = (
      version.snapshot as { forms: Record<string, Record<string, string>> }
    ).forms;
    expect(Object.values(forms[servicesPageId])).toContain(formId);
  });

  it('contributors cannot read responses', async () => {
    await as(dee).get(`${base}/forms`).expect(403);
  });

  describe('public submissions', () => {
    it('accepts a valid response without sign-in', async () => {
      const res = await visitor(formId, { values: validValues(fields) }).expect(
        201,
      );
      expect(res.body).toEqual({
        id: expect.any(String),
        receivedAt: expect.any(String),
      });
    });

    it('validates against the live definition and rejects unknown fields', async () => {
      const required = fields.find((f) => f.required)!;
      const missing = await visitor(formId, {
        values: { ...validValues(fields), [required.id]: '' },
      }).expect(400);
      expect(missing.body).toMatchObject({ code: 'invalid_submission' });
      expect(missing.body.fieldErrors[0].path).toBe(`values.${required.id}`);

      const extra = await visitor(formId, {
        values: { ...validValues(fields), publicationId: 'x' },
      }).expect(400);
      expect(
        extra.body.fieldErrors.map((e: { path: string }) => e.path),
      ).toContain('values.publicationId');

      const email = fields.find((f) => f.type === 'email');
      if (email) {
        await visitor(formId, {
          values: { ...validValues(fields), [email.id]: 'not-an-email' },
        }).expect(400);
      }
    });

    it('an Idempotency-Key retry returns the first submission', async () => {
      const key = `retry-${runId}`;
      const first = await visitor(
        formId,
        { values: validValues(fields) },
        key,
      ).expect(201);
      const again = await visitor(
        formId,
        { values: validValues(fields) },
        key,
      ).expect(200);
      expect(again.body.id).toBe(first.body.id);
    });

    it('unknown forms are 404', async () => {
      await visitor('00000000-0000-4000-8000-000000000000', {
        values: {},
      }).expect(404);
    });
  });

  describe('inbox', () => {
    it('lists responses newest first with the fields they answered, paginated', async () => {
      const page1 = await as(cy)
        .get(`${base}/forms/${formId}/submissions?limit=1`)
        .expect(200);
      expect(page1.body.items).toHaveLength(1);
      expect(page1.body.items[0]).toMatchObject({ version: 1 });
      expect(
        page1.body.items[0].fields.map((f: { id: string }) => f.id),
      ).toEqual(fields.map((f) => f.id));
      expect(page1.body.items[0]).not.toHaveProperty('ipHash');
      const page2 = await as(cy)
        .get(
          `${base}/forms/${formId}/submissions?limit=1&cursor=${page1.body.nextCursor}`,
        )
        .expect(200);
      expect(page2.body.items[0].id).not.toBe(page1.body.items[0].id);
    });

    it('members pause a form; contributors cannot', async () => {
      await as(dee)
        .patch(`${base}/forms/${formId}`, { acceptingSubmissions: false })
        .expect(403);
      await as(cy)
        .patch(`${base}/forms/${formId}`, { acceptingSubmissions: false })
        .expect(200);
      const res = await visitor(formId, { values: validValues(fields) }).expect(
        409,
      );
      expect(res.body.code).toBe('form_closed');
      await as(ada)
        .patch(`${base}/forms/${formId}`, {
          acceptingSubmissions: true,
          name: 'Project inquiry',
        })
        .expect(200);
    });

    it('members delete a response; contributors cannot', async () => {
      const list = await as(ada)
        .get(`${base}/forms/${formId}/submissions`)
        .expect(200);
      const id = list.body.items[0].id;
      await as(dee)
        .delete(`${base}/forms/${formId}/submissions/${id}`)
        .expect(403);
      await as(cy)
        .delete(`${base}/forms/${formId}/submissions/${id}`)
        .expect(204);
      await as(ada)
        .delete(`${base}/forms/${formId}/submissions/${id}`)
        .expect(404);
    });

    it('another publication cannot read them', async () => {
      const eve = await signUp('eve');
      const theirs = await as(eve)
        .post('/v1/publications', { name: `${runId} Other` })
        .expect(201);
      await as(eve)
        .get(`/v1/publications/${theirs.body.id}/forms/${formId}`)
        .expect(404);
    });
  });

  describe('changes on publish', () => {
    it('a field change adds a version; old responses keep their own fields', async () => {
      const page = (
        await as(ada).get(`${base}/website/pages/${servicesPageId}`).expect(200)
      ).body;
      const form = findForm(page.data)!;
      (form.props.fields as Field[]).push({
        id: 'budget',
        type: 'select',
        label: 'Budget',
        required: true,
        options: ['Small', 'Large'],
        // @ts-expect-error extra editor props
        placeholder: '',
        width: 'full',
      });
      await as(ada)
        .patch(`${base}/website/pages/${servicesPageId}`, {
          version: page.version,
          data: page.data,
        })
        .expect(200);

      // Still the old definition until the website is published.
      await visitor(formId, {
        values: { ...validValues(fields), budget: 'Small' },
      }).expect(400);
      await publish();

      const detail = await as(ada).get(`${base}/forms/${formId}`).expect(200);
      expect(detail.body).toMatchObject({
        version: 2,
        name: 'Project inquiry',
      });
      expect(
        detail.body.versions.map((v: { version: number }) => v.version),
      ).toEqual([2, 1]);
      await visitor(formId, { values: validValues(fields) }).expect(400); // budget is required now
      await visitor(formId, {
        values: { ...validValues(fields), budget: 'Large' },
      }).expect(201);
      fields = detail.body.definition.fields;

      const inbox = await as(ada)
        .get(`${base}/forms/${formId}/submissions`)
        .expect(200);
      expect(inbox.body.items[0].version).toBe(2);
      expect(inbox.body.items.at(-1).version).toBe(1);
      expect(
        inbox.body.items.at(-1).fields.map((f: { id: string }) => f.id),
      ).not.toContain('budget');
    });

    it('a copied page gets its own form', async () => {
      const copy = await as(ada)
        .post(`${base}/website/pages`, {
          title: 'Services copy',
          copyFromPageId: servicesPageId,
        })
        .expect(201);
      await publish();
      const list = await as(ada).get(`${base}/forms`).expect(200);
      const copied = list.body.items.find(
        (f: { page: { id: string } | null }) => f.page?.id === copy.body.id,
      );
      expect(copied.id).not.toBe(formId);
      expect(copied).toMatchObject({ version: 1, submissionCount: 0 });

      // Removing the page takes its form off the site at the next publish.
      await as(ada).delete(`${base}/website/pages/${copy.body.id}`).expect(204);
      await visitor(copied.id, { values: validValues(fields) }).expect(201); // still live
      await publish();
      await visitor(copied.id, { values: validValues(fields) }).expect(404);
      const after = (
        await as(ada).get(`${base}/forms/${copied.id}`).expect(200)
      ).body;
      expect(after).toMatchObject({
        isLive: false,
        page: null,
        submissionCount: 1,
      });
    });
  });
});
