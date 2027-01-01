import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { DomainsService } from '../src/domains/domains.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';

const origin = process.env.WEB_ORIGIN ?? 'http://localhost:3000';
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
      api().post(url).set('Cookie', cookie).set('Origin', origin).send(data),
    delete: (url: string) => api().delete(url).set('Cookie', cookie).set('Origin', origin),
  };
  const site = (host: string) =>
    api().get(`/v1/public/sites?host=${encodeURIComponent(host)}`);
  const hostname = `news.${runId}.example`;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = setupApp(moduleRef.createNestApplication({ bodyParser: false }));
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

  it('rejects shared endings, platform addresses and malformed names', async () => {
    for (const [input, code] of [
      ['co.uk', 'invalid_domain'],
      ['mailbudget.app', 'invalid_domain'],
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

  it('allows one domain per publication, however it is typed', async () => {
    for (const typed of [`www.${runId}.example`, `${runId}.example`])
      expect(
        (await as.post(base, { hostname: typed }).expect(409)).body.code,
      ).toBe('domain_limit');
  });

  it('has nothing to forward for a subdomain', async () => {
    const [domain] = (await as.get(base).expect(200)).body.domains;
    expect(domain.mainDomain).toBeNull();
    await as.get(`${base}/${domain.id}/forwarding`).expect(404);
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

  describe('main domains', () => {
    const main = `${runId}.co.uk`;
    const www = `www.${main}`;
    let id: string;

    it('serves a main domain at www., with the CNAME for www.', async () => {
      const res = await as.post(base, { hostname: main }).expect(201);
      id = res.body.id;
      expect(res.body).toMatchObject({
        hostname: www,
        mainDomain: main,
        url: `https://${www}`,
        status: 'PENDING',
        dnsRecords: [{ type: 'CNAME', name: www, purpose: 'routing' }],
      });
    });

    it('goes live without waiting for forwarding', async () => {
      const res = await as.post(`${base}/${id}/check`).expect(200);
      expect(res.body).toMatchObject({ status: 'VERIFIED', mainDomain: main });
      expect((await site(www).expect(404)).body.code).toBe(
        'site_not_published',
      );
      expect((await site(main).expect(404)).body.code).toBe('site_not_found');
    });

    it('checks forwarding for http and https, also once live', async () => {
      const res = await as.get(`${base}/${id}/forwarding`).expect(200);
      expect(res.body).toEqual({
        http: { status: 'working', message: 'Working.' },
        https: { status: 'working', message: 'Working.' },
      });
    });

    it('keeps the domain live when forwarding fails', async () => {
      // The real check, on a name reserved to never exist.
      const { hosting } = app.get(DomainsService) as unknown as {
        hosting: { simulated: boolean };
      };
      const hostname = `www.${runId}.invalid`;
      await prisma.domain.update({ where: { id }, data: { hostname } });
      hosting.simulated = false;
      try {
        const res = await as.get(`${base}/${id}/forwarding`).expect(200);
        expect(res.body.http.status).toBe('not_working');
        expect(res.body.https.status).toBe('not_working');
      } finally {
        hosting.simulated = true;
        await prisma.domain.update({ where: { id }, data: { hostname: www } });
      }
      const [domain] = (await as.get(base).expect(200)).body.domains;
      expect(domain).toMatchObject({ status: 'VERIFIED', lastError: null });
    });

    it('reports a taken domain however it is typed, and hides others’ checks', async () => {
      const other = await as
        .post('/v1/publications', { name: `${runId} Other` })
        .expect(201);
      const otherBase = `/v1/publications/${other.body.id}/domains`;
      for (const typed of [main, www, main.toUpperCase()]) {
        const res = await as.post(otherBase, { hostname: typed }).expect(409);
        expect(res.body.code).toBe('domain_taken');
      }
      await as.get(`${otherBase}/${id}/forwarding`).expect(404);
      await api().get(`${base}/${id}/forwarding`).expect(401);
    });

    it('sees a main domain that was added as it is before', async () => {
      await prisma.domain.update({ where: { id }, data: { hostname: main } });
      const other = await as
        .post('/v1/publications', { name: `${runId} Third` })
        .expect(201);
      const res = await as
        .post(`/v1/publications/${other.body.id}/domains`, { hostname: main })
        .expect(409);
      expect(res.body.code).toBe('domain_taken');
      // It keeps being served, unchanged.
      const [domain] = (await as.get(base).expect(200)).body.domains;
      expect(domain).toMatchObject({ hostname: main, mainDomain: null });
      expect((await site(main).expect(404)).body.code).toBe(
        'site_not_published',
      );
    });
  });
});
