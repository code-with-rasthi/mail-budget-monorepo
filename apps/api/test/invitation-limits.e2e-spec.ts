import { createHash } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { InMemoryMailTransport, MailTransport } from '@nestjs/mail';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { TokenService } from '../src/auth/token.service.js';
import {
  INVITATION_RESEND_MS,
  MAX_INVITATIONS_PER_ADDRESS,
  MAX_INVITATIONS_PER_PUBLICATION,
} from '../src/members/invitations.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';

const runId = `inv${Date.now().toString(36)}`;
const NOWHERE = '00000000-0000-4000-8000-000000000000';

// The real limits are on: each test uses an account of its own.
describe('Limits on invitations and other signed-in routes (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let mailbox: InMemoryMailTransport;
  let count = 0;

  const address = () => `p${count++}@${runId}.test`;

  async function makeUser() {
    const { id, email } = await prisma.user.create({
      data: { email: address() },
    });
    const { id: sessionId } = await prisma.session.create({
      data: {
        userId: id,
        refreshTokenHash: `${runId}-${id}`,
        expiresAt: new Date(Date.now() + 60 * 60_000),
      },
    });
    const cookie = `mb_access=${await app.get(TokenService).signAccessToken({ id, sessionId })}`;
    return {
      id,
      email,
      post: (url: string, body: object = {}) =>
        request(app.getHttpServer()).post(url).set('Cookie', cookie).send(body),
    };
  }
  type User = Awaited<ReturnType<typeof makeUser>>;

  async function makePublication(owner: User) {
    const { id } = await prisma.publication.create({
      data: {
        name: 'Team',
        slug: `${runId}-${count++}`,
        members: { create: { userId: owner.id, role: 'OWNER' } },
      },
    });
    return {
      id,
      base: `/v1/publications/${id}`,
      invite: (email: string, sendEmail = true) =>
        owner.post(`/v1/publications/${id}/invitations`, { email, sendEmail }),
    };
  }
  const setup = async () => {
    const owner = await makeUser();
    return { owner, publication: await makePublication(owner) };
  };
  /** Invitations made earlier today, outside the one-minute wait. */
  const earlier = (
    publicationId: string,
    invitedById: string | null,
    emails: string[],
    ago = 60 * 60_000,
  ) =>
    prisma.invitation.createMany({
      data: emails.map((email) => ({
        publicationId,
        invitedById,
        email,
        role: 'WRITER' as const,
        tokenHash: `${runId}-${count++}`,
        createdAt: new Date(Date.now() - ago),
        expiresAt: new Date(Date.now() + 60 * 60_000),
      })),
    });
  const many = (length: number) => Array.from({ length }, address);

  beforeAll(async () => {
    const testing = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = setupApp(testing.createNestApplication()) as INestApplication<App>;
    await app.init();
    prisma = app.get(PrismaService);
    mailbox = app.get(MailTransport);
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

  it('emails an address once a minute, and keeps the first link when it refuses', async () => {
    const { publication } = await setup();
    const email = address();
    const { body: first } = await publication.invite(email).expect(201);
    expect(first.emailSent).toBe(true);
    expect((await publication.invite(email).expect(429)).body.code).toBe(
      'invitation_wait',
    );
    expect(mailbox.filter({ to: email })).toHaveLength(1);
    expect(
      await prisma.invitation.findUnique({ where: { id: first.id } }),
    ).toMatchObject({ revokedAt: null });

    await prisma.invitation.update({
      where: { id: first.id },
      data: { createdAt: new Date(Date.now() - INVITATION_RESEND_MS - 1000) },
    });
    await publication.invite(email).expect(201);
    expect(mailbox.filter({ to: email })).toHaveLength(2);
  });

  it('sends one email when two requests arrive together', async () => {
    const { publication } = await setup();
    const email = address();
    const answers = await Promise.all([
      publication.invite(email),
      publication.invite(email),
    ]);
    expect(
      answers.map(({ status }) => status).toSorted((a, b) => a - b),
    ).toEqual([201, 429]);
    expect(mailbox.filter({ to: email })).toHaveLength(1);
  });

  it('caps emails per publication each day, and still makes links to share', async () => {
    const { publication } = await setup();
    await earlier(
      publication.id,
      null,
      many(MAX_INVITATIONS_PER_PUBLICATION - 1),
    );
    await publication.invite(address()).expect(201);
    const email = address();
    expect((await publication.invite(email).expect(429)).body.code).toBe(
      'invitation_limit',
    );
    expect(mailbox.filter({ to: email })).toHaveLength(0);
    await publication.invite(email, false).expect(201);
  });

  it('forgets invitations after a day', async () => {
    const { publication } = await setup();
    await earlier(
      publication.id,
      null,
      many(MAX_INVITATIONS_PER_PUBLICATION),
      25 * 60 * 60_000,
    );
    await publication.invite(address()).expect(201);
  });

  it('gives a sender no new allowance with another publication', async () => {
    const { owner, publication } = await setup();
    await earlier(
      publication.id,
      owner.id,
      many(MAX_INVITATIONS_PER_PUBLICATION),
    );
    const another = await makePublication(owner);
    expect((await another.invite(address()).expect(429)).body.code).toBe(
      'invitation_limit',
    );
  });

  it('caps emails to one address over all publications', async () => {
    const { publication } = await setup();
    const email = address();
    await earlier(
      publication.id,
      null,
      Array<string>(MAX_INVITATIONS_PER_ADDRESS).fill(email),
    );
    const other = await setup();
    expect((await other.publication.invite(email).expect(429)).body.code).toBe(
      'invitation_limit',
    );
  });

  it('never emails an address that bounced or complained', async () => {
    const { publication } = await setup();
    const other = await setup();
    const [receiver, reader, removedReader, unsubscribed] = many(4);
    await prisma.formReceiver.create({
      data: {
        publicationId: other.publication.id,
        email: receiver,
        blockedReason: 'COMPLAINED',
        blockedAt: new Date(),
      },
    });
    await prisma.subscriber.createMany({
      data: [
        { publicationId: publication.id, email: reader, status: 'BOUNCED' },
        {
          publicationId: publication.id,
          email: unsubscribed,
          status: 'UNSUBSCRIBED',
        },
      ],
    });
    await prisma.doNotSend.create({
      data: {
        publicationId: publication.id,
        emailHash: createHash('sha256')
          .update(`${publication.id}:${removedReader}`)
          .digest(),
        reason: 'COMPLAINED',
      },
    });
    for (const email of [receiver, reader, removedReader]) {
      expect((await publication.invite(email).expect(409)).body.code).toBe(
        'invitation_address_blocked',
      );
      expect(mailbox.filter({ to: email })).toHaveLength(0);
      await publication.invite(email, false).expect(201);
    }
    // Leaving the newsletter says nothing about joining the team.
    await publication.invite(unsubscribed).expect(201);
  });

  it('limits requests for each person', async () => {
    const { owner, publication } = await setup();
    const other = await setup();
    const token = 'x'.repeat(30);
    for (const [url, body, limit] of [
      [`${publication.base}/invitations`, { email: 'bad' }, 10],
      [`${publication.base}/imports`, {}, 10],
      [`${publication.base}/assets/uploads`, {}, 60],
      [`${publication.base}/assets/${NOWHERE}/complete`, {}, 60],
      ['/v1/invitations/verification', { token }, 5],
      ['/v1/invitations/accept', { token }, 10],
    ] as const) {
      for (let i = 0; i < limit; i++)
        expect((await owner.post(url, body)).status, url).not.toBe(429);
      const refused = await owner.post(url, body).expect(429);
      expect(refused.body.code, url).toBe('rate_limited');
      // Someone else on the same network can go on.
      const theirs = url.replace(publication.base, other.publication.base);
      expect((await other.owner.post(theirs, body)).status, url).not.toBe(429);
    }
  });
});
