import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';

// Everything this suite creates is tagged with runId and deleted afterwards.
const runId = `x${Date.now().toString(36)}`;
const origin = process.env.WEB_ORIGIN ?? 'http://localhost:3000';
// A writer's own website: the same site as the API, so browsers send it the staff cookies.
const evil = `https://evil.${process.env.SITE_DOMAIN ?? 'mailbudget.app'}`;
const password = 'a-long-enough-password';

interface TestUser {
  id: string;
  email: string;
  access: string;
  refresh: string;
}

describe('Requests from other websites (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let owner: TestUser;
  let admin: TestUser;
  let publicationId: string;
  let transfer: string;

  const post = (url: string, headers: Record<string, string>) =>
    request(app.getHttpServer()).post(url).set(headers);
  const ownerId = async () =>
    (
      await prisma.publicationMember.findFirstOrThrow({
        where: { publicationId, role: 'OWNER' },
      })
    ).userId;
  const openSessions = (user: TestUser) =>
    prisma.session.count({ where: { userId: user.id, revokedAt: null } });

  async function signUp(name: string): Promise<TestUser> {
    const email = `${name}@${runId}.test`;
    const res = await post('/v1/auth/signup', {})
      .send({ email, password, name })
      .expect(201);
    const cookies = res.headers['set-cookie'] as unknown as string[];
    const cookie = (key: string) =>
      cookies.find((c) => c.startsWith(`${key}=`))!.split(';')[0];
    return {
      id: res.body.id,
      email,
      access: cookie('mb_access'),
      refresh: cookie('mb_refresh'),
    };
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = setupApp(moduleRef.createNestApplication({ bodyParser: false }));
    await app.init();
    prisma = app.get(PrismaService);
    owner = await signUp('owner');
    admin = await signUp('admin');
    const created = await post('/v1/publications', { Cookie: owner.access })
      .send({ name: runId, slug: runId })
      .expect(201);
    publicationId = created.body.id;
    transfer = `/v1/publications/${publicationId}/transfer-ownership`;
    await prisma.publicationMember.create({
      data: { publicationId, userId: admin.id, role: 'ADMIN' },
    });
  });

  afterAll(async () => {
    if (!app) return;
    await prisma.publication.deleteMany({ where: { slug: runId } });
    await prisma.user.deleteMany({
      where: { email: { endsWith: `@${runId}.test` } },
    });
    await app.close();
  });

  it("refuses a form on a writer's website", async () => {
    const res = await post(transfer, { Cookie: owner.access, Origin: evil })
      .type('form')
      .send({ userId: admin.id })
      .expect(403);
    expect(res.body.code).toBe('wrong_origin');
    expect(await ownerId()).toBe(owner.id);

    const logout = await post('/v1/auth/logout', {
      Cookie: owner.refresh,
      Origin: evil,
    })
      .type('form')
      .send({ a: 'b' })
      .expect(403);
    expect(logout.body.code).toBe('wrong_origin');
    expect(await openSessions(owner)).toBe(1);
  });

  it('refuses text/plain when the browser sent no origin', async () => {
    const body = JSON.stringify({ userId: admin.id });
    await post(transfer, { Cookie: owner.access })
      .type('text/plain')
      .send(body)
      .expect(403);
    await post('/v1/auth/logout', { Cookie: owner.refresh })
      .type('text/plain')
      .send(body)
      .expect(403);
    expect(await ownerId()).toBe(owner.id);
    expect(await openSessions(owner)).toBe(1);
  });

  it.each([
    ['put', '/website/parts/footer'],
    ['patch', ''],
    ['delete', ''],
  ] as const)('checks %s too', async (method, path) => {
    const res = await request(app.getHttpServer())
      [method](`/v1/publications/${publicationId}${path}`)
      .set({ Cookie: owner.access, Origin: evil })
      .send({ name: 'Taken over' })
      .expect(403);
    expect(res.body.code).toBe('wrong_origin');
  });

  it('leaves reading alone', () =>
    request(app.getHttpServer())
      .get(`/v1/publications/${publicationId}`)
      .set({ Cookie: owner.access, Origin: evil })
      .expect(200));

  it('does not read form bodies, so a form cannot sign anyone in either', async () => {
    await post('/v1/auth/login', { Origin: evil })
      .type('form')
      .send({ email: admin.email, password })
      .expect(400);
    await post(transfer, { Cookie: owner.access, Origin: origin })
      .type('form')
      .send({ userId: admin.id })
      .expect(400);
    expect(await ownerId()).toBe(owner.id);
  });

  it('leaves public routes alone, also with the staff cookie', async () => {
    // What mail providers send: a form body, with the token in the address.
    const res = await post('/v1/public/unsubscribe/one-click?token=a.b.c', {
      Cookie: owner.access,
      Origin: evil,
    })
      .type('form')
      .send({ 'List-Unsubscribe': 'One-Click' });
    expect(res.status).not.toBe(403);
    await post('/v1/public/sites/nowhere/subscribe', {
      Cookie: owner.access,
      Origin: evil,
    })
      .send({ email: `reader@${runId}.test` })
      .expect((answer) => expect(answer.status).not.toBe(403));
  });

  it('leaves access tokens in a header alone', async () => {
    const token = owner.access.slice('mb_access='.length);
    await post(transfer, { Authorization: `Bearer ${token}`, Origin: evil })
      .send({ userId: owner.id })
      .expect((res) => expect(res.body.code).not.toBe('wrong_origin'));
    // No body and no Origin, as a script would send it.
    await request(app.getHttpServer())
      .delete(`/v1/publications/${publicationId}/members/${owner.id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect((res) => expect(res.body.code).not.toBe('wrong_origin'));
  });

  it('works from the web app', async () => {
    await post(transfer, { Cookie: owner.access, Origin: origin })
      .send({ userId: admin.id })
      .expect(200);
    expect(await ownerId()).toBe(admin.id);
    const renewed = await post('/v1/auth/refresh', {
      Cookie: owner.refresh,
      Origin: origin,
    }).expect(200);
    const refresh = (renewed.headers['set-cookie'] as unknown as string[])
      .find((c) => c.startsWith('mb_refresh='))!
      .split(';')[0];
    await post('/v1/auth/logout', { Cookie: refresh, Origin: origin }).expect(
      204,
    );
    expect(await openSessions(owner)).toBe(0);
  });
});
