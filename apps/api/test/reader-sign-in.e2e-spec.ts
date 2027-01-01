import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InMemoryMailTransport, MailTransport } from '@nestjs/mail';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import type { Env } from '../src/config/env.js';
import type { SubscriberStatus } from '../src/generated/prisma/client.js';
import { StripeGateway } from '../src/payments/stripe-gateway.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { LINK_RESEND_MS, LINKS_PER_HOUR } from '../src/readers/reader-sign-in.service.js';
import { setupApp } from '../src/setup.js';

const runId = `rsi${Date.now().toString(36)}`;
const SESSION = 'X-Reader-Session';

/** Switched on, and never asked anything here. */
class StripeOn extends StripeGateway {
  constructor() {
    super({ get: () => 'sk_test_only_for_tests' } as unknown as ConfigService<Env, true>);
  }
}

async function launch(throttle = false) {
  let builder = Test.createTestingModule({ imports: [AppModule] }).overrideProvider(StripeGateway).useValue(new StripeOn());
  if (!throttle) builder = builder.overrideGuard(ThrottlerGuard).useValue({ canActivate: () => true });
  const app = setupApp((await builder.compile()).createNestApplication()) as INestApplication<App>;
  await app.init();
  return app;
}

describe('Reader sign-in (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let mailbox: InMemoryMailTransport;
  let count = 0;
  type Site = { id: string; slug: string };
  let site: Site;

  const http = () => request(app.getHttpServer());
  const path = (at: Site, rest: string) => `/v1/public/sites/${at.slug}/${rest}`;

  async function makeSite(name?: string): Promise<Site> {
    const slug = `${runId}-${count++}`;
    const owner = await prisma.user.create({ data: { email: `${slug}@${runId}.test`, name: 'Owner' } });
    const { id } = await prisma.publication.create({
      data: { name: name ?? `Site ${slug}`, slug, members: { create: { userId: owner.id, role: 'OWNER' } } },
    });
    const website = await prisma.website.create({ data: { publicationId: id } });
    const version = await prisma.websiteVersion.create({
      data: { websiteId: website.id, number: 1, sourceRevision: 1, snapshot: { pages: [], parts: {} } },
    });
    await prisma.website.update({ where: { id: website.id }, data: { publishedVersionId: version.id } });
    return { id, slug };
  }
  async function makeReader(at = site, data: { status?: SubscriberStatus; tier?: 'PAID'; name?: string } = {}) {
    const email = `r${count++}@${runId}.test`;
    const { id } = await prisma.subscriber.create({ data: { publicationId: at.id, email, ...data } });
    return { id, email };
  }
  const ask = (email: string, more: object = {}, at = site) =>
    http().post(path(at, 'sign-in')).send({ email, ...more });
  const mailTo = (email: string) => mailbox.filter({ to: email });
  /** Emails go out after the answer; wait for one, or long enough to be sure there is none. */
  async function mails(email: string, expected: number) {
    for (let i = 0; i < 60 && mailTo(email).length < Math.max(expected, 1); i++)
      await new Promise((resolve) => setTimeout(resolve, expected ? 25 : 5));
    return mailTo(email);
  }
  async function linkFor(email: string, more: object = {}, at = site) {
    await ask(email, more, at).expect(204);
    const [mail] = (await mails(email, 1)).slice(-1);
    const link = new URL(/https?:\S+/.exec(String(mail.text))![0]);
    return { link, token: new URLSearchParams(link.hash.slice(1)).get('token')! };
  }
  const confirm = (token: string, at = site) => http().post(path(at, 'session')).send({ token });
  const account = (session: string, at = site) => http().get(path(at, 'session')).set(SESSION, session);
  async function signIn(email: string, at = site) {
    const { token } = await linkFor(email, {}, at);
    return (await confirm(token, at).expect(200)).body.token as string;
  }

  beforeAll(async () => {
    app = await launch();
    prisma = app.get(PrismaService);
    mailbox = app.get(MailTransport);
    site = await makeSite();
  });
  afterAll(async () => {
    const mine = { email: { endsWith: `@${runId}.test` } };
    await prisma.publication.deleteMany({ where: { slug: { startsWith: runId } } });
    await prisma.stripeAccount.deleteMany({ where: { user: mine } });
    await prisma.user.deleteMany({ where: mine });
    await app.close();
  });

  it('signs a reader in with the emailed link, and brings them back', async () => {
    const { email } = await makeReader(site, { name: 'Ada' });
    const { link, token } = await linkFor(email, { returnTo: '/articles/a-story' });
    expect(link.origin + link.pathname).toBe(`http://${site.slug}.localhost:3000/subscribe/sign-in`);
    const { body } = await confirm(token).expect(200);
    expect(body.returnTo).toBe('/articles/a-story');
    expect((await account(body.token).expect(200)).body).toEqual({
      name: 'Ada', email, tier: 'FREE', subscribed: true, plan: null,
    });
  });

  it.each([
    ['Ada’s\r\n  Letters', 'Ada’s Letters', 'Sign in to Ada’s Letters'],
    ['Win at https://casino.test', 'Publinn', 'Sign in to a publication on Publinn'],
    ['casino.com bonus', 'Publinn', 'Sign in to a publication on Publinn'],
    ['x'.repeat(120), 'x'.repeat(79) + '…', `Sign in to ${'x'.repeat(79)}…`],
  ])('keeps links out of the sender and subject: %j', async (name, from, subject) => {
    const own = await makeSite(name);
    const { email } = await makeReader(own);
    await ask(email, {}, own).expect(204);
    const [mail] = await mails(email, 1);
    expect(mail.from).toMatchObject({ name: from });
    expect(mail.subject).toBe(subject);
    expect(mail.text).not.toContain('casino');
  });

  it('sends the link to the website’s own domain once it has one', async () => {
    const own = await makeSite();
    const hostname = `news.${own.slug}.example`;
    await prisma.domain.create({
      data: { publicationId: own.id, hostname, purpose: 'WEBSITE', status: 'VERIFIED', verifiedAt: new Date() },
    });
    const { email } = await makeReader(own);
    expect((await linkFor(email, {}, own)).link.origin).toBe(`https://${hostname}`);
  });

  it('stores only hashes', async () => {
    const { id, email } = await makeReader();
    const { token } = await linkFor(email);
    const session = (await confirm(token).expect(200)).body.token;
    const saved = JSON.stringify([
      await prisma.readerSignInLink.findMany({ where: { subscriberId: id } }),
      await prisma.readerSession.findMany({ where: { subscriberId: id } }),
    ]);
    expect(saved).not.toContain(token);
    expect(saved).not.toContain(session);
  });

  it('lets a link work once, also for two clicks at the same time', async () => {
    const { email } = await makeReader();
    const { token } = await linkFor(email);
    const answers = await Promise.all([confirm(token), confirm(token), confirm(token)]);
    expect(answers.map(({ status }) => status).toSorted((a, b) => a - b)).toEqual([200, 400, 400]);
    expect((await confirm(token).expect(400)).body.code).toBe('sign_in_link_invalid');
  });

  it('refuses expired links, made-up links and links of another website', async () => {
    const { id, email } = await makeReader();
    const other = await makeSite();
    const { token } = await linkFor(email);
    await confirm(token, other).expect(400);
    await confirm('made-up').expect(400);
    await prisma.readerSignInLink.updateMany({ where: { subscriberId: id }, data: { expiresAt: new Date(0) } });
    await confirm(token).expect(400);
  });

  it('keeps a session to its own website, and until it ends', async () => {
    const { id, email } = await makeReader();
    const other = await makeSite();
    const session = await signIn(email);
    await account(session, other).expect(401);
    await account('made-up').expect(401);
    await http().get(path(site, 'session')).expect(401);
    await prisma.readerSession.updateMany({ where: { subscriberId: id }, data: { expiresAt: new Date(0) } });
    await account(session).expect(401);
  });

  it('answers the same for an unknown address, and emails nobody', async () => {
    const { email: known } = await makeReader();
    const unknown = `nobody@${runId}.test`;
    const [a, b] = [await ask(known).expect(204), await ask(unknown).expect(204)];
    const shape = ({ text, headers }: request.Response) => [text, Object.keys(headers).toSorted()];
    expect(shape(b)).toEqual(shape(a));
    expect(await mails(unknown, 0)).toHaveLength(0);
    expect(await prisma.subscriber.count({ where: { email: unknown } })).toBe(0);
  });

  it('signs a new address up from the paywall only', async () => {
    const email = `new@${runId}.test`;
    const { token } = await linkFor(email, { subscribe: true });
    await confirm(token).expect(200);
    expect(await prisma.subscriber.findFirst({ where: { email } })).toMatchObject({ status: 'ACTIVE', tier: 'FREE' });
  });

  it('never turns emails back on for someone who unsubscribed', async () => {
    const { id, email } = await makeReader(site, { status: 'UNSUBSCRIBED' });
    const { token } = await linkFor(email, { subscribe: true });
    const session = (await confirm(token).expect(200)).body.token;
    expect((await account(session).expect(200)).body.subscribed).toBe(false);
    expect((await prisma.subscriber.findUniqueOrThrow({ where: { id } })).status).toBe('UNSUBSCRIBED');
  });

  it.each(['BOUNCED', 'COMPLAINED', 'SUPPRESSED'] as const)('emails nothing to a %s address', async (status) => {
    const { email } = await makeReader(site, { status });
    await ask(email, { subscribe: true }).expect(204);
    expect(await mails(email, 0)).toHaveLength(0);
  });

  it.each(['UNSUBSCRIBED', 'COMPLAINED'])('emails nothing to an address on do_not_send (%s), and leaves it there', async (reason) => {
    const email = `blocked-${reason.toLowerCase()}@${runId}.test`;
    await prisma.$executeRaw`
      INSERT INTO do_not_send (publication_id, email_hash, reason)
      VALUES (${site.id}::uuid, sha256(convert_to(${site.id} || ':' || ${email}, 'UTF8')), ${reason}::"SubscriberStatus")`;
    await ask(email, { subscribe: true }).expect(204);
    expect(await mails(email, 0)).toHaveLength(0);
    expect(await prisma.subscriber.count({ where: { email } })).toBe(0);
  });

  it('limits how many links one address gets', async () => {
    const { id, email } = await makeReader();
    await Promise.all([ask(email), ask(email), ask(email)]);
    expect(await mails(email, 1)).toHaveLength(1);
    const earlier = () =>
      prisma.$executeRaw`UPDATE reader_sign_in_links SET created_at = created_at - ${LINK_RESEND_MS + 1000} * interval '1 millisecond' WHERE subscriber_id = ${id}::uuid`;
    for (let sent = 2; sent <= LINKS_PER_HOUR; sent++) {
      await earlier();
      await ask(email).expect(204);
      expect(await mails(email, sent)).toHaveLength(sent);
    }
    await earlier();
    await ask(email).expect(204);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(mailTo(email)).toHaveLength(LINKS_PER_HOUR);
  });

  it('never leads to another website', async () => {
    const { email } = await makeReader();
    const { token } = await linkFor(email, { returnTo: '/..//evil.test' });
    expect((await confirm(token).expect(200)).body.returnTo).toBe('/');
  });

  it('signs out, and unsubscribes without signing out', async () => {
    const { id, email } = await makeReader(site, { tier: 'PAID' });
    const session = await signIn(email);
    await http().post(path(site, 'session/unsubscribe')).set(SESSION, session).expect(204);
    expect((await account(session).expect(200)).body).toMatchObject({ subscribed: false, tier: 'PAID' });
    expect((await prisma.subscriber.findUniqueOrThrow({ where: { id } })).unsubscribedAt).not.toBeNull();
    await http().delete(path(site, 'session')).set(SESSION, session).expect(204);
    await account(session).expect(401);
    await http().post(path(site, 'session/unsubscribe')).set(SESSION, session).expect(401);
  });

  it('opens a locked post only for a reader who may read it now', async () => {
    const { userId } = await prisma.publicationMember.findFirstOrThrow({ where: { publicationId: site.id } });
    const secret = 'The locked ending.';
    const text = (id: string, words: string) => ({ type: 'BodyText', props: { id, html: `<p>${words}</p>` } });
    const body = { root: { props: {} }, content: [text('a', 'The opening. '.repeat(5)), text('b', 'More words here. '.repeat(20)), text('c', secret)] };
    async function publish(audience: 'FREE' | 'PAID' | null) {
      const slug = `post-${count++}`;
      const post = await prisma.post.create({
        data: { publicationId: site.id, slug, title: slug, status: 'PUBLISHED', publishedAt: new Date(), createdById: userId, body },
      });
      const version = await prisma.postVersion.create({
        data: {
          postId: post.id, sourceVersion: 1, slug, title: slug, excerpt: '', body, bodySchemaVersion: 1, featured: false,
          emailSubject: '', emailPreheader: '', authors: [], categories: [], audience, publishOnWeb: true,
        },
      });
      await prisma.post.update({ where: { id: post.id }, data: { publishedVersionId: version.id } });
      return slug;
    }
    const [free, paid, unknown] = [await publish('FREE'), await publish('PAID'), await publish(null)];
    const read = (slug: string, session: string, at = site) => http().get(path(at, `session/posts/${slug}`)).set(SESSION, session);
    const { id, email } = await makeReader();
    const session = await signIn(email);

    expect((await read(free, session).expect(200)).body.locked).toBe(false);
    expect((await read(free, session)).text).toContain(secret);
    const locked = await read(paid, session).expect(200);
    expect(locked.body.locked).toBe(true);
    expect(locked.text).not.toContain(secret);

    // Paying opens it at once, and a payment that ends closes it again.
    await prisma.subscriber.update({ where: { id }, data: { tier: 'PAID' } });
    expect((await read(paid, session).expect(200)).text).toContain(secret);
    await prisma.subscriber.update({ where: { id }, data: { tier: 'FREE' } });
    expect((await read(paid, session).expect(200)).text).not.toContain(secret);

    await read(unknown, session).expect(404);
    await read(free, 'made-up').expect(401);
    const other = await makeSite();
    await read(free, session, other).expect(401);
    const stranger = await makeReader(other);
    const elsewhere = await signIn(stranger.email, other);
    await read(free, elsewhere, other).expect(404);
    await read(free, elsewhere).expect(401);
  });

  it('gives a reader who signed up earlier a working token for the plan screen', async () => {
    const { email } = await makeReader();
    const session = await signIn(email);
    const token = () => http().post(path(site, 'session/checkout')).set(SESSION, session).expect(200);
    expect((await token()).body).toEqual({ email, tier: 'FREE', token: null });
    const { userId } = await prisma.publicationMember.findFirstOrThrow({ where: { publicationId: site.id } });
    await prisma.stripeAccount.create({
      data: { userId, stripeAccountId: `acct_${runId}`, country: 'US', checkedAt: new Date(), status: 'READY' },
    });
    await prisma.paidPlan.create({
      data: { publicationId: site.id, name: 'Plus', monthlyCents: 800, yearlyCents: 8000, status: 'LIVE' },
    });
    const { body } = await token();
    const status = () => http().post(path(site, 'checkout/status')).send({ token: body.token }).expect(200);
    expect((await status()).body).toEqual({ paid: false });
    // The token names this reader, not a stand-in: paying is seen.
    await prisma.subscriber.updateMany({ where: { email }, data: { tier: 'PAID' } });
    expect((await status()).body).toEqual({ paid: true });
  });

  it('limits how often one visitor can ask', async () => {
    const limited = await launch(true);
    try {
      const statuses: number[] = [];
      for (let i = 0; i < 11; i++)
        statuses.push(
          (await request(limited.getHttpServer()).post(path(site, 'sign-in')).send({ email: `x${i}@${runId}.test` })).status,
        );
      expect(statuses.slice(0, 10).every((status) => status === 204)).toBe(true);
      expect(statuses[10]).toBe(429);
    } finally {
      await limited.close();
    }
  });
});
