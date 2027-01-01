import { INestApplication } from '@nestjs/common';
import { InMemoryMailTransport, MailTransport } from '@nestjs/mail';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { createEmailStarter } from '../src/automations/workflow-starters.js';
import type { WorkflowGraph } from '../src/automations/workflow.schemas.js';
import { editorModule } from '../src/documents/editor-source.js';
import type { WelcomeRenderInput } from '../src/email/newsletter-renderer.js';
import { Prisma } from '../src/generated/prisma/client.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';
import type { NewsletterDesign } from '../src/templates/template-design.js';

const runId = `auto2${Date.now().toString(36)}`;
const NOWHERE = '01900000-0000-7000-8000-000000000000';
const { renderWelcomeEmail } = await editorModule<{
  renderWelcomeEmail: (
    saved: WelcomeRenderInput['welcome'],
    publication: WelcomeRenderInput['publication'],
    baseUrl: string,
  ) => { html: string; subject: string; preheader: string };
}>('content/welcome-email.ts');
/** The real renderer, as the sender will call it with a saved revision. */
const render = (email: { subject: string; design: unknown }) =>
  renderWelcomeEmail(
    { subject: email.subject, body: '', design: email.design },
    { name: 'Alpha', logoUrl: null, mailingAddress: '1 Main St' },
    'http://localhost:3000',
  );

type User = 'OWNER' | 'EDITOR' | 'WRITER' | 'OTHER';
type Method = 'get' | 'post' | 'put' | 'patch';

describe('Automation drafts, emails and copies (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const cookies = {} as Record<User, string>;
  const userIds = {} as Record<User, string>;
  let pubA = '';
  let pubB = '';

  const call = (user: User, method: Method, path: string, body?: object, key?: string, pub = pubA) => {
    const req = request(app.getHttpServer())
      [method](`/v1/publications/${pub}/automations${path}`)
      .set('Cookie', cookies[user])
      .set('Origin', process.env.WEB_ORIGIN ?? 'http://localhost:3000');
    if (key) req.set('Idempotency-Key', key);
    return req.send(body);
  };
  const create = async (starterKey?: string, user: User = 'EDITOR', pub = pubA) =>
    (await call(user, 'post', '', { name: 'Flow', starterKey }, randomUUID(), pub).expect(201)).body;
  const starterDesign = () => createEmailStarter('warm-welcome', { name: 'Alpha' }).design;
  /** Counts of everything that could reach a reader. */
  const outgoing = async () => ({
    mails: (app.get(MailTransport) as InMemoryMailTransport).mails.length,
    sends: await prisma.emailSend.count({ where: { publicationId: pubA } }),
    welcomes: await prisma.welcomeEmail.count({ where: { publicationId: pubA } }),
    tests: await prisma.testEmail.count({ where: { publicationId: pubA } }),
  });

  const doc = (text: string) => ({
    root: { props: {} },
    content: [{ type: 'BodyText', props: { id: 't', style: {}, html: `<p>${text}</p>` } }],
  });
  const layout = (text: string) => ({
    root: { props: { layoutVersion: 2 } },
    content: [
      { type: 'EmailText', props: { id: 'n', style: {}, text } },
      { type: 'EmailPostTitle', props: { id: 'title', style: {} } },
      { type: 'EmailArticleBody', props: { id: 'b', style: {}, showTitle: false, showMeta: false } },
      { type: 'EmailUnsubscribe', props: { id: 'u', style: {} } },
    ],
  });
  let sentPosts = 0;
  /** A sent email, whose post was changed afterwards. */
  const seed = async (
    emailLayout: object | null,
    templateVersionId: string | null,
    data: Partial<Prisma.EmailSendUncheckedCreateInput> = {},
    publicationId = pubA,
    { body = doc('Sent words'), audience = 'EVERYONE' }: { body?: object; audience?: 'EVERYONE' | 'PAID' } = {},
  ) => {
    const slug = `sent-${++sentPosts}`;
    const post = await prisma.post.create({
      data: { publicationId, title: 'Sent title', slug, body: doc('Sent words'), publishedAt: new Date() },
    });
    const version = await prisma.postVersion.create({
      data: {
        postId: post.id, sourceVersion: 1, title: 'Sent title', slug, excerpt: '', body, audience, bodySchemaVersion: 1,
        emailSubject: 'Sent title', emailPreheader: '', emailLayout: emailLayout ?? Prisma.DbNull, featured: false, authors: [], categories: [],
      },
    });
    const send = await prisma.emailSend.create({
      data: {
        publicationId, postId: post.id, postVersionId: version.id, subject: 'Sent subject', previewText: 'Sent preview', audience: 'EVERYONE',
        status: 'SENT', sentCount: 1, html: '<p>RAW SES HTML</p>', plan: { create: { templateVersionId } }, ...data,
      },
    });
    // What the post says now must not leak into the copy.
    await prisma.post.update({ where: { id: post.id }, data: { title: 'Newer title', body: doc('Newer words') } });
    return send.id;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = setupApp(moduleRef.createNestApplication({ bodyParser: false }));
    // Listening once lets requests of one test run at the same time.
    await app.listen(0);
    prisma = app.get(PrismaService);
    for (const user of ['OWNER', 'EDITOR', 'WRITER', 'OTHER'] as const) {
      const res = await request(app.getHttpServer())
        .post('/v1/auth/signup')
        .send({ email: `${user.toLowerCase()}@${runId}.test`, password: 'a-long-enough-password', name: user })
        .expect(201);
      userIds[user] = res.body.id;
      cookies[user] = (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('mb_access='))!.split(';')[0];
    }
    const publication = async (user: User, slug: string) =>
      (
        await request(app.getHttpServer())
          .post('/v1/publications')
          .set('Cookie', cookies[user])
          .send({ name: `${runId} ${slug}`, slug: `${runId}-${slug}` })
          .expect(201)
      ).body.id as string;
    pubA = await publication('OWNER', 'alpha');
    pubB = await publication('OTHER', 'beta');
    await prisma.publicationMember.createMany({
      data: (['EDITOR', 'WRITER'] as const).map((role) => ({ publicationId: pubA, userId: userIds[role], role })),
    });
    await prisma.subscriber.create({ data: { publicationId: pubA, email: `reader@${runId}.test` } });
  });

  afterAll(async () => {
    if (!app) return;
    await prisma.publication.deleteMany({ where: { slug: { startsWith: runId } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${runId}.test` } } });
    await app.close();
  });

  it('creates a blank draft and starters with their own email revisions, and sends nothing', async () => {
    const before = await outgoing();
    const blank = await create();
    expect(blank).toMatchObject({ state: 'DRAFT', revision: 1, liveVersion: null, graph: { first: null, steps: [], reEntry: 'ONCE' } });
    expect(blank.issues.map((i: { code: string }) => i.code)).toEqual(['empty_workflow']);

    const welcome = await create('welcome-new-readers');
    expect(welcome.issues).toEqual([]);
    expect(welcome.schedule.emails.map((e: { offsetDays: number }) => e.offsetDays)).toEqual([0, 2, 5]);
    expect(welcome.emails).toHaveLength(3);
    const again = await create('welcome-new-readers');
    const ids = (a: { emails: { emailRevisionId: string }[] }) => a.emails.map((e) => e.emailRevisionId);
    expect(new Set([...ids(welcome), ...ids(again)]).size).toBe(6);

    const { body: email } = await call('EDITOR', 'get', `/${welcome.id}/emails/email_2`).expect(200);
    expect(email).toMatchObject({ stepId: 'email_2', revision: 1, emailRevision: 1 });
    expect(email.source).toEqual({ type: 'WORKFLOW_STARTER', id: 'welcome-new-readers', version: 1, stepId: 'email_2' });
    // The website isn't published, so the starter must not link to it.
    expect(JSON.stringify(email.design)).not.toContain('BodyButton');
    await call('EDITOR', 'post', `/${welcome.id}/copy`, { expectedRevision: 1 }, randomUUID()).expect(201);
    await call('EDITOR', 'get', '').expect(200);
    expect(await outgoing()).toEqual(before);
  });

  it('refuses contributors, and answers 404 for another publication', async () => {
    const mine = await create('welcome-new-readers');
    const theirs = await create('welcome-new-readers', 'OTHER', pubB);
    const routes: [Method, string, object?][] = [
      ['get', ''],
      ['patch', '', { expectedRevision: 1, name: 'x' }],
      ['put', '/draft', { expectedRevision: 1, graph: mine.graph }],
      ['post', '/copy', { expectedRevision: 1 }],
      ['get', '/emails/email_1'],
      ['put', '/emails/email_1', { expectedRevision: 1, subject: 'x' }],
      ['post', '/emails/email_1/copy', { expectedRevision: 1, source: { type: 'STARTER', id: 'best-stories' } }],
    ];
    for (const [method, path, body] of routes) {
      const denied = await call('WRITER', method, `/${mine.id}${path}`, body, randomUUID()).expect(403);
      expect(denied.body.code).toBe('forbidden');
      const hidden = await call('EDITOR', method, `/${theirs.id}${path}`, body, randomUUID()).expect(404);
      expect(hidden.body.code).toBe('automation_not_found');
      await call('EDITOR', method, `/${theirs.id}${path}`, body, randomUUID(), pubB).expect(404);
    }
    await call('WRITER', 'get', '').expect(403);
    await call('WRITER', 'post', '', { name: 'x' }, randomUUID()).expect(403);
    const { body: untouched } = await call('OTHER', 'get', `/${theirs.id}`, undefined, undefined, pubB).expect(200);
    expect(untouched).toEqual(theirs);
    await prisma.automation.update({ where: { id: mine.id }, data: { deletedAt: new Date() } });
    await call('EDITOR', 'get', `/${mine.id}`).expect(404);
  });

  it('refuses stale edits of every kind and keeps the newer content', async () => {
    const a = await create('welcome-new-readers');
    const renamed = await call('EDITOR', 'patch', `/${a.id}`, { expectedRevision: 1, name: 'Renamed' }).expect(200);
    expect(renamed.body).toMatchObject({ name: 'Renamed', revision: 2 });
    const stale: [Method, string, object][] = [
      ['patch', '', { name: 'Old' }],
      ['put', '/draft', { graph: a.graph }],
      ['put', '/emails/email_1', { subject: 'Old' }],
      ['post', '/emails/email_1/copy', { source: { type: 'STARTER', id: 'best-stories' } }],
      ['post', '/copy', {}],
    ];
    for (const [method, path, body] of stale) {
      const res = await call('EDITOR', method, `/${a.id}${path}`, { ...body, expectedRevision: 1 }, randomUUID()).expect(409);
      expect(res.body).toMatchObject({ code: 'version_conflict', details: { currentRevision: 2 } });
    }
    const { body: now } = await call('EDITOR', 'get', `/${a.id}`).expect(200);
    expect(now).toEqual(renamed.body);
  });

  it('saves only one of several edits made at the same time from one revision', async () => {
    const a = await create('welcome-new-readers');
    const results = await Promise.all([
      ...['A', 'B', 'C'].map((subject) => call('EDITOR', 'put', `/${a.id}/emails/email_1`, { expectedRevision: 1, subject })),
      ...['D', 'E'].map((name) => call('OWNER', 'patch', `/${a.id}`, { expectedRevision: 1, name })),
      call('EDITOR', 'put', `/${a.id}/draft`, { expectedRevision: 1, graph: { ...a.graph, reEntry: 'EVERY_TIME' } }),
    ]);
    expect(results.map((r) => r.status).toSorted((x, y) => x - y)).toEqual([200, 409, 409, 409, 409, 409]);
    const { body: now } = await call('EDITOR', 'get', `/${a.id}`).expect(200);
    expect(now.revision).toBe(2);
    const emailWon = results.slice(0, 3).some((r) => r.status === 200);
    expect(await prisma.automationEmailRevision.count({ where: { automationId: a.id } })).toBe(emailWon ? 4 : 3);
  });

  it('saves one email at a time as a new immutable revision with the subject in the document', async () => {
    const a = await create('welcome-new-readers');
    const first = a.graph.steps[0].emailRevisionId as string;
    const original = await prisma.automationEmailRevision.findUniqueOrThrow({ where: { id: first } });

    const patched = await call('EDITOR', 'put', `/${a.id}/emails/email_1`, { expectedRevision: 1, subject: ' New subject ', preheader: '' }).expect(200);
    expect(patched.body).toMatchObject({ revision: 2, emailRevision: 2, subject: 'New subject', preheader: '' });
    expect(patched.body.design.email.root.props).toMatchObject({ subject: 'New subject', preheader: '' });
    expect(patched.body.design.body).toEqual((original.design as unknown as NewsletterDesign).body);
    expect(patched.body.emailRevisionId).not.toBe(first);
    expect(await prisma.automationEmailRevision.findUniqueOrThrow({ where: { id: first } })).toEqual(original);

    const design = starterDesign();
    design.email.root.props.subject = 'From the design';
    const saved = await call('EDITOR', 'put', `/${a.id}/emails/email_1`, { expectedRevision: 2, design }).expect(200);
    expect(saved.body).toMatchObject({ revision: 3, emailRevision: 3, subject: 'From the design', source: patched.body.source });
    const { body: loaded } = await call('EDITOR', 'get', `/${a.id}/emails/email_1`).expect(200);
    expect(loaded).toEqual(saved.body);
    const rendered = render(loaded);
    expect(rendered.subject).toBe('From the design');
    expect(rendered.html).toContain('{{unsubscribe_url}}');

    const { body: now } = await call('EDITOR', 'get', `/${a.id}`).expect(200);
    expect(now.graph.steps[0].emailRevisionId).toBe(loaded.emailRevisionId);
    expect(now.graph.steps.slice(1)).toEqual(a.graph.steps.slice(1));

    await call('EDITOR', 'put', `/${a.id}/emails/wait_1`, { expectedRevision: 3, design }).expect(404);
    await call('EDITOR', 'put', `/${a.id}/emails/email_1`, { expectedRevision: 3 }).expect(400);
    await call('EDITOR', 'put', `/${a.id}/emails/email_1`, { expectedRevision: 3, design, subject: 'x' }).expect(400);
  });

  it('starts a new step without an email and rejects unsafe content without changing the draft', async () => {
    const a = await create();
    const graph: WorkflowGraph = { ...a.graph, first: 'e1', steps: [{ id: 'e1', type: 'EMAIL', emailRevisionId: null, next: null }] };
    const { body: draft } = await call('EDITOR', 'put', `/${a.id}/draft`, { expectedRevision: 1, graph }).expect(200);
    expect(draft.issues).toEqual([expect.objectContaining({ code: 'email_required', stepId: 'e1' })]);
    expect((await call('EDITOR', 'get', `/${a.id}/emails/e1`).expect(200)).body).toMatchObject({ design: null, emailRevisionId: null, revision: 2 });
    expect((await call('EDITOR', 'put', `/${a.id}/emails/e1`, { expectedRevision: 2, subject: 'x' }).expect(422)).body.code).toBe('email_required');

    const unsafe = starterDesign();
    unsafe.body.content.push({ type: 'BodyText', props: { id: 'bad', style: {}, html: '<p><a href="javascript:alert(1)">x</a></p>' } });
    const res = await call('EDITOR', 'put', `/${a.id}/emails/e1`, { expectedRevision: 2, design: unsafe }).expect(400);
    expect(res.body).toMatchObject({ code: 'invalid_email', details: { issues: [{ code: 'unsafe_link', stepId: 'e1' }] } });

    for (const [bad, code] of [
      [{ ...graph, steps: [{ id: 'x', type: 'WEBHOOK', next: null }] }, 'unsupported_step'],
      [{ ...graph, trigger: { type: 'LINK_CLICKED', url: 'javascript:alert(1)' } }, 'invalid_workflow_schema'],
      [null, 'invalid_workflow_schema'],
    ] as const) {
      const refused = await call('EDITOR', 'put', `/${a.id}/draft`, { expectedRevision: 2, graph: bad }).expect(400);
      expect(refused.body).toMatchObject({ code: 'invalid_workflow', details: { issues: [{ code }] } });
    }
    await call('EDITOR', 'patch', `/${a.id}`, { expectedRevision: 2, name: 'a\0b' }).expect(400);
    const nul = starterDesign();
    nul.email.root.props.subject = 'a\0b';
    await call('EDITOR', 'put', `/${a.id}/emails/e1`, { expectedRevision: 2, design: nul }).expect(400);
    expect((await call('EDITOR', 'get', `/${a.id}`).expect(200)).body.revision).toBe(2);
    expect(await prisma.automationEmailRevision.count({ where: { automationId: a.id } })).toBe(0);
  });

  it('keeps both waits when the middle email is removed, and reports checks left behind', async () => {
    const a = await create('welcome-new-readers');
    const steps = (a.graph as WorkflowGraph).steps
      .filter((s) => s.id !== 'email_2')
      .map((s) => (s.id === 'wait_1' ? { ...s, next: 'wait_2' } : s));
    const { body } = await call('EDITOR', 'put', `/${a.id}/draft`, { expectedRevision: 1, graph: { ...a.graph, steps } }).expect(200);
    expect(body.schedule.emails.map((e: { offsetDays: number }) => e.offsetDays)).toEqual([0, 5]);
    expect(body.graph.steps.filter((s: { type: string }) => s.type === 'WAIT')).toHaveLength(2);
    expect(body.issues).toEqual([]);

    const quiet = await create('win-back-quiet-readers');
    const without = {
      ...quiet.graph,
      first: 'wait_1',
      steps: quiet.graph.steps.filter((s: { id: string }) => s.id !== 'email_1'),
    };
    const { body: dangling } = await call('EDITOR', 'put', `/${quiet.id}/draft`, { expectedRevision: 1, graph: without }).expect(200);
    expect(dangling.issues).toEqual([expect.objectContaining({ code: 'invalid_check_email', stepId: 'check_1' })]);
    expect(dangling.graph.steps.find((s: { id: string }) => s.id === 'check_1').rule.emailStepId).toBe('email_1');
  });

  it('refuses email revisions of another step, automation or publication', async () => {
    const a = await create('welcome-new-readers');
    const other = await create('welcome-new-readers');
    const foreign = await create('welcome-new-readers', 'OTHER', pubB);
    const idOf = (x: { graph: WorkflowGraph }, i: number) => (x.graph.steps[i] as { emailRevisionId: string }).emailRevisionId;
    for (const emailRevisionId of [idOf(a, 2), idOf(other, 0), idOf(foreign, 0), NOWHERE]) {
      const steps = a.graph.steps.map((s: { id: string }) => (s.id === 'email_1' ? { ...s, emailRevisionId } : s));
      const res = await call('EDITOR', 'put', `/${a.id}/draft`, { expectedRevision: 1, graph: { ...a.graph, steps } }).expect(422);
      expect(res.body).toMatchObject({
        code: 'invalid_email_revision',
        fieldErrors: [{ path: 'graph.steps.0.emailRevisionId' }],
        details: { issues: [{ stepId: 'email_1' }] },
      });
    }
    expect((await call('EDITOR', 'get', `/${a.id}`).expect(200)).body).toEqual(a);
    // The database refuses it as well.
    await expect(
      prisma.automationEmailRevision.create({
        data: { publicationId: pubB, automationId: a.id, stepId: 'x', revision: 1, design: {}, subject: '', preheader: '' },
      }),
    ).rejects.toThrow();
  });

  it('copies a starter, a saved template and another automation email as detached content', async () => {
    const a = await create('welcome-new-readers');
    const design = { ...starterDesign(), name: 'My template' };
    const seedTemplate = (publicationId: string) =>
      prisma.template.create({
        data: { publicationId, kind: 'EMAIL', name: design.name, schemaVersion: 1, content: { body: design.body, email: design.email } as unknown as Prisma.InputJsonValue },
      });
    const template = await seedTemplate(pubA);
    const copy = (revision: number, source: object) =>
      call('EDITOR', 'post', `/${a.id}/emails/email_1/copy`, { expectedRevision: revision, source }, randomUUID());

    const fromTemplate = (await copy(1, { type: 'TEMPLATE', id: template.id }).expect(201)).body;
    expect(fromTemplate).toMatchObject({ revision: 2, design, source: { type: 'TEMPLATE', id: template.id } });
    expect(render(fromTemplate).html).toContain('Welcome to Alpha');
    await prisma.template.update({ where: { id: template.id }, data: { content: {}, isArchived: true } });
    const { notices, ...savedEmail } = fromTemplate;
    expect(notices).toEqual([]);
    expect((await call('EDITOR', 'get', `/${a.id}/emails/email_1`).expect(200)).body).toEqual(savedEmail);

    const fromStarter = (await copy(2, { type: 'STARTER', id: 'one-easy-question' }).expect(201)).body;
    expect(render(fromStarter).subject).toBe('One quick question for you, {{first_name}}');

    const other = await create('welcome-new-readers');
    const source = other.graph.steps[2].emailRevisionId;
    const fromEmail = (await copy(3, { type: 'AUTOMATION_EMAIL', id: source }).expect(201)).body;
    expect(fromEmail.emailRevisionId).not.toBe(source);
    await call('EDITOR', 'put', `/${a.id}/emails/email_1`, { expectedRevision: 4, subject: 'Only here' }).expect(200);
    const { body: untouched } = await call('EDITOR', 'get', `/${other.id}/emails/email_2`).expect(200);
    expect(untouched).toMatchObject({ emailRevisionId: source, design: fromEmail.design, revision: 1 });

    const foreign = await create('welcome-new-readers', 'OTHER', pubB);
    for (const refused of [
      { type: 'TEMPLATE', id: (await seedTemplate(pubB)).id },
      { type: 'TEMPLATE', id: template.id }, // archived
      { type: 'AUTOMATION_EMAIL', id: foreign.graph.steps[0].emailRevisionId },
      { type: 'SENT_EMAIL', id: NOWHERE },
    ])
      expect((await copy(5, refused).expect(404)).body.code).toBe('source_not_found');
  });

  it('copies a sent email from its snapshot, or says that it can’t', async () => {
    const a = await create('welcome-new-readers');
    const template = await prisma.template.create({
      data: { publicationId: pubA, kind: 'EMAIL', name: 'T', schemaVersion: 1, content: { body: doc(''), email: layout('Now') } },
    });
    const templateVersion = await prisma.templateVersion.create({
      data: { templateId: template.id, version: 1, name: 'T', schemaVersion: 1, content: { body: doc(''), email: layout('Kept template') } },
    });
    await prisma.emailSettings.update({ where: { publicationId: pubA }, data: { defaultTemplateId: template.id } });
    let revision = 1;
    const copy = (id: string) =>
      call('EDITOR', 'post', `/${a.id}/emails/email_1/copy`, { expectedRevision: revision, source: { type: 'SENT_EMAIL', id } }, randomUUID());

    for (const [id, text] of [
      [await seed(layout('Own layout'), templateVersion.id), 'Own layout'],
      [await seed(null, templateVersion.id), 'Kept template'],
    ]) {
      const { body } = await copy(id).expect(201);
      revision = body.revision;
      expect(body).toMatchObject({ subject: 'Sent subject', preheader: 'Sent preview', source: { type: 'SENT_EMAIL', id, variant: 'FULL', paidPost: false } });
      expect(JSON.stringify(body)).not.toMatch(/RAW SES HTML|Newer/);
      const { html } = render(body);
      for (const part of [text, 'Sent title', 'Sent words', '{{unsubscribe_url}}']) expect(html).toContain(part);
    }

    for (const id of [
      await seed(null, null), // used the default template of that day
      await seed(layout('x'), null, { postVersionId: null }),
      await seed(layout('x'), null, { postVersionId: NOWHERE }),
      await seed({ root: {}, content: 'broken' }, null),
    ]) {
      const { body } = await copy(id).expect(422);
      expect(body.code).toBe('source_unavailable');
      expect(JSON.stringify(body)).not.toContain('RAW SES HTML');
    }
    await copy(await seed(layout('x'), null, { status: 'QUEUED', sentCount: 0 })).expect(404);
    await copy(await seed(layout('x'), null, { sentCount: 0 })).expect(404); // reached nobody
    await copy(await seed(layout('x'), null, {}, pubB)).expect(404);
    expect((await call('EDITOR', 'get', `/${a.id}`).expect(200)).body.revision).toBe(revision);
  });

  it('asks which version of a paid post to copy when it was sent in two', async () => {
    const a = await create('welcome-new-readers');
    const paragraph = (id: string, text: string) => ({ type: 'BodyText', props: { id, style: {}, html: `<p>${text}</p>` } });
    const body = { root: { props: {} }, content: [paragraph('p1', 'Free start.'), paragraph('p2', 'Paid words. '.repeat(20)), paragraph('p3', 'Paid ending.')] };
    const paid = (data: Partial<Prisma.EmailSendUncheckedCreateInput>) =>
      seed(layout('Top'), null, { lockedHtml: '<p>LOCKED</p>', ...data }, pubA, { body, audience: 'PAID' });
    let revision = 1;
    const copy = async (id: string, variant?: string) => {
      const res = await call('EDITOR', 'post', `/${a.id}/emails/email_1/copy`, { expectedRevision: revision, source: { type: 'SENT_EMAIL', id, variant } }, randomUUID());
      if (res.status === 201) revision = res.body.revision;
      return res;
    };
    // The audience doesn't say who got which: a reader's plan is read when the email leaves.
    const [mixed, toFree, toPaid] = [await paid({ audience: 'EVERYONE' }), await paid({ audience: 'FREE' }), await paid({ audience: 'PAID' })];
    // Sent before free readers got only the opening.
    const older = await paid({ audience: 'EVERYONE', lockedHtml: null });

    for (const id of [mixed, toFree, toPaid]) {
      const asked = await copy(id);
      expect(asked.status).toBe(422);
      expect(asked.body).toMatchObject({ code: 'variant_required', fieldErrors: [{ path: 'source.variant' }], details: { variants: ['FULL', 'OPENING'] } });
    }
    for (const [id, variant, sent] of [
      [mixed, 'FULL', 'FULL'],
      [mixed, 'OPENING', 'OPENING'],
      [toFree, 'FULL', 'FULL'],
      [toPaid, 'OPENING', 'OPENING'],
      [older, undefined, 'FULL'],
      [older, 'FULL', 'FULL'],
    ] as const) {
      const res = await copy(id, variant);
      expect(res.status).toBe(201);
      expect(res.body.source).toEqual({ type: 'SENT_EMAIL', id, variant: sent, paidPost: true });
      const { html } = render(res.body);
      expect(html).toContain('Free start.');
      expect(html.includes('Paid ending.')).toBe(sent === 'FULL');
      expect(html.includes('The rest of this story is for paid subscribers.')).toBe(sent === 'OPENING');
      if (sent === 'OPENING') expect(JSON.stringify(res.body)).not.toContain('Paid ending.');
    }
    const refused = await copy(older, 'OPENING');
    expect(refused.status).toBe(422);
    expect(refused.body).toMatchObject({ code: 'variant_unavailable', details: { variants: ['FULL'] } });
    const unknown = await copy(mixed, 'HALF');
    expect(unknown.status).toBe(400);
    expect(unknown.body.code).toBe('validation_failed');

    // Edits and copies of the paid content stay marked.
    const mark = { variant: 'FULL', paidPost: true };
    const { body: current } = await call('EDITOR', 'get', `/${a.id}/emails/email_1`).expect(200);
    const { body: edited } = await call('EDITOR', 'put', `/${a.id}/emails/email_1`, { expectedRevision: revision, design: current.design }).expect(200);
    expect(edited.source).toMatchObject(mark);
    const { body: whole } = await call('EDITOR', 'post', `/${a.id}/copy`, { expectedRevision: edited.revision }, randomUUID()).expect(201);
    expect(whole.emails.find((e: { stepId: string }) => e.stepId === 'email_1').source).toEqual({ type: 'AUTOMATION_EMAIL', id: edited.emailRevisionId, ...mark });
    const { body: again } = await call(
      'EDITOR', 'post', `/${a.id}/emails/email_2/copy`,
      { expectedRevision: edited.revision, source: { type: 'AUTOMATION_EMAIL', id: edited.emailRevisionId } }, randomUUID(),
    ).expect(201);
    expect(again.source).toEqual({ type: 'AUTOMATION_EMAIL', id: edited.emailRevisionId, ...mark });
  });

  it('says so when long preview text was cut', async () => {
    const a = await create('welcome-new-readers');
    const copy = async (revision: number, previewText: string) =>
      (await call(
        'EDITOR', 'post', `/${a.id}/emails/email_1/copy`,
        { expectedRevision: revision, source: { type: 'SENT_EMAIL', id: await seed(layout('x'), null, { previewText }) } }, randomUUID(),
      ).expect(201)).body;
    expect((await copy(1, 'a'.repeat(300))).notices).toEqual([]);
    const cut = await copy(2, 'a'.repeat(301));
    expect(cut.preheader).toBe('a'.repeat(300));
    expect(cut.notices).toEqual([{ code: 'preview_text_shortened', message: expect.stringContaining('300 characters') }]);
  });

  it('copies an email once per key, even after its source was archived', async () => {
    const a = await create('welcome-new-readers');
    const { body, email, name } = starterDesign();
    const template = await prisma.template.create({
      data: { publicationId: pubA, kind: 'EMAIL', name, schemaVersion: 1, content: { body, email } as unknown as Prisma.InputJsonValue },
    });
    const key = randomUUID();
    const input = { expectedRevision: 1, source: { type: 'TEMPLATE', id: template.id } };
    const copy = (path: string, data: object, k?: string) => call('EDITOR', 'post', `/${path}/copy`, data, k);
    expect((await copy(`${a.id}/emails/email_1`, input).expect(400)).body.code).toBe('idempotency_key_required');

    const together = await Promise.all(Array.from({ length: 8 }, () => copy(`${a.id}/emails/email_1`, input, key)));
    for (const res of together) {
      expect(res.status).toBe(201);
      expect(res.body).toEqual(together[0].body);
    }
    expect(await prisma.automationEmailRevision.count({ where: { automationId: a.id } })).toBe(4);

    await prisma.template.update({ where: { id: template.id }, data: { isArchived: true } });
    expect((await copy(`${a.id.toUpperCase()}/emails/email_1`, input, key).expect(201)).body).toEqual(together[0].body);
    await copy(`${a.id}/emails/email_1`, { ...input, expectedRevision: 2 }, randomUUID()).expect(404);

    const other = await create('welcome-new-readers');
    for (const [path, data] of [
      [`${a.id}/emails/email_2`, input],
      [`${other.id}/emails/email_1`, input],
      [`${a.id}/emails/email_1`, { ...input, expectedRevision: 2 }],
      [`${a.id}/emails/email_1`, { ...input, source: { type: 'TEMPLATE', id: NOWHERE } }],
    ] as const)
      expect((await copy(path, data, key).expect(409)).body.code).toBe('idempotency_mismatch');

    const sent = { ...input, expectedRevision: 2, source: { type: 'SENT_EMAIL', id: await seed(layout('x'), null, { lockedHtml: 'x' }, pubA, { audience: 'PAID' }), variant: 'FULL' } };
    const sentKey = randomUUID();
    await copy(`${a.id}/emails/email_1`, sent, sentKey).expect(201);
    expect((await copy(`${a.id}/emails/email_1`, { ...sent, source: { ...sent.source, variant: 'OPENING' } }, sentKey).expect(409)).body.code).toBe('idempotency_mismatch');
  });

  it('refuses very deep content with 400', async () => {
    const a = await create('welcome-new-readers');
    const deep = '['.repeat(3000) + ']'.repeat(3000);
    for (const [path, json] of [
      ['draft', `{"expectedRevision":1,"graph":${deep}}`],
      ['emails/email_1', `{"expectedRevision":1,"design":${deep}}`],
    ])
      await request(app.getHttpServer())
        .put(`/v1/publications/${pubA}/automations/${a.id}/${path}`)
        .set('Cookie', cookies.EDITOR)
        .set('Origin', process.env.WEB_ORIGIN ?? 'http://localhost:3000')
        .type('json')
        .send(json)
        .expect(400);
  });

  it('copies 100 emails with a fixed number of queries', async () => {
    const a = await create();
    const design = starterDesign() as unknown as Prisma.InputJsonValue;
    const steps = Array.from({ length: 100 }, (_, i) => ({
      id: `e${i}`, type: 'EMAIL', emailRevisionId: randomUUID(), next: i < 99 ? `e${i + 1}` : null,
    }));
    await prisma.automationEmailRevision.createMany({
      data: steps.map((s) => ({ id: s.emailRevisionId, publicationId: pubA, automationId: a.id, stepId: s.id, revision: 1, design, subject: s.id, preheader: '' })),
    });
    await prisma.automation.update({ where: { id: a.id }, data: { draftGraph: { ...a.graph, first: 'e0', steps } } });

    // The driver that Prisma uses, to count what reaches the database.
    const { Client } = createRequire(createRequire(import.meta.url).resolve('@prisma/adapter-pg'))('pg') as { Client: { prototype: { query: () => unknown } } };
    const query = vi.spyOn(Client.prototype, 'query');
    const res = await call('EDITOR', 'post', `/${a.id}/copy`, { expectedRevision: 1 }, randomUUID());
    const queries = query.mock.calls.length;
    query.mockRestore();
    expect(res.status).toBe(201);
    expect(queries).toBeGreaterThan(5); // the spy sees them
    expect(queries).toBeLessThan(60);
    const copied = await prisma.automationEmailRevision.findMany({ where: { automationId: res.body.id } });
    expect(copied).toHaveLength(100);
    for (const step of res.body.graph.steps) {
      const row = copied.find((c) => c.id === step.emailRevisionId);
      expect(row).toMatchObject({ stepId: step.id, revision: 1, source: { type: 'AUTOMATION_EMAIL' } });
    }
  });

  it('has a database that refuses to change a saved email', async () => {
    const a = await create('welcome-new-readers');
    const other = await create();
    const where = { id: a.graph.steps[0].emailRevisionId as string };
    const before = await prisma.automationEmailRevision.findUniqueOrThrow({ where });
    for (const data of [
      { design: {} }, { subject: 'x' }, { preheader: 'x' }, { source: {} }, { stepId: 'x' }, { revision: 9 },
      { automationId: other.id }, { id: randomUUID() }, { createdAt: new Date(0) }, { createdById: userIds.OWNER },
    ] satisfies Prisma.AutomationEmailRevisionUncheckedUpdateInput[])
      await expect(prisma.automationEmailRevision.update({ where, data }), JSON.stringify(data)).rejects.toThrow(/can.t be changed/);
    expect(await prisma.automationEmailRevision.findUniqueOrThrow({ where })).toEqual(before);

    await prisma.automationEmailRevision.update({ where, data: { createdById: null } });
    await prisma.automation.delete({ where: { id: a.id } });
    expect(await prisma.automationEmailRevision.count({ where: { automationId: a.id } })).toBe(0);
  });

  it('copies an automation with its own emails and no history', async () => {
    const a = await create('win-back-quiet-readers');
    await call('EDITOR', 'put', `/${a.id}/emails/email_1`, { expectedRevision: 1, subject: 'Edited' }).expect(200);
    const { body: draftCopy } = await call('EDITOR', 'post', `/${a.id}/copy`, { expectedRevision: 2 }, randomUUID()).expect(201);
    expect(draftCopy).toMatchObject({ state: 'DRAFT', revision: 1, firstActivatedAt: null, schedule: { emailCount: 2 } });
    expect(draftCopy.name).toMatch(/^Copy of Flow/);

    const activated = new Date('2026-01-01T00:00:00Z');
    await prisma.automation.update({ where: { id: a.id }, data: { state: 'ON', firstActivatedAt: activated } });
    const { body: offCopy } = await call('EDITOR', 'post', `/${a.id}/copy`, { expectedRevision: 2 }, randomUUID()).expect(201);
    expect(offCopy).toMatchObject({ state: 'OFF', revision: 1, firstActivatedAt: null });

    const revisions = await prisma.automationEmailRevision.findMany({ where: { automationId: offCopy.id } });
    expect(revisions.map((r) => [r.stepId, r.revision]).toSorted((x, y) => String(x[0]).localeCompare(String(y[0])))).toEqual([['email_1', 1], ['email_2', 1]]);
    const { body: source } = await call('EDITOR', 'get', `/${a.id}`).expect(200);
    const sourceIds = source.emails.map((e: { emailRevisionId: string }) => e.emailRevisionId);
    for (const r of revisions) expect(sourceIds).not.toContain(r.id);

    await call('EDITOR', 'put', `/${offCopy.id}/emails/email_1`, { expectedRevision: 1, subject: 'Copy only' }).expect(200);
    expect((await call('EDITOR', 'get', `/${a.id}/emails/email_1`).expect(200)).body.subject).toBe('Edited');
    expect(source).toMatchObject({ state: 'ON', revision: 2, firstActivatedAt: activated.toISOString() });
    expect(render((await call('EDITOR', 'get', `/${offCopy.id}/emails/email_2`).expect(200)).body).html).toContain('{{unsubscribe_url}}');
  });

  it('replays a command, refuses its key for another request, and forgets a failed one', async () => {
    const key = randomUUID();
    const a = (await call('EDITOR', 'post', '', { name: 'Once' }, key).expect(201)).body;
    await call('EDITOR', 'patch', `/${a.id}`, { expectedRevision: 1, name: 'Changed since' }).expect(200);
    expect((await call('EDITOR', 'post', '', { name: 'Once' }, key).expect(201)).body).toEqual(a);
    expect((await call('EDITOR', 'post', '', { name: 'Other' }, key).expect(409)).body.code).toBe('idempotency_mismatch');
    // Keys belong to one person and one operation.
    expect((await call('OWNER', 'post', '', { name: 'Once' }, key).expect(201)).body.id).not.toBe(a.id);

    const copy = (await call('EDITOR', 'post', `/${a.id}/copy`, { expectedRevision: 2 }, key).expect(201)).body;
    expect(copy.id).not.toBe(a.id);
    await call('EDITOR', 'patch', `/${a.id}`, { expectedRevision: 2, name: 'Again' }).expect(200);
    // The saved result comes before the revision check.
    expect((await call('EDITOR', 'post', `/${a.id.toUpperCase()}/copy`, { expectedRevision: 2 }, key).expect(201)).body).toEqual(copy);
    await call('EDITOR', 'post', `/${copy.id}/copy`, { expectedRevision: 2 }, key).expect(409);
    // Permission is checked before the saved result.
    await call('WRITER', 'post', `/${a.id}/copy`, { expectedRevision: 2 }, key).expect(403);
    await prisma.publicationMember.updateMany({ where: { publicationId: pubA, userId: userIds.EDITOR }, data: { role: 'WRITER' } });
    await call('EDITOR', 'post', `/${a.id}/copy`, { expectedRevision: 2 }, key).expect(403);
    await prisma.publicationMember.updateMany({ where: { publicationId: pubA, userId: userIds.EDITOR }, data: { role: 'EDITOR' } });

    const retry = randomUUID();
    await call('EDITOR', 'post', `/${a.id}/copy`, { expectedRevision: 1 }, retry).expect(409);
    await call('EDITOR', 'post', `/${a.id}/copy`, { expectedRevision: 3 }, retry).expect(201);

    for (const bad of [undefined, 'has space', 'x'.repeat(201)])
      expect((await call('EDITOR', 'post', '', { name: 'No key' }, bad).expect(400)).body.code).toBe('idempotency_key_required');
  });

  it('creates one automation for duplicate requests that arrive together', async () => {
    const [createKey, copyKey] = [randomUUID(), randomUUID()];
    const before = await prisma.automation.count({ where: { publicationId: pubA } });
    const created = await Promise.all(
      Array.from({ length: 8 }, () => call('EDITOR', 'post', '', { name: 'Together', starterKey: 'welcome-new-readers' }, createKey)),
    );
    for (const res of created) {
      expect(res.status).toBe(201);
      expect(res.body).toEqual(created[0].body);
    }
    const { id } = created[0].body;
    const copied = await Promise.all(Array.from({ length: 8 }, () => call('EDITOR', 'post', `/${id}/copy`, { expectedRevision: 1 }, copyKey)));
    expect(new Set(copied.map((r) => r.body.id)).size).toBe(1);
    expect(await prisma.automation.count({ where: { publicationId: pubA } })).toBe(before + 2);
    expect(await prisma.automationEmailRevision.count({ where: { automationId: { in: [id, copied[0].body.id] } } })).toBe(6);

    // The same key for different requests at once: one wins, the others are refused.
    const mixedKey = randomUUID();
    const mixed = await Promise.all(['A', 'B', 'C', 'D'].map((name) => call('EDITOR', 'post', '', { name }, mixedKey)));
    expect(mixed.map((r) => r.status).toSorted((x, y) => x - y)).toEqual([201, 409, 409, 409]);
  });

  it('pages through automations with equal times once each, without inventing numbers', async () => {
    await prisma.automation.deleteMany({ where: { publicationId: pubA } });
    const rows = [];
    for (let i = 0; i < 5; i += 1) rows.push((await create('win-back-quiet-readers')).id);
    await prisma.$executeRaw`UPDATE automations SET updated_at = '2026-05-01T00:00:00.123Z' WHERE publication_id = ${pubA}::uuid`;
    await prisma.automation.update({ where: { id: rows[0] }, data: { state: 'OFF', updatedAt: new Date('2026-06-01T00:00:00Z') } });
    await create('win-back-quiet-readers', 'OTHER', pubB);

    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const query: string = cursor ? `&cursor=${encodeURIComponent(cursor)}` : '';
      const { body } = await call('EDITOR', 'get', `?limit=2${query}`).expect(200);
      seen.push(...body.items.map((i: { id: string }) => i.id));
      for (const item of body.items)
        expect(item).toMatchObject({
          emailCount: 2,
          trigger: { type: 'QUIET', days: 30 },
          metrics:
            item.state === 'DRAFT'
              ? { inside: null, completed: null, openRate: null, unavailableReason: 'draft' }
              : { inside: 0, completed: 0, openRate: null, unavailableReason: 'no_deliveries' },
        });
      // Created while paging: it belongs on the first page and shifts nothing.
      if (!cursor) {
        expect(body.summary).toMatchObject({
          draft: 4,
          on: 0,
          off: 1,
          metrics: { sent: 0, opened: null, openedUnavailableReason: 'no_deliveries', insideNow: 0 },
        });
        await create('win-back-quiet-readers');
      }
      cursor = body.nextCursor;
    } while (cursor);
    expect(seen[0]).toBe(rows[0]);
    expect(seen).toHaveLength(5);
    expect(new Set(seen)).toEqual(new Set(rows));

    await call('EDITOR', 'get', '?limit=0').expect(400);
    await call('EDITOR', 'get', '?other=1').expect(400);
    expect((await call('EDITOR', 'get', '?cursor=nope').expect(400)).body.code).toBe('invalid_cursor');
  });
});
