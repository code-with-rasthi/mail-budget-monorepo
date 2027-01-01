import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import type { MemberRole } from '../src/generated/prisma/client.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { PlanCatalog } from '../src/publinn-plans/plan-catalog.js';
import { PUBLINN_PLANS } from '../src/publinn-plans/publinn-plans.service.js';
import { setupApp } from '../src/setup.js';
import { testPlans } from './publinn-test-plans.js';

const runId = `r${Date.now().toString(36)}`;
const origin = process.env.WEB_ORIGIN ?? 'http://localhost:3000';
const NOWHERE = '01900000-0000-7000-8000-000000000000';
const ROLES = ['OWNER', 'ADMIN', 'EDITOR', 'WRITER'] as const;

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
/** Who gets past the permission check: everyone, Members and above, Admins and the Owner, only the Owner. */
type Level = 'everyone' | 'members' | 'admins' | 'owner';
const LEVELS: Record<Level, readonly MemberRole[]> = {
  everyone: ROLES,
  members: ['OWNER', 'ADMIN', 'EDITOR'],
  admins: ['OWNER', 'ADMIN'],
  owner: ['OWNER'],
};

const importBody = {
  csv: 'email\nrole-check@example.test',
  format: 'generic',
  mode: 'audience',
  mapping: { email: 0 },
};
const suppressionBody = { ...importBody, mode: 'suppression' };
const commitAudienceBody = { ...importBody, confirmed: true };
const commitSuppressionBody = { ...suppressionBody, confirmed: true };

/**
 * One request per route. Those with a missing id or an empty body are refused
 * with 403 when the role may not use the route, and with 400, 404 or 409 when it
 * may, so nothing is changed.
 */
const ROUTES: [Level, Method, string, object?][] = [
  // The workspace and posts
  ['everyone', 'get', ''],
  ['everyone', 'get', '/posts'],
  ['everyone', 'get', '/posts/:post'],
  ['everyone', 'post', '/posts', { title: '', slug: 'NOT OK' }],
  ['members', 'get', '/posts/audience/segments'],
  ['members', 'get', '/posts/access'],
  ['members', 'post', '/posts/audience/preview', { audience: 'EVERYONE', emailIncludeSegments: [], emailExcludeSegments: [] }],
  ['everyone', 'patch', `/posts/${NOWHERE}`, { version: 1 }],
  ['everyone', 'post', `/posts/${NOWHERE}/request-review`],
  ['members', 'post', `/posts/${NOWHERE}/test-email`], // password signups are unverified
  ['everyone', 'delete', `/posts/${NOWHERE}`],
  ['members', 'post', `/posts/${NOWHERE}/publish`, { version: 1 }],
  ['members', 'post', `/posts/${NOWHERE}/unpublish`],
  ['members', 'post', `/posts/${NOWHERE}/send`, { version: 1, audience: 'EVERYONE' }],
  ['members', 'post', `/posts/${NOWHERE}/test-emails`, { to: ['role-check@example.test'] }],
  ['members', 'get', '/email-sends'],
  ['members', 'get', '/email-sends/audiences'],
  ['members', 'get', `/email-sends/${NOWHERE}`],
  ['members', 'post', `/email-sends/${NOWHERE}/cancel`],
  ['members', 'post', `/email-sends/${NOWHERE}/reschedule`, {}],
  ['members', 'post', `/email-sends/${NOWHERE}/retry`],
  // Authors, categories, media, email templates
  ['everyone', 'get', '/authors'],
  ['everyone', 'post', '/authors', {}],
  ['everyone', 'patch', `/authors/${NOWHERE}`, { bio: 'x' }],
  ['everyone', 'get', '/categories'],
  ['members', 'post', '/categories', {}],
  ['members', 'patch', `/categories/${NOWHERE}`, { name: 'x' }],
  ['members', 'delete', `/categories/${NOWHERE}`],
  ['everyone', 'get', '/assets'],
  ['everyone', 'post', '/assets/uploads', {}],
  ['everyone', 'post', '/assets/not-a-uuid/complete'],
  ['everyone', 'get', '/templates?kind=email'],
  ['everyone', 'post', '/templates', {}],
  ['everyone', 'get', `/templates/${NOWHERE}`],
  ['everyone', 'get', `/templates/${NOWHERE}/versions`],
  ['everyone', 'patch', `/templates/${NOWHERE}`, {}],
  ['everyone', 'put', `/templates/${NOWHERE}/draft`, {}],
  ['everyone', 'delete', `/templates/${NOWHERE}/draft?revision=1`],
  ['everyone', 'post', `/templates/${NOWHERE}/save`, { revision: 1 }],
  ['members', 'delete', `/templates/${NOWHERE}`],
  ['everyone', 'get', '/email-sections'],
  ['everyone', 'post', '/email-sections', {}],
  // Website
  ['everyone', 'get', '/website/article-preview'],
  ['members', 'get', '/website'],
  ['members', 'post', '/website'],
  ['members', 'get', '/website/versions'],
  ['members', 'get', '/website/pages/:page'],
  ['members', 'get', '/website/parts/header'],
  ['members', 'post', '/website/pages', {}],
  ['members', 'put', '/website/pages/order', {}],
  ['members', 'patch', `/website/pages/${NOWHERE}`, {}],
  ['members', 'delete', `/website/pages/${NOWHERE}`],
  ['members', 'put', '/website/parts/header', {}],
  ['members', 'post', '/website/publish', {}],
  ['members', 'post', '/website/apply-template', {}],
  ['members', 'get', '/website/subscriber-onboarding'],
  ['members', 'put', '/website/subscriber-onboarding', {}],
  ['members', 'put', '/website/subscriber-onboarding/template', {}],
  // Settings
  ['members', 'patch', '', { nothing: true }],
  ['members', 'put', '/mailing-address', {}],
  ['everyone', 'get', '/email-settings'],
  ['members', 'patch', '/email-settings', { nothing: true }],
  ['members', 'get', '/welcome-email'],
  ['members', 'get', '/welcome-email/design'],
  ['members', 'put', '/welcome-email', {}],
  ['members', 'put', '/welcome-email/design', {}],
  ['members', 'patch', '/welcome-email', {}],
  // Subscribers, reports and forms
  ['members', 'get', '/subscribers'],
  ['members', 'get', '/subscribers/summary'],
  ['members', 'get', `/subscribers/${NOWHERE}/interests`],
  ['members', 'post', `/subscribers/${NOWHERE}/unsubscribe-link`],
  ['members', 'get', '/forms'],
  ['members', 'get', `/forms/${NOWHERE}`],
  ['members', 'get', `/forms/${NOWHERE}/submissions`],
  ['members', 'get', `/forms/${NOWHERE}/submissions/${NOWHERE}`],
  ['members', 'patch', `/forms/${NOWHERE}`, { name: 'x' }],
  ['members', 'delete', `/forms/${NOWHERE}/submissions/${NOWHERE}`],
  ['members', 'get', '/form-receivers'],
  ['members', 'patch', '/form-receivers', {}],
  ['members', 'post', '/form-receivers', {}],
  ['members', 'post', `/form-receivers/${NOWHERE}/confirmation`],
  ['members', 'delete', `/form-receivers/${NOWHERE}`],
  ['members', 'get', '/subscriber-transfers/history'],
  ['members', 'post', '/subscriber-transfers/inspect', { csv: importBody.csv }],
  ['members', 'post', '/subscriber-transfers/preview', importBody],
  ['admins', 'post', '/subscriber-transfers/preview', suppressionBody],
  [
    'members',
    'post',
    `/subscriber-transfers/${NOWHERE}/commit`,
    commitAudienceBody,
  ],
  [
    'admins',
    'post',
    `/subscriber-transfers/${NOWHERE}/commit`,
    commitSuppressionBody,
  ],
  ['admins', 'post', '/subscriber-transfers/export', { format: 'generic', audience: 'eligible' }],
  ['admins', 'post', '/subscriber-transfers/export', { format: 'generic', audience: 'records' }],
  ['members', 'post', `/segments/${NOWHERE}/bulk`, { action: 'tag', tag: 'vip' }],
  ['members', 'post', `/segments/${NOWHERE}/bulk`, { action: 'untag', tag: 'vip' }],
  ['admins', 'post', `/segments/${NOWHERE}/bulk`, { action: 'unsubscribe', confirmed: true }],
  ['admins', 'post', `/segments/${NOWHERE}/bulk`, { action: 'delete', confirmed: true }],
  // Domains, content import and team
  ['members', 'get', '/sending-domains'],
  ['admins', 'post', '/sending-domains', {}],
  ['admins', 'patch', `/sending-domains/${NOWHERE}`, {}],
  ['admins', 'post', `/sending-domains/${NOWHERE}/check`],
  ['admins', 'delete', `/sending-domains/${NOWHERE}`],
  ['admins', 'get', '/domains'],
  ['admins', 'post', '/domains', {}],
  ['admins', 'post', `/domains/${NOWHERE}/check`],
  ['admins', 'get', `/domains/${NOWHERE}/forwarding`],
  ['admins', 'delete', `/domains/${NOWHERE}`],
  ['admins', 'get', '/imports'],
  ['admins', 'post', '/imports', {}],
  ['admins', 'get', '/members'],
  ['admins', 'patch', `/members/${NOWHERE}`, { role: 'WRITER' }],
  ['admins', 'delete', `/members/${NOWHERE}`],
  ['admins', 'get', '/invitations'],
  ['admins', 'post', '/invitations', {}],
  ['admins', 'delete', `/invitations/${NOWHERE}`],
  // Paid plans and the owner's Stripe account
  ['admins', 'get', '/payments'],
  ['admins', 'get', '/payments/overview'],
  ['admins', 'get', '/payments/history'],
  ['owner', 'get', '/payments/payout'],
  ['owner', 'post', '/payments/connect', { country: 'nowhere' }],
  ['admins', 'get', '/paid-plans'],
  ['admins', 'post', '/paid-plans', { monthlyCents: 'free' }],
  ['admins', 'patch', `/paid-plans/${NOWHERE}`, { name: 'x' }],
  ['admins', 'post', `/paid-plans/${NOWHERE}/live`],
  ['admins', 'post', `/paid-plans/${NOWHERE}/draft`],
  ['admins', 'delete', `/paid-plans/${NOWHERE}`],
  // Automations
  ['members', 'get', '/automations/catalog'],
  ['members', 'get', '/automations/options?kind=forms'],
  ['admins', 'get', '/automations/options?kind=plans'],
  ['members', 'get', '/automations/options?kind=tags'],
  ['members', 'get', '/automations/options?kind=segments'],
  ['members', 'get', '/automations/options?kind=sent_emails'],
  ['members', 'get', '/automations/options?kind=starters'],
  ['members', 'get', '/automations/options?kind=tracked_links'],
  ['members', 'get', '/automations'],
  ['members', 'post', '/automations', {}],
  ['members', 'get', `/automations/${NOWHERE}`],
  ['members', 'get', `/automations/${NOWHERE}/results`],
  ['members', 'patch', `/automations/${NOWHERE}`, { expectedRevision: 1, name: 'x' }],
  ['members', 'put', `/automations/${NOWHERE}/draft`, {}],
  ['members', 'post', `/automations/${NOWHERE}/copy`, {}],
  ['members', 'post', `/automations/${NOWHERE}/preflight`, { expectedRevision: 1, intent: 'ACTIVATE' }],
  ['members', 'post', `/automations/${NOWHERE}/tests`, { expectedRevision: 1, to: ['x@example.com'], timing: 'NOW' }],
  ['members', 'get', `/automations/${NOWHERE}/tests/${NOWHERE}`],
  ['members', 'post', `/automations/${NOWHERE}/activate`, {}],
  ['members', 'post', `/automations/${NOWHERE}/repair-form`, {}],
  ['members', 'post', `/automations/${NOWHERE}/changes`, {}],
  ['members', 'post', `/automations/${NOWHERE}/turn-off`, {}],
  ['members', 'delete', `/automations/${NOWHERE}`],
  ['members', 'post', `/automations/${NOWHERE}/undo`, {}],
  ['members', 'get', `/automations/${NOWHERE}/readers`],
  ['members', 'post', `/automations/${NOWHERE}/readers/preview`, {}],
  ['members', 'post', `/automations/${NOWHERE}/readers`, {}],
  ['members', 'post', `/automations/${NOWHERE}/readers/${NOWHERE}/send-next`, {}],
  ['members', 'delete', `/automations/${NOWHERE}/readers/${NOWHERE}`],
  ['members', 'get', `/automations/${NOWHERE}/operations/${NOWHERE}`],
  ['members', 'get', `/automations/${NOWHERE}/emails/email_1`],
  ['members', 'put', `/automations/${NOWHERE}/emails/email_1`, {}],
  ['members', 'post', `/automations/${NOWHERE}/emails/email_1/copy`, {}],
  // The owner's Publinn plan
  ['members', 'get', '/publinn-plan'],
  ['owner', 'post', '/transfer-ownership', { userId: NOWHERE }],
];

describe('What each role can do (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let base: string;
  let publicationId: string;
  const ids = { post: '', page: '' };
  const users = {} as Record<MemberRole, { id: string; cookie: string }>;

  const send = (role: MemberRole, method: Method, path: string, body?: object) =>
    request(app.getHttpServer())
      [method](base + path.replace(':post', ids.post).replace(':page', ids.page))
      .set('Cookie', users[role].cookie)
      .set('Origin', origin)
      .send(body);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      // Plans switched on, with one that allows everything these routes need.
      .overrideProvider(PUBLINN_PLANS)
      .useValue({
        enabled: true,
        contactEmail: null,
        catalog: new PlanCatalog({ ...testPlans(), startPlan: 'tree' }),
      })
      .compile();
    app = setupApp(moduleRef.createNestApplication());
    await app.init();
    prisma = app.get(PrismaService);
    for (const role of ROLES) {
      const res = await request(app.getHttpServer())
        .post('/v1/auth/signup')
        .send({
          email: `${role.toLowerCase()}@${runId}.test`,
          password: 'a-long-enough-password',
          name: role.toLowerCase(),
        })
        .expect(201);
      const cookies = res.headers['set-cookie'] as unknown as string[];
      users[role] = {
        id: res.body.id,
        cookie: cookies.find((c) => c.startsWith('mb_access='))!.split(';')[0],
      };
    }
    const created = await request(app.getHttpServer())
      .post('/v1/publications')
      .set('Cookie', users.OWNER.cookie)
      .send({ name: `${runId} Roles`, slug: `${runId}-roles` })
      .expect(201);
    publicationId = created.body.id;
    base = `/v1/publications/${publicationId}`;
    await prisma.publicationMember.createMany({
      data: (['ADMIN', 'EDITOR', 'WRITER'] as const).map((role) => ({
        publicationId,
        userId: users[role].id,
        role,
      })),
    });
    await prisma.emailSettings.update({
      where: { publicationId },
      data: { mailingAddress: '1 Main St\nTown\nRegion\n12345\nCountry' },
    });
    const website = await send('OWNER', 'post', '/website').expect(201);
    ids.page = website.body.pages[0].id;
    const post = await send('OWNER', 'post', '/posts', { title: 'Shared' }).expect(201);
    ids.post = post.body.id;
  });

  afterAll(async () => {
    if (!app) return;
    await prisma.publication.deleteMany({ where: { slug: { startsWith: runId } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${runId}.test` } } });
    await app.close();
  });

  it.each(ROUTES)('%s: %s %s', async (level, method, path, body) => {
    for (const role of ROLES) {
      const { status, body: answer } = await send(role, method, path, body);
      if (LEVELS[level].includes(role)) {
        expect([200, 400, 404, 409], `${role} got ${status}`).toContain(status);
        // Reads of things that exist must work, not merely be let in.
        if (method === 'get' && !path.includes(NOWHERE)) expect(status).toBe(200);
      } else {
        expect(status, role).toBe(403);
        expect(answer.code).toBe('forbidden');
      }
    }
  });

  it('gives a contributor only what the post editor needs', async () => {
    const settings = await send('WRITER', 'get', '/email-settings').expect(200);
    expect(settings.body).toEqual({ defaultTemplateId: null });
    const full = await send('EDITOR', 'get', '/email-settings').expect(200);
    expect(full.body).toHaveProperty('replyToEmail');

    const preview = await send('WRITER', 'get', '/website/article-preview').expect(200);
    expect(preview.body.pages[0]).toEqual({
      id: ids.page,
      type: expect.any(String),
      path: '/',
      title: expect.any(String),
    });
    expect(Object.keys(preview.body.parts).sort()).toEqual([
      'article-layout',
      'footer',
      'header',
    ]);

    // The footer of an email shows the address; its separate fields are for the settings form.
    const contributor = await send('WRITER', 'get', '').expect(200);
    expect(contributor.body.mailingAddress).toContain('1 Main St');
    expect(contributor.body.mailingAddressFields).toBeNull();
    const member = await send('EDITOR', 'get', '').expect(200);
    expect(member.body.mailingAddressFields).toMatchObject({ city: 'Town' });
  });

  it('shows a member the sender address but not the sending domain setup', async () => {
    await prisma.domain.create({
      data: { publicationId, hostname: `${runId}.example`, purpose: 'SENDING' },
    });
    const member = await send('EDITOR', 'get', '/sending-domains').expect(200);
    expect(member.body.platformAddress).toEqual(expect.any(String));
    expect(member.body.domain).toBeNull();
    const admin = await send('ADMIN', 'get', '/sending-domains').expect(200);
    expect(admin.body.domain).toMatchObject({ hostname: `${runId}.example` });
  });

  it('lets a member change details but not the web address', async () => {
    const slug = `${runId}-roles`;
    await send('EDITOR', 'patch', '', { name: `${runId} Renamed`, slug }).expect(200);
    await send('EDITOR', 'patch', '', { slug: `${runId}-moved` }).expect(403);
    await send('ADMIN', 'patch', '', { slug: `${runId}-moved` }).expect(200);
    await send('ADMIN', 'patch', '', { slug }).expect(200);
  });

  it('lets everyone except the owner leave, and only the owner delete', async () => {
    for (const role of ['ADMIN', 'EDITOR', 'WRITER'] as const)
      await send(role, 'delete', '').expect(403);
    await send('WRITER', 'delete', `/members/${users.EDITOR.id}`).expect(403);
    for (const role of ['WRITER', 'EDITOR', 'ADMIN'] as const) {
      await send(
        role,
        'delete',
        `/members/${users[role].id.toUpperCase()}`,
      ).expect(204);
      await send(role, 'get', '').expect(404);
    }
    await send('OWNER', 'delete', `/members/${users.OWNER.id}`).expect(409);
    await send('OWNER', 'delete', '').expect(204);
  });
});
