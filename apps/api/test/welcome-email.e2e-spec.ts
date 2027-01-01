import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import {
  InMemoryMailTransport,
  MailProviderError,
  MailTimeoutError,
  MailTransport,
} from '@nestjs/mail';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { editorModule } from '../src/documents/editor-source.js';
import { EmailConfig } from '../src/email/email.config.js';
import { EmailEventsService } from '../src/email/email-events.service.js';
import {
  NewsletterRenderer,
  RenderError,
  type RenderInput,
  type WelcomeRenderInput,
} from '../src/email/newsletter-renderer.js';
import { NewslettersService } from '../src/email/newsletters.service.js';
import { WelcomeEmailsService } from '../src/email/welcome-emails.service.js';
import { Prisma } from '../src/generated/prisma/client.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';

const runId = `wel${Date.now().toString(36)}`;
const at = (name: string) => `${name}@${runId}.test`;

type Design = {
  starter: string;
  email: { root: { props: { subject: string } }; content: object[] };
  body: { content: object[] };
};
const web = await editorModule<{
  createWelcomeDesign: (starter: string, name: string) => Design;
  renderWelcomeEmail: (
    saved: WelcomeRenderInput['welcome'],
    publication: WelcomeRenderInput['publication'],
    baseUrl: string,
    siteUrl?: string,
  ) => { html: string; subject: string; preheader: string };
}>('content/welcome-email.ts');

// The web app runs in another process, so its route is replaced here, by the same
// function that route calls.
let rendererDown = false;
let beforeRender: (() => Promise<unknown>) | null = null;
const renderer = {
  render: (input: RenderInput) =>
    Promise.resolve({
      html: `<p>${input.post.title}</p><a href="{{unsubscribe_url}}">Unsubscribe</a>`,
      subject: input.post.title,
      preheader: '',
    }),
  renderWelcome: async (input: WelcomeRenderInput) => {
    if (rendererDown) throw new Error('Renderer answered 503');
    await beforeRender?.();
    try {
      return web.renderWelcomeEmail(
        input.welcome,
        input.publication,
        input.baseUrl,
        input.siteUrl,
      );
    } catch (err) {
      throw new RenderError((err as Error).message);
    }
  },
};

describe('Welcome email (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let mailbox: InMemoryMailTransport;
  let welcomes: WelcomeEmailsService;
  let events: EmailEventsService;
  let cookie: string;
  let publicationId: string;
  let slug: string;
  let base: string;

  const api = () => request(app.getHttpServer());
  const send = (method: 'post' | 'put' | 'patch', url: string, data?: object) =>
    api()
      [method](url)
      .set('Cookie', cookie)
      .set('Origin', process.env.WEB_ORIGIN ?? 'http://localhost:3000')
      .send(data);
  const subscribe = (name: string) =>
    api()
      .post(`/v1/public/sites/${slug}/subscribe`)
      .send({ email: at(name) })
      .expect(204);
  const enable = (enabled: boolean) =>
    send('patch', `${base}/welcome-email`, { enabled }).expect(200);
  const subscriber = (name: string) =>
    prisma.subscriber.findUniqueOrThrow({
      where: { publicationId_email: { publicationId, email: at(name) } },
      include: { welcomeEmail: true },
    });
  const mailsTo = (name: string) => mailbox.filter({ to: at(name) });
  /** Works until nothing is due. Rows of other test files are handled too. */
  const drain = async () => {
    while (await welcomes.work()) {
      /* until the queue is empty */
    }
  };
  /** Due before anything of another test file, so failNext() hits this one. */
  const makeDue = (subscriberId: string) =>
    prisma.welcomeEmail.update({
      where: { subscriberId },
      data: { nextAttemptAt: new Date(Date.now() - 60_000) },
    });
  const oneClick = async (mail: { headers: Record<string, string> }) => {
    const url = new URL(/^<(.+)>$/.exec(mail.headers['List-Unsubscribe'])![1]);
    await api()
      .post(`${url.pathname}${url.search}`)
      .type('form')
      .send('List-Unsubscribe=One-Click')
      .expect(200);
  };
  const saveDesign = async (change: (design: Design) => void = () => {}) => {
    const { body: current } = await api()
      .get(`${base}/welcome-email/design`)
      .set('Cookie', cookie)
      .expect(200);
    const design = web.createWelcomeDesign('logoipsum', `${runId} Letters`);
    change(design);
    await send('put', `${base}/welcome-email/design`, {
      revision: current.revision,
      design,
    }).expect(200);
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .overrideProvider(NewsletterRenderer)
      .useValue(renderer)
      .compile();
    app = setupApp(moduleRef.createNestApplication());
    await app.init();
    prisma = app.get(PrismaService);
    mailbox = app.get(MailTransport) as InMemoryMailTransport;
    welcomes = app.get(WelcomeEmailsService);
    events = app.get(EmailEventsService);

    const signup = await api()
      .post('/v1/auth/signup')
      .send({ email: at('owner'), password: 'a-long-enough-password' })
      .expect(201);
    cookie = (signup.headers['set-cookie'] as unknown as string[])
      .find((c) => c.startsWith('mb_access='))!
      .split(';')[0];
    const { body: publication } = await send('post', '/v1/publications', {
      name: `${runId} Letters`,
    }).expect(201);
    publicationId = publication.id;
    slug = publication.slug;
    base = `/v1/publications/${publicationId}`;
    await send('post', `${base}/website`).expect(201);
    const { body: website } = await api()
      .get(`${base}/website`)
      .set('Cookie', cookie)
      .expect(200);
    await send('post', `${base}/website/publish`, {
      revision: website.revision,
    }).expect(200);
    await send('put', `${base}/mailing-address`, {
      address: {
        street: '18 Test Lane',
        city: 'Melbourne',
        region: 'VIC',
        postalCode: '3175',
        country: 'Australia',
      },
    }).expect(200);
    await subscribe('early');
    await saveDesign((design) => {
      design.email.root.props.subject = 'Welcome, {{first_name}}{{company}}!';
    });
    await enable(true);
  });

  afterEach(() => {
    rendererDown = false;
    beforeRender = null;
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

  it('queues with the sign-up and sends the saved design once', async () => {
    await Promise.all(Array.from({ length: 5 }, () => subscribe('ada')));
    // The sign-up only queues it: sending is the worker's job.
    expect(mailsTo('ada')).toHaveLength(0);
    expect((await subscriber('ada')).welcomeEmail).toMatchObject({
      status: 'QUEUED',
      attempts: 0,
    });

    await Promise.all([drain(), drain(), drain()]);
    await subscribe('ada');
    await drain();

    const mails = mailsTo('ada');
    expect(mails).toHaveLength(1);
    const [mail] = mails;
    const { newsletterDomain } = app.get(EmailConfig);
    expect(mail.subject).toBe('Welcome, there!');
    expect(mail.from).toMatchObject({
      name: `${runId} Letters`,
      address: `${slug}@${newsletterDomain}`,
    });
    expect(mail.message.replyTo).toMatchObject([{ address: at('owner') }]);
    expect(mail.html).toContain('Hi there,');
    expect(mail.html).not.toMatch(/\{\{|%7B%7B/i);
    expect(mail.html).toMatch(
      /<a ses:no-track href="http[^"]+\/unsubscribe\?token=[^"]+"/,
    );
    const images = [...mail.html!.matchAll(/<img[^>]+src="([^"]+)"/g)];
    expect(images.length).toBeGreaterThan(2);
    for (const [, src] of images) expect(src).toMatch(/^https?:\/\//);
    expect(mail.headers['List-Unsubscribe']).toMatch(
      /^<http.+\/v1\/public\/unsubscribe\/one-click\?token=.+>$/,
    );
    expect(mail.headers['List-Unsubscribe-Post']).toBe(
      'List-Unsubscribe=One-Click',
    );
    expect((await subscriber('ada')).welcomeEmail).toMatchObject({
      status: 'SENT',
      messageId: expect.any(String),
      sentAt: expect.any(Date),
    });
  });

  it('gives the unsubscribe address to nobody but the reader', async () => {
    const src = (placeholder: string) =>
      `https://pictures.example.test/a.png?u=${placeholder}`;
    await saveDesign((design) => {
      for (const [id, placeholder] of [
        '{{unsubscribe_url}}',
        '%7B%7Bunsubscribe_url%7D%7D',
      ].entries())
        design.body.content.push({
          type: 'BodyImage',
          props: {
            id: `picture-${id}`,
            name: 'Picture',
            src: src(placeholder),
            alt: '',
            style: {},
          },
        });
    });
    await subscribe('tracked');
    await prisma.subscriber.update({
      where: { id: (await subscriber('tracked')).id },
      data: { name: '{{unsubscribe_url}}' },
    });
    await drain();
    const html = mailsTo('tracked')[0].html!;
    expect(html.split(`src="${src('')}"`)).toHaveLength(3);
    expect(html).toContain('Hi {{unsubscribe_url}},');
    expect(html.match(/token=/g)).toHaveLength(1);
    expect(html).toMatch(/<a ses:no-track href="http[^"]+token=[^"]+"/);
    await saveDesign();
  });

  it('fills in the first name and uses the version saved last', async () => {
    await subscribe('grace');
    await prisma.subscriber.update({
      where: { id: (await subscriber('grace')).id },
      data: { name: 'Grace <Hopper>' },
    });
    await saveDesign((design) => {
      design.email.root.props.subject = 'Hello {{ first_name }}';
    });
    await drain();
    const [mail] = mailsTo('grace');
    expect(mail.subject).toBe('Hello Grace');
    expect(mail.html).toContain('Hi Grace,');
  });

  it('never emails imports, earlier subscribers or sign-ups with the switch off', async () => {
    const input = {
      csv: `email\n${at('imported')}`,
      format: 'generic',
      mode: 'audience',
      mapping: { email: 0 },
    };
    const transfers = `${base}/subscriber-transfers`;
    const preview = await send('post', `${transfers}/preview`, input).expect(
      200,
    );
    await send('post', `${transfers}/${preview.body.id}/commit`, {
      ...input,
      confirmed: true,
    }).expect(200);
    await subscribe('imported');

    await enable(false);
    await subscribe('quiet');
    await enable(true);
    await subscribe('quiet');
    await subscribe('early');
    await drain();
    for (const name of ['imported', 'quiet', 'early']) {
      expect((await subscriber(name)).welcomeEmail).toBeNull();
      expect(mailsTo(name)).toHaveLength(0);
    }
  });

  it('opens short links on the publication’s website, on its own domain once verified', async () => {
    const { platformDomain, webOrigin } = app.get(EmailConfig);
    await saveDesign((design) => {
      design.body.content.push({
        type: 'BodyText',
        props: {
          id: 'short-link',
          name: 'About',
          html: '<p><a href="/about">About us</a></p>',
          style: {},
        },
      });
    });
    await subscribe('free-address');
    await drain();
    const [free] = mailsTo('free-address');
    expect(free.html).toContain(
      `href="https://${slug}.${platformDomain}/about"`,
    );
    expect(free.html).toContain(`src="${webOrigin}/`);

    const { id } = await prisma.domain.create({
      data: {
        publicationId,
        hostname: `www.${runId}.test`,
        purpose: 'WEBSITE',
        status: 'VERIFIED',
        verifiedAt: new Date(),
      },
    });
    await subscribe('own-domain');
    await drain();
    expect(mailsTo('own-domain')[0].html).toContain(
      `href="https://www.${runId}.test/about"`,
    );
    await prisma.domain.delete({ where: { id } });
    await saveDesign();
  });

  it('cancels when the person or the publisher changed their mind first', async () => {
    await subscribe('leaver');
    await prisma.subscriber.update({
      where: { id: (await subscriber('leaver')).id },
      data: { status: 'UNSUBSCRIBED', unsubscribedAt: new Date() },
    });
    await drain();
    expect((await subscriber('leaver')).welcomeEmail?.status).toBe('CANCELED');

    // Off and on again doesn't bring back what was waiting.
    await subscribe('switched');
    await enable(false);
    await enable(true);
    await drain();
    expect((await subscriber('switched')).welcomeEmail?.status).toBe(
      'CANCELED',
    );

    // Bounced while the email was being rendered.
    await subscribe('late');
    const { id } = await subscriber('late');
    beforeRender = () =>
      prisma.subscriber.update({ where: { id }, data: { status: 'BOUNCED' } });
    await drain();
    beforeRender = null;
    expect((await subscriber('late')).welcomeEmail?.status).toBe('CANCELED');

    await subscribe('deleted');
    await prisma.publication.update({
      where: { id: publicationId },
      data: { deletedAt: new Date() },
    });
    await drain();
    await prisma.publication.update({
      where: { id: publicationId },
      data: { deletedAt: null },
    });
    expect((await subscriber('deleted')).welcomeEmail?.status).toBe('CANCELED');
    for (const name of ['leaver', 'switched', 'late', 'deleted'])
      expect(mailsTo(name)).toHaveLength(0);
  });

  it('retries temporary failures a few times, without sending twice', async () => {
    await subscribe('patient');
    const { id } = await subscriber('patient');
    rendererDown = true;
    await drain();
    rendererDown = false;
    let { welcomeEmail } = await subscriber('patient');
    expect(welcomeEmail).toMatchObject({
      status: 'QUEUED',
      attempts: 1,
      error: 'Renderer answered 503',
    });
    expect(welcomeEmail!.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
    await drain(); // not due yet
    expect(mailsTo('patient')).toHaveLength(0);

    await makeDue(id);
    mailbox.failNext(new MailProviderError({ provider: 'ses', status: 429 }));
    await drain();
    await makeDue(id);
    await drain();
    expect(mailsTo('patient')).toHaveLength(1);
    expect((await subscriber('patient')).welcomeEmail).toMatchObject({
      status: 'SENT',
      attempts: 3,
      error: null,
    });

    await subscribe('unlucky');
    const unlucky = await subscriber('unlucky');
    for (let i = 0; i < 5; i++) {
      mailbox.failNext(new MailProviderError({ provider: 'ses', status: 503 }));
      await makeDue(unlucky.id);
      await drain();
    }
    ({ welcomeEmail } = await subscriber('unlucky'));
    expect(welcomeEmail).toMatchObject({ status: 'FAILED', attempts: 5 });
    expect(welcomeEmail?.error).toContain('503');
  });

  it('records permanent failures and never repeats an unclear one', async () => {
    await subscribe('refused');
    await makeDue((await subscriber('refused')).id);
    mailbox.failNext(
      new MailProviderError({
        provider: 'ses',
        status: 400,
        providerCode: 'MessageRejected',
      }),
    );
    await drain();
    expect((await subscriber('refused')).welcomeEmail).toMatchObject({
      status: 'FAILED',
      attempts: 1,
      error: expect.stringContaining('MessageRejected'),
    });

    await subscribe('unclear');
    await makeDue((await subscriber('unclear')).id);
    mailbox.failNext(new MailTimeoutError('request', 30_000));
    await drain();
    expect((await subscriber('unclear')).welcomeEmail?.status).toBe('FAILED');

    // The process died: before sending it is picked up again, during sending it isn't.
    await subscribe('restarted');
    await subscribe('interrupted');
    const past = new Date(Date.now() - 1000);
    await prisma.welcomeEmail.update({
      where: { subscriberId: (await subscriber('restarted')).id },
      data: { attempts: 1, nextAttemptAt: past },
    });
    await prisma.welcomeEmail.update({
      where: { subscriberId: (await subscriber('interrupted')).id },
      data: { attempts: 1, nextAttemptAt: past, status: 'SENDING' },
    });
    await welcomes.closeInterrupted();
    await drain();
    expect(mailsTo('restarted')).toHaveLength(1);
    expect(mailsTo('interrupted')).toHaveLength(0);
    expect((await subscriber('interrupted')).welcomeEmail).toMatchObject({
      status: 'FAILED',
      error: expect.stringContaining('Interrupted'),
    });
  });

  it('stops emailing after a bounce or complaint, without counting a newsletter', async () => {
    for (const name of ['bouncer', 'soft', 'complainer']) await subscribe(name);
    await drain();
    const record = async (name: string, event: object) =>
      events.record({
        mail: { messageId: (await subscriber(name)).welcomeEmail!.messageId! },
        ...event,
      });
    const hard = {
      eventType: 'Bounce',
      bounce: { bounceType: 'Permanent' },
    };
    await record('soft', {
      eventType: 'Bounce',
      bounce: { bounceType: 'Transient' },
    });
    for (const eventType of ['Delivery', 'Open', 'Click'])
      await record('soft', { eventType });
    await record('bouncer', hard);
    await record('bouncer', hard); // SQS can deliver a message twice
    await record('complainer', { eventType: 'Complaint' });
    expect((await subscriber('soft')).status).toBe('ACTIVE');
    expect((await subscriber('bouncer')).status).toBe('BOUNCED');
    expect((await subscriber('complainer')).status).toBe('COMPLAINED');

    const { body } = await api()
      .get(`${base}/email-sends`)
      .set('Cookie', cookie)
      .expect(200);
    expect(body.sends).toEqual([]);
    expect(
      await prisma.emailEvent.count({
        where: { subscriber: { publicationId } },
      }),
    ).toBe(0);

    // The website form can't bring those two back.
    await subscribe('bouncer');
    await subscribe('complainer');
    expect((await subscriber('bouncer')).status).toBe('BOUNCED');
    expect((await subscriber('complainer')).status).toBe('COMPLAINED');
  });

  it('lets someone who unsubscribed come back, with working unsubscribe links', async () => {
    const [first] = mailsTo('ada');
    await oneClick(first);
    expect((await subscriber('ada')).status).toBe('UNSUBSCRIBED');

    const answers = [await subscribe('ada'), await subscribe('ada')];
    const fresh = await subscribe('brand-new');
    for (const { headers, body } of answers) {
      expect(body).toEqual(fresh.body);
      expect(Object.keys(headers).sort()).toEqual(
        Object.keys(fresh.headers).sort(),
      );
    }
    expect(await subscriber('ada')).toMatchObject({
      status: 'ACTIVE',
      unsubscribedAt: null,
    });
    await drain();
    expect(mailsTo('ada')).toHaveLength(1); // no second welcome

    // The link in the old email, and the one a new email would carry, both work.
    await oneClick(first);
    expect((await subscriber('ada')).status).toBe('UNSUBSCRIBED');
    await subscribe('ada');
    const { id } = await subscriber('ada');
    const link = await send(
      'post',
      `${base}/subscribers/${id}/unsubscribe-link`,
    ).expect(200);
    await api()
      .post('/v1/public/unsubscribe')
      .send({ token: new URL(link.body.url).searchParams.get('token') })
      .expect(204);
    expect((await subscriber('ada')).status).toBe('UNSUBSCRIBED');
  });

  it('still sends welcome emails saved before designs existed', async () => {
    await prisma.emailSettings.update({
      where: { publicationId },
      data: {
        welcomeEmailDesign: Prisma.DbNull,
        welcomeEmailSubject: 'Plain welcome',
        welcomeEmailBody: 'Hi {{first_name}}.\n\nThanks & welcome.',
      },
    });
    await subscribe('plain');
    await drain();
    const [mail] = mailsTo('plain');
    expect(mail.subject).toBe('Plain welcome');
    expect(mail.html).toContain('Hi there.');
    expect(mail.html).toContain('Thanks &amp; welcome.');
    expect(mail.html).toContain('Unsubscribe');
  });

  it('gets through while a newsletter is going out', async () => {
    await prisma.subscriber.createMany({
      data: Array.from({ length: 12 }, (_, i) => ({
        publicationId,
        email: at(`reader${i}`),
      })),
    });
    const { body: post } = await send('post', `${base}/posts`, {
      title: 'Long newsletter',
      body: {
        root: { props: {} },
        content: [
          {
            type: 'BodyText',
            props: { id: 'p1', name: 'Text', style: {}, html: '<p>Hello</p>' },
          },
        ],
      },
    }).expect(201);
    const { body: queued } = await send(
      'post',
      `${base}/posts/${post.id}/send`,
      {
        version: post.version,
        audience: 'EVERYONE',
      },
    ).expect(200);
    await prisma.emailSend.update({
      where: { id: queued.id },
      data: { scheduledAt: new Date(Date.now() - 1000) },
    });
    const issue = () => mailbox.filter({ subject: 'Long newsletter' }).length;
    const newsletters = app.get(NewslettersService);
    const newsletter = (async () => {
      while (await newsletters.work()) {
        /* until the queue is empty */
      }
    })();
    while (!issue()) await new Promise((r) => setTimeout(r, 10));
    await subscribe('meanwhile');
    await drain();
    const before = issue();
    expect(mailsTo('meanwhile')).toHaveLength(1);
    await newsletter;
    expect(issue()).toBeGreaterThan(before);
  });
});
