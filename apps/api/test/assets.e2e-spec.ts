import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';

const origin = process.env.WEB_ORIGIN ?? 'http://localhost:3000';
describe('Publication image library (e2e)', () => {
  const runId = `assets${Date.now().toString(36)}`;
  const email = `owner@${runId}.test`;
  let app: INestApplication<App>;
  let cookie: string;
  let primary: string;
  let secondary: string;

  beforeAll(async () => {
    vi.stubEnv('CLOUDINARY_URL', 'cloudinary://12345:test-secret@assets-test');
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = setupApp(module.createNestApplication({ bodyParser: false }));
    await app.init();
    const user = await request(app.getHttpServer()).post('/v1/auth/signup')
      .send({ email, password: 'a-long-enough-password', name: 'Media tester' }).expect(201);
    cookie = (user.headers['set-cookie'] as unknown as string[])
      .find((value) => value.startsWith('mb_access='))!.split(';')[0];
    [primary, secondary] = await Promise.all(['Primary', 'Secondary'].map(async (suffix) => {
      const publication = await request(app.getHttpServer()).post('/v1/publications')
        .set('Cookie', cookie).send({ name: `${runId} ${suffix}` }).expect(201);
      return `/v1/publications/${publication.body.id}/assets`;
    }));
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    if (!app) return;
    const prisma = app.get(PrismaService);
    await prisma.publication.deleteMany({ where: { slug: { startsWith: runId } } });
    await prisma.user.deleteMany({ where: { email } });
    await app.close();
  });

  const browse = (url: string) => request(app.getHttpServer()).get(url).set('Cookie', cookie);
  const complete = (url: string, id: string) => request(app.getHttpServer())
    .post(`${url}/${id}/complete`).set('Cookie', cookie).set('Origin', origin);

  async function startUpload(filename: string) {
    const started = await request(app.getHttpServer()).post(`${primary}/uploads`)
      .set('Cookie', cookie).send({ filename, mimeType: 'image/png', sizeBytes: 500 }).expect(201);
    return started.body.assetId as string;
  }

  it('lists only completed publication uploads and reports usage across searches and pages', async () => {
    const externalFetch = vi.spyOn(globalThis, 'fetch');
    externalFetch.mockResolvedValueOnce(Response.json({ bytes: 321, format: 'png', resource_type: 'image' }));
    externalFetch.mockResolvedValueOnce(Response.json({ bytes: 345, format: 'png', resource_type: 'image' }));

    const first = await startUpload('hero_1.png');
    const second = await startUpload('heroT1.png');
    const pending = await startUpload('pending.png');
    await complete(secondary, pending).expect(404);
    await complete(primary, first).expect(200);
    await complete(primary, second).expect(200);

    const page = (await browse(`${primary}?limit=1`).expect(200)).body;
    expect(page).toMatchObject({ items: [{ id: second }], usedBytes: 666 });
    const next = await browse(`${primary}?limit=1&cursor=${encodeURIComponent(page.nextCursor)}`).expect(200);
    expect(next.body).toMatchObject({ items: [{ id: first }], nextCursor: null });

    const search = await browse(`${primary}?search=HERO_1`).expect(200);
    expect(search.body).toMatchObject({ items: [{ id: first }], usedBytes: 666, nextCursor: null });
    expect(search.body.items).toHaveLength(1);
    expect((await browse(secondary).expect(200)).body).toMatchObject({ items: [], usedBytes: 0 });
  });
});
