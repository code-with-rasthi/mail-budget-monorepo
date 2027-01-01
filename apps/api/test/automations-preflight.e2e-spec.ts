import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InMemoryMailTransport, MailTransport } from '@nestjs/mail';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { requireConfirmation } from '../src/automations/automation-confirmations.js';
import { ENABLED_TRIGGERS } from '../src/automations/automations.service.js';
import type { WorkflowGraph } from '../src/automations/workflow.schemas.js';
import { editorModule } from '../src/documents/editor-source.js';
import { EmailConfig } from '../src/email/email.config.js';
import { NewsletterRenderer, RenderError, type WelcomeRenderInput } from '../src/email/newsletter-renderer.js';
import { SenderDomainsService } from '../src/email/sender-domains.service.js';
import { Prisma, type MemberRole } from '../src/generated/prisma/client.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { PublinnPlansService } from '../src/publinn-plans/publinn-plans.service.js';
import { setupApp } from '../src/setup.js';
import { emailHashSql } from '../src/subscribers/do-not-send.js';
import type { NewsletterDesign } from '../src/templates/template-design.js';

const runId = `auto2b${Date.now().toString(36)}`;
const NOWHERE = '01900000-0000-7000-8000-000000000000';
const DAY = 86_400_000;
const { renderWelcomeEmail } = await editorModule<{
  renderWelcomeEmail: (
    saved: WelcomeRenderInput['welcome'],
    publication: WelcomeRenderInput['publication'],
    baseUrl: string,
  ) => { html: string; subject: string; preheader: string };
}>('content/welcome-email.ts');
/** The real renderer, answering as the web app's route does. */
const renderReal = (input: WelcomeRenderInput) => {
  try {
    return Promise.resolve(renderWelcomeEmail(input.welcome, input.publication, input.baseUrl));
  } catch (err) {
    return Promise.reject(new RenderError((err as Error).message));
  }
};
const renderer = { renderWelcome: vi.fn(renderReal) };

type User = 'OWNER' | 'EDITOR' | 'WRITER' | 'OTHER';
type Issue = { code: string; stepId: string | null; path: string };

async function start(triggers?: Set<string>) {
  const builder = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(NewsletterRenderer)
    .useValue(renderer);
  if (triggers)
    builder.overrideGuard(ThrottlerGuard).useValue({ canActivate: () => true }).overrideProvider(ENABLED_TRIGGERS).useValue(triggers);
  const app: INestApplication<App> = setupApp((await builder.compile()).createNestApplication({ bodyParser: false }));
  await app.listen(0);
  return app;
}

describe('Automation preflight (e2e)', () => {
  let app: INestApplication<App>; // signup and quiet triggers work here
  let asShipped: INestApplication<App>; // the same database, with the triggers and limits production has
  let prisma: PrismaService;
  const cookies = {} as Record<User, string>;
  const userIds = {} as Record<User, string>;
  let pub = '';
  let otherPub = '';
  let site = '';
  let people = 0;

  const call = (user: User, method: 'get' | 'post' | 'put', path: string, body?: object, { on = app, publicationId = pub } = {}) =>
    request(on.getHttpServer())
      [method](`/v1/publications/${publicationId}/automations${path}`)
      .set('Cookie', cookies[user])
      .set('Origin', process.env.WEB_ORIGIN ?? 'http://localhost:3000')
      .set('Idempotency-Key', randomUUID())
      .send(body);
  const create = async (starterKey = 'welcome-new-readers', user: User = 'EDITOR', publicationId = pub) =>
    (await call(user, 'post', '', { name: 'Flow', starterKey }, { publicationId }).expect(201)).body as { id: string; revision: number; graph: WorkflowGraph };
  const check = async (id: string, expectedRevision = 1, user: User = 'EDITOR') =>
    (await call(user, 'post', `/${id}/preflight`, { expectedRevision, intent: 'ACTIVATE' }).expect(200)).body;
  const codes = (body: { issues: Issue[] }) => body.issues.map((i) => i.code);
  /** Saves `change` applied to one email and returns the new revision. */
  const edit = async (id: string, stepId: string, revision: number, change: (design: NewsletterDesign) => void) => {
    const { body } = await call('EDITOR', 'get', `/${id}/emails/${stepId}`).expect(200);
    change(body.design);
    return (await call('EDITOR', 'put', `/${id}/emails/${stepId}`, { expectedRevision: revision, design: body.design }).expect(200)).body.revision as number;
  };
  const link = (id: string, href: string) => ({ type: 'BodyText', props: { id, style: {}, html: `<p><a href="${href}">Read</a></p>` } });
  const button = (id: string, href: string) => ({ type: 'BodyButton', props: { id, label: 'Go', href, style: {} } });
  const settings = (data: Prisma.EmailSettingsUpdateInput) => prisma.emailSettings.update({ where: { publicationId: pub }, data });
  const signup = (data: Partial<Prisma.SubscriberUncheckedCreateInput> = {}, daysAgo = 1) =>
    prisma.subscriber.create({
      data: { publicationId: pub, email: `r${++people}@${runId}.test`, source: 'WEBSITE', createdAt: new Date(Date.now() - daysAgo * DAY), ...data },
    });
  const welcome = (subscriberId: string, status: 'QUEUED' | 'SENDING' | 'SENT' | 'FAILED' | 'CANCELED') =>
    prisma.welcomeEmail.create({ data: { subscriberId, publicationId: pub, status, nextAttemptAt: new Date('2999-01-01') } });
  const everythingElse = async () => ({
    mails: (app.get(MailTransport) as InMemoryMailTransport).mails.length,
    sends: await prisma.emailSend.count({ where: { publicationId: pub } }),
    tests: await prisma.testEmail.count({ where: { publicationId: pub } }),
    welcomes: await prisma.welcomeEmail.findMany({ where: { publicationId: pub }, orderBy: { subscriberId: 'asc' } }),
    settings: await prisma.emailSettings.findUnique({ where: { publicationId: pub } }),
    automations: await prisma.automation.findMany({ where: { publicationId: pub }, orderBy: { id: 'asc' } }),
    commands: await prisma.automationCommand.count({ where: { publicationId: pub } }),
    revisions: await prisma.automationEmailRevision.count({ where: { publicationId: pub } }),
  });

  beforeAll(async () => {
    app = await start(new Set(['SIGNUP', 'QUIET']));
    asShipped = await start();
    prisma = app.get(PrismaService);
    for (const user of ['OWNER', 'EDITOR', 'WRITER', 'OTHER'] as const) {
      const res = await request(app.getHttpServer())
        .post('/v1/auth/signup')
        .send({ email: `${user.toLowerCase()}@${runId}.test`, password: 'a-long-enough-password', name: user })
        .expect(201);
      userIds[user] = res.body.id;
      cookies[user] = (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('mb_access='))!.split(';')[0];
    }
    const publication = async (user: User, slug: string) => {
      const { body } = await request(app.getHttpServer())
        .post('/v1/publications').set('Cookie', cookies[user]).send({ name: `${runId} ${slug}`, slug: `${runId}-${slug}` }).expect(201);
      const id = body.id as string;
      await prisma.emailSettings.upsert({
        where: { publicationId: id },
        create: { publicationId: id, fromName: slug, mailingAddress: '1 Main St' },
        update: { mailingAddress: '1 Main St' },
      });
      return id;
    };
    pub = await publication('OWNER', 'alpha');
    otherPub = await publication('OTHER', 'beta');
    site = `https://${runId}-alpha.${process.env.SITE_DOMAIN ?? 'mailbudget.app'}`;
    await prisma.publicationMember.createMany({
      data: (['EDITOR', 'WRITER'] as const).map((role: MemberRole) => ({ publicationId: pub, userId: userIds[role as User], role })),
    });
  });

  beforeEach(async () => {
    renderer.renderWelcome.mockReset().mockImplementation(renderReal);
    await prisma.subscriber.deleteMany({ where: { publicationId: pub } });
    await prisma.automation.deleteMany({ where: { publicationId: pub } });
    await settings({ mailingAddress: '1 Main St', trackOpens: true, trackClicks: true, welcomeEmailEnabled: false, welcomeEmailRevision: 0 });
  });
  afterEach(() => vi.restoreAllMocks());

  afterAll(async () => {
    if (!app) return;
    await prisma.publication.deleteMany({ where: { slug: { startsWith: runId } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${runId}.test` } } });
    await app.close();
    await asShipped.close();
  });

  it('confirms a finished automation after rendering every email, and changes or sends nothing', async () => {
    const a = await create();
    const reader = await signup();
    await welcome(reader.id, 'QUEUED');
    const before = await everythingElse();
    const body = await check(a.id);
    expect(body).toMatchObject({ revision: 1, intent: 'ACTIVATE', ready: true, issues: [], warnings: [], emailCount: 3, conflicts: { welcomeEmail: null, otherSignupAutomations: [] } });
    expect(new Date(body.expiresAt).getTime() - new Date(body.checkedAt).getTime()).toBe(15 * 60_000);
    expect(renderer.renderWelcome.mock.calls.map(([input]) => input.welcome.subject)).toHaveLength(3);
    expect(await everythingElse()).toEqual(before);

    const saved = await prisma.automationConfirmation.findUniqueOrThrow({ where: { id: body.confirmationId } });
    expect(saved).toMatchObject({ publicationId: pub, automationId: a.id, actorId: userIds.EDITOR, revision: 1, liveVersionId: null, eligibleCount: 1, queuedCount: null });
    expect(JSON.stringify(saved)).not.toContain(reader.id);
    expect(JSON.stringify(saved)).not.toContain('@');
  });

  it('allows shipped signup and quiet triggers and checks the tracking and form gates', async () => {
    const shipped = (id: string) => call('EDITOR', 'post', `/${id}/preflight`, { expectedRevision: 1, intent: 'ACTIVATE' }, { on: asShipped }).expect(200);
    expect((await shipped((await create()).id)).body).toMatchObject({ ready: true, issues: [] });
    const quiet = await create('win-back-quiet-readers');
    expect((await shipped(quiet.id)).body).toMatchObject({ ready: true, issues: [] });
    await settings({ trackOpens: false });
    const { body: blocked } = await shipped(quiet.id);
    expect(blocked).toMatchObject({ ready: false, confirmationId: null });
    expect(blocked.issues).toContainEqual(expect.objectContaining({ code: 'open_tracking_off', path: 'trigger' }));
    const gift = await create('send-free-gift');
    expect(codes((await shipped(gift.id)).body)).toContain('form_identity_unavailable');
  });

  it('points at the email without a subject or preview text, and passes once it is corrected', async () => {
    const [a, other] = [await create(), await create()];
    const untouched = await call('EDITOR', 'get', `/${other.id}`).expect(200);
    await call('EDITOR', 'put', `/${a.id}/emails/email_3`, { expectedRevision: 1, subject: '' }).expect(200);
    const missing = await check(a.id, 2);
    expect(missing).toMatchObject({ ready: false, confirmationId: null, issues: [{ code: 'subject_required', stepId: 'email_3' }] });
    expect(missing.issues).toHaveLength(1);
    expect((await call('EDITOR', 'get', `/${other.id}`).expect(200)).body).toEqual(untouched.body);
    expect((await call('EDITOR', 'get', `/${a.id}/emails/email_2`).expect(200)).body.emailRevision).toBe(1);

    await call('EDITOR', 'put', `/${a.id}/emails/email_3`, { expectedRevision: 2, subject: 'Hello', preheader: ' ' }).expect(200);
    expect((await check(a.id, 3)).issues).toMatchObject([{ code: 'preheader_required', stepId: 'email_3' }]);
    await call('EDITOR', 'put', `/${a.id}/emails/email_3`, { expectedRevision: 3, preheader: 'A preview' }).expect(200);
    expect(await check(a.id, 4)).toMatchObject({ ready: true, issues: [] });
  });

  it('refuses an email without content', async () => {
    const a = await create();
    const revision = await edit(a.id, 'email_1', 1, (design) => {
      design.body.content = [];
      design.email.content = design.email.content.filter((b) => ['EmailArticleBody', 'EmailFooter'].includes(b.type));
    });
    expect((await check(a.id, revision)).issues).toMatchObject([{ code: 'empty_body', stepId: 'email_1' }]);
  });

  it('tells syntax, own pages and unknown addresses apart, and never opens one', async () => {
    const post = async (slug: string, publishOnWeb: boolean) => {
      const { id } = await prisma.post.create({ data: { publicationId: pub, title: slug, slug, body: {}, status: 'PUBLISHED', publishedAt: new Date() } });
      const version = await prisma.postVersion.create({
        data: {
          postId: id, sourceVersion: 1, title: slug, slug, excerpt: '', body: {}, bodySchemaVersion: 1, audience: 'EVERYONE', publishOnWeb,
          emailSubject: '', emailPreheader: '', featured: false, authors: [], categories: [],
        },
      });
      await prisma.post.update({ where: { id }, data: { publishedVersionId: version.id } });
    };
    await post('live-post', true);
    await post('email-only', false);
    const a = await create();
    const urls = {
      [site]: 'valid', [`${site}/about/`]: 'valid', [`${site}/articles/live-post?x=1#top`]: 'valid', [`${site}/subscribe/plan`]: 'valid', [`${site}/subscribe/sign-in`]: 'valid', [`${site}/my-account`]: 'valid', [`${site}/subscribe/extra`]: 'valid',
      [`${site}/gone`]: 'missing', [`${site}/articles/email-only`]: 'missing', [`${site}/subscribe/plna`]: 'missing', [`${site}/subscribe/unsubscribe`]: 'missing', [`${site}/subscribe/card/saved`]: 'missing', [`${site}/file.pdf`]: 'unknown',
      'https://elsewhere.test/page': null, 'mailto:me@example.test': null,
    } as const;
    const revision = await edit(a.id, 'email_1', 1, (design) => {
      design.body.content.push(...Object.keys(urls).map((url, i) => link(`l${i}`, url)));
    });
    const fetched = vi.spyOn(globalThis, 'fetch');
    const unpublished = await check(a.id, revision);
    expect(unpublished.linkChecks.filter((l: { internal: string }) => l.internal)).toHaveLength(13);
    expect(unpublished.linkChecks.every((l: { internal: string | null }) => l.internal === null || l.internal === 'missing')).toBe(true);

    const website = await prisma.website.create({ data: { publicationId: pub } });
    const live = await prisma.websiteVersion.create({
      data: { websiteId: website.id, number: 1, sourceRevision: 1, snapshot: { pages: [{ id: 'h', type: 'HOME', path: '/' }, { id: 'a', type: 'PAGE', path: '/about' }, { id: 'b', type: 'PAGE', path: '/subscribe/extra' }, { id: 'c', type: 'PAGE', path: '/subscribe/unsubscribe' }] } },
    });
    await prisma.website.update({ where: { id: website.id }, data: { publishedVersionId: live.id } });
    const body = await check(a.id, revision);
    await prisma.website.delete({ where: { id: website.id } });
    expect(fetched).not.toHaveBeenCalled();
    expect(body.linkChecks).toEqual(
      Object.entries(urls).map(([url, internal], i) => ({
        stepId: 'email_1', blockId: `l${i}`, url, syntax: 'valid', internal, reachability: url.startsWith('http') ? 'unverified' : null,
      })),
    );
    expect(body.issues.map((i: Issue) => [i.code, i.stepId, i.path])).toEqual(
      ['l7', 'l8', 'l9', 'l10', 'l11'].map((block) => ['internal_link_not_found', 'email_1', `blocks.${block}`]),
    );
  });

  it('refuses blank, relative and unsafe links', async () => {
    const a = await create();
    const revision = await edit(a.id, 'email_2', 1, (design) => {
      design.body.content.push(button('empty', ''), link('path', '/about'), link('hash', '#top'));
    });
    const body = await check(a.id, revision);
    expect(body.issues.map((i: Issue) => [i.code, i.stepId])).toEqual([
      ['blank_button_link', 'email_2'], ['relative_link', 'email_2'], ['relative_link', 'email_2'],
    ]);
    expect(body.linkChecks.map((l: { syntax: string }) => l.syntax)).toEqual(['blank', 'valid', 'valid']);

    // Saving refuses an unsafe link, so this one can only come from outside the API.
    const { body: email } = await call('EDITOR', 'get', `/${a.id}/emails/email_3`).expect(200);
    email.design.body.content.push(link('bad', 'javascript:alert(1)'));
    const unsafe = await prisma.automationEmailRevision.create({
      data: { publicationId: pub, automationId: a.id, stepId: 'email_3', revision: 9, design: email.design, subject: 's', preheader: 'p' },
    });
    const steps = a.graph.steps.map((s) => (s.id === 'email_3' ? { ...s, emailRevisionId: unsafe.id } : s));
    await prisma.automation.update({ where: { id: a.id }, data: { draftGraph: { ...a.graph, steps } } });
    expect(await check(a.id, revision)).toMatchObject({ issues: [{ code: 'unsafe_link', stepId: 'email_3' }], linkChecks: [{ syntax: 'unsafe', internal: null, reachability: null }] });
  });

  it('puts a render failure on its step and leaves the draft as it was', async () => {
    const a = await create();
    const revision = await edit(a.id, 'email_2', 1, (design) => {
      design.email.content.push({ type: 'EmailImage', props: { id: 'pic', src: '', style: {} } });
    });
    const { body: before } = await call('EDITOR', 'get', `/${a.id}`).expect(200);
    expect(await check(a.id, revision)).toMatchObject({ ready: false, issues: [{ code: 'cannot_render', stepId: 'email_2' }] });

    const { subject } = (await call('EDITOR', 'get', `/${a.id}/emails/email_1`).expect(200)).body as { subject: string };
    renderer.renderWelcome.mockImplementation((input: WelcomeRenderInput) =>
      input.welcome.subject === subject ? Promise.reject(new Error('connect ECONNREFUSED')) : renderReal(input),
    );
    const down = await check(a.id, revision);
    expect(down.issues).toMatchObject([{ code: 'render_unavailable', stepId: 'email_1' }, { code: 'cannot_render', stepId: 'email_2' }]);
    expect(JSON.stringify(down)).not.toContain('ECONNREFUSED');
    expect((await call('EDITOR', 'get', `/${a.id}`).expect(200)).body).toEqual(before);
  });

  it('checks the sender, mailing address, email service, plan and tracking', async () => {
    const quiet = await create('win-back-quiet-readers');
    vi.spyOn(app.get(SenderDomainsService), 'senderFor').mockResolvedValueOnce({ name: ' ', address: '', replyTo: null, own: false });
    vi.spyOn(app.get(PublinnPlansService), 'emailsPaused').mockResolvedValueOnce('Emails are paused.');
    vi.spyOn(app.get(EmailConfig), 'mode', 'get').mockReturnValue('off');
    await settings({ mailingAddress: null, trackOpens: false });
    const body = await check(quiet.id);
    expect(codes(body).toSorted()).toEqual(['email_unavailable', 'emails_paused', 'mailing_address_required', 'open_tracking_off', 'open_tracking_off', 'sender_required']);
    expect(body.issues).toContainEqual(expect.objectContaining({ code: 'open_tracking_off', stepId: null, path: 'trigger' }));
    expect(body.issues).toContainEqual(expect.objectContaining({ code: 'open_tracking_off', stepId: 'check_1' }));
    expect(body.issues).toContainEqual(expect.objectContaining({ code: 'emails_paused', message: 'Emails are paused.' }));
    expect(body).toMatchObject({ estimatedMonthly: null, estimatedMonthlyUnavailableReason: 'not_a_signup_automation', eligibleRecent: null, alreadyWelcomed: null });

    vi.restoreAllMocks();
    await settings({ mailingAddress: '1 Main St', trackOpens: true });
    expect(await check(quiet.id)).toMatchObject({ ready: true });
  });

  it('wants the mailing address and the unsubscribe link in every email as readers see it', async () => {
    const a = await create();
    const layout = (blocks: object[]) => (design: NewsletterDesign) => {
      design.email.root.props.layoutVersion = 2;
      design.email.content = [design.email.content.find((b) => b.type === 'EmailArticleBody')!, ...(blocks as NewsletterDesign['email']['content'])];
    };
    const widget = (type: string) => ({ type, props: { id: type, style: {} } });
    await settings({ mailingAddress: '1 Main St\nMelbourne <VIC> & Co' });

    // The address in the hidden preview text or in a header that is switched off doesn't count.
    let revision = await edit(a.id, 'email_2', 1, (design) => {
      layout([{ type: 'EmailSection', props: { id: 'head', style: {}, content: [widget('EmailAddress')] } }, widget('EmailUnsubscribe')])(design);
      Object.assign(design.email.root.props, { headerSectionId: 'head', showHeader: false });
      design.email.root.props.preheader = '1 Main St Melbourne <VIC> & Co';
    });
    expect(await check(a.id, revision)).toMatchObject({ ready: false, issues: [{ code: 'address_not_in_email', stepId: 'email_2' }] });
    revision = await edit(a.id, 'email_2', revision, layout([
      { type: 'EmailSection', props: { id: 'section', style: {}, content: [widget('EmailUnsubscribe'), { type: 'EmailColumns', props: { id: 'cols', style: {}, left: [widget('EmailAddress')], right: [] } }] } },
    ]));
    expect(await check(a.id, revision)).toMatchObject({ ready: true, issues: [] });

    renderer.renderWelcome.mockImplementation((input: WelcomeRenderInput) => {
      const email = renderWelcomeEmail(input.welcome, input.publication, input.baseUrl);
      return Promise.resolve({ ...email, html: email.html.replaceAll('href="{{unsubscribe_url}}"', '') });
    });
    expect((await check(a.id, revision)).issues).toMatchObject(['email_1', 'email_2', 'email_3'].map((stepId) => ({ code: 'unsubscribe_link_missing', stepId })));
  });

  it('refuses a check for clicks on a link that the email doesn’t have', async () => {
    const a = await create('win-back-quiet-readers');
    const save = async (linkUrl: string | null) => {
      const steps = a.graph.steps.map((s) => (s.id === 'check_1' ? { ...s, rule: { type: 'CLICKED', emailStepId: 'email_1', linkUrl } } : s));
      await prisma.automation.update({ where: { id: a.id }, data: { draftGraph: { ...a.graph, steps } } });
    };
    await save(null);
    const none = await check(a.id);
    expect(none).toMatchObject({ ready: false, issues: [{ code: 'check_email_without_links', stepId: 'check_1' }] });
    const revision = await edit(a.id, 'email_1', 1, (design) => {
      design.body.content.push(link('one', 'https://elsewhere.test/a?x=1&amp;y=2'), button('own', 'https://elsewhere.test/{{first_name}}'));
    });
    a.graph = (await call('EDITOR', 'get', `/${a.id}`).expect(200)).body.graph;
    await save(null);
    expect(await check(a.id, revision)).toMatchObject({ ready: true });
    await save('https://elsewhere.test/a?x=1&y=2');
    expect(await check(a.id, revision)).toMatchObject({ ready: true });
    await save('https://elsewhere.test/a');
    expect((await check(a.id, revision)).issues).toMatchObject([{ code: 'check_link_not_in_email', stepId: 'check_1' }]);
  });

  it('finds the whole mailing address, not a part of another one', async () => {
    const a = await create();
    let revision = 1;
    const issuesWith = async (html: string) => {
      revision = await edit(a.id, 'email_2', revision, (design) => {
        design.email.root.props.layoutVersion = 2;
        design.email.content = [design.email.content.find((b) => b.type === 'EmailArticleBody')!, { type: 'EmailUnsubscribe', props: { id: 'stop', style: {} } }];
        design.body.content = [{ type: 'BodyText', props: { id: 'address', style: {}, html } }];
      });
      return codes(await check(a.id, revision));
    };
    for (const other of ['11 Main St', '1<b>1 Main St</b>', '2/1 Main St', '12-1 Main St', '1.1 Main St', '1 Main Street', '1 Main St-2', '1 Main&#8203; Street', '{{first_name|1 Main St}}', '1 {{first_name|Main}} St', '{{first_name}}1 Main St'])
      expect([other, await issuesWith(`<p>${other}</p>`)]).toEqual([other, ['address_not_in_email']]);
    for (const same of ['1 Main St', 'Visit us (1 Main St, Melbourne).', 'No.1 Main St.', '1 Ma<strong>in</strong> St', '1&nbsp;Ma&#8203;in<br>St', '1 Main</p><p>St', '11 Main St, not 1 Main St'])
      expect([same, await issuesWith(`<p>${same}</p>`)]).toEqual([same, []]);
    for (const mailingAddress of ['\u200b', '{{company}}', '{{first_name|\u2060}}']) {
      await settings({ mailingAddress });
      expect(codes(await check(a.id, revision))).toEqual(['mailing_address_required']);
    }
  });

  it('refuses a link that leads nowhere once its placeholders are removed or filled in', async () => {
    const a = await create();
    const good = ['https://ok.test/{{company}}?n={{first_name}}', 'mailto:me@ok.test?subject={{company}}'];
    const bad = ['https://{{company}}', 'https://{{first_name}}.ok.test/', 'https://ok.test{{company}}/', 'https://%7B%7Bcompany%7D%7D/', 'mailto:{{company}}', 'mailto:{{company}}@ok.test'];
    const revision = await edit(a.id, 'email_2', 1, (design) => {
      design.body.content.push(...[...good, ...bad].map((url, i) => link(`l${i}`, url)), button('button', 'https://{{company}}'));
      design.email.content.splice(1, 0, { type: 'EmailButton', props: { id: 'layout', style: { url: 'https://%7B%7Bcompany%7D%7D/', label: 'Go' } } });
    });
    const body = await check(a.id, revision);
    const blocks = ['l2', 'l3', 'l4', 'l5', 'l6', 'l7', 'button', 'layout'];
    expect(body.issues.map((i: Issue) => [i.code, i.stepId, i.path])).toEqual(blocks.map((id) => ['invalid_link', 'email_2', `blocks.${id}`]));
    expect(body.linkChecks.filter((l: { syntax: string }) => l.syntax === 'unsafe').map((l: { blockId: string }) => l.blockId)).toEqual(blocks);

    // The same for a link that only the renderer knows.
    const plain = await create();
    renderer.renderWelcome.mockImplementation((input: WelcomeRenderInput) => {
      const email = renderWelcomeEmail(input.welcome, input.publication, input.baseUrl);
      return Promise.resolve({ ...email, html: email.html.replace('<a href="{{unsubscribe_url}}"', '<a href="https://{{company}}/">x</a>$&') });
    });
    expect((await check(plain.id)).issues).toMatchObject(['email_1', 'email_2', 'email_3'].map((stepId) => ({ code: 'invalid_link', stepId, path: 'email.content' })));
  });

  it('refuses the unsubscribe address anywhere but as the whole address of a link', async () => {
    const a = await create();
    let revision = 1;
    const issuesWith = async (html: string, subject = 'Hello') => {
      revision = await edit(a.id, 'email_2', revision, (design) => {
        design.email.root.props.subject = subject;
        design.body.content = [{ type: 'BodyText', props: { id: 'words', style: {}, html } }];
      });
      return (await check(a.id, revision)).issues.map((i: Issue) => [i.code, i.stepId, i.path]);
    };
    expect(await issuesWith('<p>Hi</p>')).toEqual([]); // the footer has the whole address in its link
    for (const url of ['https://other.test/?ref={{unsubscribe_url}}', 'https://other.test/?ref=%7B%7BUnsubscribe_URL%7D%7D'])
      expect(await issuesWith(`<p><a href="${url}">Read</a></p>`)).toEqual([['unsubscribe_link_misused', 'email_2', 'blocks.words']]);
    for (const html of ['<p>Go to {{unsubscribe_url}}</p>', '<p>Go to {{unsubscribe_<b>url</b>}}</p>'])
      expect(await issuesWith(html)).toEqual([['unsubscribe_link_misused', 'email_2', 'email.content']]);
    expect(await issuesWith('<p>Hi</p>', 'Hi {{unsubscribe_url}}')).toEqual([['unsubscribe_link_misused', 'email_2', 'email.content']]);
  });

  it('counts only links that readers can see to click', async () => {
    const a = await create('win-back-quiet-readers');
    const url = 'https://elsewhere.test/a';
    let revision = 1;
    const issuesWith = async (block: object) => {
      revision = await edit(a.id, 'email_1', revision, (design) => {
        design.body.content = [{ type: 'BodyText', props: { id: 'words', style: {}, html: '<p>Hello</p>' } }, block as (typeof design.body.content)[number]];
      });
      const { body } = await call('EDITOR', 'get', `/${a.id}`).expect(200);
      const found: string[][] = [];
      for (const linkUrl of [null, url]) {
        const steps = body.graph.steps.map((s: { id: string }) => (s.id === 'check_1' ? { ...s, rule: { type: 'CLICKED', emailStepId: 'email_1', linkUrl } } : s));
        await prisma.automation.update({ where: { id: a.id }, data: { draftGraph: { ...body.graph, steps } } });
        found.push(codes(await check(a.id, revision)));
      }
      return found;
    };
    const text = (html: string) => ({ type: 'BodyText', props: { id: 'link', style: {}, html: `<p>${html}</p>` } });
    const nothing = [['check_email_without_links'], ['check_email_without_links']];
    for (const label of ['', ' &nbsp;<b>&#8203;</b>', '{{company}}', '{{first_name|&#8203;}}'])
      expect([label, await issuesWith(text(`<a href="${url}">${label}</a>`))]).toEqual([label, nothing]);
    expect(await issuesWith({ type: 'BodyButton', props: { id: 'link', label: '{{company}}', href: url, style: {} } })).toEqual(nothing);
    // A browser ends the first link where the second starts.
    expect(await issuesWith(text(`<a href="${url}"><a href="https://elsewhere.test/b">Read</a></a>`))).toEqual([[], ['check_link_not_in_email']]);
    expect(await issuesWith(text(`<a href="${url}">{{first_name|you}}</a>`))).toEqual([[], []]);
    expect(await issuesWith({ type: 'BodyImage', props: { id: 'link', src: 'https://elsewhere.test/a.png', alt: '', href: url, style: {} } })).toEqual([[], []]);
    // The link of a header without a logo is empty, but lies over its photo.
    const look = { logoSource: 'none', logoAlign: 'center', showLine: false, backgroundColor: '#29382F', tintColor: '#152315', strength: 40, logoSize: 48, logoSrc: '', logoAlt: '', lineLogoSrc: '', lineLogoAlt: '', words: '' };
    for (const [mode, expected] of [['photo', [[], []]], ['color', nothing]] as const) {
      const masthead = { ...look, mode };
      revision = await edit(a.id, 'email_1', revision, (design) => {
        design.email.content = design.email.content.filter((b) => b.props.id !== 'banner');
        design.email.content.unshift({ type: 'EmailImage', props: { id: 'banner', src: 'https://elsewhere.test/a.png', href: url, style: {}, masthead } });
      });
      expect([mode, await issuesWith(text('Hello'))]).toEqual([mode, expected]);
    }
  });

  it('needs somewhere to get opens and clicks from when emails go through SES', async () => {
    const quiet = await create('win-back-quiet-readers');
    const config = app.get(ConfigService);
    const real = config.get.bind(config) as (key: string, options?: object) => unknown;
    const env: Record<string, string | undefined> = { NODE_ENV: 'production', SES_CONFIGURATION_SET: 'set', EMAIL_EVENTS_QUEUE_URL: undefined };
    vi.spyOn(config, 'get').mockImplementation(((key: string, options?: object) => (key in env ? env[key] : real(key, options))) as typeof config.get);
    expect((await check(quiet.id)).issues).toMatchObject([
      { code: 'tracking_unavailable', stepId: null, path: 'trigger' },
      { code: 'tracking_unavailable', stepId: 'check_1' },
    ]);
    env.EMAIL_EVENTS_QUEUE_URL = 'https://sqs.test/queue';
    expect(await check(quiet.id)).toMatchObject({ ready: true });
  });

  it('looks again at everything that may change while the emails are rendered', async () => {
    const quiet = await create('win-back-quiet-readers');
    const during = (change: () => Promise<unknown>) =>
      renderer.renderWelcome.mockImplementationOnce(async (input: WelcomeRenderInput) => {
        await change();
        return renderWelcomeEmail(input.welcome, input.publication, input.baseUrl);
      });
    during(() => settings({ trackOpens: false }));
    expect(await check(quiet.id)).toMatchObject({
      ready: false,
      confirmationId: null,
      issues: [
        { code: 'open_tracking_off', stepId: null, path: 'trigger' },
        { code: 'open_tracking_off', stepId: 'check_1' },
      ],
    });
    await settings({ trackOpens: true });
    const domain = { publicationId: pub, hostname: `www.${runId}.test`, purpose: 'WEBSITE', status: 'VERIFIED', verifiedAt: new Date() } as const;
    for (const change of [
      () => settings({ mailingAddress: null }),
      () => prisma.publication.update({ where: { id: pub }, data: { name: `${runId} new name` } }),
      () => prisma.domain.create({ data: domain }),
    ]) {
      during(change);
      const { body } = await call('EDITOR', 'post', `/${quiet.id}/preflight`, { expectedRevision: 1, intent: 'ACTIVATE' }).expect(409);
      expect(body.code).toBe('preflight_stale');
      await settings({ mailingAddress: '1 Main St' });
    }
    await prisma.domain.deleteMany({ where: { hostname: domain.hostname } });
    expect(await prisma.automationConfirmation.count({ where: { automationId: quiet.id } })).toBe(0);
  });

  it('limits checks per person, renders for everyone together and designs in memory', async () => {
    const automations = await Promise.all(Array.from({ length: 4 }, () => create()));
    const long = await create();
    const design = (await call('EDITOR', 'get', `/${long.id}/emails/email_1`).expect(200)).body.design as Prisma.InputJsonValue;
    const steps = Array.from({ length: 12 }, (_, i) => ({ id: `e${i}`, type: 'EMAIL', emailRevisionId: randomUUID(), next: i < 11 ? `e${i + 1}` : null }));
    await prisma.automationEmailRevision.createMany({
      data: steps.map((s) => ({ id: s.emailRevisionId, publicationId: pub, automationId: long.id, stepId: s.id, revision: 1, design, subject: s.id, preheader: 'p' })),
    });
    await prisma.automation.update({ where: { id: long.id }, data: { draftGraph: { ...long.graph, first: 'e0', steps } } });

    let [active, most] = [0, 0];
    renderer.renderWelcome.mockImplementation(async (input: WelcomeRenderInput) => {
      most = Math.max(most, (active += 1));
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      return renderWelcomeEmail(input.welcome, input.publication, input.baseUrl);
    });
    // The driver that Prisma uses, to count the designs that one query loads.
    const { Client } = createRequire(createRequire(import.meta.url).resolve('@prisma/adapter-pg'))('pg') as { Client: { prototype: { query: () => unknown } } };
    const query = vi.spyOn(Client.prototype, 'query');
    const results = await Promise.all([long, ...automations].map((a) => check(a.id)));
    const loaded = (await Promise.all(query.mock.results.map((q) => q.value as Promise<{ fields?: { name: string }[]; rows?: unknown[] } | undefined>)))
      .filter((q) => q?.fields?.some((f) => f.name === 'design'))
      .map((q) => q!.rows!.length);
    expect(results.every((r) => r.ready)).toBe(true);
    expect(Math.max(...loaded)).toBeLessThanOrEqual(5);
    expect(most).toBe(5);

    const post = () => call('OWNER', 'post', `/${long.id}/preflight`, { expectedRevision: 2, intent: 'ACTIVATE' }, { on: asShipped });
    for (let i = 0; i < 10; i += 1) await post().expect(409);
    await post().expect(429);
  });

  it('doesn’t render an email that has to be corrected anyway, and still reports every step', async () => {
    const a = await create();
    await call('EDITOR', 'put', `/${a.id}/emails/email_1`, { expectedRevision: 1, subject: '' }).expect(200);
    const revision = await edit(a.id, 'email_3', 2, (design) => {
      design.email.content.push({ type: 'EmailImage', props: { id: 'pic', src: '', style: {} } });
    });
    const { issues } = await check(a.id, revision);
    expect(issues.map((i: Issue) => [i.code, i.stepId])).toEqual([['subject_required', 'email_1'], ['cannot_render', 'email_3']]);
    expect(renderer.renderWelcome).toHaveBeenCalledTimes(2);
  });

  it('refuses a subject or preview text that is empty once it is sent', async () => {
    const a = await create();
    await call('EDITOR', 'put', `/${a.id}/emails/email_1`, { expectedRevision: 1, subject: '{{company}} {{unsubscribe_url}}', preheader: '{{ Company }}' }).expect(200);
    expect((await check(a.id, 2)).issues).toMatchObject([
      { code: 'subject_required', stepId: 'email_1' }, { code: 'preheader_required', stepId: 'email_1' },
    ]);
    await call('EDITOR', 'put', `/${a.id}/emails/email_1`, { expectedRevision: 2, subject: '{{ First_Name }}', preheader: '{{first_name|friend}}' }).expect(200);
    expect(await check(a.id, 3)).toMatchObject({ ready: true });
    // Nothing to see for a reader without a name.
    await call('EDITOR', 'put', `/${a.id}/emails/email_1`, { expectedRevision: 3, subject: '{{first_name|\u200b}}', preheader: '{{first_name|\u00ad\u2060}}' }).expect(200);
    expect(codes(await check(a.id, 4))).toEqual(['subject_required', 'preheader_required']);
    await call('EDITOR', 'put', `/${a.id}/emails/email_1`, { expectedRevision: 4, subject: 'Hi {{first_name|\u200b}}', preheader: 'Hello' }).expect(200);
    const revision = await edit(a.id, 'email_2', 5, (design) => {
      design.email.root.props.layoutVersion = 2;
      design.email.content = [
        design.email.content.find((b) => b.type === 'EmailArticleBody')!,
        { type: 'EmailAddress', props: { id: 'address', style: {} } },
        { type: 'EmailUnsubscribe', props: { id: 'stop', style: {}, label: '{{first_name|\u200b}}' } },
      ];
    });
    expect((await check(a.id, revision)).issues).toMatchObject([{ code: 'unsubscribe_link_missing', stepId: 'email_2' }]);
  });

  it('counts recent signups, who was welcomed, and what replacing the welcome email cancels', async () => {
    const segment = await prisma.segment.create({ data: { publicationId: pub, name: 'S', type: 'MANUAL', createdById: userIds.OWNER } });
    const [plain, queued, sending, sent, failed, canceled] = await Promise.all(Array.from({ length: 6 }, () => signup()));
    await Promise.all([welcome(queued.id, 'QUEUED'), welcome(sending.id, 'SENDING'), welcome(sent.id, 'SENT'), welcome(failed.id, 'FAILED'), welcome(canceled.id, 'CANCELED')]);
    // None of these is eligible.
    await signup({ status: 'UNSUBSCRIBED' });
    await signup({ source: 'IMPORT' });
    await signup({}, 31);
    const blocked = await signup();
    await prisma.$executeRaw`INSERT INTO do_not_send (publication_id, email_hash, reason)
      SELECT publication_id, ${emailHashSql(Prisma.sql`publication_id`, Prisma.sql`email`)}, 'BOUNCED' FROM subscribers WHERE id = ${blocked.id}::uuid`;

    const a = await create();
    await settings({ welcomeEmailEnabled: true });
    const running = await create();
    const { confirmationId: runningConfirmation } = await check(running.id);
    await call('EDITOR', 'post', `/${running.id}/activate`, {
      expectedRevision: 1,
      confirmationId: runningConfirmation,
      audience: 'FUTURE',
      welcomePolicy: 'BOTH',
    }).expect(200);
    expect(await check(a.id)).toMatchObject({
      ready: true, eligibleRecent: 6, alreadyWelcomed: 3, affectedReaders: { future: 0, last30Days: 6, last30DaysNotWelcomed: 3 },
      conflicts: { welcomeEmail: { choices: ['REPLACE', 'BOTH'], queuedToCancel: 1, sending: 1 }, otherSignupAutomations: [{ id: running.id, name: 'Flow' }] },
    });

    await prisma.segmentMember.createMany({ data: [plain, sent].map((s) => ({ publicationId: pub, segmentId: segment.id, subscriberId: s.id })) });
    const graph = { ...a.graph, audience: { type: 'SEGMENT', segmentId: segment.id } };
    await call('EDITOR', 'put', `/${a.id}/draft`, { expectedRevision: 1, graph }).expect(200);
    expect(await check(a.id, 2)).toMatchObject({ eligibleRecent: 2, alreadyWelcomed: 1 });
    await call('EDITOR', 'put', `/${a.id}/draft`, { expectedRevision: 2, graph: { ...graph, audience: { type: 'SEGMENT', segmentId: null } } }).expect(200);
    expect(await check(a.id, 3)).toMatchObject({ ready: false, eligibleRecent: null, estimatedMonthly: null, estimatedMonthlyUnavailableReason: 'audience_incomplete' });
  });

  it('estimates signups only from enough history', async () => {
    const a = await create();
    const estimate = async () => {
      const { estimatedMonthly, estimatedMonthlyUnavailableReason } = await check(a.id);
      return [estimatedMonthly, estimatedMonthlyUnavailableReason];
    };
    await signup({ source: 'IMPORT' }, 80);
    expect(await estimate()).toEqual([null, 'no_signup_history']);
    await signup({}, 10);
    expect(await estimate()).toEqual([null, 'not_enough_history']);
    await signup({ status: 'UNSUBSCRIBED' }, 60);
    expect(await estimate()).toEqual([1, null]); // two in 60 days
    await signup({}, 400);
    for (let i = 0; i < 4; i += 1) await signup({}, 50);
    expect(await estimate()).toEqual([2, null]); // six in 90 days
  });

  it('warns when a full copy of a paid post can reach free readers', async () => {
    const a = await create();
    const { body: email } = await call('EDITOR', 'get', `/${a.id}/emails/email_1`).expect(200);
    const mark = async (variant: string) => {
      const { id } = await prisma.automationEmailRevision.create({
        data: { publicationId: pub, automationId: a.id, stepId: 'email_1', revision: variant === 'FULL' ? 8 : 9, design: email.design, subject: email.subject, preheader: email.preheader, source: { type: 'SENT_EMAIL', id: NOWHERE, variant, paidPost: true } },
      });
      return { ...a.graph, steps: a.graph.steps.map((s) => (s.id === 'email_1' ? { ...s, emailRevisionId: id } : s)) };
    };
    const full = await mark('FULL');
    const save = (graph: object) => prisma.automation.update({ where: { id: a.id }, data: { draftGraph: graph as Prisma.InputJsonValue } });
    await save(full);
    expect(await check(a.id)).toMatchObject({ ready: true, warnings: [{ code: 'paid_content_for_free_readers', stepId: 'email_1' }] });
    await save({ ...full, first: 'paid', steps: [...full.steps, { id: 'paid', type: 'CHECK', rule: { type: 'PAID' }, yes: 'email_1', no: null }] });
    expect(await check(a.id)).toMatchObject({ ready: true, warnings: [] });
    await save(await mark('OPENING'));
    expect((await check(a.id)).warnings).toEqual([]);
  });

  it('refuses stale revisions, other people and intents that do not match the state', async () => {
    const a = await create();
    const theirs = await create('welcome-new-readers', 'OTHER', otherPub);
    const post = (user: User, id: string, body: object) => call(user, 'post', `/${id}/preflight`, body);
    const input = { expectedRevision: 1, intent: 'ACTIVATE' };
    expect((await post('WRITER', a.id, input).expect(403)).body.code).toBe('forbidden');
    expect((await post('EDITOR', theirs.id, input).expect(404)).body.code).toBe('automation_not_found');
    const stale = await post('EDITOR', a.id, { ...input, expectedRevision: 2 }).expect(409);
    expect(stale.body).toMatchObject({ code: 'version_conflict', details: { currentRevision: 1 } });
    expect((await post('EDITOR', a.id, { ...input, intent: 'PUBLISH_CHANGES' }).expect(409)).body.code).toBe('not_on');
    await post('EDITOR', a.id, { ...input, intent: 'DELETE' }).expect(400);
    await prisma.automation.update({ where: { id: a.id }, data: { state: 'ON' } });
    expect((await post('EDITOR', a.id, input).expect(409)).body.code).toBe('already_on');
    await prisma.automation.update({ where: { id: a.id }, data: { state: 'DRAFT' } });

    // An edit during the slow part gets no confirmation for the old content.
    renderer.renderWelcome.mockImplementationOnce(async (input: WelcomeRenderInput) => {
      await prisma.automation.update({ where: { id: a.id }, data: { revision: { increment: 1 } } });
      return renderWelcomeEmail(input.welcome, input.publication, input.baseUrl);
    });
    await post('EDITOR', a.id, input).expect(409);
    expect(await prisma.automationConfirmation.count({ where: { automationId: a.id } })).toBe(0);
  });

  describe('a confirmation', () => {
    type Choice = Parameters<typeof requireConfirmation>[3];
    const use = (id: string, confirmationId: string, choice: Partial<Choice> = {}, user: User = 'EDITOR', publicationId = pub, now?: Date) =>
      prisma.$transaction((tx) =>
        requireConfirmation(tx, { publicationId, userId: userIds[user], role: 'EDITOR' }, id, { confirmationId, intent: 'ACTIVATE', audience: 'FUTURE', welcomePolicy: null, ...choice }, now),
      );
    const refusal = (code: string) => expect.objectContaining({ response: expect.objectContaining({ code }) as unknown });

    it('works only for the person, automation, publication and time it was made for', async () => {
      const [a, b] = [await create(), await create()];
      const { confirmationId, expiresAt } = await check(a.id);
      expect((await use(a.id, confirmationId)).id).toBe(confirmationId);
      const missing = refusal('confirmation_not_found');
      await expect(use(a.id, confirmationId, {}, 'OWNER')).rejects.toEqual(missing);
      await expect(use(a.id, confirmationId, {}, 'EDITOR', otherPub)).rejects.toEqual(missing);
      await expect(use(b.id, confirmationId)).rejects.toEqual(missing);
      await expect(use(a.id, confirmationId, { intent: 'PUBLISH_CHANGES' })).rejects.toEqual(missing);
      await expect(use(a.id, NOWHERE)).rejects.toEqual(missing);
      await expect(use(a.id, confirmationId, {}, 'EDITOR', pub, new Date(expiresAt))).rejects.toEqual(refusal('preflight_stale'));
      await call('EDITOR', 'put', `/${a.id}/emails/email_1`, { expectedRevision: 1, subject: 'New' }).expect(200);
      await expect(use(a.id, confirmationId)).rejects.toEqual(refusal('version_conflict'));

      await prisma.automationConfirmation.updateMany({ where: { automationId: a.id }, data: { expiresAt: new Date(0) } });
      const next = await check(a.id, 2);
      expect((await prisma.automationConfirmation.findMany({ where: { automationId: a.id } })).map((c) => c.id)).toEqual([next.confirmationId]);
    });

    it('doesn’t go through the readers when the choice doesn’t concern them', async () => {
      const a = await create();
      await settings({ welcomeEmailEnabled: true });
      const { confirmationId } = await check(a.id);
      const { Client } = createRequire(createRequire(import.meta.url).resolve('@prisma/adapter-pg'))('pg') as { Client: { prototype: { query: (q: unknown) => unknown } } };
      const query = vi.spyOn(Client.prototype, 'query');
      const digests = async (choice: Partial<Choice>) => {
        query.mockClear();
        await use(a.id, confirmationId, choice);
        return query.mock.calls.map(([q]) => JSON.stringify(q)).filter((q) => q.includes('sha256')).length;
      };
      expect(await digests({ audience: 'FUTURE', welcomePolicy: 'BOTH' })).toBe(0);
      expect(await digests({ audience: 'FUTURE', welcomePolicy: 'REPLACE' })).toBe(1);
      expect(await digests({ audience: 'INCLUDE_LAST_30_DAYS', welcomePolicy: 'BOTH' })).toBe(1);
    });

    it('notices one changed reader among thousands, and what the emails were rendered with', async () => {
      const a = await create();
      await prisma.subscriber.createMany({
        data: Array.from({ length: 2500 }, (_, i) => ({ publicationId: pub, email: `many${i}@${runId}.test`, source: 'WEBSITE' as const })),
      });
      const recent = { audience: 'INCLUDE_LAST_30_DAYS' } as const;
      for (const email of ['many0', 'many2499']) {
        const { confirmationId, eligibleRecent } = await check(a.id);
        expect(eligibleRecent).toBe(2500);
        await use(a.id, confirmationId, recent);
        const where = { publicationId_email: { publicationId: pub, email: `${email}@${runId}.test` } };
        await prisma.subscriber.update({ where, data: { status: 'UNSUBSCRIBED' } });
        await expect(use(a.id, confirmationId, recent)).rejects.toEqual(refusal('preflight_stale'));
        await prisma.subscriber.update({ where, data: { status: 'ACTIVE' } });
        // Unsubscribe incremented the consent epoch, so the earlier confirmation stays stale.
        await expect(use(a.id, confirmationId, recent)).rejects.toEqual(refusal('preflight_stale'));
      }
      const { confirmationId: freshId } = await check(a.id);
      await use(a.id, freshId, recent);
      await settings({ mailingAddress: '2 Other St' });
      await expect(use(a.id, freshId)).rejects.toEqual(refusal('preflight_stale'));
    });

    it('ends when the readers, the queue or the welcome email it counted change', async () => {
      const stale = refusal('preflight_stale');
      const a = await create();
      await settings({ welcomeEmailEnabled: true });
      const reader = await signup();
      await welcome(reader.id, 'QUEUED');
      const recent = { audience: 'INCLUDE_LAST_30_DAYS', welcomePolicy: 'BOTH' } as const;
      const replace = { welcomePolicy: 'REPLACE' } as const;
      const fresh = async () => (await check(a.id)).confirmationId as string;

      let id = await fresh();
      await use(a.id, id, { ...recent, ...replace });
      await signup({}, 0); // without a welcome email, so only the recent readers changed
      await expect(use(a.id, id, recent)).rejects.toEqual(stale);
      await use(a.id, id, replace);
      await use(a.id, id);

      id = await fresh();
      await prisma.subscriber.update({ where: { id: reader.id }, data: { status: 'UNSUBSCRIBED' } });
      await expect(use(a.id, id, recent)).rejects.toEqual(stale);
      await prisma.subscriber.update({ where: { id: reader.id }, data: { status: 'ACTIVE' } });
      // Consent epoch changed on unsubscribe, so resubscribing still invalidates the old confirmation.
      await expect(use(a.id, id, recent)).rejects.toEqual(stale);

      id = await fresh();
      await prisma.welcomeEmail.update({ where: { subscriberId: reader.id }, data: { status: 'SENT' } });
      await expect(use(a.id, id, replace)).rejects.toEqual(stale);
      await expect(use(a.id, id, recent)).rejects.toEqual(stale);

      id = await fresh();
      await settings({ welcomeEmailRevision: { increment: 1 } });
      await expect(use(a.id, id)).rejects.toEqual(stale);
      id = await fresh();
      await settings({ welcomeEmailEnabled: false }); // the switch doesn't change the revision
      await expect(use(a.id, id)).rejects.toEqual(stale);
    });
  });
});
