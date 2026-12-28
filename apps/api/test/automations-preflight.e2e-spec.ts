import { INestApplication } from '@nestjs/common';
import { InMemoryMailTransport, MailTransport } from '@nestjs/mail';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { randomUUID } from 'node:crypto';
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
const renderer = {
  renderWelcome: vi.fn((input: WelcomeRenderInput) => {
    try {
      return Promise.resolve(renderWelcomeEmail(input.welcome, input.publication, input.baseUrl));
    } catch (err) {
      return Promise.reject(new RenderError((err as Error).message));
    }
  }),
};

type User = 'OWNER' | 'EDITOR' | 'WRITER' | 'OTHER';
type Issue = { code: string; stepId: string | null; path: string };

async function start(triggers?: Set<string>) {
  const builder = Test.createTestingModule({ imports: [AppModule] })
    .overrideGuard(ThrottlerGuard)
    .useValue({ canActivate: () => true })
    .overrideProvider(NewsletterRenderer)
    .useValue(renderer);
  if (triggers) builder.overrideProvider(ENABLED_TRIGGERS).useValue(triggers);
  const app: INestApplication<App> = setupApp((await builder.compile()).createNestApplication());
  await app.listen(0);
  return app;
}

describe('Automation preflight (e2e)', () => {
  let app: INestApplication<App>; // signup and quiet triggers work here
  let asShipped: INestApplication<App>; // the same database, with the triggers production has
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
    renderer.renderWelcome.mockClear();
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
    expect(saved).toMatchObject({ publicationId: pub, automationId: a.id, actorId: userIds.EDITOR, revision: 1, liveVersionId: null, eligibleCount: 1, queuedCount: 1 });
    expect(JSON.stringify(saved)).not.toContain(reader.id);
    expect(JSON.stringify(saved)).not.toContain('@');
  });

  it('is not ready with the triggers that production has', async () => {
    const a = await create();
    const { body } = await call('EDITOR', 'post', `/${a.id}/preflight`, { expectedRevision: 1, intent: 'ACTIVATE' }, { on: asShipped }).expect(200);
    expect(body).toMatchObject({ ready: false, confirmationId: null, expiresAt: null, issues: [{ code: 'trigger_unavailable', path: 'trigger' }] });
    expect(await prisma.automationConfirmation.count({ where: { automationId: a.id } })).toBe(0);
    const gift = await create('send-free-gift');
    expect(codes(await check(gift.id))).toContain('form_identity_unavailable');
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
      [site]: 'valid', [`${site}/about/`]: 'valid', [`${site}/articles/live-post?x=1#top`]: 'valid', [`${site}/subscribe/plan`]: 'valid',
      [`${site}/gone`]: 'missing', [`${site}/articles/email-only`]: 'missing', [`${site}/subscribe/other`]: 'unknown', [`${site}/file.pdf`]: 'unknown',
      'https://elsewhere.test/page': null, 'mailto:me@example.test': null,
    } as const;
    const revision = await edit(a.id, 'email_1', 1, (design) => {
      design.body.content.push(...Object.keys(urls).map((url, i) => link(`l${i}`, url)));
    });
    const fetched = vi.spyOn(globalThis, 'fetch');
    const unpublished = await check(a.id, revision);
    expect(unpublished.linkChecks.filter((l: { internal: string }) => l.internal)).toHaveLength(8);
    expect(unpublished.linkChecks.every((l: { internal: string | null }) => l.internal === null || l.internal === 'missing')).toBe(true);

    const website = await prisma.website.create({ data: { publicationId: pub } });
    const live = await prisma.websiteVersion.create({
      data: { websiteId: website.id, number: 1, sourceRevision: 1, snapshot: { pages: [{ id: 'h', type: 'HOME', path: '/' }, { id: 'a', type: 'PAGE', path: '/about' }] } },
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
    expect(body.issues).toMatchObject([
      { code: 'internal_link_not_found', stepId: 'email_1', path: 'blocks.l4' },
      { code: 'internal_link_not_found', stepId: 'email_1', path: 'blocks.l5' },
    ]);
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

    renderer.renderWelcome.mockRejectedValueOnce(new Error('connect ECONNREFUSED'));
    const down = await check(a.id, revision);
    expect(down.issues).toMatchObject([{ code: 'render_unavailable', stepId: 'email_1' }, { code: 'cannot_render', stepId: 'email_2' }]);
    expect(JSON.stringify(down)).not.toContain('ECONNREFUSED');
    expect((await call('EDITOR', 'get', `/${a.id}`).expect(200)).body).toEqual(before);
  });

  it('checks the sender, mailing address, email service, plan and tracking', async () => {
    const quiet = await create('win-back-quiet-readers');
    vi.spyOn(app.get(SenderDomainsService), 'senderFor').mockResolvedValueOnce({ name: ' ', address: '', replyTo: null, own: false });
    vi.spyOn(app.get(PublinnPlansService), 'emailsPaused').mockResolvedValueOnce('Emails are paused.');
    vi.spyOn(app.get(EmailConfig), 'mode', 'get').mockReturnValueOnce('off');
    await settings({ mailingAddress: null, trackOpens: false });
    const body = await check(quiet.id);
    expect(codes(body).toSorted()).toEqual(['email_unavailable', 'emails_paused', 'mailing_address_required', 'open_tracking_off', 'sender_required']);
    expect(body.issues).toContainEqual(expect.objectContaining({ code: 'open_tracking_off', stepId: 'check_1' }));
    expect(body.issues).toContainEqual(expect.objectContaining({ code: 'emails_paused', message: 'Emails are paused.' }));
    expect(body).toMatchObject({ estimatedMonthly: null, estimatedMonthlyUnavailableReason: 'not_a_signup_automation', eligibleRecent: null, alreadyWelcomed: null });

    await settings({ mailingAddress: '1 Main St', trackOpens: true });
    expect(await check(quiet.id)).toMatchObject({ ready: true });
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
    await prisma.automation.update({ where: { id: running.id }, data: { state: 'ON' } });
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

  it('refuses stale revisions, other people and intents that are not built', async () => {
    const a = await create();
    const theirs = await create('welcome-new-readers', 'OTHER', otherPub);
    const post = (user: User, id: string, body: object) => call(user, 'post', `/${id}/preflight`, body);
    const input = { expectedRevision: 1, intent: 'ACTIVATE' };
    expect((await post('WRITER', a.id, input).expect(403)).body.code).toBe('forbidden');
    expect((await post('EDITOR', theirs.id, input).expect(404)).body.code).toBe('automation_not_found');
    const stale = await post('EDITOR', a.id, { ...input, expectedRevision: 2 }).expect(409);
    expect(stale.body).toMatchObject({ code: 'version_conflict', details: { currentRevision: 1 } });
    expect((await post('EDITOR', a.id, { ...input, intent: 'PUBLISH_CHANGES' }).expect(422)).body.code).toBe('intent_unavailable');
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
      await use(a.id, id, recent);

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
