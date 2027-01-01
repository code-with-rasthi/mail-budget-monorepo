import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InMemoryMailTransport, MailTransport } from '@nestjs/mail';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { EmailEventsService } from '../src/email/email-events.service.js';
import { FormNotificationsService } from '../src/forms/form-notifications.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';

const root = join(import.meta.dirname, '..');
const name = `gap_${Date.now().toString(36)}`;
const TABLES = [
  'form_email_settings',
  'form_receivers',
  'form_receiver_confirmations',
  'form_email_checks',
  'form_notifications',
];

/** A client for a given database, made the way the app makes its own. */
const connect = (url: string) =>
  new PrismaService({ get: () => url } as unknown as ConstructorParameters<
    typeof PrismaService
  >[0]);

/**
 * A deploy starts the new code about 1.5 minutes before the migration runs. This starts
 * the API on a database without this feature's tables, then runs the migration.
 */
describe('Contact form emails before their migration (e2e)', () => {
  let admin: PrismaService;
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let worker: FormNotificationsService;
  let cookie: string;
  let base: string;
  let formId: string;

  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    const probe = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    const url = new URL(probe.get(ConfigService).get<string>('DATABASE_URL')!);
    await probe.close();
    admin = connect(url.href);
    await admin.$executeRawUnsafe(`CREATE DATABASE ${name}`);
    url.pathname = `/${name}`;
    await promisify(execFile)(
      join(root, 'node_modules/.bin/prisma'),
      ['migrate', 'deploy'],
      { cwd: root, env: { ...process.env, DATABASE_URL: url.href } },
    );
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .overrideProvider(PrismaService)
      .useFactory({ factory: () => connect(url.href) })
      .compile();
    prisma = moduleRef.get(PrismaService);
    await prisma.$executeRawUnsafe(`DROP TABLE ${TABLES.join(', ')}`);
    await prisma.$executeRawUnsafe('DROP INDEX form_submissions_created_at_idx');
    for (const type of [
      'FormReceiverBlock',
      'FormEmailOutcome',
      'FormNotificationStatus',
    ])
      await prisma.$executeRawUnsafe(`DROP TYPE "${type}"`);
    app = setupApp(moduleRef.createNestApplication({ bodyParser: false }));
    await app.init();
    worker = app.get(FormNotificationsService);

    const signup = await http()
      .post('/v1/auth/signup')
      .send({ email: 'owner@gap.test', password: 'a-long-enough-password' })
      .expect(201);
    await prisma.user.updateMany({ data: { emailVerifiedAt: new Date() } });
    cookie = (signup.headers['set-cookie'] as unknown as string[])
      .find((c) => c.startsWith('mb_access='))!
      .split(';')[0];
    const send = (path: string, data: object) =>
      http().post(path).set('Cookie', cookie).send(data);
    const { body: publication } = await send('/v1/publications', {
      name: 'Gap',
    }).expect(201);
    base = `/v1/publications/${publication.id}`;
    const catalog = await http()
      .get('/v1/templates?kind=website')
      .set('Cookie', cookie)
      .expect(200);
    const { body: site } = await send(`${base}/website/apply-template`, {
      templateId: catalog.body.items.find(
        (t: { catalogKey: string }) => t.catalogKey === 'forma',
      ).id,
    }).expect(200);
    await send(`${base}/website/publish`, { revision: site.revision }).expect(
      200,
    );
    const forms = await http()
      .get(`${base}/forms`)
      .set('Cookie', cookie)
      .expect(200);
    formId = forms.body.items.find(
      (f: { page: { path: string } }) => f.page.path === '/contact',
    ).id;
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await admin?.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin?.$disconnect();
  });

  it('saves answers and keeps running, then emails them once the tables exist', async () => {
    const submit = () =>
      http()
        .post(`/v1/public/forms/${formId}/submissions`)
        .send({
          values: { name: 'Vera', email: 'vera@reader.test', message: 'Hi' },
        });
    await submit().expect(201);
    await worker.drain();
    await worker.drain();
    // Bounces of other emails are still read.
    await app.get(EmailEventsService).record({
      mail: { messageId: 'unknown' },
      eventType: 'Complaint',
    });
    // The messages work; only the receiver list has to wait.
    const inbox = await http()
      .get(`${base}/forms/${formId}/submissions`)
      .set('Cookie', cookie)
      .expect(200);
    expect(inbox.body.items).toHaveLength(1);
    const receivers = await http()
      .get(`${base}/form-receivers`)
      .set('Cookie', cookie)
      .expect(503);
    expect(receivers.body.code).toBe('updating');

    const sql = await readFile(
      join(
        root,
        'prisma/migrations/20261224120000_contact_form_emails/migration.sql',
      ),
      'utf8',
    );
    for (const statement of sql.split(/;\s*\n/).filter((s) => s.trim()))
      await prisma.$executeRawUnsafe(statement);

    await worker.drain();
    const mailbox = app.get(MailTransport) as InMemoryMailTransport;
    expect(mailbox.filter({ to: 'owner@gap.test' })).toHaveLength(1);
    await http()
      .get(`${base}/form-receivers`)
      .set('Cookie', cookie)
      .expect(200);
  }, 30_000);
});
