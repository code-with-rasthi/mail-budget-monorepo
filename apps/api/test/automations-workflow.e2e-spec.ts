import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { WorkflowReferencesService } from '../src/automations/workflow-references.service.js';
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
  let sendB = '';
  let postA = '';
  let postB = '';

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
    app = setupApp(moduleRef.createNestApplication());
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

    // Seed websites and forms for both publications.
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
      const form = await prisma.form.create({
        data: {
          publicationId,
          websiteId: website.id,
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
              {
                id: 'f_email',
                type: 'email',
                label: 'Email address',
                placeholder: '',
                required: true,
                width: 'full',
                options: [],
              },
              {
                id: 'f_consent',
                type: 'checkbox',
                label: 'Send me the guide',
                placeholder: '',
                required: true,
                width: 'full',
                options: [],
              },
              {
                id: 'f_note',
                type: 'text',
                label: 'Note',
                placeholder: '',
                required: false,
                width: 'full',
                options: [],
              },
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
    offlineFormA = (
      await seedForm(pubA, 'blk-old', 'Archived Form', { isLive: false })
    ).formId;
    onboardingFormA = (
      await seedForm(pubA, 'blk-onb', 'Onboarding Form', { onboarding: true })
    ).formId;
    formB = (await seedForm(pubB, 'blk-b', 'Beta Secret Form')).formId;

    // One submission this month and one submission two months ago.
    await prisma.formSubmission.createMany({
      data: [
        {
          publicationId: pubA,
          formId: formA,
          formVersionId: liveFormA.versionId,
          data: { f_email: 'secret@reader.test' },
          createdAt: new Date(),
        },
        {
          publicationId: pubA,
          formId: formA,
          formVersionId: liveFormA.versionId,
          data: { f_email: 'old@reader.test' },
          createdAt: new Date(Date.now() - 70 * 86_400_000),
        },
      ],
    });

    // Seed segments, tags, paid plans, posts, sends and clicks.
    const segA = await prisma.segment.create({
      data: { publicationId: pubA, name: 'VIP Readers', type: 'MANUAL' },
    });
    const segB = await prisma.segment.create({
      data: { publicationId: pubB, name: 'Beta Segment', type: 'MANUAL' },
    });
    segmentA = segA.id;
    segmentB = segB.id;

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
        data: {
          publicationId: pubA,
          name: 'Supporter',
          monthlyCents: 900,
          currency: 'USD',
          benefits: ['All issues'],
          status: 'LIVE',
        },
      })
    ).id;
    planB = (
      await prisma.paidPlan.create({
        data: {
          publicationId: pubB,
          name: 'Beta Plan',
          monthlyCents: 1500,
          currency: 'USD',
          benefits: ['All issues'],
          status: 'LIVE',
        },
      })
    ).id;

    postA = (
      await prisma.post.create({
        data: {
          publicationId: pubA,
          title: 'Issue 1',
          slug: 'issue-1',
          body: { root: { props: {} }, content: [] },
        },
      })
    ).id;
    postB = (
      await prisma.post.create({
        data: {
          publicationId: pubB,
          title: 'Beta Issue',
          slug: 'beta-issue',
          body: { root: { props: {} }, content: [] },
        },
      })
    ).id;

    sendA = (
      await prisma.emailSend.create({
        data: {
          publicationId: pubA,
          postId: postA,
          subject: 'Welcome edition',
          audience: 'EVERYONE',
          status: 'SENT',
          sentCount: 12,
          completedAt: new Date(),
        },
      })
    ).id;
    sendB = (
      await prisma.emailSend.create({
        data: {
          publicationId: pubB,
          postId: postB,
          subject: 'Beta edition',
          audience: 'EVERYONE',
          status: 'SENT',
          sentCount: 5,
          completedAt: new Date(),
        },
      })
    ).id;

    await prisma.emailEvent.createMany({
      data: [
        {
          sendId: sendA,
          subscriberId: subA.id,
          type: 'CLICKED',
          url: 'https://alpha.mailbudget.app/guide',
        },
        {
          sendId: sendA,
          subscriberId: subA.id,
          type: 'CLICKED',
          url: 'https://alpha.mailbudget.app/unsubscribe?token=123',
        },
      ],
    });
  });

  afterAll(async () => {
    if (!app) return;
    await prisma.publication.deleteMany({
      where: { slug: { startsWith: runId } },
    });
    await prisma.user.deleteMany({
      where: { email: { endsWith: `@${runId}.test` } },
    });
    await app.close();
  });

  it('serves GET /catalog with honest capabilities and respects role permissions', async () => {
    await get('WRITER', '/catalog').expect(403);

    const member = await get('EDITOR', '/catalog').expect(200);
    expect(member.body.goals).toHaveLength(6);
    expect(member.body.triggers).toHaveLength(10);
    expect(member.body.emailStarters).toHaveLength(3);
    expect(member.body.stepTypes).toEqual([
      'EMAIL',
      'WAIT',
      'CHECK',
      'ADD_TAG',
      'END',
    ]);
    expect(member.body.capabilities).toEqual({
      admissionEnabled: false,
      dispatchEnabled: false,
      formConfirmationEnabled: false,
      readerTimezone: false,
      websiteClicks: false,
      externalLinkVerification: false,
      paymentsAvailable: null,
    });
    const formTrigger = member.body.triggers.find(
      (t: { type: string }) => t.type === 'FORM_SUBMITTED',
    );
    expect(formTrigger).toMatchObject({
      available: false,
      unavailableReason: 'form_identity_unavailable',
    });

    const admin = await get('ADMIN', '/catalog').expect(200);
    expect(typeof admin.body.capabilities.paymentsAvailable).toBe('boolean');
  });

  it('enforces permissions, tenant scoping, no payment amounts, and cursor pagination on GET /options', async () => {
    // Contributor denied on all options.
    await get('WRITER', '/options?kind=tags').expect(403);
    // Member denied on plans (plans.manage is ADMIN/OWNER).
    await get('EDITOR', '/options?kind=plans').expect(403);

    // Admin sees only publication A plans, with no price amounts or Stripe fields.
    const plans = await get('ADMIN', '/options?kind=plans').expect(200);
    expect(plans.body.items).toEqual([
      { id: planA, name: 'Supporter', status: 'LIVE' },
    ]);
    expect(plans.body.items[0]).not.toHaveProperty('monthlyCents');
    expect(plans.body.items[0]).not.toHaveProperty('currency');

    // Forms include monthSubmissions (excluding >60d old submission) and safe field metadata only.
    const forms = await get('EDITOR', '/options?kind=forms&search=Free').expect(
      200,
    );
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

    // Segments include member counts and exclude publication B.
    const segments = await get('EDITOR', '/options?kind=segments').expect(200);
    expect(segments.body.items).toEqual([
      { id: segmentA, name: 'VIP Readers', type: 'MANUAL', memberCount: 1 },
    ]);

    // Tags and sent_emails stay scoped to publication A.
    const tags = await get('EDITOR', '/options?kind=tags').expect(200);
    expect(tags.body.items).toEqual([{ id: tagA, name: 'gift-sent' }]);

    const sends = await get('EDITOR', '/options?kind=sent_emails').expect(200);
    expect(sends.body.items).toHaveLength(1);
    expect(sends.body.items[0]).toMatchObject({
      id: sendA,
      postId: postA,
      subject: 'Welcome edition',
      sentCount: 12,
    });

    // Tracked links exclude unsubscribe links.
    const links = await get(
      'EDITOR',
      `/options?kind=tracked_links&sendId=${sendA}`,
    ).expect(200);
    expect(links.body.items).toEqual([
      expect.objectContaining({
        url: 'https://alpha.mailbudget.app/guide',
        clickCount: 1,
      }),
    ]);

    // Cursor pagination across all 3 standalone starters with limit=2 then cursor.
    const page1 = await get(
      'EDITOR',
      '/options?kind=starters&limit=2',
    ).expect(200);
    expect(page1.body.items).toHaveLength(2);
    expect(page1.body.nextCursor).toEqual(expect.any(String));
    const page2 = await get(
      'EDITOR',
      `/options?kind=starters&limit=2&cursor=${encodeURIComponent(page1.body.nextCursor)}`,
    ).expect(200);
    expect(page2.body.items).toHaveLength(1);
    expect(page2.body.nextCursor).toBeNull();
    const keys = [
      ...page1.body.items.map((i: { key: string }) => i.key),
      ...page2.body.items.map((i: { key: string }) => i.key),
    ];
    expect(new Set(keys).size).toBe(3);

    // Invalid cursor returns 400.
    await get('EDITOR', '/options?kind=tags&cursor=not-valid').expect(400);
  });

  it('rejects cross-tenant references and invalid form configurations in WorkflowReferencesService', async () => {
    const validGraph: WorkflowGraph = {
      schemaVersion: 1,
      trigger: {
        type: 'FORM_SUBMITTED',
        formId: formA,
        emailFieldId: 'f_email',
        consentFieldId: 'f_consent',
      },
      audience: { type: 'SEGMENT', segmentId: segmentA },
      reEntry: 'ONCE',
      first: 't1',
      steps: [
        { id: 't1', type: 'ADD_TAG', tagId: tagA, next: 'c1' },
        {
          id: 'c1',
          type: 'CHECK',
          rule: { type: 'PAID', planId: planA },
          yes: null,
          no: 'e1',
        },
        { id: 'e1', type: 'EMAIL', emailRevisionId: REV_1, next: null },
      ],
    };
    expect(await refs.validateTenantReferences(pubA, validGraph)).toEqual([]);

    // Every reference swapped to publication B must fail under publication A.
    const crossTenantForm: WorkflowGraph = {
      ...validGraph,
      trigger: {
        type: 'FORM_SUBMITTED',
        formId: formB,
        emailFieldId: 'f_email',
        consentFieldId: 'f_consent',
      },
      audience: { type: 'SEGMENT', segmentId: segmentB },
      steps: [
        { id: 't1', type: 'ADD_TAG', tagId: tagB, next: 'c1' },
        {
          id: 'c1',
          type: 'CHECK',
          rule: { type: 'PAID', planId: planB },
          yes: 'c2',
          no: null,
        },
        {
          id: 'c2',
          type: 'CHECK',
          rule: { type: 'IN_SEGMENT', segmentId: segmentB },
          yes: null,
          no: null,
        },
      ],
    };
    const crossIssues = await refs.validateTenantReferences(
      pubA,
      crossTenantForm,
    );
    expect(crossIssues.map((i) => ({ code: i.code, path: i.path }))).toEqual(
      expect.arrayContaining([
        { code: 'form_not_found', path: 'trigger.formId' },
        { code: 'segment_not_found', path: 'audience.segmentId' },
        { code: 'tag_not_found', path: 'steps.0.tagId' },
        { code: 'plan_not_found', path: 'steps.1.rule.planId' },
        { code: 'segment_not_found', path: 'steps.2.rule.segmentId' },
      ]),
    );

    const crossClick: WorkflowGraph = {
      schemaVersion: 1,
      trigger: {
        type: 'LINK_CLICKED',
        url: 'https://beta.mailbudget.app/deal',
        sendId: sendB,
        postId: postB,
      },
      audience: { type: 'EVERYONE' },
      reEntry: 'ONCE',
      first: 'e1',
      steps: [{ id: 'e1', type: 'EMAIL', emailRevisionId: REV_1, next: null }],
    };
    const clickIssues = await refs.validateTenantReferences(pubA, crossClick);
    expect(clickIssues.map((i) => i.code)).toEqual(
      expect.arrayContaining(['send_not_found', 'post_not_found']),
    );

    // Offline form and wrong field types fail cleanly.
    const badFormFields = await refs.validateTenantReferences(pubA, {
      ...validGraph,
      trigger: {
        type: 'FORM_SUBMITTED',
        formId: offlineFormA,
        emailFieldId: 'f_note',
        consentFieldId: 'f_note',
      },
    });
    expect(badFormFields.map((i) => i.code)).toEqual(
      expect.arrayContaining([
        'form_not_live',
        'form_email_field_invalid',
        'form_consent_field_invalid',
      ]),
    );

    const onboardingForm = await refs.validateTenantReferences(pubA, {
      ...validGraph,
      trigger: {
        type: 'FORM_SUBMITTED',
        formId: onboardingFormA,
        emailFieldId: 'f_email',
        consentFieldId: 'f_consent',
      },
    });
    expect(onboardingForm.map((i) => i.code)).toContain(
      'form_onboarding_not_allowed',
    );
  });
});
