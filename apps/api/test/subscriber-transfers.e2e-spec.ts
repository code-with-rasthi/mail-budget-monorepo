import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';
import type { AuthUser } from '../src/auth/token.service.js';
import { SubscriberTransfersService } from '../src/subscribers/subscriber-transfers.service.js';

const suffix = 'subscriber-test-' + Date.now().toString(36);
const origin = process.env.WEB_ORIGIN ?? 'http://localhost:3000';
type TestUser = { id: string; cookie: string };
const upload = (csv: string, overrides = {}) => ({
  csv,
  format: 'generic',
  mode: 'audience',
  mapping: { email: 0 },
  ...overrides,
});

describe('Subscriber transfers (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let owner: TestUser;
  let editor: TestUser; // shown as Member
  let admin: TestUser;
  let publicationId: string;
  let otherId: string;
  let path: string;
  const base = (id: string) =>
    '/v1/publications/' + id + '/subscriber-transfers';
  const post = (user: TestUser, url: string, body: unknown, from = origin) =>
    request(app.getHttpServer())
      .post(url)
      .set('Cookie', user.cookie)
      .set('Origin', from)
      .send(body as object);

  async function signup(name: string): Promise<TestUser> {
    const res = await request(app.getHttpServer())
      .post('/v1/auth/signup')
      .send({
        email: name + '@' + suffix + '.test',
        password: 'test-password-only',
      })
      .expect(201);
    const cookies = res.headers['set-cookie'] as unknown as string[];
    return {
      id: res.body.id,
      cookie: cookies
        .find((cookie) => cookie.startsWith('mb_access='))!
        .split(';')[0],
    };
  }

  async function publication(user: TestUser, name: string) {
    const res = await post(user, '/v1/publications', {
      name: suffix + '-' + name,
    }).expect(201);
    return res.body.id as string;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = setupApp(moduleRef.createNestApplication({ bodyParser: false }));
    await app.init();
    prisma = app.get(PrismaService);
    [owner, editor, admin] = await Promise.all(
      ['owner', 'editor', 'admin'].map(signup),
    );
    [publicationId, otherId] = await Promise.all([
      publication(owner, 'main'),
      publication(owner, 'other'),
    ]);
    path = base(publicationId);
    await prisma.publicationMember.createMany({
      data: [
        { publicationId, userId: editor.id, role: 'EDITOR' },
        { publicationId, userId: admin.id, role: 'ADMIN' },
      ],
    });
  });

  afterAll(async () => {
    if (!app) return;
    await prisma.publication.deleteMany({
      where: { id: { in: [publicationId, otherId].filter(Boolean) } },
    });
    await prisma.user.deleteMany({
      where: { email: { endsWith: '@' + suffix + '.test' } },
    });
    await app.close();
  });

  it('ties the immutable preview to the actor and publication and commits once', async () => {
    const input = upload('email,name\nreader@example.test,"Lee, Kai"', {
      mapping: { email: 0, name: 1 },
    });
    await post(
      owner,
      path + '/preview',
      input,
      'https://untrusted.example.test',
    ).expect(403);
    const preview = await post(owner, path + '/preview', input).expect(200);
    expect(preview.headers['cache-control']).toContain('no-store');
    expect(preview.body.ready).toBe(1);
    expect(await prisma.subscriber.count({ where: { publicationId } })).toBe(0);
    const commit = (prefix: string) =>
      prefix + '/' + preview.body.id + '/commit';
    const body = { ...input, confirmed: true };
    await post(owner, commit(base(otherId)), body).expect(404);
    await post(admin, commit(path), body).expect(404);
    await post(owner, commit(path), {
      ...body,
      csv: 'email,name\nchanged@example.test,Kai',
    }).expect(409);
    const [first, retry] = await Promise.all([
      post(owner, commit(path), body).expect(200),
      post(owner, commit(path), body).expect(200),
    ]);
    expect(first.body).toEqual({ applied: 1, skipped: 0, issues: [] });
    expect(retry.body).toEqual(first.body);
    const row = await prisma.subscriber.findUniqueOrThrow({
      where: {
        publicationId_email: { publicationId, email: 'reader@example.test' },
      },
    });
    expect(row).toMatchObject({
      name: 'Lee, Kai',
      source: 'IMPORT',
      confirmedAt: null,
      tier: 'FREE',
    });
  });

  it('rechecks changed records and carries blocked addresses into later imports and exports', async () => {
    const input = upload('email\nlate@example.test\nnever-send@example.test');
    const first = await post(owner, path + '/preview', input).expect(200);
    const block = upload('email\nnever-send@example.test', {
      mode: 'suppression',
    });
    const second = await post(owner, path + '/preview', block).expect(200);
    await post(owner, path + '/' + second.body.id + '/commit', {
      ...block,
      confirmed: true,
    }).expect(200);
    const committed = await post(
      owner,
      path + '/' + first.body.id + '/commit',
      { ...input, confirmed: true },
    ).expect(200);
    expect(committed.body).toEqual({
      applied: 1,
      skipped: 1,
      issues: [{ row: 2, code: 'changed' }],
    });
    const after = await post(owner, path + '/preview', input).expect(200);
    expect(after.body.issues).toEqual([
      { row: 1, code: 'existing' },
      { row: 2, code: 'blocked' },
    ]);
    const csv = await post(owner, path + '/export', {
      format: 'beehiiv',
      audience: 'eligible',
    }).expect(200);
    expect(csv.body.csv).toMatch(/^"email",/);
    expect(csv.body.csv).toContain('late@example.test');
    expect(csv.body.csv).not.toContain('never-send@example.test');
    const records = await post(owner, path + '/export', {
      format: 'generic',
      audience: 'records',
    }).expect(200);
    expect(records.body.csv).toContain(
      '"never-send@example.test","","SUPPRESSED"',
    );
  });

  it('requires a recently authenticated session and rechecks a demotion', async () => {
    const input = upload('email\nadmin-list@example.test');
    const preview = await post(admin, path + '/preview', input).expect(200);
    const commit = path + '/' + preview.body.id + '/commit';
    await prisma.session.updateMany({
      where: { userId: admin.id },
      data: { createdAt: new Date(Date.now() - 60 * 60_000) },
    });
    const older = await post(admin, commit, {
      ...input,
      confirmed: true,
    }).expect(403);
    expect(older.body.code).toBe('transfer_sign_in_required');
    // Signing in again starts a fresh session, even with the old one still valid.
    const again = await request(app.getHttpServer())
      .post('/v1/auth/login')
      .set('Cookie', admin.cookie)
      .set('Origin', origin)
      .send({
        email: 'admin@' + suffix + '.test',
        password: 'test-password-only',
      })
      .expect(200);
    const renewed = (again.headers['set-cookie'] as unknown as string[])
      .find((cookie) => cookie.startsWith('mb_access='))!
      .split(';')[0];
    const retry = await post({ ...admin, cookie: renewed }, commit, {
      ...input,
      confirmed: true,
    }).expect(200);
    expect(retry.body).toMatchObject({ applied: 1 });
    await prisma.publicationMember.update({
      where: { publicationId_userId: { publicationId, userId: admin.id } },
      data: { role: 'WRITER' },
    });
    await post(admin, commit, { ...input, confirmed: true }).expect(403);
    await prisma.publicationMember.update({
      where: { publicationId_userId: { publicationId, userId: admin.id } },
      data: { role: 'ADMIN' },
    });
  });

  it('lets a member import but never export, and shows them no export receipts', async () => {
    const input = upload('email\nfrom-member@example.test');
    const preview = await post(editor, path + '/preview', input).expect(200);
    await post(editor, path + '/' + preview.body.id + '/commit', {
      ...input,
      confirmed: true,
    }).expect(200);
    for (const audience of ['eligible', 'records'])
      await post(editor, path + '/export', { format: 'generic', audience }).expect(403);

    const history = async (user: typeof owner) => {
      const { body } = await request(app.getHttpServer())
        .get(path + '/history')
        .set('Cookie', user.cookie)
        .expect(200);
      return new Set(body.map((item: { operation: string }) => item.operation));
    };
    expect(await history(owner)).toEqual(
      new Set(['audience', 'suppression', 'export', 'export_records']),
    );
    expect(await history(editor)).toEqual(new Set(['audience']));
  });

  it('keeps do-not-send lists for admins, also when the role changed after the preview', async () => {
    const block = upload('email\nblock-me@example.test', { mode: 'suppression' });
    await post(editor, path + '/preview', block).expect(403);

    const setRole = (role: 'ADMIN' | 'EDITOR') =>
      prisma.publicationMember.update({
        where: { publicationId_userId: { publicationId, userId: editor.id } },
        data: { role },
      });
    await setRole('ADMIN');
    const preview = await post(editor, path + '/preview', block).expect(200);
    await setRole('EDITOR');
    // Straight to the service: the route allows only a few confirmations a minute.
    const session = await prisma.session.findFirstOrThrow({ where: { userId: editor.id } });
    const commit = (mode: 'suppression' | 'audience') =>
      app.get(SubscriberTransfersService).commit(
        { publicationId, userId: editor.id, role: 'ADMIN' },
        { id: editor.id, sessionId: session.id } as AuthUser,
        preview.body.id,
        { ...block, mode } as Parameters<SubscriberTransfersService['commit']>[3],
      );
    await expect(commit('suppression')).rejects.toMatchObject({ status: 403 });
    // Naming it a subscriber import doesn't get around the check.
    await expect(commit('audience')).rejects.toMatchObject({ status: 409 });
    expect(
      await prisma.subscriber.count({
        where: { publicationId, email: 'block-me@example.test' },
      }),
    ).toBe(0);
  });

  it('rechecks a role lost after the request was let in', async () => {
    // As if the member was still an admin when the guard checked.
    const transfers = app.get(SubscriberTransfersService);
    const session = await prisma.session.findFirstOrThrow({ where: { userId: editor.id } });
    const user = { id: editor.id, sessionId: session.id } as AuthUser;
    await expect(
      transfers.export({ publicationId, userId: editor.id, role: 'ADMIN' }, user, {
        format: 'generic',
        audience: 'eligible',
      }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('keeps transfer history publication-scoped and does not return CSV content', async () => {
    const result = await request(app.getHttpServer())
      .get(path + '/history')
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(result.body.length).toBeGreaterThan(0);
    expect(JSON.stringify(result.body)).not.toContain('@example.test');
    const other = await request(app.getHttpServer())
      .get(base(otherId) + '/history')
      .set('Cookie', owner.cookie)
      .expect(200);
    expect(other.body).toEqual([]);
  });

  it('round trips a generic export and maps an eligible beehiiv CSV', async () => {
    const exported = await post(owner, path + '/export', {
      format: 'generic',
      audience: 'eligible',
      q: 'late@example.test',
    }).expect(200);
    const generic = upload(exported.body.csv as string, {
      mapping: {
        email: 0,
        name: 1,
        status: 2,
        tier: 3,
        source: 4,
        subscribedAt: 5,
      },
    });
    const genericPreview = await post(
      owner,
      base(otherId) + '/preview',
      generic,
    ).expect(200);
    expect(genericPreview.body.ready).toBe(1);
    await post(
      owner,
      base(otherId) + '/' + genericPreview.body.id + '/commit',
      {
        ...generic,
        confirmed: true,
      },
    ).expect(200);

    const beehiiv = upload(
      'Email Address,Status,Tier,Suppression,Created At\nfresh@example.test,active,free,no,2025-11-03\nblocked@example.test,active,free,permanent,2025-11-03',
      {
        format: 'beehiiv',
        mapping: {
          email: 0,
          status: 1,
          tier: 2,
          suppression: 3,
          subscribedAt: 4,
        },
      },
    );
    const beehiivPreview = await post(
      owner,
      base(otherId) + '/preview',
      beehiiv,
    ).expect(200);
    expect(beehiivPreview.body.ready).toBe(1);
    await post(
      owner,
      base(otherId) + '/' + beehiivPreview.body.id + '/commit',
      {
        ...beehiiv,
        confirmed: true,
      },
    ).expect(200);
    const fresh = await prisma.subscriber.findUniqueOrThrow({
      where: {
        publicationId_email: {
          publicationId: otherId,
          email: 'fresh@example.test',
        },
      },
    });
    expect(fresh.subscribedAt.toISOString()).toBe('2025-11-03T00:00:00.000Z');
    expect(fresh.confirmedAt).toBeNull();
    const previous = await prisma.subscriber.findUniqueOrThrow({
      where: {
        publicationId_email: {
          publicationId: otherId,
          email: 'late@example.test',
        },
      },
    });
    const nextPage = await post(owner, base(otherId) + '/export', {
      format: 'generic',
      audience: 'eligible',
      cursor: { after: previous.id, asOf: new Date().toISOString() },
    }).expect(200);
    expect(nextPage.body.count).toBe(1);
    expect(nextPage.body.csv).toContain('fresh@example.test');
    expect(nextPage.body.next).toBeNull();
    const selected = await post(owner, path + '/export', {
      format: 'generic',
      audience: 'records',
      ids: [fresh.id],
    }).expect(200);
    expect(selected.body.count).toBe(0);
  });
});
