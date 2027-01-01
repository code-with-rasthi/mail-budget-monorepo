import { INestApplication } from '@nestjs/common';
import {
  InMemoryMailTransport,
  MailTimeoutError,
  MailProviderError,
  MailTransport,
} from '@nestjs/mail';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import {
  NewsletterRenderer,
  RenderError,
  type RenderInput,
} from '../src/email/newsletter-renderer.js';
import { NewslettersService } from '../src/email/newsletters.service.js';
import { WAITING } from '../src/email/send-state.js';
import { SubscriberMailer } from '../src/email/subscriber-mailer.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';

const runId = `win${Date.now().toString(36)}`;
const at = (name: string) => `${name}@${runId}.test`;
const text = (html: string) => ({
  root: { props: {} },
  content: [
    { type: 'BodyText', props: { id: 'p1', name: 'Text', style: {}, html } },
  ],
});
let brokenDesign = '';
const fakeRenderer = {
  render: (input: RenderInput) =>
    input.post.title === brokenDesign
      ? Promise.reject(new RenderError('This email can’t be rendered.'))
      : Promise.resolve({
          html: `<p>${input.post.title}</p>${JSON.stringify(input.post.body)}<a href="{{unsubscribe_url}}">Unsubscribe</a>`,
          subject: input.post.emailSubject || input.post.title,
          preheader: '',
        }),
};

describe('The Send window (e2e)', () => {
  let app: INestApplication<App>;
  let other: INestApplication<App>; // a second server on the same database
  let prisma: PrismaService;
  let mailbox: InMemoryMailTransport;
  let newsletters: NewslettersService;
  let cookie: string;
  let publicationId: string;
  let slug: string;
  let base: string;

  const api = () => request(app.getHttpServer());
  const as = {
    get: (url: string) => api().get(url).set('Cookie', cookie),
    post: (url: string, data?: object) =>
      api().post(url).set('Cookie', cookie).send(data),
    patch: (url: string, data?: object) =>
      api().patch(url).set('Cookie', cookie).send(data),
    delete: (url: string) => api().delete(url).set('Cookie', cookie),
  };
  const tomorrow = () => new Date(Date.now() + 86_400_000).toISOString();
  const zone = 'Asia/Karachi';

  async function draft(title: string, fields: object = {}) {
    const { body } = await as
      .post(`${base}/posts`, { title, body: text(`<p>${title}</p>`), ...fields })
      .expect(201);
    return body as { id: string; version: number };
  }
  const send = (post: { id: string; version: number }, fields: object = {}) =>
    as.post(`${base}/posts/${post.id}/send`, {
      version: post.version,
      audience: 'EVERYONE',
      ...fields,
    });
  const postOf = async (id: string) =>
    (await as.get(`${base}/posts/${id}`).expect(200)).body;
  const sendOf = async (id: string) =>
    (await as.get(`${base}/email-sends/${id}`).expect(200)).body;
  const onWebsite = async () =>
    (
      await api()
        .get(`/v1/public/sites?host=${slug}.mailbudget.app`)
        .expect(200)
    ).body.posts.map((p: { title: string }) => p.title) as string[];
  const emailed = async (sendId: string) =>
    (
      await prisma.emailDelivery.findMany({
        where: { sendId },
        select: { subscriber: { select: { email: true } } },
      })
    )
      .map((d) => d.subscriber.email.split('@')[0])
      .sort();

  /** Its time has come. */
  const due = (id: string) =>
    prisma.emailSend.update({
      where: { id },
      data: { scheduledAt: new Date(Date.now() - 1000) },
    });
  /** Until this send is finished. Other test files' workers may help. */
  async function finish(id: string) {
    for (let i = 0; i < 200; i++) {
      const { status } = await prisma.emailSend.findUniqueOrThrow({
        where: { id },
      });
      if (status !== 'QUEUED' && status !== 'SENDING') return status;
      if (!(await newsletters.work()))
        await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error('The send never finished');
  }
  /** Runs one send in this app only, as if its worker had just claimed it. */
  async function runHere(id: string) {
    await prisma.emailSend.update({
      where: { id },
      data: { status: 'SENDING', lockedUntil: new Date(Date.now() + 60_000) },
    });
    await (
      newsletters as unknown as { run(id: string): Promise<boolean> }
    ).run(id);
  }

  async function start() {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .overrideProvider(NewsletterRenderer)
      .useValue(fakeRenderer)
      .compile();
    const created: INestApplication<App> = setupApp(
      moduleRef.createNestApplication(),
    ) as INestApplication<App>;
    await created.init();
    return created;
  }

  beforeAll(async () => {
    [app, other] = await Promise.all([start(), start()]);
    prisma = app.get(PrismaService);
    mailbox = app.get(MailTransport) as InMemoryMailTransport;
    newsletters = app.get(NewslettersService);
    const res = await api()
      .post('/v1/auth/signup')
      .send({
        email: at('owner'),
        password: 'a-long-enough-password',
        name: 'Olive Owner',
      })
      .expect(201);
    cookie = (res.headers['set-cookie'] as unknown as string[])
      .find((c) => c.startsWith('mb_access='))!
      .split(';')[0];
    const pub = await as
      .post('/v1/publications', { name: `${runId} Letters` })
      .expect(201);
    publicationId = pub.body.id;
    slug = pub.body.slug;
    base = `/v1/publications/${publicationId}`;
    const catalog = await as.get('/v1/templates?kind=website').expect(200);
    await as
      .post(`${base}/website/apply-template`, {
        templateId: catalog.body.items[0].id,
      })
      .expect(200);
    const website = await as.get(`${base}/website`).expect(200);
    await as
      .post(`${base}/website/publish`, { revision: website.body.revision })
      .expect(200);
    await prisma.subscriber.createMany({
      data: [
        { publicationId, email: at('ada') },
        { publicationId, email: at('bob') },
        { publicationId, email: at('gone'), status: 'UNSUBSCRIBED' },
        { publicationId, email: at('bounced'), status: 'BOUNCED' },
      ],
    });
  });

  afterAll(async () => {
    await prisma.post.deleteMany({ where: { publicationId } });
    await prisma.publication.deleteMany({
      where: { slug: { startsWith: runId } },
    });
    await prisma.user.deleteMany({
      where: { email: { endsWith: `@${runId}.test` } },
    });
    await Promise.all([app.close(), other.close()]);
  });

  describe('audiences', () => {
    it('counts active readers, and blocks an audience nobody is in', async () => {
      const counts = await as
        .get(`${base}/email-sends/audiences`)
        .expect(200);
      expect(counts.body).toEqual({ EVERYONE: 2, FREE: 2, PAID: 0 });
      const post = await draft('For nobody');
      const res = await send(post, { audience: 'PAID' }).expect(409);
      expect(res.body.code).toBe('no_recipients');
      expect(await postOf(post.id)).toMatchObject({
        status: 'DRAFT',
        email: null,
      });
    });

    it('emails only the chosen audience', async () => {
      const paid = await prisma.subscriber.create({
        data: { publicationId, email: at('paula'), tier: 'PAID' },
      });
      for (const [audience, people] of [
        ['PAID', ['paula']],
        ['FREE', ['ada', 'bob']],
      ] as const) {
        const { body } = await send(await draft(`For ${audience}`), {
          audience,
        }).expect(200);
        expect(body.recipientCount).toBe(people.length);
        await due(body.id);
        await finish(body.id);
        expect(await emailed(body.id)).toEqual(people);
      }
      await prisma.subscriber.delete({ where: { id: paid.id } });
    });
  });

  describe('sending now', () => {
    it('waits for the undo time, then publishes and emails', async () => {
      const post = await draft('Right away');
      const { body } = await send(post).expect(200);
      expect(body).toMatchObject({ state: 'sending', recipientCount: 2 });
      expect(body.undoMs).toBeGreaterThan(15_000);
      expect(body.undoMs).toBeLessThanOrEqual(20_000);
      // Not before it is over, whoever asks.
      await newsletters.work();
      expect((await sendOf(body.id)).status).toBe('QUEUED');
      expect(await postOf(post.id)).toMatchObject({
        status: 'SCHEDULED',
        publishedAt: null,
        email: { sendId: body.id, state: 'sending' },
      });
      expect(await onWebsite()).not.toContain('Right away');

      await due(body.id);
      expect(await finish(body.id)).toBe('SENT');
      expect(await emailed(body.id)).toEqual(['ada', 'bob']);
      expect(await onWebsite()).toContain('Right away');
      expect(await postOf(post.id)).toMatchObject({
        status: 'PUBLISHED',
        hasUnpublishedChanges: false,
        email: { state: 'sent' },
      });
      expect(await sendOf(body.id)).toMatchObject({
        state: 'sent',
        undoMs: 0,
        recipientCount: 2,
        sentCount: 2,
      });
    });

    it('stopping in time emails nobody and leaves a draft that can be sent later', async () => {
      const post = await draft('Changed my mind');
      const first = await send(post).expect(200);
      const stopped = await as
        .post(`${base}/email-sends/${first.body.id}/cancel`)
        .expect(200);
      expect(stopped.body.state).toBe('cancelled');
      expect(await postOf(post.id)).toMatchObject({
        status: 'DRAFT',
        email: null,
      });
      await due(first.body.id);
      await newsletters.work();
      expect((await sendOf(first.body.id)).state).toBe('cancelled');
      expect(await emailed(first.body.id)).toEqual([]);

      const second = await send(post).expect(200);
      await due(second.body.id);
      expect(await finish(second.body.id)).toBe('SENT');
    });

    it('is too late to stop once the worker has it', async () => {
      const { body } = await send(await draft('Too late')).expect(200);
      await due(body.id);
      await finish(body.id);
      const res = await as
        .post(`${base}/email-sends/${body.id}/cancel`)
        .expect(409);
      expect(res.body.code).toBe('send_started');
      expect((await sendOf(body.id)).state).toBe('sent');
    });

    it('stopping and starting at the same moment has one winner', async () => {
      for (let i = 0; i < 8; i++) {
        const { body } = await send(await draft(`Race ${i}`)).expect(200);
        await due(body.id);
        const [res] = await Promise.all([
          as.post(`${base}/email-sends/${body.id}/cancel`),
          newsletters.work(),
        ]);
        const status = await finish(body.id);
        expect(status).toBe(res.status === 200 ? 'CANCELED' : 'SENT');
        expect(await emailed(body.id)).toEqual(
          res.status === 200 ? [] : ['ada', 'bob'],
        );
      }
    });
  });

  describe('once per post', () => {
    it('a double click and two tabs make one send', async () => {
      const post = await draft('Click click');
      const results = await Promise.all([
        send(post),
        send(post, { scheduledAt: tomorrow(), timeZone: zone }),
        send(post),
        request(other.getHttpServer())
          .post(`${base}/posts/${post.id}/send`)
          .set('Cookie', cookie)
          .send({ version: post.version, audience: 'FREE' }),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409, 409]);
      for (const { body } of results.filter((r) => r.status === 409))
        expect(body.code).toBe('already_sent');
      expect(
        await prisma.emailSend.count({ where: { postId: post.id } }),
      ).toBe(1);
      await as
        .post(
          `${base}/email-sends/${results.find((r) => r.status === 200)!.body.id}/cancel`,
        )
        .expect(200);
    });

    it('the database refuses a second send too', async () => {
      const post = await draft('Belt and braces');
      const { body } = await send(post).expect(200);
      await expect(
        prisma.emailSend.create({
          data: {
            publicationId,
            postId: post.id,
            subject: 'Again',
            audience: 'EVERYONE',
          },
        }),
      ).rejects.toMatchObject({ code: 'P2002' });
      await as.post(`${base}/email-sends/${body.id}/cancel`).expect(200);
    });

    it('two workers on the same send email everyone once', async () => {
      await prisma.subscriber.createMany({
        data: Array.from({ length: 12 }, (_, i) => ({
          publicationId,
          email: at(`crowd${i}`),
        })),
      });
      const { body } = await send(await draft('Two workers')).expect(200);
      await prisma.emailSend.update({
        where: { id: body.id },
        data: { status: 'SENDING', lockedUntil: new Date(Date.now() + 60_000) },
      });
      type Runner = { run(id: string): Promise<boolean> };
      const boxes = [app, other].map((a) => {
        const box = a.get(MailTransport) as InMemoryMailTransport;
        box.clear();
        return box;
      });
      await Promise.all(
        [app, other].map((a) =>
          (a.get(NewslettersService) as unknown as Runner).run(body.id),
        ),
      );
      const to = boxes.flatMap((box) =>
        box.filter({ subject: 'Two workers' }).map((m) => m.to[0].address),
      );
      expect(to).toHaveLength(14);
      expect(new Set(to).size).toBe(14);
      await prisma.subscriber.deleteMany({
        where: { publicationId, email: { startsWith: 'crowd' } },
      });
    });

    it('publishing never emails, and an old editor is told to use Send', async () => {
      const post = await draft('Website first');
      const publish = (fields: object) =>
        as.post(`${base}/posts/${post.id}/publish`, {
          version: post.version,
          ...fields,
        });
      const old = await publish({}).expect(409);
      expect(old.body.code).toBe('use_send');
      const live = await publish({ email: false }).expect(200);
      expect(live.body).toMatchObject({ status: 'PUBLISHED', email: null });
      expect(
        await prisma.emailSend.count({ where: { postId: post.id } }),
      ).toBe(0);
      // It can still be emailed, once.
      const { body } = await send(post).expect(200);
      expect((await postOf(post.id)).status).toBe('PUBLISHED');
      await due(body.id);
      await finish(body.id);
      expect((await postOf(post.id)).publishedAt).toBe(live.body.publishedAt);
      await send(post).expect(409);
    });

    it('an email-only post is not published without its email', async () => {
      const post = await draft('Only by email', { publishOnWeb: false });
      const res = await as
        .post(`${base}/posts/${post.id}/publish`, {
          version: post.version,
          email: false,
        })
        .expect(409);
      expect(res.body.code).toBe('email_only');
      const { body } = await send(post).expect(200);
      await due(body.id);
      await finish(body.id);
      expect((await postOf(post.id)).status).toBe('PUBLISHED');
      expect(await onWebsite()).not.toContain('Only by email');
    });
  });

  describe('scheduling', () => {
    it('checks the time and the time zone', async () => {
      const post = await draft('Bad times');
      const bad = [
        { scheduledAt: new Date(Date.now() - 60_000).toISOString(), timeZone: zone },
        { scheduledAt: tomorrow() },
        { scheduledAt: tomorrow(), timeZone: 'Mars/Olympus' },
        { scheduledAt: 'tomorrow', timeZone: zone },
        { scheduledAt: '2099-01-01T00:00:00.000Z', timeZone: zone },
      ];
      for (const fields of bad) await send(post, fields).expect(400);
      expect((await postOf(post.id)).email).toBeNull();
    });

    it('goes out at its time after a restart, as it was when scheduled', async () => {
      const post = await draft('Tomorrow’s news', { publishOnWeb: true });
      const scheduledAt = tomorrow();
      const { body } = await send(post, {
        scheduledAt,
        timeZone: zone,
      }).expect(200);
      expect(body).toMatchObject({
        state: 'scheduled',
        scheduledAt,
        timeZone: zone,
        undoMs: 0,
      });
      expect(await postOf(post.id)).toMatchObject({
        status: 'SCHEDULED',
        email: { state: 'scheduled', scheduledAt },
      });
      await newsletters.work();
      expect((await sendOf(body.id)).state).toBe('scheduled');

      // Edited after it was scheduled: the edit stays in the draft.
      await as
        .patch(`${base}/posts/${post.id}`, {
          version: post.version,
          title: 'Edited later',
          body: text('<p>New text</p>'),
        })
        .expect(200);
      await due(body.id);
      // Another server, which never saw the request, sends it.
      const fresh = other.get(NewslettersService);
      while ((await sendOf(body.id)).status !== 'SENT')
        if (!(await fresh.work())) await new Promise((r) => setTimeout(r, 25));

      const { html, subject } = await prisma.emailSend.findUniqueOrThrow({
        where: { id: body.id },
      });
      expect(subject).toBe('Tomorrow’s news');
      expect(html).not.toContain('New text');
      expect(await onWebsite()).toContain('Tomorrow’s news');
      expect(await postOf(post.id)).toMatchObject({
        title: 'Edited later',
        status: 'PUBLISHED',
        hasUnpublishedChanges: true,
      });
    });

    it('keeps a newer version that was published before the email went out', async () => {
      const post = await draft('First version');
      const { body } = await send(post, {
        scheduledAt: tomorrow(),
        timeZone: zone,
      }).expect(200);
      const edited = await as
        .patch(`${base}/posts/${post.id}`, {
          version: post.version,
          title: 'Second version',
        })
        .expect(200);
      await as
        .post(`${base}/posts/${post.id}/publish`, {
          version: edited.body.version,
          email: false,
        })
        .expect(200);
      expect((await sendOf(body.id)).state).toBe('scheduled');
      await due(body.id);
      await finish(body.id);
      const titles = await onWebsite();
      expect(titles).toContain('Second version');
      expect(titles).not.toContain('First version');
    });

    it('moves to another time, and can be cancelled', async () => {
      const post = await draft('Later, then never');
      const { body } = await send(post, {
        scheduledAt: tomorrow(),
        timeZone: zone,
      }).expect(200);
      const url = `${base}/email-sends/${body.id}`;
      const scheduledAt = new Date(Date.now() + 3 * 86_400_000).toISOString();
      const moved = await as
        .post(`${url}/reschedule`, { scheduledAt, timeZone: 'Europe/London' })
        .expect(200);
      expect(moved.body).toMatchObject({
        id: body.id,
        state: 'scheduled',
        scheduledAt,
        timeZone: 'Europe/London',
      });
      expect((await postOf(post.id)).email.scheduledAt).toBe(scheduledAt);
      await as.post(`${url}/cancel`).expect(200);
      expect((await postOf(post.id)).status).toBe('DRAFT');
      const late = await as
        .post(`${url}/reschedule`, { scheduledAt, timeZone: 'Europe/London' })
        .expect(409);
      expect(late.body.code).toBe('send_started');
    });

    it('must be stopped before the post is deleted, unpublished or taken off email', async () => {
      const post = await draft('Hands off');
      const url = `${base}/posts/${post.id}`;
      await as
        .post(`${url}/publish`, { version: post.version, email: false })
        .expect(200);
      const { body } = await send(post, {
        scheduledAt: tomorrow(),
        timeZone: zone,
      }).expect(200);
      for (const attempt of [
        as.delete(url),
        as.post(`${url}/unpublish`),
        as.patch(url, { version: post.version, sendEmail: false }),
      ])
        expect((await attempt.expect(409)).body.code).toBe('email_pending');
      await as.post(`${base}/email-sends/${body.id}/cancel`).expect(200);
      // It was on the website before, and stays there.
      expect((await postOf(post.id)).status).toBe('PUBLISHED');
      await as.delete(url).expect(204);
    });

    it('is not sent when the post was deleted anyway', async () => {
      const post = await draft('Deleted by an older version');
      const { body } = await send(post).expect(200);
      await prisma.post.update({
        where: { id: post.id },
        data: { deletedAt: new Date() },
      });
      await due(body.id);
      expect(await finish(body.id)).toBe('FAILED');
      expect(await emailed(body.id)).toEqual([]);
    });
  });

  describe('when something goes wrong', () => {
    it('reports a design that can’t be built before anything is queued', async () => {
      brokenDesign = 'Broken design';
      const post = await draft(brokenDesign);
      const res = await send(post).expect(400);
      expect(res.body.code).toBe('cannot_render');
      expect((await postOf(post.id)).email).toBeNull();
    });

    it('can start over after failing before the first email', async () => {
      const post = await draft('Second try');
      const { body } = await send(post).expect(200);
      brokenDesign = 'Second try';
      await runHere(body.id);
      brokenDesign = '';
      expect(await sendOf(body.id)).toMatchObject({
        state: 'failed',
        canStartOver: true,
      });
      expect(await postOf(post.id)).toMatchObject({
        status: 'DRAFT',
        publishedAt: null,
        email: { state: 'failed' },
      });
      const again = await send(post).expect(200);
      await due(again.body.id);
      expect(await finish(again.body.id)).toBe('SENT');
      // The first one can't come back.
      await as.post(`${base}/email-sends/${body.id}/retry`).expect(409);
    });

    it.each([
      ['a timeout', () => new MailTimeoutError('request', 1000)],
      [
        'a server error',
        () => new MailProviderError({ provider: 'ses', status: 503 }),
      ],
    ])('sends the rest only to people who were certainly not reached, after %s', async (_, unclear) => {
      const post = await draft('Bumpy ride');
      const { body } = await send(post).expect(200);
      const real = SubscriberMailer.prototype.send;
      const spy = vi
        .spyOn(app.get(SubscriberMailer), 'send')
        .mockImplementation((email, subscriber) =>
          subscriber.email === at('ada')
            ? Promise.reject(unclear())
            : Promise.reject(
                new MailProviderError({ provider: 'ses', status: 400 }),
              ),
        );
      await runHere(body.id);
      await prisma.emailSend.update({
        where: { id: body.id },
        data: { status: 'FAILED' },
      });
      expect(await sendOf(body.id)).toMatchObject({
        state: 'failed',
        canStartOver: false,
        failedCount: 2,
      });
      await send(post).expect(409);

      const reached: string[] = [];
      spy.mockImplementation(function (this: SubscriberMailer, email, person) {
        reached.push(person.email);
        return real.call(this, email, person);
      });
      const retries = await Promise.all(
        [1, 2].map(() => as.post(`${base}/email-sends/${body.id}/retry`)),
      );
      expect(retries.map((r) => r.status).sort()).toEqual([200, 409]);
      await runHere(body.id);
      spy.mockRestore();
      expect(reached).toEqual([at('bob')]); // Ada's may have arrived
      expect(await sendOf(body.id)).toMatchObject({
        state: 'sent',
        sentCount: 1,
        failedCount: 1,
      });
    });

    it('leaves waiting sends alone in the version without a Send window', async () => {
      const { body } = await send(await draft('During an update')).expect(200);
      await due(body.id);
      // The old worker's condition.
      const claimed = await prisma.emailSend.count({
        where: {
          id: body.id,
          status: { in: ['QUEUED', 'SENDING'] },
          OR: [{ lockedUntil: null }, { lockedUntil: { lt: new Date() } }],
        },
      });
      expect(claimed).toBe(0);
      expect(
        (await prisma.emailSend.findUniqueOrThrow({ where: { id: body.id } }))
          .lockedUntil,
      ).toEqual(WAITING);
      await finish(body.id);
    });
  });

  it('cancels and reschedules during a long publication lock while a due ordinary send waits', async () => {
    const cancelPost = await draft('Cancel during delete');
    const reschedulePost = await draft('Reschedule during delete');
    const duePost = await draft('Due during delete');
    const { body: cancelled } = await send(cancelPost).expect(200);
    const { body: scheduled } = await send(reschedulePost, {
      scheduledAt: tomorrow(),
      timeZone: zone,
    }).expect(200);
    const { body: ordinary } = await send(duePost).expect(200);
    await due(ordinary.id);

    const locked = Promise.withResolvers<number>();
    const unlock = Promise.withResolvers<void>();
    const transaction = prisma.$transaction(async (tx) => {
      const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`
        SELECT pg_backend_pid() AS pid FROM publications
        WHERE id = ${publicationId}::uuid FOR NO KEY UPDATE
      `;
      locked.resolve(pid);
      await unlock.promise;
    }, { timeout: 15_000 });
    let work: Promise<boolean> | undefined;
    try {
      const lockPid = await locked.promise;
      const minimumHold = new Promise<void>((resolve) => setTimeout(resolve, 5_500));
      work = newsletters.work();
      await vi.waitFor(async () => {
        const [{ blocked }] = await prisma.$queryRaw<{ blocked: number }[]>`
          SELECT count(*)::int AS blocked FROM pg_stat_activity
          WHERE ${lockPid}::int = ANY(pg_blocking_pids(pid))
        `;
        expect(blocked).toBe(1);
      }, { timeout: 2_000 });

      const changedTime = new Date(Date.now() + 2 * 86_400_000).toISOString();
      const [stopped, moved] = await Promise.all([
        as.post(`${base}/email-sends/${cancelled.id}/cancel`).expect(200),
        as.post(`${base}/email-sends/${scheduled.id}/reschedule`, {
          scheduledAt: changedTime,
          timeZone: 'UTC',
        }).expect(200),
      ]);
      expect(stopped.body.state).toBe('cancelled');
      expect(moved.body).toMatchObject({ state: 'scheduled', scheduledAt: changedTime });

      await minimumHold;
      expect(await sendOf(ordinary.id)).toMatchObject({ status: 'SENDING', fromAddress: null });
      unlock.resolve();
      await transaction;
      expect(await work).toBe(true);

      expect(await sendOf(ordinary.id)).toMatchObject({ status: 'SENT', sentCount: 2 });
      expect(await emailed(cancelled.id)).toEqual([]);
      expect(await emailed(scheduled.id)).toEqual([]);
      await as.post(`${base}/email-sends/${scheduled.id}/cancel`).expect(200);
    } finally {
      unlock.resolve();
      await Promise.allSettled([transaction, work]);
    }
  }, 15_000);

  describe.each(['test-email', 'test-emails'])('%s to the account address', (route) => {
    const email = at('owner');
    const sendToSelf = (id: string) =>
      as.post(`${base}/posts/${id}/${route}`, route === 'test-emails' ? { to: [at('OWNER')] } : undefined);
    const verify = () => prisma.user.update({
      where: { email },
      data: { emailVerifiedAt: new Date() },
    });

    afterEach(async () => {
      await prisma.user.update({ where: { email }, data: { emailVerifiedAt: null } });
      await prisma.subscriber.deleteMany({ where: { publicationId, email } });
      await prisma.testEmail.deleteMany({ where: { publicationId, email } });
    });

    it('checks whether the address is blocked until it is verified', async () => {
      const title = `Blocked account address (${route})`;
      const { id } = await draft(title);
      const sent = () => mailbox.filter({ subject: `[Test] ${title}` });
      await prisma.subscriber.create({ data: { publicationId, email, status: 'BOUNCED' } });

      const blocked = await sendToSelf(id).expect(409);
      expect(blocked.body.code).toBe('address_blocked');
      expect(sent()).toHaveLength(0);

      await verify();
      await sendToSelf(id).expect(200);
      expect(sent()).toHaveLength(1);
    });

    it('counts the address toward the daily limit until it is verified', async () => {
      const title = `Account address limit (${route})`;
      const { id } = await draft(title);
      const sent = () => mailbox.filter({ subject: `[Test] ${title}` });
      // These count toward the address's daily limit but not the publication's hourly limit.
      const createdAt = new Date(Date.now() - 2 * 60 * 60_000);
      await prisma.testEmail.createMany({
        data: Array.from({ length: 19 }, () => ({ publicationId, email, createdAt })),
      });

      await sendToSelf(id).expect(200);
      const limited = await sendToSelf(id).expect(429);
      expect(limited.body.code).toBe('too_many_tests');
      expect(sent()).toHaveLength(1);

      await verify();
      await sendToSelf(id).expect(200);
      expect(sent()).toHaveLength(2);
      expect(await prisma.testEmail.count({ where: { publicationId, email } })).toBe(20);
    });
  });

  describe('tests to other people', () => {
    const test = (id: string, to: string[]) =>
      as.post(`${base}/posts/${id}/test-emails`, { to });

    it('emails each address on its own, without a real unsubscribe link', async () => {
      const post = await draft('Have a look');
      mailbox.clear();
      const res = await test(post.id, [at('Friend'), at('owner')]).expect(200);
      expect(res.body.to).toEqual([at('friend'), at('owner')]);
      const mails = mailbox.filter({ subject: '[Test] Have a look' });
      expect(mails.map((m) => m.to.map((t) => t.address))).toEqual([
        [at('friend')],
        [at('owner')],
      ]);
      for (const mail of mails) {
        expect(mail.html).toContain('/unsubscribe?test=1');
        expect(mail.html).not.toContain('token=');
        expect(mail.headers['List-Unsubscribe']).toBeUndefined();
      }
      expect((await postOf(post.id)).email).toBeNull();
    });

    it('refuses an address left on the do-not-send list after bulk deletion', async () => {
      const email = at('bulk-deleted');
      const subscriber = await prisma.subscriber.create({
        data: { publicationId, email, status: 'BOUNCED' },
      });
      const segment = await prisma.segment.create({
        data: { publicationId, name: 'Bulk-deleted test reader', type: 'MANUAL' },
      });
      await prisma.segmentMember.create({
        data: { publicationId, segmentId: segment.id, subscriberId: subscriber.id },
      });
      await as.post(`${base}/segments/${segment.id}/bulk`, {
        action: 'delete',
        confirmed: true,
      }).expect(200);
      expect(await prisma.subscriber.findUnique({ where: { id: subscriber.id } })).toBeNull();

      const { id } = await draft('Durable opt-out');
      const blocked = await test(id, [at('friend'), email]).expect(409);
      expect(blocked.body.code).toBe('address_blocked');
      expect(mailbox.filter({ subject: '[Test] Durable opt-out' })).toHaveLength(0);
    });

    it('limits the addresses, the rate and who can be emailed', async () => {
      const { id } = await draft('Limits');
      const many = (n: number, name: string) =>
        Array.from({ length: n }, (_, i) => at(`${name}${i}`));
      await test(id, []).expect(400);
      await test(id, many(6, 'a')).expect(400);
      await test(id, ['not an address']).expect(400);
      await test(id, [at('x'), at('X')]).expect(400);
      const blocked = await test(id, [at('bounced')]).expect(409);
      expect(blocked.body.code).toBe('address_blocked');
      let status = 200;
      for (let i = 0; i < 7 && status === 200; i++)
        status = (await test(id, many(5, `round${i}-`))).status;
      expect(status).toBe(429);
      expect(
        await prisma.testEmail.count({ where: { publicationId } }),
      ).toBeLessThanOrEqual(30);
    });
  });

  it('a contributor can’t change a scheduled post', async () => {
    const email = at('writer');
    const signup = await api()
      .post('/v1/auth/signup')
      .send({ email, password: 'a-long-enough-password', name: 'Writer' })
      .expect(201);
    const writer = (signup.headers['set-cookie'] as unknown as string[])
      .find((c) => c.startsWith('mb_access='))!
      .split(';')[0];
    const user = await prisma.user.findFirstOrThrow({ where: { email } });
    await prisma.publicationMember.create({
      data: { publicationId, userId: user.id, role: 'WRITER' },
    });
    const post = await draft('Approved');
    const url = `${base}/posts/${post.id}`;
    const { body } = await send(post, {
      scheduledAt: tomorrow(),
      timeZone: zone,
    }).expect(200);
    await api()
      .patch(url)
      .set('Cookie', writer)
      .send({ version: post.version, title: 'Sneaky' })
      .expect(403);
    await api().delete(url).set('Cookie', writer).expect(403);
    await as.post(`${base}/email-sends/${body.id}/cancel`).expect(200);
    await api()
      .patch(url)
      .set('Cookie', writer)
      .send({ version: post.version, title: 'Fine again' })
      .expect(200);
  });
});
