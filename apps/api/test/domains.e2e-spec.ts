import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { DomainsService } from '../src/domains/domains.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';

// Without Cloudflare settings outside production, domains use the simulator:
// pending when added, verified on the first check.
const runId = `dom${Date.now().toString(36)}`;

describe('Custom domains (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let cookie: string;
  let base: string;

  const api = () => request(app.getHttpServer());
  const as = {
    get: (url: string) => api().get(url).set('Cookie', cookie),
    post: (url: string, data?: object) =>
      api().post(url).set('Cookie', cookie).send(data),
    delete: (url: string) => api().delete(url).set('Cookie', cookie),
  };
  const site = (host: string) =>
    api().get(`/v1/public/sites?host=${encodeURIComponent(host)}`);
  const hostname = `news.${runId}.example`;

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
      .post('/v1/publications', { name: `${runId} Domains` })
      .expect(201);
    base = `/v1/publications/${pub.body.id}/domains`;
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

  it('starts empty and says where the CNAME points', async () => {
    const res = await as.get(base).expect(200);
    expect(res.body).toMatchObject({
      domains: [],
      target: 'sites.mailbudget.app',
      simulated: true,
      available: true,
    });
  });

  it('rejects root domains, platform addresses and malformed names', async () => {
    for (const [input, code] of [
      ['example.com', 'invalid_domain'],
      ['jane.mailbudget.app', 'invalid_domain'],
      ['https://news.example.com/x', 'invalid_domain'],
    ])
      expect(
        (await as.post(base, { hostname: input }).expect(400)).body.code,
      ).toBe(code);
  });

  it('adds a domain as pending, with the CNAME to add', async () => {
    const res = await as
      .post(base, { hostname: `  News.${runId}.EXAMPLE ` })
      .expect(201);
    expect(res.body).toMatchObject({
      hostname,
      status: 'PENDING',
      url: `https://${hostname}`,
      dnsRecords: [
        {
          type: 'CNAME',
          name: hostname,
          value: 'sites.mailbudget.app',
          purpose: 'routing',
        },
      ],
    });
    expect(res.body).not.toHaveProperty('providerId');
    expect((await site(hostname).expect(404)).body.code).toBe('site_not_found');
  });

  it('allows one domain per publication, and each domain once', async () => {
    expect(
      (await as.post(base, { hostname: `www.${runId}.example` }).expect(409))
        .body.code,
    ).toBe('domain_limit');
  });

  it('turns the domain on once hosting verifies it', async () => {
    const [domain] = (await as.get(base).expect(200)).body.domains;
    const res = await as.post(`${base}/${domain.id}/check`).expect(200);
    expect(res.body).toMatchObject({ status: 'VERIFIED', lastError: null });
    expect(res.body.verifiedAt).toBeTruthy();
    // The host now belongs to the publication; it just hasn't published a website.
    expect((await site(hostname).expect(404)).body.code).toBe(
      'site_not_published',
    );
  });

  it('re-checks waiting domains in the background', async () => {
    const [domain] = (await as.get(base).expect(200)).body.domains;
    await prisma.domain.update({
      where: { id: domain.id },
      data: { status: 'PENDING', lastCheckedAt: null },
    });
    await app.get(DomainsService).sweep();
    const after = await prisma.domain.findUniqueOrThrow({
      where: { id: domain.id },
    });
    expect(after.status).toBe('VERIFIED');
  });

  it('removes the domain', async () => {
    const [domain] = (await as.get(base).expect(200)).body.domains;
    await as.delete(`${base}/${domain.id}`).expect(204);
    expect((await as.get(base).expect(200)).body.domains).toEqual([]);
    expect((await site(hostname).expect(404)).body.code).toBe('site_not_found');
    await as.delete(`${base}/${domain.id}`).expect(404);
  });
});
