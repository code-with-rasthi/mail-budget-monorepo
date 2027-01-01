import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { WorkflowReferencesService } from '../src/automations/workflow-references.service.js';
import { validateDraftWorkflow } from '../src/automations/workflow-validation.js';
import type { WorkflowGraph } from '../src/automations/workflow.schemas.js';
import type { MemberRole } from '../src/generated/prisma/client.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';

const runId = `auto1${Date.now().toString(36)}`;
const origin = process.env.WEB_ORIGIN ?? 'http://localhost:3000';
const REV_1 = '01900000-0000-7000-8000-000000000001';

describe('Automations milestone 1: catalog, options & tenant references (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let refs: WorkflowReferencesService;
  const users = {} as Record<MemberRole | 'OTHER', { id: string; cookie: string }>;
  let pubA = '';
  let pubB = '';
  let formA = '';
  let formB = '';
  let offlineFormA = '';
  let onboardingFormA = '';
  let segmentA = '';
  let segmentB = '';
  let tagA = '';
  let tagB = '';
  let planA = '';
  let planB = '';
  let sendA = '';
  let oldSendA = '';
  let recentCompletedSendA = '';
  let sendB = '';
  let postA = '';
  let postA2 = '';
  let postB = '';
  const longUrl = `https://alpha.mailbudget.app/long/${'x'.repeat(650)}`;
  const helpUnsubUrl = 'HTTPS://alpha.mailbudget.app/help/unsubscribe-options';
  const dotdotGuideUrl = 'https://alpha.mailbudget.app/unsubscribe/../guide';
  const recentScheduledUrl = 'https://alpha.mailbudget.app/scheduled-recent';
  const chineseSegName = '测'.repeat(120);

  const get = (role: keyof typeof users, path: string, pubId = pubA) =>
    request(app.getHttpServer())
      .get(`/v1/publications/${pubId}/automations${path}`)
      .set('Cookie', users[role].cookie)
      .set('Origin', origin);

  async function signup(key: keyof typeof users) {
    const res = await request(app.getHttpServer())
      .post('/v1/auth/signup')
      .send({
        email: `${key.toLowerCase()}@${runId}.test`,
        password: 'a-long-enough-password',
        name: key.toLowerCase(),
      })
      .expect(201);
    const cookies = res.headers['set-cookie'] as unknown as string[];
    users[key] = {
      id: res.body.id,
      cookie: cookies.find((c) => c.startsWith('mb_access='))!.split(';')[0],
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
    refs = app.get(WorkflowReferencesService);

    for (const key of ['OWNER', 'ADMIN', 'EDITOR', 'WRITER', 'OTHER'] as const) {
      await signup(key);
    }

    const createPub = async (role: 'OWNER' | 'OTHER', slug: string) => {
      const res = await request(app.getHttpServer())
        .post('/v1/publications')
        .set('Cookie', users[role].cookie)
        .send({ name: `${runId} ${slug}`, slug: `${runId}-${slug}` })
        .expect(201);
      return res.body.id as string;
    };

    pubA = await createPub('OWNER', 'alpha');
    pubB = await createPub('OTHER', 'beta');

    await prisma.publicationMember.createMany({
      data: (['ADMIN', 'EDITOR', 'WRITER'] as const).map((role) => ({
        publicationId: pubA,
        userId: users[role].id,
        role,
      })),
    });

    const seedForm = async (
      publicationId: string,
      blockId: string,
      name: string,
      opts: { isLive?: boolean; onboarding?: boolean } = {},
    ) => {
      const website = await prisma.website.upsert({
        where: { publicationId },
        create: { publicationId },
        update: {},
      });
      const page = await prisma.websitePage.create({
        data: {
          websiteId: website.id,
          type: 'PAGE',
          path: `/${blockId}`,
          title: name,
          draft: {},
          schemaVersion: 1,
          position: 1,
        },
        select: { id: true },
      });
      const form = await prisma.form.create({
        data: {
          publicationId,
          websiteId: website.id,
          pageId: page.id,
          blockId,
          name,
          isLive: opts.isLive ?? true,
        },
      });
      const version = await prisma.formVersion.create({
        data: {
          formId: form.id,
          version: 1,
          definition: {
            fields: [
              { id: 'f_email', type: 'email', label: 'Email address', placeholder: '', required: true, width: 'full', options: [] },
              { id: 'f_consent', type: 'checkbox', label: 'Send me the guide', placeholder: '', required: true, width: 'full', options: [] },
              { id: 'f_note', type: 'text', label: 'Note', placeholder: '', required: false, width: 'full', options: [] },
            ],
            submitLabel: 'Submit',
            layout: 'stacked',
            theme: {},
            ...(opts.onboarding ? { subscriberOnboarding: { fields: {} } } : {}),
          },
        },
      });
      await prisma.form.update({
        where: { id: form.id },
        data: { currentVersionId: version.id },
      });
      return { formId: form.id, versionId: version.id };
    };

    const liveFormA = await seedForm(pubA, 'blk-gift', 'Free Guide Form');
    formA = liveFormA.formId;
    offlineFormA = (await seedForm(pubA, 'blk-old', 'Archived Form', { isLive: false })).formId;
    onboardingFormA = (await seedForm(pubA, 'blk-onb', 'Onboarding Form', { onboarding: true })).formId;
    formB = (await seedForm(pubB, 'blk-b', 'Beta Secret Form')).formId;

    await prisma.formSubmission.createMany({
      data: [
        { publicationId: pubA, formId: formA, formVersionId: liveFormA.versionId, data: { f_email: 'secret@reader.test' }, createdAt: new Date() },
        { publicationId: pubA, formId: formA, formVersionId: liveFormA.versionId, data: { f_email: 'old@reader.test' }, createdAt: new Date(Date.now() - 70 * 86_400_000) },
      ],
    });

    segmentA = (await prisma.segment.create({ data: { publicationId: pubA, name: 'VIP Readers', type: 'MANUAL' } })).id;
    await prisma.segment.create({ data: { publicationId: pubA, name: chineseSegName, type: 'MANUAL' } });
    segmentB = (await prisma.segment.create({ data: { publicationId: pubB, name: 'Beta Segment', type: 'MANUAL' } })).id;

    const subA = await prisma.subscriber.create({
      data: { publicationId: pubA, email: `reader@${runId}.test` },
    });
    await prisma.segmentMember.create({
      data: { publicationId: pubA, segmentId: segmentA, subscriberId: subA.id },
    });

    tagA = (await prisma.tag.create({ data: { publicationId: pubA, name: 'gift-sent' } })).id;
    tagB = (await prisma.tag.create({ data: { publicationId: pubB, name: 'beta-tag' } })).id;

    planA = (
      await prisma.paidPlan.create({
        data: { publicationId: pubA, name: 'Supporter', monthlyCents: 900, currency: 'USD', benefits: ['All issues'], status: 'LIVE' },
      })
    ).id;
    planB = (
      await prisma.paidPlan.create({
        data: { publicationId: pubB, name: 'Beta Plan', monthlyCents: 1500, currency: 'USD', benefits: ['All issues'], status: 'LIVE' },
      })
    ).id;

    postA = (
      await prisma.post.create({
        data: { publicationId: pubA, title: 'Issue 1', slug: 'issue-1', body: { root: { props: {} }, content: [] } },
      })
    ).id;
    postA2 = (
      await prisma.post.create({
        data: { publicationId: pubA, title: 'Issue 2', slug: 'issue-2', body: { root: { props: {} }, content: [] } },
      })
    ).id;
    postB = (
      await prisma.post.create({
        data: { publicationId: pubB, title: 'Beta Issue', slug: 'beta-issue', body: { root: { props: {} }, content: [] } },
      })
    ).id;

    sendA = (
      await prisma.emailSend.create({
        data: { publicationId: pubA, postId: postA, subject: 'Welcome edition', audience: 'EVERYONE', status: 'SENT', sentCount: 12, completedAt: new Date() },
      })
    ).id;
    oldSendA = (
      await prisma.emailSend.create({
        data: {
          publicationId: pubA,
          postId: postA2,
          subject: 'Archive edition',
          audience: 'EVERYONE',
          status: 'SENT',
          sentCount: 8,
          createdAt: new Date(Date.now() - 120 * 86_400_000),
          completedAt: new Date(Date.now() - 120 * 86_400_000),
        },
      })
    ).id;
    // Finished without reaching anyone: "My emails" must not offer it.
    await prisma.emailSend.create({
      data: { publicationId: pubA, postId: null, subject: 'Reached nobody', audience: 'EVERYONE', status: 'SENT', sentCount: 0, completedAt: new Date() },
    });
    // Created >90d ago, but actually sent 5d ago: effective send time is inside the 90-day window.
    recentCompletedSendA = (
      await prisma.emailSend.create({
        data: {
          publicationId: pubA,
          postId: null,
          subject: 'Scheduled edition',
          audience: 'EVERYONE',
          status: 'SENT',
          sentCount: 4,
          createdAt: new Date(Date.now() - 120 * 86_400_000),
          completedAt: new Date(Date.now() - 5 * 86_400_000),
        },
      })
    ).id;
    sendB = (
      await prisma.emailSend.create({
        data: { publicationId: pubB, postId: postB, subject: 'Beta edition', audience: 'EVERYONE', status: 'SENT', sentCount: 5, completedAt: new Date() },
      })
    ).id;

    await prisma.emailEvent.createMany({
      data: [
        { sendId: sendA, subscriberId: subA.id, type: 'CLICKED', url: 'https://alpha.mailbudget.app/guide' },
        { sendId: sendA, subscriberId: subA.id, type: 'CLICKED', url: helpUnsubUrl },
        { sendId: sendA, subscriberId: subA.id, type: 'CLICKED', url: longUrl },
        { sendId: sendA, subscriberId: subA.id, type: 'CLICKED', url: dotdotGuideUrl },
        { sendId: sendA, subscriberId: subA.id, type: 'CLICKED', url: 'https://alpha.mailbudget.app/x/../unsubscribe' },
        { sendId: sendA, subscriberId: subA.id, type: 'CLICKED', url: 'https://alpha.mailbudget.app/has space' },
        { sendId: sendA, subscriberId: subA.id, type: 'CLICKED', url: 'https://alpha.mailbudget.app/unsubscribe?token=123' },
        { sendId: sendA, subscriberId: subA.id, type: 'CLICKED', url: 'https://alpha.mailbudget.app/v1/public/unsubscribe/one-click' },
        { sendId: recentCompletedSendA, subscriberId: subA.id, type: 'CLICKED', url: recentScheduledUrl },
        { sendId: oldSendA, subscriberId: subA.id, type: 'CLICKED', url: 'https://alpha.mailbudget.app/old-article' },
      ],
    });
  });

  afterAll(async () => {
    if (!app) return;
    await prisma.publication.deleteMany({ where: { slug: { startsWith: runId } } });
    await prisma.user.deleteMany({ where: { email: { endsWith: `@${runId}.test` } } });
    await app.close();
  });

  it('serves GET /catalog with honest capabilities and respects role permissions', async () => {
    await get('WRITER', '/catalog').expect(403);

    const member = await get('EDITOR', '/catalog').expect(200);
    expect(member.body.goals).toHaveLength(6);
    expect(member.body.triggers).toHaveLength(10);
    expect(member.body.emailStarters).toHaveLength(3);
    expect(member.body.stepTypes).toEqual(['EMAIL', 'WAIT', 'CHECK', 'ADD_TAG', 'END']);
    expect(member.body.capabilities).toEqual({
      admissionEnabled: false,
      dispatchEnabled: false,
      formConfirmationEnabled: false,
      readerTimezone: false,
      websiteClicks: false,
      externalLinkVerification: false,
      paymentsAvailable: null,
    });
    expect(
      member.body.triggers.find((t: { type: string }) => t.type === 'FORM_SUBMITTED'),
    ).toMatchObject({ available: false, unavailableReason: 'form_identity_unavailable' });
    expect(
      member.body.triggers.filter((t: { available: boolean }) => t.available).map((t: { type: string }) => t.type),
    ).toEqual([
      'SIGNUP', 'SEGMENT_JOINED', 'LINK_CLICKED', 'QUIET', 'SPECIAL_DATE',
      'STARTS_PAYING', 'STOPS_PAYING', 'PAYMENT_PROBLEM', 'FREE_OPEN_THRESHOLD',
    ]);

    const admin = await get('ADMIN', '/catalog').expect(200);
    expect(typeof admin.body.capabilities.paymentsAvailable).toBe('boolean');
  });

  it('enforces permissions, strict query params, tenant scoping, 90-day window and bounded cursors on GET /options', async () => {
    await get('WRITER', '/options?kind=tags').expect(403);
    await get('EDITOR', '/options?kind=plans').expect(403);
    // Strict query schema rejects unknown parameters.
    await get('EDITOR', '/options?kind=tags&unknownParam=1').expect(400);

    const plans = await get('ADMIN', '/options?kind=plans').expect(200);
    expect(plans.body.items).toEqual([{ id: planA, name: 'Supporter', status: 'LIVE' }]);
    expect(plans.body.items[0]).not.toHaveProperty('monthlyCents');
    expect(plans.body.items[0]).not.toHaveProperty('currency');

    const forms = await get('EDITOR', '/options?kind=forms&search=Free').expect(200);
    expect(forms.body.items).toEqual([
      {
        id: formA,
        name: 'Free Guide Form',
        isLive: true,
        acceptingSubmissions: true,
        version: 1,
        subscriberOnboarding: false,
        monthSubmissions: 1,
        emailFields: [{ id: 'f_email', label: 'Email address' }],
        checkboxFields: [{ id: 'f_consent', label: 'Send me the guide' }],
      },
    ]);
    expect(JSON.stringify(forms.body)).not.toContain('secret@reader.test');

    const segments = await get('EDITOR', '/options?kind=segments&search=VIP').expect(200);
    expect(segments.body.items).toEqual([
      { id: segmentA, name: 'VIP Readers', type: 'MANUAL', memberCount: 1 },
    ]);

    // 120-char Chinese segment name generates a >500-char cursor that optionsQuerySchema must accept.
    const segPage1 = await get('EDITOR', '/options?kind=segments&limit=1').expect(200);
    expect(segPage1.body.items).toHaveLength(1);
    expect(segPage1.body.nextCursor).toEqual(expect.any(String));
    const segPage2 = await get(
      'EDITOR',
      `/options?kind=segments&limit=1&cursor=${encodeURIComponent(segPage1.body.nextCursor)}`,
    ).expect(200);
    expect(segPage2.body.items).toHaveLength(1);
    const segNames = [segPage1.body.items[0].name, segPage2.body.items[0].name];
    expect(segNames).toContain(chineseSegName);
    // Also verify passing the >500-char Chinese cursor directly succeeds with 200 (empty final page).
    const chineseCursor = segPage1.body.items[0].name === chineseSegName
      ? segPage1.body.nextCursor
      : Buffer.from(JSON.stringify({ name: chineseSegName, id: segPage2.body.items[0].id })).toString('base64url');
    expect(chineseCursor.length).toBeGreaterThan(500);
    await get('EDITOR', `/options?kind=segments&limit=1&cursor=${encodeURIComponent(chineseCursor)}`).expect(200);

    const tags = await get('EDITOR', '/options?kind=tags').expect(200);
    expect(tags.body.items).toEqual([{ id: tagA, name: 'gift-sent' }]);

    const sends = await get('EDITOR', '/options?kind=sent_emails').expect(200);
    expect(new Set(sends.body.items.map((s: { id: string }) => s.id))).toEqual(
      new Set([sendA, oldSendA, recentCompletedSendA]),
    );

    // Tracked links: 90-day effective send time includes recentCompletedSendA, excludes oldSendA;
    // single JS predicate keeps /unsubscribe/../guide, drops /x/../unsubscribe and space URLs without breaking paging.
    const collected: string[] = [];
    let cursor: string | null = null;
    do {
      const qs: string = cursor
        ? `/options?kind=tracked_links&limit=1&cursor=${encodeURIComponent(cursor)}`
        : '/options?kind=tracked_links&limit=1';
      const page = await get('EDITOR', qs).expect(200);
      for (const item of page.body.items as { url: string }[]) {
        collected.push(item.url);
        expect(
          validateDraftWorkflow({
            schemaVersion: 1,
            trigger: { type: 'LINK_CLICKED', url: item.url },
            audience: { type: 'EVERYONE' },
            reEntry: 'ONCE',
            first: null,
            steps: [],
          }).valid,
          `returned tracked link must pass workflow schema: ${item.url}`,
        ).toBe(true);
      }
      cursor = page.body.nextCursor as string | null;
      if (cursor) expect(cursor.length).toBeLessThan(500);
    } while (cursor);

    expect(new Set(collected)).toEqual(
      new Set([
        'https://alpha.mailbudget.app/guide',
        helpUnsubUrl,
        longUrl,
        dotdotGuideUrl,
        recentScheduledUrl,
      ]),
    );

    // Explicit sendId returns links even from a >90-day send.
    const oldLinks = await get('EDITOR', `/options?kind=tracked_links&sendId=${oldSendA}`).expect(200);
    expect(oldLinks.body.items).toEqual([
      expect.objectContaining({ url: 'https://alpha.mailbudget.app/old-article', clickCount: 1 }),
    ]);

    // Cursor pagination across all 3 standalone starters.
    const p1 = await get('EDITOR', '/options?kind=starters&limit=2').expect(200);
    expect(p1.body.items).toHaveLength(2);
    const p2 = await get('EDITOR', `/options?kind=starters&limit=2&cursor=${encodeURIComponent(p1.body.nextCursor)}`).expect(200);
    expect(p2.body.items).toHaveLength(1);
    expect(p2.body.nextCursor).toBeNull();
    expect(
      new Set([
        ...p1.body.items.map((i: { key: string }) => i.key),
        ...p2.body.items.map((i: { key: string }) => i.key),
      ]).size,
    ).toBe(3);

    await get('EDITOR', '/options?kind=tags&cursor=not-valid').expect(400);
  });

  it('validates tenant references including uppercase UUIDs, send/post consistency and form states', async () => {
    // Uppercase UUIDs must validate cleanly.
    const validUpperGraph: WorkflowGraph = {
      schemaVersion: 1,
      trigger: {
        type: 'FORM_SUBMITTED',
        formId: formA.toUpperCase(),
        emailFieldId: 'f_email',
        consentFieldId: 'f_consent',
      },
      audience: { type: 'SEGMENT', segmentId: segmentA.toUpperCase() },
      reEntry: 'ONCE',
      first: 't1',
      steps: [
        { id: 't1', type: 'ADD_TAG', tagId: tagA.toUpperCase(), next: 'c1' },
        { id: 'c1', type: 'CHECK', rule: { type: 'PAID', planId: planA.toUpperCase() }, yes: null, no: 'e1' },
        { id: 'e1', type: 'EMAIL', emailRevisionId: REV_1, next: null },
      ],
    };
    expect(await refs.validateTenantReferences(pubA, validUpperGraph)).toEqual([]);

    // Send + matching post succeeds; send + different post in same publication fails with send_post_mismatch.
    expect(
      await refs.validateTenantReferences(pubA, {
        schemaVersion: 1,
        trigger: { type: 'LINK_CLICKED', url: null, sendId: sendA.toUpperCase(), postId: postA.toUpperCase() },
        audience: { type: 'EVERYONE' },
        reEntry: 'ONCE',
        first: 'e1',
        steps: [{ id: 'e1', type: 'EMAIL', emailRevisionId: REV_1, next: null }],
      }),
    ).toEqual([]);

    const mismatch = await refs.validateTenantReferences(pubA, {
      schemaVersion: 1,
      trigger: { type: 'LINK_CLICKED', url: null, sendId: sendA, postId: postA2 },
      audience: { type: 'EVERYONE' },
      reEntry: 'ONCE',
      first: 'e1',
      steps: [{ id: 'e1', type: 'EMAIL', emailRevisionId: REV_1, next: null }],
    });
    expect(mismatch).toEqual([
      expect.objectContaining({ code: 'send_post_mismatch', path: 'trigger.sendId' }),
    ]);

    // Cross-tenant references fail under publication A.
    const crossIssues = await refs.validateTenantReferences(pubA, {
      ...validUpperGraph,
      trigger: { type: 'FORM_SUBMITTED', formId: formB, emailFieldId: 'f_email', consentFieldId: 'f_consent' },
      audience: { type: 'SEGMENT', segmentId: segmentB },
      steps: [
        { id: 't1', type: 'ADD_TAG', tagId: tagB, next: 'c1' },
        { id: 'c1', type: 'CHECK', rule: { type: 'PAID', planId: planB }, yes: 'c2', no: null },
        { id: 'c2', type: 'CHECK', rule: { type: 'IN_SEGMENT', segmentId: segmentB }, yes: null, no: null },
      ],
    });
    expect(crossIssues.map((i) => ({ code: i.code, path: i.path }))).toEqual(
      expect.arrayContaining([
        { code: 'form_not_found', path: 'trigger.formId' },
        { code: 'segment_not_found', path: 'audience.segmentId' },
        { code: 'tag_not_found', path: 'steps.0.tagId' },
        { code: 'plan_not_found', path: 'steps.1.rule.planId' },
        { code: 'segment_not_found', path: 'steps.2.rule.segmentId' },
      ]),
    );

    const crossClick = await refs.validateTenantReferences(pubA, {
      schemaVersion: 1,
      trigger: { type: 'LINK_CLICKED', url: 'https://beta.mailbudget.app/deal', sendId: sendB, postId: postB },
      audience: { type: 'EVERYONE' },
      reEntry: 'ONCE',
      first: 'e1',
      steps: [{ id: 'e1', type: 'EMAIL', emailRevisionId: REV_1, next: null }],
    });
    expect(crossClick.map((i) => i.code)).toEqual(
      expect.arrayContaining(['send_not_found', 'post_not_found']),
    );

    const badFormFields = await refs.validateTenantReferences(pubA, {
      ...validUpperGraph,
      trigger: { type: 'FORM_SUBMITTED', formId: offlineFormA, emailFieldId: 'f_note', consentFieldId: 'f_note' },
    });
    expect(badFormFields.map((i) => i.code)).toEqual(
      expect.arrayContaining(['form_not_live', 'form_email_field_invalid', 'form_consent_field_invalid']),
    );

    const onboardingForm = await refs.validateTenantReferences(pubA, {
      ...validUpperGraph,
      trigger: { type: 'FORM_SUBMITTED', formId: onboardingFormA, emailFieldId: 'f_email', consentFieldId: 'f_consent' },
    });
    expect(onboardingForm.map((i) => i.code)).toContain('form_onboarding_not_allowed');
  });
});
