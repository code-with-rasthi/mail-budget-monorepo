import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { InMemoryMailTransport, MailTransport } from '@nestjs/mail';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { EmailConfig } from '../src/email/email.config.js';
import { EmailEventsService } from '../src/email/email-events.service.js';
import {
  NewsletterRenderer,
  type RenderInput,
} from '../src/email/newsletter-renderer.js';
import { NewslettersService } from '../src/email/newsletters.service.js';
import { SendPacer } from '../src/email/send-pacer.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';

// The web app's renderer is replaced: it runs in another process. What matters here is
// that its placeholders are filled in per subscriber.
const renders: RenderInput[] = [];
// Test files share the send queue, so look renders up by post, not by order.
const renderOf = (id: string) => renders.findLast((r) => r.post.id === id);
const isOpening = (input: RenderInput) => JSON.stringify(input.post.body).includes('locked-button');
const fakeRenderer = {
  render: (input: RenderInput) => {
    renders.push(input);
    return Promise.resolve({
      html: `<p>Hi {{first_name}}</p><p>${input.post.title}</p>${isOpening(input) ? 'opening' : 'whole'}<a href="{{unsubscribe_url}}">Unsubscribe</a>`,
      subject: input.post.emailSubject || input.post.title,
      preheader: '',
    });
  },
};

const runId = `eml${Date.now().toString(36)}`;
const style = {};
const body = {
  root: { props: {} },
  content: [
    {
      type: 'BodyText',
      props: { id: 'p1', name: 'Text', style, html: '<p>Hello</p>' },
    },
  ],
};

// A post's own subject lives in its email layout.
const emailLayout = {
  root: { props: { layoutVersion: 2, subjectOverride: 'News for {{first_name}}' } },
  content: [
    { type: 'EmailArticleBody', props: { id: 'body', name: 'Article Content', style, showTitle: false, showMeta: false } },
    { type: 'EmailUnsubscribe', props: { id: 'unsubscribe', name: 'Unsubscribe', style } },
  ],
};

describe('Newsletters by email (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let mailbox: InMemoryMailTransport;
  let newsletters: NewslettersService;
  let events: EmailEventsService;
  let cookie: string;
  let publicationId: string;
  let slug: string;
  let base: string;
  let newsletterDomain: string;

  const api = () => request(app.getHttpServer());
  const as = {
    get: (url: string) => api().get(url).set('Cookie', cookie),
    post: (url: string, data?: object) =>
      api().post(url).set('Cookie', cookie).send(data),
    patch: (url: string, data?: object) =>
      api().patch(url).set('Cookie', cookie).send(data),
    delete: (url: string) => api().delete(url).set('Cookie', cookie),
  };

  async function sendPost(title: string, fields: object = {}, url = base) {
    const created = await as
      .post(`${url}/posts`, {
        title,
        body,
        emailLayout,
        ...fields,
      })
      .expect(201);
    const sent = await as
      .post(`${url}/posts/${created.body.id}/send`, {
        version: created.body.version,
        audience: 'EVERYONE',
      })
      .expect(200);
    // Skip the undo time.
    await prisma.emailSend.update({
      where: { id: sent.body.id },
      data: { scheduledAt: new Date(Date.now() - 1000) },
    });
    return created.body.id as string;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .overrideProvider(NewsletterRenderer)
      .useValue(fakeRenderer)
      .compile();
    app = setupApp(moduleRef.createNestApplication());
    await app.init();
    prisma = app.get(PrismaService);
    mailbox = app.get(MailTransport) as InMemoryMailTransport;
    newsletters = app.get(NewslettersService);
    events = app.get(EmailEventsService);
    newsletterDomain = app.get(EmailConfig).newsletterDomain;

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
      .post('/v1/publications', { name: `${runId} Letters` })
      .expect(201);
    publicationId = pub.body.id;
    slug = pub.body.slug;
    base = `/v1/publications/${publicationId}`;
    await prisma.subscriber.createMany({
      data: [
        { publicationId, email: `ada@${runId}.test`, name: 'Ada <Lovelace>' },
        { publicationId, email: `bob@${runId}.test`, tier: 'PAID' },
        { publicationId, email: `gone@${runId}.test`, status: 'UNSUBSCRIBED' },
      ],
    });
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

  describe('sending a published post', () => {
    let postId: string;
    let sendId: string;

    beforeAll(async () => {
      mailbox.clear();
      postId = await sendPost('First issue');
      // Leftover sends from other test files' publications would be picked up too.
      while (await newsletters.work()) {
        /* drain */
      }
      const { body: list } = await as
        .get(`${base}/email-sends?postId=${postId}`)
        .expect(200);
      sendId = list.sends[0].id;
    });

    it('emails each active subscriber once, from the free address', async () => {
      const mails = mailbox
        .filter({ subject: /News for/ })
        .filter((m) => m.to.some((t) => t.address.endsWith(`@${runId}.test`)));
      expect(mails.map((m) => m.to[0].address).sort()).toEqual([
        `ada@${runId}.test`,
        `bob@${runId}.test`,
      ]);
      const ada = mails.find((m) => m.to[0].address === `ada@${runId}.test`)!;
      expect(ada.from).toMatchObject({
        name: `${runId} Letters`,
        address: `${slug}@${newsletterDomain}`,
      });
      expect(ada.message.replyTo).toMatchObject([{ address: `owner@${runId}.test` }]);
      expect(ada.subject).toBe('News for Ada');
      expect(ada.html).toContain('Hi Ada'); // first name only, escaped
      expect(ada.html).not.toContain('{{');
      expect(ada.html).toMatch(/href="http[^"]+\/unsubscribe\?token=[^"]+"/);
      expect(ada.headers['List-Unsubscribe']).toMatch(
        /^<http.+\/v1\/public\/unsubscribe\/one-click\?token=.+>$/,
      );
      expect(ada.headers['List-Unsubscribe-Post']).toBe(
        'List-Unsubscribe=One-Click',
      );
      expect(renderOf(postId)?.post.title).toBe('First issue');
    });

    it('records the send', async () => {
      const { body } = await as
        .get(`${base}/email-sends?postId=${postId}`)
        .expect(200);
      expect(body.sends).toHaveLength(1);
      expect(body.sends[0]).toMatchObject({
        status: 'SENT',
        recipientCount: 2,
        sentCount: 2,
        failedCount: 0,
        fromAddress: `"${runId} Letters" <${slug}@${newsletterDomain}>`,
      });
    });

    it('does not email again when the post is republished', async () => {
      const post = await as.get(`${base}/posts/${postId}`).expect(200);
      const edited = await as
        .patch(`${base}/posts/${postId}`, {
          version: post.body.version,
          title: 'First issue, fixed',
        })
        .expect(200);
      await as
        .post(`${base}/posts/${postId}/publish`, {
          version: edited.body.version,
          email: false,
        })
        .expect(200);
      expect(await prisma.emailSend.count({ where: { postId } })).toBe(1);
    });

    it('leaves out the read online link when the setting is off', async () => {
      expect(renderOf(postId)?.publicHref).toContain('/articles/');
      const settings = `${base}/email-settings`;
      await as.patch(settings, { showReadOnline: false }).expect(200);
      const id = await sendPost('Email without a link');
      while (await newsletters.work()) {
        // until the queue is empty
      }
      expect(renderOf(id)).toMatchObject({ publicHref: null });
      // Buttons without a link still open the post.
      expect(renderOf(id)?.postUrl).toContain('/articles/');
      await as.patch(settings, { showReadOnline: true }).expect(200);
    });

    it('sends links to the publication’s own website, and to its own domain once verified', async () => {
      const root = app.get(EmailConfig).platformDomain;
      const first = await sendPost('Free address');
      expect(renderOf(first)).toMatchObject({
        siteUrl: `https://${slug}.${root}`,
        postUrl: expect.stringContaining(`https://${slug}.${root}/articles/`),
        baseUrl: app.get(EmailConfig).webOrigin,
      });
      const domain = { publicationId, hostname: `www.${runId}.test`, purpose: 'WEBSITE' as const };
      const { id } = await prisma.domain.create({ data: domain });
      const waiting = await sendPost('Not verified yet');
      expect(renderOf(waiting)?.siteUrl).toBe(`https://${slug}.${root}`);
      await prisma.domain.update({ where: { id }, data: { status: 'VERIFIED', verifiedAt: new Date() } });
      const own = await sendPost('Own domain');
      expect(renderOf(own)).toMatchObject({
        siteUrl: `https://www.${runId}.test`,
        postUrl: expect.stringContaining(`https://www.${runId}.test/articles/`),
        baseUrl: app.get(EmailConfig).webOrigin,
      });
      await prisma.domain.delete({ where: { id } });
      while (await newsletters.work()) {
        // until the queue is empty
      }
    });

    it('emails a paid post whole to paying readers, and only its opening to the others', async () => {
      const text = (id: string, html: string) => ({ type: 'BodyText', props: { id, name: 'Text', style, html } });
      const story = {
        root: { props: {} },
        content: [text('a', '<p>The opening.</p>'), text('b', `<p>${'more words '.repeat(30)}</p>`), text('c', '<p>LOCKED ENDING</p>')],
      };
      const id = await sendPost('Paid issue', { body: story });
      const send = await prisma.emailSend.findFirstOrThrow({ where: { postId: id } });
      await prisma.postVersion.update({ where: { id: send.postVersionId! }, data: { audience: 'PAID' } });
      while (await newsletters.work()) {
        // until the queue is empty
      }
      // The Send window's own check rendered it once before.
      const bodies = renders.filter((r) => r.post.id === id).slice(-2).map((r) => JSON.stringify(r.post.body));
      expect(bodies[0]).toContain('LOCKED ENDING');
      expect(bodies[1]).toContain('The opening.');
      expect(bodies[1]).not.toContain('LOCKED ENDING');
      // Its button opens the post, where the paywall is.
      expect(bodies[1]).toContain(renderOf(id)!.postUrl!);
      const got = (name: string) =>
        mailbox.filter({ to: `${name}@${runId}.test` }).find((m) => m.html!.includes('Paid issue'))!.html;
      expect(got('bob')).toContain('whole');
      expect(got('ada')).toContain('opening');
      expect(got('ada')).not.toContain('whole');
    });

    it('keeps an untracked send untracked after settings change', async () => {
      const settings = `${base}/email-settings`;
      await as.patch(settings, { trackOpens: false, trackClicks: false }).expect(200);
      const id = await sendPost('Tracking disabled');
      while (await newsletters.work()) {
        // Drain the local queue.
      }
      await as.patch(settings, { trackOpens: true, trackClicks: true }).expect(200);
      const send = await prisma.emailSend.findFirstOrThrow({
        where: { postId: id },
        include: { deliveries: true },
      });
      expect(send).toMatchObject({ trackOpens: false, trackClicks: false });
      const mail = { messageId: send.deliveries[0].messageId! };
      await events.record({ eventType: 'Open', mail });
      await events.record({ eventType: 'Click', mail, click: { link: 'https://example.test/news' } });
      expect(await prisma.emailEvent.count({ where: { sendId: send.id } })).toBe(0);
    });

    it('sends nothing for a post with email turned off', async () => {
      const { body: post } = await as
        .post(`${base}/posts`, { title: 'Web only', body, sendEmail: false })
        .expect(201);
      const version = post.version;
      await as
        .post(`${base}/posts/${post.id}/send`, { version, audience: 'EVERYONE' })
        .expect(409);
      await as.post(`${base}/posts/${post.id}/publish`, { version }).expect(200);
      expect(await prisma.emailSend.count({ where: { postId: post.id } })).toBe(0);
    });

    it('counts delivery and opens once per person, and stops emailing hard bounces', async () => {
      const deliveries = await prisma.emailDelivery.findMany({
        where: { sendId },
        include: { subscriber: { select: { email: true } } },
      });
      const ada = deliveries.find((d) => d.subscriber.email.startsWith('ada'))!;
      const bob = deliveries.find((d) => d.subscriber.email.startsWith('bob'))!;
      const event = (
        eventType: string,
        messageId: string,
        extra: object = {},
      ) => events.record({ eventType, mail: { messageId }, ...extra });

      // With tracking off, opens and clicks aren't kept.
      const settings = `${base}/email-settings`;
      await as
        .patch(settings, { trackOpens: false, trackClicks: false })
        .expect(200);
      await event('Open', ada.messageId!);
      await event('Click', ada.messageId!, {
        click: { link: 'https://a.example' },
      });
      expect(await prisma.emailEvent.count({ where: { sendId } })).toBe(0);
      await as
        .patch(settings, { trackOpens: true, trackClicks: true })
        .expect(200);

      await event('Delivery', ada.messageId!);
      await event('Delivery', ada.messageId!); // SQS can deliver a message twice
      await event('Open', ada.messageId!);
      await event('Open', ada.messageId!);
      await event('Click', ada.messageId!, {
        click: { link: 'https://a.example' },
      });
      await event('Click', ada.messageId!, {
        click: { link: 'https://b.example' },
      });
      await event('Bounce', bob.messageId!, {
        bounce: { bounceType: 'Transient' },
      });
      await event('Bounce', bob.messageId!, {
        bounce: { bounceType: 'Permanent' },
      });
      await event('Delivery', 'not-a-newsletter'); // e.g. a sign-in email

      const send = await prisma.emailSend.findUniqueOrThrow({
        where: { id: sendId },
      });
      expect(send).toMatchObject({
        deliveredCount: 1,
        openCount: 1,
        clickCount: 1,
        bounceCount: 1,
      });
      expect(
        await prisma.emailEvent.count({ where: { sendId, type: 'CLICKED' } }),
      ).toBe(2);
      const bobRow = await prisma.subscriber.findUniqueOrThrow({
        where: { id: bob.subscriberId },
      });
      expect(bobRow.status).toBe('BOUNCED');
    });

    it('emails a team invitation, and a contributor can test any post but not see results', async () => {
      const email = `writer@${runId}.test`;
      const invite = await as
        .post(`${base}/invitations`, { email, role: 'WRITER', sendEmail: true })
        .expect(201);
      expect(invite.body.emailSent).toBe(true);
      const mail = mailbox.filter({ to: email }).at(-1)!;
      expect(mail.from).toMatchObject({
        address: `no-reply@${app.get(EmailConfig).platformDomain}`,
      });
      expect(mail.text).toContain(invite.body.acceptUrl);
      expect(mail.text).toContain('as a Contributor.');
      expect(mail.html).toBeFalsy(); // SES would rewrite the secret link

      const signup = await api()
        .post('/v1/auth/signup')
        .send({ email, password: 'a-long-enough-password', name: 'Writer' })
        .expect(201);
      const writer = (signup.headers['set-cookie'] as unknown as string[])
        .find((c) => c.startsWith('mb_access='))!
        .split(';')[0];
      const token = new URL(invite.body.acceptUrl).pathname.split('/').pop();
      await api()
        .post('/v1/invitations/verification')
        .set('Cookie', writer)
        .send({ token })
        .expect(200);
      const link = /https?:\S+/.exec(mailbox.filter({ to: email }).at(-1)!.text!)!;
      const verificationToken = new URLSearchParams(
        new URL(link[0]).hash.slice(1),
      ).get('verify');
      await api()
        .post('/v1/invitations/accept')
        .set('Cookie', writer)
        .send({ token, verificationToken })
        .expect(200);

      await api()
        .post(`${base}/posts/${postId}/test-email`)
        .set('Cookie', writer)
        .expect(200);
      await api()
        .get(`${base}/email-sends?postId=${postId}`)
        .set('Cookie', writer)
        .expect(403);
      const own = await api()
        .post(`${base}/posts`)
        .set('Cookie', writer)
        .send({ title: 'My draft', body })
        .expect(201);
      await api()
        .post(`${base}/posts/${own.body.id}/test-email`)
        .set('Cookie', writer)
        .expect(200);
    });

    it('unsubscribes with one click from the List-Unsubscribe header', async () => {
      const ada = mailbox.filter({ to: `ada@${runId}.test` }).at(-1)!;
      const url = new URL(/^<(.+)>$/.exec(ada.headers['List-Unsubscribe'])![1]);
      await api()
        .post(`${url.pathname}${url.search}`)
        .type('form')
        .send('List-Unsubscribe=One-Click')
        .expect(200);
      const row = await prisma.subscriber.findFirstOrThrow({
        where: { publicationId, email: `ada@${runId}.test` },
      });
      expect(row.status).toBe('UNSUBSCRIBED');
    });
  });

  describe('a send of several batches', () => {
    const TOTAL = 120; // batches of 50, 50 and 20
    let pubId: string;
    let ids: string[];
    let sendId: string;
    let emails: Map<string, string>;

    /** Runs `action` right before the nth email. */
    function beforeEmail(nth: number, action: () => Promise<unknown>) {
      let turns = 0;
      vi.spyOn(app.get(SendPacer), 'turn').mockImplementation(async () => {
        if (++turns === nth) await action();
      });
    }

    const drain = async () => {
      while (await newsletters.work()) {
        // until the queue is empty
      }
    };

    /** Everyone got exactly one email, and the send's numbers agree. */
    async function expectEveryoneOnce(expected: string[]) {
      const got = mailbox
        .filter((m) => m.to[0].address.endsWith(`@batches.${runId}.test`))
        .map((m) => m.to[0].address);
      expect(got.sort()).toEqual(expected.map((id) => emails.get(id)!).sort());
      expect(
        await prisma.emailSend.findUniqueOrThrow({ where: { id: sendId } }),
      ).toMatchObject({
        status: 'SENT',
        recipientCount: expected.length,
        sentCount: expected.length,
        failedCount: 0,
      });
    }

    beforeEach(async () => {
      await drain(); // leftovers, before the mailbox is cleared
      const pub = await as
        .post('/v1/publications', { name: `${runId} Batches` })
        .expect(201);
      pubId = pub.body.id;
      // Lower-case hex sorts the way PostgreSQL sorts uuids.
      ids = Array.from({ length: TOTAL }, () => randomUUID()).sort();
      emails = new Map(
        ids.map((id, i) => [id, `reader-${i}@batches.${runId}.test`]),
      );
      await prisma.subscriber.createMany({
        data: ids.map((id) => ({
          id,
          publicationId: pubId,
          email: emails.get(id)!,
        })),
      });
      const postId = await sendPost(
        'Several batches',
        {},
        `/v1/publications/${pubId}`,
      );
      sendId = (await prisma.emailSend.findFirstOrThrow({ where: { postId } }))
        .id;
      mailbox.clear();
      // Nothing waits for the sending pace.
      vi.spyOn(app.get(SendPacer), 'turn').mockResolvedValue(undefined);
    });

    afterEach(async () => {
      vi.restoreAllMocks();
      await prisma.publication.delete({ where: { id: pubId } });
    });

    it('continues each batch after the last, then checks once more from the start', async () => {
      const findMany = vi.spyOn(prisma.subscriber, 'findMany');
      await drain();
      const cursors = findMany.mock.calls
        .map(([args]) => args?.where)
        .filter((where) => where?.publicationId === pubId && where.deliveries)
        .map((where) => where!.id);
      expect(cursors).toEqual([
        undefined,
        { gt: ids[49] },
        { gt: ids[99] },
        { gt: ids[119] },
        undefined,
      ]);
      await expectEveryoneOnce(ids);
    });

    it('reaches readers who subscribe behind the batch being sent', async () => {
      const [back, joined] = [ids[10], '00000000-0000-4000-8000-' + randomUUID().slice(-12)];
      await prisma.subscriber.update({
        where: { id: back },
        data: { status: 'UNSUBSCRIBED', unsubscribedAt: new Date() },
      });
      emails.set(joined, `joined@batches.${runId}.test`);
      beforeEmail(75, async () => {
        await prisma.subscriber.update({
          where: { id: back },
          data: { status: 'ACTIVE', unsubscribedAt: null },
        });
        await prisma.subscriber.create({
          data: { id: joined, publicationId: pubId, email: emails.get(joined)! },
        });
      });
      await drain();
      await expectEveryoneOnce([...ids, joined]);
    });

    it('resumes a stopped send without skipping or repeating anyone', async () => {
      // Unsubscribed while the first worker passes, back before the second starts.
      const back = ids[10];
      await prisma.subscriber.update({
        where: { id: back },
        data: { status: 'UNSUBSCRIBED', unsubscribedAt: new Date() },
      });
      beforeEmail(75, () => Promise.reject(new Error('Worker stopped')));
      expect(await newsletters.work()).toBe(false);
      expect(await prisma.emailDelivery.count({ where: { sendId } })).toBe(74);
      await prisma.subscriber.update({
        where: { id: back },
        data: { status: 'ACTIVE', unsubscribedAt: null },
      });
      await prisma.emailSend.update({
        where: { id: sendId },
        data: { lockedUntil: new Date(Date.now() - 1000) },
      });
      await drain();
      await expectEveryoneOnce(ids);
    });
  });

  describe('a sending domain of their own', () => {
    let domainId: string;

    it('rejects addresses that are not theirs to use', async () => {
      for (const address of [
        'nope',
        'hello@localhost',
        `hello@x.${newsletterDomain}`,
      ]) {
        const res = await as
          .post(`${base}/sending-domains`, { address })
          .expect(400);
        expect(res.body.code).toBe('invalid_address');
      }
    });

    it('registers the domain and shows the DNS records', async () => {
      const res = await as
        .post(`${base}/sending-domains`, { address: `Hello@${runId}.example` })
        .expect(201);
      domainId = res.body.id;
      expect(res.body).toMatchObject({
        hostname: `${runId}.example`, // root domains are fine for email
        status: 'PENDING',
        address: `hello@${runId}.example`,
      });
      const types = res.body.dnsRecords.map(
        (r: { type: string; purpose: string }) => `${r.type}:${r.purpose}`,
      );
      expect(types).toEqual([
        'CNAME:dkim',
        'CNAME:dkim',
        'CNAME:dkim',
        'MX:bounce',
        'TXT:bounce',
        'TXT:dmarc',
      ]);
      // Not verified yet: newsletters still use the free address.
      const list = await as.get(`${base}/sending-domains`).expect(200);
      expect(list.body.sender).toMatchObject({
        own: false,
        address: `${slug}@${newsletterDomain}`,
      });
    });

    it('sends from their address once the domain is verified', async () => {
      const res = await as
        .post(`${base}/sending-domains/${domainId}/check`)
        .expect(200);
      expect(res.body.status).toBe('VERIFIED');
      const list = await as.get(`${base}/sending-domains`).expect(200);
      expect(list.body.sender).toMatchObject({
        own: true,
        address: `hello@${runId}.example`,
      });

      await as
        .patch(`${base}/sending-domains/${domainId}`, {
          address: `news@${runId}.example`,
        })
        .expect(200);
      await as
        .patch(`${base}/sending-domains/${domainId}`, {
          address: 'news@other.example',
        })
        .expect(400);
    });

    it('emails a test of the draft to the writer', async () => {
      const created = await as
        .post(`${base}/posts`, { title: 'Draft issue', body })
        .expect(201);
      const res = await as
        .post(`${base}/posts/${created.body.id}/test-email`)
        .expect(200);
      expect(res.body).toEqual({
        to: `owner@${runId}.test`,
        from: `news@${runId}.example`,
      });
      const mail = mailbox.assertSent({ to: `owner@${runId}.test` });
      expect(mail.subject).toBe('[Test] Draft issue');
      expect(mail.html).toContain('Hi Owner');
      expect(mail.message.replyTo).toMatchObject([{ address: `owner@${runId}.test` }]);

      // Without a reply address the email still goes out, just without the header.
      await as
        .patch(`${base}/email-settings`, { replyToEmail: null })
        .expect(200);
      await as
        .post(`${base}/posts/${created.body.id}/test-email`)
        .expect(200);
      const bare = mailbox.filter({ to: `owner@${runId}.test` }).at(-1)!;
      expect(bare.subject).toBe('[Test] Draft issue');
      expect(bare.message.replyTo).toHaveLength(0);
    });

    it('goes back to the free address when the domain is removed', async () => {
      await as.delete(`${base}/sending-domains/${domainId}`).expect(204);
      const list = await as.get(`${base}/sending-domains`).expect(200);
      expect(list.body).toMatchObject({ domain: null, sender: { own: false } });
    });
  });
});
