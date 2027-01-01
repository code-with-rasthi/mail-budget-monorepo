import { INestApplication } from '@nestjs/common';
import {
  InMemoryMailTransport,
  MailConnectionError,
  MailProviderError,
  MailTimeoutError,
  MailTransport,
} from '@nestjs/mail';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { EmailConfig } from '../src/email/email.config.js';
import { EmailEventsService } from '../src/email/email-events.service.js';
import {
  FormNotificationsService,
  MAX_NOTIFICATIONS_PER_HOUR,
} from '../src/forms/form-notifications.service.js';
import {
  MAX_CONFIRMATIONS_PER_ADDRESS,
  MAX_CONFIRMATIONS_PER_PUBLICATION,
} from '../src/forms/form-receivers.service.js';
import type { FormField } from '../src/forms/form-rules.js';
import { MAX_RECEIVERS } from '../src/forms/receiver-rules.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';

const runId = `cfe${Date.now().toString(36)}`;
const at = (name: string) => `${name}@${runId}.test`;

interface TestUser {
  id: string;
  email: string;
  cookie: string;
}
type Receivers = {
  enabled: boolean;
  confirmationSent?: boolean | null;
  items: {
    id: string;
    email: string;
    status: string;
    owner: boolean;
    teamMember: boolean;
  }[];
};
/** A publication with a published website and a contact form. */
interface Site {
  id: string;
  base: string;
  formId: string;
}

const fields: FormField[] = [
  ['name', 'text', 'Your name'],
  ['email', 'email', 'Email'],
  ['message', 'textarea', 'Message'],
].map(([id, type, label]) => ({
  id,
  type: type as FormField['type'],
  label,
  placeholder: '',
  required: id === 'message',
  width: 'full',
  options: [],
}));

describe('Contact form emails (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let mailbox: InMemoryMailTransport;
  let worker: FormNotificationsService;
  let events: EmailEventsService;
  let ada: TestUser; // owner
  let cy: TestUser; // Member
  let dee: TestUser; // Contributor
  let eve: TestUser; // owner of another publication

  const http = () => request(app.getHttpServer());
  const as = (user: TestUser) => ({
    get: (url: string) => http().get(url).set('Cookie', user.cookie),
    post: (url: string, data?: object) =>
      http().post(url).set('Cookie', user.cookie).send(data),
    patch: (url: string, data: object) =>
      http().patch(url).set('Cookie', user.cookie).send(data),
    delete: (url: string) => http().delete(url).set('Cookie', user.cookie),
  });
  const answer = (
    site: Site,
    values: object = { message: 'Hello' },
    { key, trap }: { key?: string; trap?: string } = {},
  ) => {
    const req = http().post(`/v1/public/forms/${site.formId}/submissions`);
    if (key) req.set('Idempotency-Key', key);
    return req.send({ values, ...(trap === undefined ? {} : { trap }) });
  };
  const mailsTo = (email: string, subject = /^New message/) =>
    mailbox.filter({ to: email }).filter((mail) => subject.test(mail.subject));
  const confirmations = (email: string) => mailsTo(email, /^Confirm/);
  const linkToken = (text: string, page: string) => {
    const url = new RegExp(`https?://\\S+/contact-emails/${page}#\\S+`).exec(
      text,
    );
    return new URLSearchParams(new URL(url![0]).hash.slice(1)).get('token')!;
  };
  const publicPost = (action: string, token: string) =>
    http().post(`/v1/public/form-receivers/${action}`).send({ token });
  const confirmLatest = async (email: string) => {
    const mail = confirmations(email).at(-1)!;
    return publicPost('confirm', linkToken(mail.text!, 'confirm'));
  };
  const list = async (site: Site, user = ada) =>
    (await as(user).get(`${site.base}/form-receivers`).expect(200))
      .body as Receivers;
  const receiver = async (site: Site, email: string) =>
    (await list(site)).items.find((item) => item.email === email);
  const add = (site: Site, email: string, user = ada) =>
    as(user).post(`${site.base}/form-receivers`, { email });
  const notifications = (site: Site) =>
    prisma.formNotification.findMany({
      where: { publicationId: site.id },
      orderBy: { createdAt: 'asc' },
    });
  /** Lets the per-minute wait between two confirmation emails pass. */
  const age = (email: string, ms = 61_000) =>
    prisma.$executeRaw`UPDATE form_receiver_confirmations SET created_at = created_at - ${`${ms} milliseconds`}::interval WHERE email = ${email}`;
  /** Due before anything of another test file, so failNext() hits this one. */
  const makeDue = (id: string) =>
    prisma.formNotification.update({
      where: { id },
      data: { nextAttemptAt: new Date(Date.now() - 60 * 60_000) },
    });

  async function signUp(name: string, verified = true): Promise<TestUser> {
    const email = at(name);
    const res = await http()
      .post('/v1/auth/signup')
      .send({ email, password: 'a-long-enough-password', name })
      .expect(201);
    if (verified)
      await prisma.user.update({
        where: { id: res.body.id },
        data: { emailVerifiedAt: new Date() },
      });
    const access = (res.headers['set-cookie'] as unknown as string[]).find(
      (c) => c.startsWith('mb_access='),
    )!;
    return { id: res.body.id, email, cookie: access.split(';')[0] };
  }

  async function newSite(owner: TestUser, name: string): Promise<Site> {
    const { body: publication } = await as(owner)
      .post('/v1/publications', { name: `${runId} ${name}` })
      .expect(201);
    const base = `/v1/publications/${publication.id}`;
    const website = await prisma.website.create({
      data: { publicationId: publication.id },
    });
    const page = await prisma.websitePage.create({
      data: {
        websiteId: website.id,
        type: 'PAGE',
        path: '/contact',
        title: 'Contact us',
        draft: {},
        schemaVersion: 1,
      },
    });
    const form = await prisma.form.create({
      data: {
        publicationId: publication.id,
        websiteId: website.id,
        pageId: page.id,
        blockId: 'contact',
        name: 'Contact form',
      },
    });
    const version = await prisma.formVersion.create({
      data: {
        formId: form.id,
        version: 1,
        definition: JSON.parse(
          JSON.stringify({
            fields,
            submitLabel: 'Send',
            layout: 'stacked',
            theme: {},
          }),
        ),
      },
    });
    await prisma.form.update({
      where: { id: form.id },
      data: { currentVersionId: version.id },
    });
    return { id: publication.id, base, formId: form.id };
  }
  const join = (site: Site, user: TestUser, role: 'EDITOR' | 'WRITER' | 'ADMIN') =>
    prisma.publicationMember.create({
      data: { publicationId: site.id, userId: user.id, role },
    });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = setupApp(moduleRef.createNestApplication());
    await app.init();
    prisma = app.get(PrismaService);
    mailbox = app.get(MailTransport) as InMemoryMailTransport;
    worker = app.get(FormNotificationsService);
    events = app.get(EmailEventsService);
    [ada, cy, dee, eve] = await Promise.all(
      ['ada', 'cy', 'dee', 'eve'].map((name) => signUp(name)),
    );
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

  describe('a new answer', () => {
    let site: Site;
    beforeAll(async () => {
      site = await newSite(ada, 'Letters');
      await join(site, cy, 'EDITOR');
      await join(site, dee, 'WRITER');
    });

    it('is emailed to the Owner without any setup, ready to reply to', async () => {
      expect(await list(site)).toEqual({
        enabled: true,
        max: MAX_RECEIVERS,
        items: [
          {
            id: ada.id,
            email: ada.email,
            status: 'ACTIVE',
            owner: true,
            teamMember: true,
          },
        ],
      });
      const { body } = await answer(site, {
        name: '<b>Vera</b>',
        email: 'vera@reader.test',
        message: 'Line one\nLine two',
      }).expect(201);
      await worker.drain();

      const [mail, ...more] = mailsTo(ada.email);
      expect(more).toEqual([]);
      expect(mail.subject).toBe(`New message: Contact form – ${runId} Letters`);
      expect(mail.from).toMatchObject({
        name: 'Publinn',
        address: `no-reply@${app.get(EmailConfig).platformDomain}`,
      });
      expect(mail.message.replyTo).toMatchObject([
        { address: 'vera@reader.test' },
      ]);
      expect(mail.html).toContain('&lt;b&gt;Vera&lt;/b&gt;');
      expect(mail.html).not.toContain('<b>Vera');
      expect(mail.html).toContain('Line one<br>Line two');
      expect(mail.text).toContain('Contact us');
      expect(mail.text).toContain(
        `/dashboard/messages?publication=${site.id}&form=${site.formId}&message=${body.id}`,
      );
      expect(mail.text).not.toContain('/contact-emails/stop');
      // The dashboard opens exactly that message.
      const opened = await as(cy)
        .get(`${site.base}/forms/${site.formId}/submissions/${body.id}`)
        .expect(200);
      expect(opened.body).toMatchObject({
        id: body.id,
        data: { message: 'Line one\nLine two' },
      });
      // Newsletter statistics don't know about it.
      const sends = await as(ada).get(`${site.base}/email-sends`).expect(200);
      expect(sends.body.sends).toEqual([]);
    });

    it('goes to each receiver separately, once, whatever is repeated', async () => {
      await add(site, cy.email).expect(201);
      mailbox.clear();
      const key = `again-${runId}`;
      await Promise.all(
        Array.from({ length: 4 }, () =>
          answer(site, undefined, { key }).expect((res) => {
            expect([200, 201]).toContain(res.status);
          }),
        ),
      );
      await Promise.all([worker.drain(), worker.drain(), worker.drain()]);
      await answer(site, undefined, { key }).expect(200);
      await worker.drain();
      for (const { email } of [ada, cy]) {
        const mails = mailsTo(email);
        expect(mails).toHaveLength(1);
        expect(mails[0].message.envelope.to).toEqual([email]);
        expect(mails[0].message.replyTo).toEqual([]);
      }
      expect(mailsTo(ada.email)[0].text).not.toContain(cy.email);
    });

    it('fools simple bots: a filled trap field saves and sends nothing', async () => {
      const before = await prisma.formSubmission.count({
        where: { formId: site.formId },
      });
      const res = await answer(site, undefined, { trap: 'spam' }).expect(201);
      expect(res.body).toEqual({
        id: expect.any(String),
        receivedAt: expect.any(String),
      });
      expect(
        await prisma.formSubmission.count({ where: { formId: site.formId } }),
      ).toBe(before);
      await answer(site, undefined, { trap: '' }).expect(201);
      await worker.drain();
    });

    it('is saved while email is down, and sent later', async () => {
      mailbox.clear();
      await as(ada)
        .delete(`${site.base}/form-receivers/${(await receiver(site, cy.email))!.id}`)
        .expect(200);
      await answer(site).expect(201);
      while (await worker.queueNext()) {
        /* until every answer is looked at */
      }
      let row = (await notifications(site)).at(-1)!;
      await makeDue(row.id);
      mailbox.failNext(new MailProviderError({ provider: 'ses', status: 429 }));
      await worker.drain();
      row = (await notifications(site)).at(-1)!;
      expect(row).toMatchObject({ status: 'QUEUED', attempts: 1 });
      expect(row.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
      await worker.drain(); // not due yet
      expect(mailsTo(ada.email)).toHaveLength(0);
      await makeDue(row.id);
      await worker.drain();
      expect(mailsTo(ada.email)).toHaveLength(1);
      expect((await notifications(site)).at(-1)).toMatchObject({
        status: 'SENT',
        attempts: 2,
        error: null,
      });
    });

    it('gives up after five attempts, and never repeats an unclear one', async () => {
      mailbox.clear();
      await answer(site).expect(201);
      while (await worker.queueNext()) {
        /* until every answer is looked at */
      }
      const { id } = (await notifications(site)).at(-1)!;
      for (let i = 0; i < 5; i++) {
        await makeDue(id);
        mailbox.failNext(
          new MailProviderError({ provider: 'ses', status: 429 }),
        );
        await worker.drain();
      }
      expect((await notifications(site)).at(-1)).toMatchObject({
        status: 'FAILED',
        attempts: 5,
      });

      for (const error of [
        new MailTimeoutError('request', 30_000),
        new MailProviderError({ provider: 'ses', status: 503 }),
      ]) {
        await answer(site).expect(201);
        while (await worker.queueNext()) {
          /* until every answer is looked at */
        }
        await makeDue((await notifications(site)).at(-1)!.id);
        mailbox.failNext(error);
        await worker.drain();
        expect((await notifications(site)).at(-1)).toMatchObject({
          status: 'FAILED',
          attempts: 1,
          error: expect.stringContaining('may have been sent'),
        });
      }

      // The process died while sending: it may have gone out.
      const past = new Date(Date.now() - 1000);
      await prisma.formNotification.update({
        where: { id },
        data: { status: 'SENDING', nextAttemptAt: past },
      });
      await worker.drain();
      expect(
        (await notifications(site)).find((row) => row.id === id),
      ).toMatchObject({
        status: 'FAILED',
        error: expect.stringContaining('Interrupted'),
      });
      expect(mailsTo(ada.email)).toHaveLength(0);
    });

    it('is not emailed once it is deleted, or while the switch is off', async () => {
      mailbox.clear();
      const { body } = await answer(site).expect(201);
      await worker.queueNext();
      await as(cy)
        .delete(`${site.base}/forms/${site.formId}/submissions/${body.id}`)
        .expect(204);
      await worker.drain();

      await as(cy)
        .patch(`${site.base}/form-receivers`, { enabled: false })
        .expect(200);
      await answer(site).expect(201);
      await worker.drain();
      const { body: on } = await as(cy)
        .patch(`${site.base}/form-receivers`, { enabled: true })
        .expect(200);
      expect(on.enabled).toBe(true);
      await worker.drain(); // what came in while it was off stays unsent
      expect(mailsTo(ada.email)).toHaveLength(0);
      const inbox = await as(cy)
        .get(`${site.base}/forms/${site.formId}/submissions`)
        .expect(200);
      expect(inbox.body.items.length).toBeGreaterThan(3);
    });

    it('is saved but not emailed over the hourly cap', async () => {
      const flood = await newSite(ada, 'Flood');
      await prisma.formNotification.createMany({
        data: Array.from({ length: MAX_NOTIFICATIONS_PER_HOUR - 1 }, () => ({
          publicationId: flood.id,
          email: ada.email,
          status: 'SENT' as const,
        })),
      });
      mailbox.clear();
      for (let i = 0; i < 3; i++) await answer(flood).expect(201);
      await worker.drain();
      expect(mailsTo(ada.email)).toHaveLength(1);
      const saved = await prisma.formSubmission.findMany({
        where: { formId: flood.formId },
        select: { emailCheck: { select: { outcome: true } } },
        orderBy: { createdAt: 'asc' },
      });
      expect(saved.map((s) => s.emailCheck?.outcome)).toEqual([
        'QUEUED',
        'LIMITED',
        'LIMITED',
      ]);
      // Another publication isn't held back, and an hour later neither is this one.
      await answer(site).expect(201);
      await prisma.formNotification.updateMany({
        where: { publicationId: flood.id },
        data: { createdAt: new Date(Date.now() - 61 * 60_000) },
      });
      await answer(flood).expect(201);
      await worker.drain();
      expect(mailsTo(ada.email)).toHaveLength(3);
    });
  });

  describe('the receiver list', () => {
    let site: Site;
    const desk = at('desk');
    beforeAll(async () => {
      site = await newSite(ada, 'Desk');
      await join(site, cy, 'EDITOR');
      await join(site, dee, 'WRITER');
    });

    it('is for Members and above, and only in their own publication', async () => {
      const routes = (user: TestUser, id: string) => [
        as(user).get(`${site.base}/form-receivers`),
        as(user).patch(`${site.base}/form-receivers`, { enabled: false }),
        add(site, at('x'), user),
        as(user).post(`${site.base}/form-receivers/${id}/confirmation`),
        as(user).delete(`${site.base}/form-receivers/${id}`),
      ];
      for (const route of routes(dee, ada.id)) await route.expect(403);
      for (const route of routes(eve, ada.id)) await route.expect(404);
      await http().get(`${site.base}/form-receivers`).expect(401);
      const theirs = await newSite(eve, 'Eve');
      await as(eve)
        .delete(`${theirs.base}/form-receivers/${ada.id}`)
        .expect(404);
      expect((await list(site, cy)).items).toHaveLength(1);
      expect((await list(site)).enabled).toBe(true);
    });

    it('emails an outside address only after its button is pressed', async () => {
      const { body } = await add(site, ` ${desk.toUpperCase()} `, cy).expect(201);
      expect(body.confirmationSent).toBe(true);
      expect(await receiver(site, desk)).toMatchObject({
        status: 'PENDING',
        owner: false,
        teamMember: false,
      });
      const [mail] = confirmations(desk);
      expect(mail.message.html).toBeUndefined();
      expect(mail.text).toContain(`“${runId} Desk”`);
      const token = linkToken(mail.text!, 'confirm');
      // Only a hash is stored.
      expect(
        JSON.stringify(await prisma.formReceiverConfirmation.findMany()),
      ).not.toContain(token);

      await answer(site).expect(201);
      await worker.drain();
      expect(mailsTo(desk)).toHaveLength(0);

      await http()
        .get(`/v1/public/form-receivers/confirm?token=${token}`)
        .expect(404);
      await publicPost('confirm', 'x'.repeat(43)).expect(400);
      const { body: done } = await publicPost('confirm', token).expect(200);
      expect(done).toEqual({ publicationName: `${runId} Desk` });
      await publicPost('confirm', token).expect(400); // once
      expect((await receiver(site, desk))?.status).toBe('ACTIVE');

      await answer(site).expect(201);
      await worker.drain();
      expect(mailsTo(desk)).toHaveLength(1);
    });

    it('lets an outside receiver stop, and never brings them back quietly', async () => {
      const token = linkToken(mailsTo(desk)[0].text!, 'stop');
      await publicPost('stop', token.replace(/.$/, '')).expect(400);
      await publicPost('stop', token).expect(204);
      const stopped = (await receiver(site, desk))!;
      expect(stopped.status).toBe('STOPPED');
      await as(ada)
        .post(`${site.base}/form-receivers/${stopped.id}/confirmation`)
        .expect(409);
      mailbox.clear();
      await answer(site).expect(201);
      await worker.drain();
      expect(mailsTo(desk)).toHaveLength(0);

      await as(ada)
        .delete(`${site.base}/form-receivers/${stopped.id}`)
        .expect(200);
      expect(await receiver(site, desk)).toBeUndefined();
      await age(desk);
      await add(site, desk).expect(201);
      expect((await receiver(site, desk))?.status).toBe('PENDING');
      await answer(site).expect(201);
      await worker.drain();
      expect(mailsTo(desk)).toHaveLength(0);
      expect((await confirmLatest(desk)).status).toBe(200);
      expect((await receiver(site, desk))?.status).toBe('ACTIVE');
    });

    it('stops at once for an address that is removed', async () => {
      mailbox.clear();
      await answer(site).expect(201);
      await worker.queueNext();
      await as(ada)
        .delete(
          `${site.base}/form-receivers/${(await receiver(site, desk))!.id}`,
        )
        .expect(200);
      await worker.drain();
      expect(mailsTo(desk)).toHaveLength(0);
      expect(mailsTo(ada.email)).toHaveLength(1);
      await as(ada)
        .post(`${site.base}/form-receivers/${ada.id}/confirmation`)
        .expect(409); // nothing to confirm
    });

    it('expires links, and a newer one replaces the older', async () => {
      const late = at('late');
      await add(site, late).expect(201);
      const first = linkToken(confirmations(late)[0].text!, 'confirm');
      const { id } = (await receiver(site, late))!;
      const resend = () =>
        as(ada).post(`${site.base}/form-receivers/${id}/confirmation`);
      expect((await resend().expect(429)).body.code).toBe(
        'receiver_confirmation_wait',
      );
      await age(late);
      await resend().expect(200);
      await publicPost('confirm', first).expect(400);
      await prisma.formReceiverConfirmation.updateMany({
        where: { email: late },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      expect((await confirmLatest(late)).status).toBe(400);
    });

    it('says so when the confirmation could not be sent, and allows another try', async () => {
      const name = at('unsent');
      const refused = new MailConnectionError('refused', {
        cause: Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }),
      } as never);
      // The mailer tries three times.
      for (let i = 0; i < 3; i++) mailbox.failNext(refused);
      const { body } = await add(site, name).expect(201);
      expect(body.confirmationSent).toBe(false);
      const { id } = (await receiver(site, name))!;
      const again = await as(ada)
        .post(`${site.base}/form-receivers/${id}/confirmation`)
        .expect(200);
      expect(again.body.confirmationSent).toBe(true);
      expect(confirmations(name)).toHaveLength(1);
    });

    it('limits the list and the confirmation emails', async () => {
      const full = await newSite(ada, 'Full');
      await prisma.formReceiver.createMany({
        data: Array.from({ length: MAX_RECEIVERS - 1 }, (_, i) => ({
          publicationId: full.id,
          email: at(`full${i}`),
          addedAt: new Date(),
          confirmedAt: new Date(),
        })),
      });
      expect((await add(full, at('one-more')).expect(409)).body.code).toBe(
        'receiver_limit',
      );
      expect((await add(full, at('full0')).expect(409)).body.code).toBe(
        'receiver_exists',
      );
      await add(full, 'not an address').expect(400);

      const link = (email: string, publicationId: string) => ({
        email,
        publicationId,
        expiresAt: new Date(),
        createdAt: new Date(Date.now() - 60 * 60_000),
      });
      // The same stranger, through several publications.
      const target = at('target');
      await prisma.formReceiverConfirmation.createMany({
        data: Array.from({ length: MAX_CONFIRMATIONS_PER_ADDRESS }, () =>
          link(target, full.id),
        ),
      });
      expect((await add(site, target).expect(429)).body.code).toBe(
        'receiver_confirmation_limit',
      );
      expect(await receiver(site, target)).toBeUndefined();

      // Many strangers, through one publication.
      const spam = await newSite(ada, 'Spam');
      await prisma.formReceiverConfirmation.createMany({
        data: Array.from(
          { length: MAX_CONFIRMATIONS_PER_PUBLICATION },
          (_, i) => link(at(`stranger${i}`), spam.id),
        ),
      });
      await add(spam, at('stranger')).expect(429);
      expect(confirmations(at('stranger'))).toHaveLength(0);
    });
  });

  describe('the team', () => {
    it('needs no link for a verified member, and stops when they leave', async () => {
      const site = await newSite(ada, 'Team');
      await join(site, cy, 'EDITOR');
      await join(site, dee, 'WRITER');
      for (const { email } of [cy, dee]) {
        const { body } = await add(site, email).expect(201);
        expect(body.confirmationSent).toBeNull();
        expect(await receiver(site, email)).toMatchObject({
          status: 'ACTIVE',
          teamMember: true,
        });
      }
      mailbox.clear();
      await answer(site).expect(201);
      await worker.drain();
      expect(mailsTo(cy.email)).toHaveLength(1);
      // A Contributor can't open the list, so the email has a link to stop.
      const [toDee] = mailsTo(dee.email);
      await publicPost('stop', linkToken(toDee.text!, 'stop')).expect(204);

      // Suspended after the email was queued, then removed.
      await answer(site).expect(201);
      await worker.queueNext();
      await as(ada)
        .patch(`${site.base}/members/${cy.id}`, { status: 'SUSPENDED' })
        .expect(200);
      await worker.drain();
      await as(ada).delete(`${site.base}/members/${cy.id}`).expect(204);
      await answer(site).expect(201);
      await worker.drain();
      expect(mailsTo(cy.email)).toHaveLength(1);
      expect(mailsTo(dee.email)).toHaveLength(1);
      expect(await receiver(site, cy.email)).toMatchObject({
        status: 'PENDING',
        teamMember: false,
      });
    });

    it('ends a confirmation someone gave as a member, and their unused link', async () => {
      const site = await newSite(ada, 'Unverified');
      const [fay, gus] = await Promise.all([
        signUp('fay', false),
        signUp('gus', false),
      ]);
      for (const user of [fay, gus]) {
        await join(site, user, 'EDITOR');
        await add(site, user.email).expect(201);
        expect((await receiver(site, user.email))?.status).toBe('PENDING');
      }
      await confirmLatest(fay.email);
      expect((await receiver(site, fay.email))?.status).toBe('ACTIVE');
      // Confirming the address for messages doesn't verify the account.
      expect(
        (await prisma.user.findUniqueOrThrow({ where: { id: fay.id } }))
          .emailVerifiedAt,
      ).toBeNull();
      for (const user of [fay, gus])
        await as(ada).delete(`${site.base}/members/${user.id}`).expect(204);
      expect((await confirmLatest(gus.email)).status).toBe(400);
      for (const user of [fay, gus])
        expect((await receiver(site, user.email))?.status).toBe('PENDING');
    });

    it('follows an ownership transfer, unless the Owner was taken off', async () => {
      const site = await newSite(ada, 'Handover');
      await join(site, cy, 'ADMIN');
      await as(ada)
        .post(`${site.base}/transfer-ownership`, { userId: cy.id })
        .expect(200);
      expect((await list(site)).items).toMatchObject([
        { email: cy.email, owner: true, status: 'ACTIVE' },
      ]);

      await as(cy).delete(`${site.base}/form-receivers/${cy.id}`).expect(200);
      expect((await list(site)).items).toEqual([]);
      await as(cy)
        .post(`${site.base}/transfer-ownership`, { userId: ada.id })
        .expect(200);
      expect((await list(site)).items).toEqual([]);
      mailbox.clear();
      await answer(site).expect(201);
      await worker.drain();
      expect(mailbox.mails).toHaveLength(0);
      // Only adding an address brings it back.
      await add(site, ada.email).expect(201);
      expect((await list(site)).items).toMatchObject([
        { email: ada.email, status: 'ACTIVE' },
      ]);
    });

    it('asks an Owner with an unverified address once, at the first message', async () => {
      const hal = await signUp('hal', false);
      const site = await newSite(hal, 'Fresh');
      expect((await list(site, hal)).items).toMatchObject([
        { email: hal.email, status: 'PENDING', owner: true },
      ]);
      await answer(site).expect(201);
      await answer(site).expect(201);
      await worker.drain();
      expect(confirmations(hal.email)).toHaveLength(1);
      expect(mailsTo(hal.email)).toHaveLength(0);
      expect((await confirmLatest(hal.email)).status).toBe(200);
      await answer(site).expect(201);
      await worker.drain();
      expect(mailsTo(hal.email)).toHaveLength(1);
    });
  });

  it('stops emailing an address that bounced or complained, for good', async () => {
    const site = await newSite(ada, 'Bounces');
    const [bad, angry] = [at('bad'), at('angry')];
    for (const email of [bad, angry]) await add(site, email).expect(201);
    await confirmLatest(angry);
    await answer(site).expect(201);
    await worker.drain();
    const rows = await notifications(site);
    const idFor = (email: string) =>
      rows.find((row) => row.email === email)!.messageId!;
    const soft = { eventType: 'Bounce', bounce: { bounceType: 'Transient' } };
    const hard = { eventType: 'Bounce', bounce: { bounceType: 'Permanent' } };
    const { messageId } = await prisma.formReceiverConfirmation.findFirstOrThrow({
      where: { email: bad },
    });
    await events.record({ mail: { messageId: idFor(ada.email) }, ...soft });
    expect((await receiver(site, ada.email))?.status).toBe('ACTIVE');
    // The Owner has no stored row until now; the other one never got past the confirmation.
    await events.record({ mail: { messageId: idFor(ada.email) }, ...hard });
    await events.record({ mail: { messageId: messageId! }, ...hard });
    await events.record({
      mail: { messageId: idFor(angry) },
      eventType: 'Complaint',
    });
    expect(
      (await list(site)).items.map(({ status }) => status),
    ).toEqual(['BOUNCED', 'BOUNCED', 'COMPLAINED']);
    mailbox.clear();
    await answer(site).expect(201);
    await worker.drain();
    expect(mailbox.mails).toHaveLength(0);

    const { id } = (await receiver(site, angry))!;
    await as(ada).delete(`${site.base}/form-receivers/${id}`).expect(200);
    await age(angry);
    expect((await add(site, angry).expect(409)).body.code).toBe(
      'receiver_blocked',
    );
    expect(await receiver(site, angry)).toBeUndefined();
    // Nor may another publication write to it.
    const other = await newSite(ada, 'Second');
    await add(other, angry).expect(409);
    expect(mailbox.mails).toHaveLength(0);
  });
});
