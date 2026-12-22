import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { InvitationMailer } from '../src/members/invitation-mailer.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';

// Everything this suite creates is tagged with runId and deleted afterwards.
const runId = `t${Date.now().toString(36)}`;
const emailFor = (name: string) => `${name}@${runId}.test`;

interface TestUser {
  id: string;
  email: string;
  cookie: string;
}

describe('Publications, members, invitations and authors (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const sendMail = vi.fn<(to: string, subject: string, text: string) => Promise<void>>();

  const as = (user: TestUser) => ({
    get: (url: string) =>
      request(app.getHttpServer()).get(url).set('Cookie', user.cookie),
    post: (url: string, body?: object) =>
      request(app.getHttpServer())
        .post(url)
        .set('Cookie', user.cookie)
        .send(body),
    patch: (url: string, body: object) =>
      request(app.getHttpServer())
        .patch(url)
        .set('Cookie', user.cookie)
        .send(body),
    delete: (url: string) =>
      request(app.getHttpServer()).delete(url).set('Cookie', user.cookie),
  });

  async function signUp(name: string): Promise<TestUser> {
    const res = await request(app.getHttpServer())
      .post('/v1/auth/signup')
      .send({ email: emailFor(name), password: 'a-long-enough-password', name })
      .expect(201);
    const access = (res.headers['set-cookie'] as unknown as string[]).find(
      (c) => c.startsWith('mb_access='),
    )!;
    return {
      id: res.body.id,
      email: emailFor(name),
      cookie: access.split(';')[0],
    };
  }

  /** Owner invites `user` with `role`, and `user` accepts. */
  async function addMember(
    owner: TestUser,
    publicationId: string,
    user: TestUser,
    role: string,
  ) {
    await prisma.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() } });
    const invite = await as(owner)
      .post(`/v1/publications/${publicationId}/invitations`, {
        email: user.email,
        role,
      })
      .expect(201);
    const token = new URL(invite.body.acceptUrl).pathname.split('/').pop();
    await as(user).post('/v1/invitations/accept', { token }).expect(200);
  }

  let ada: TestUser; // owner
  let bob: TestUser; // will be admin
  let cy: TestUser; // will be editor
  let dee: TestUser; // will be writer
  let eve: TestUser; // outsider
  let pub: { id: string; slug: string };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideGuard(ThrottlerGuard)
      .useValue({ canActivate: () => true })
      .overrideProvider(InvitationMailer)
      .useValue({ available: true, send: sendMail })
      .compile();
    app = setupApp(moduleRef.createNestApplication());
    await app.init();
    prisma = app.get(PrismaService);
    [ada, bob, cy, dee, eve] = await Promise.all(
      ['ada', 'bob', 'cy', 'dee', 'eve'].map(signUp),
    );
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

  describe('publications', () => {
    it('creates a publication with the caller as owner and an author profile', async () => {
      const res = await as(ada)
        .post('/v1/publications', { name: `${runId} Café Weekly` })
        .expect(201);
      expect(res.body).toMatchObject({
        name: `${runId} Café Weekly`,
        slug: `${runId}-cafe-weekly`,
        role: 'OWNER',
        brandColor: '#2F5BEA',
        timezone: 'UTC',
      });
      expect(res.body.permissions).toContain('publication.delete');
      expect(res.body.onboardingCompletedAt).toBeNull();
      pub = res.body;

      const authors = await as(ada)
        .get(`/v1/publications/${pub.id}/authors`)
        .expect(200);
      expect(authors.body.items).toEqual([
        expect.objectContaining({ userId: ada.id, displayName: 'ada' }),
      ]);
    });

    it('picks the next free slug when the generated one is taken', async () => {
      const res = await as(ada)
        .post('/v1/publications', { name: `${runId} Café Weekly` })
        .expect(201);
      expect(res.body.slug).toBe(`${runId}-cafe-weekly-2`);
    });

    it('rejects a taken, reserved or malformed explicit slug', async () => {
      const taken = await as(eve)
        .post('/v1/publications', { name: 'Mine', slug: pub.slug })
        .expect(409);
      expect(taken.body).toMatchObject({
        code: 'slug_taken',
        fieldErrors: [{ path: 'slug' }],
      });

      const reserved = await as(eve)
        .post('/v1/publications', { name: 'Mine', slug: 'admin' })
        .expect(400);
      expect(reserved.body.code).toBe('slug_reserved');

      const bad = await as(eve)
        .post('/v1/publications', { name: 'Mine', slug: 'Not OK!' })
        .expect(400);
      expect(bad.body).toMatchObject({
        code: 'validation_failed',
        fieldErrors: [{ path: 'slug' }],
      });
    });

    it('reports slug availability', async () => {
      const check = (slug: string) =>
        as(eve)
          .get(`/v1/publications/slug-availability?slug=${slug}`)
          .expect(200);
      expect((await check(pub.slug)).body).toEqual({
        slug: pub.slug,
        available: false,
        reason: 'taken',
      });
      expect((await check('www')).body.reason).toBe('reserved');
      expect((await check(`${runId}-free`)).body.available).toBe(true);
    });

    it('lists only the caller’s publications', async () => {
      const mine = await as(ada).get('/v1/publications').expect(200);
      expect(mine.body.items.map((p: { id: string }) => p.id)).toContain(
        pub.id,
      );
      const theirs = await as(eve).get('/v1/publications').expect(200);
      expect(theirs.body.items.map((p: { id: string }) => p.id)).not.toContain(
        pub.id,
      );
    });

    it('creates dashboard publications ready to open and restricts overview counts', async () => {
      const created = await as(ada)
        .post('/v1/publications', {
          name: `${runId} Dashboard Publication`,
          onboardingCompleted: true,
        })
        .expect(201);
      expect(created.body.onboardingCompletedAt).toEqual(expect.any(String));
      const id = created.body.id;
      const writerAccount = await signUp('overview-writer');
      await addMember(ada, id, writerAccount, 'WRITER');

      const owner = await as(ada).get('/v1/publications/overview').expect(200);
      expect(owner.body.items).toContainEqual({
        id,
        live: false,
        template: null,
        subscribers: 0,
        posts: 0,
      });
      const writer = await as(writerAccount).get('/v1/publications/overview').expect(200);
      expect(writer.body.items).toContainEqual({
        id,
        live: false,
        template: null,
        subscribers: null,
        posts: 0,
      });
      const outsider = await as(eve).get('/v1/publications/overview').expect(200);
      expect(outsider.body.items).not.toContainEqual(expect.objectContaining({ id }));
    });

    it('hides a publication from non-members with the same 404 as a missing one', async () => {
      const hidden = await as(eve)
        .get(`/v1/publications/${pub.id}`)
        .expect(404);
      const missing = await as(eve)
        .get('/v1/publications/01900000-0000-7000-8000-000000000000')
        .expect(404);
      const garbage = await as(eve)
        .get('/v1/publications/not-a-uuid')
        .expect(404);
      expect(hidden.body).toEqual(missing.body);
      expect(garbage.body.code).toBe('publication_not_found');
    });

    it('updates settings and completes onboarding', async () => {
      const res = await as(ada)
        .patch(`/v1/publications/${pub.id}`, {
          description: 'Coffee news',
          onboardingCompleted: true,
        })
        .expect(200);
      expect(res.body.description).toBe('Coffee news');
      expect(res.body.onboardingCompletedAt).not.toBeNull();
    });

    it('keeps welcome email settings private and scoped to the selected publication', async () => {
      const endpoint = `/v1/publications/${pub.id}/welcome-email`;
      const empty = { enabled: false, subject: '', body: '' };
      const save = (user: TestUser, body: typeof empty) =>
        request(app.getHttpServer())
          .put(endpoint)
          .set('Cookie', user.cookie)
          .send(body);

      expect((await as(ada).get(endpoint).expect(200)).body).toEqual(empty);
      await request(app.getHttpServer()).get(endpoint).expect(401);
      await as(eve).get(endpoint).expect(404);
      await save(ada, { ...empty, enabled: true }).expect(400);

      const draft = {
        ...empty,
        subject: 'Welcome aboard',
        body: 'Hello!\n\nThanks for joining.',
      };
      expect((await save(ada, draft).expect(200)).body).toEqual(draft);
      const enabled = { ...draft, enabled: true };
      expect((await save(ada, enabled).expect(200)).body).toEqual(enabled);
      expect((await as(ada).get(endpoint).expect(200)).body).toEqual(enabled);

      const { body: other } = await as(ada)
        .post('/v1/publications', { name: `${runId} Other newsletter` })
        .expect(201);
      expect(
        (
          await as(ada)
            .get(`/v1/publications/${other.id}/welcome-email`)
            .expect(200)
        ).body,
      ).toEqual(empty);

      expect((await save(ada, draft).expect(200)).body).toEqual(draft);
      expect((await as(ada).get(endpoint).expect(200)).body).toEqual(draft);
    });

    it('stores a welcome design separately from legacy text and rejects stale saves', async () => {
      const endpoint = `/v1/publications/${pub.id}/welcome-email`;
      const designEndpoint = endpoint + '/design';
      const legacy = { enabled: false, subject: 'Saved subject', body: 'Keep this legacy message.' };
      await request(app.getHttpServer()).put(endpoint).set('Cookie', ada.cookie).send(legacy).expect(200);
      const { body: start } = await as(ada).get(designEndpoint).expect(200);
      expect(start).toMatchObject({ ...legacy, design: null });
      await as(eve).get(designEndpoint).expect(404);

      const design = {
        starter: 'logoipsum', name: 'Logoipsum',
        body: { root: { props: {} }, content: [{
          type: 'BodyText',
          props: { id: 'welcome-text', name: 'Greeting', style: {}, html: '<p>Hi {{first_name}}, welcome!</p>' },
        }] },
        email: { root: { props: { subject: 'New welcome email', preheader: 'A quick hello' } }, content: [
          { type: 'EmailArticleBody', props: { id: 'body', style: {}, showTitle: false, showMeta: false } },
          { type: 'EmailFooter', props: { id: 'footer', style: {}, text: '', unsubscribeLabel: 'Unsubscribe', unsubscribeUrl: '{{unsubscribe_url}}' } },
        ] },
      };
      const submit = (value: unknown) => request(app.getHttpServer()).put(designEndpoint)
        .set('Cookie', ada.cookie).send({ revision: start.revision, design: value });
      await submit({ ...design, email: { ...design.email, content: design.email.content.slice(0, 1) } }).expect(400);
      const { body: saved } = await submit(design).expect(200);
      expect(saved).toMatchObject({
        subject: 'New welcome email', body: legacy.body, enabled: false, revision: start.revision + 1, design,
      });
      await submit({ ...design, starter: 'editorial' }).expect(409);
      const { body: enabled } = await as(ada).patch(endpoint, { enabled: true }).expect(200);
      expect(enabled).toMatchObject({ enabled: true, design, body: legacy.body });
      expect((await as(ada).get(designEndpoint).expect(200)).body).toEqual(enabled);
    });

    it('rejects unknown fields and assets from nowhere', async () => {
      await as(ada)
        .patch(`/v1/publications/${pub.id}`, { slug: 'x', hacked: true })
        .expect(400);
      const res = await as(ada)
        .patch(`/v1/publications/${pub.id}`, {
          logoAssetId: '01900000-0000-7000-8000-000000000000',
        })
        .expect(400);
      expect(res.body.code).toBe('invalid_asset');
    });
  });

  describe('invitations', () => {
    it('emails the invitation, verifies mailbox control, and lets the invitee join once', async () => {
      const invite = await as(ada)
        .post(`/v1/publications/${pub.id}/invitations`, {
          email: bob.email.toUpperCase(),
          role: 'ADMIN',
          sendEmail: true,
        })
        .expect(201);
      expect(invite.body).toMatchObject({
        email: bob.email,
        role: 'ADMIN',
        invitedBy: 'ada',
        emailSent: true,
      });
      expect(invite.body).not.toHaveProperty('tokenHash');
      const token = new URL(invite.body.acceptUrl).pathname.split('/').pop();
      expect(sendMail).toHaveBeenLastCalledWith(bob.email, 'Mail Budget team invitation', expect.stringContaining(invite.body.acceptUrl));

      const pending = await as(ada)
        .get(`/v1/publications/${pub.id}/invitations`)
        .expect(200);
      expect(pending.body.items).toHaveLength(1);
      expect(JSON.stringify(pending.body)).not.toContain(token);

      const wrongAccount = await as(eve)
        .post('/v1/invitations/accept', { token })
        .expect(403);
      expect(wrongAccount.body.code).toBe('invitation_email_mismatch');
      await as(eve).post('/v1/invitations/verification', { token }).expect(403);

      const unverified = await as(bob).post('/v1/invitations/accept', { token }).expect(403);
      expect(unverified.body.code).toBe('invitation_email_verification_required');
      await as(bob).get(`/v1/publications/${pub.id}`).expect(404);

      await as(bob).post('/v1/invitations/verification', { token }).expect(200, { alreadyVerified: false });
      await as(bob).post('/v1/invitations/verification', { token }).expect(429);
      const [recipient, subject, text] = sendMail.mock.calls.at(-1)!;
      expect({ recipient, subject }).toEqual({ recipient: bob.email, subject: 'Verify your email for Mail Budget' });
      const link = new URL(text.split('\n\n')[1]);
      expect(link.pathname).toBe(new URL(invite.body.acceptUrl).pathname);
      const verificationToken = new URLSearchParams(link.hash.slice(1)).get('verify');
      expect(verificationToken).toBeTruthy();

      const anotherLogin = await request(app.getHttpServer())
        .post('/v1/auth/login')
        .send({ email: bob.email, password: 'a-long-enough-password' })
        .expect(200);
      const cookie = (anotherLogin.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
      await as({ ...bob, cookie })
        .post('/v1/invitations/accept', { token, verificationToken })
        .expect(403);

      await prisma.invitation.update({
        where: { id: invite.body.id },
        data: { verificationExpiresAt: new Date(0) },
      });
      const expired = await as(bob)
        .post('/v1/invitations/accept', { token, verificationToken })
        .expect(403);
      expect(expired.body.code).toBe('invitation_verification_invalid');
      await as(bob).post('/v1/invitations/verification', { token }).expect(200);
      const latestLink = new URL(sendMail.mock.calls.at(-1)![2].split('\n\n')[1]);
      const freshToken = new URLSearchParams(latestLink.hash.slice(1)).get('verify');

      const joined = await as(bob)
        .post('/v1/invitations/accept', { token, verificationToken: freshToken })
        .expect(200);
      expect(joined.body).toMatchObject({
        publicationId: pub.id,
        role: 'ADMIN',
      });
      const account = await as(bob).get('/v1/auth/me').expect(200);
      expect(account.body.emailVerified).toBe(true);
      expect(account.body.publications).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: pub.id, role: 'ADMIN' }),
      ]));

      const reused = await as(bob)
        .post('/v1/invitations/accept', { token })
        .expect(404);
      expect(reused.body.code).toBe('invitation_invalid');
    });

    it('replaces an earlier invite to the same email, and can be revoked', async () => {
      const first = await as(ada)
        .post(`/v1/publications/${pub.id}/invitations`, { email: cy.email })
        .expect(201);
      const second = await as(ada)
        .post(`/v1/publications/${pub.id}/invitations`, { email: cy.email })
        .expect(201);
      const firstToken = new URL(first.body.acceptUrl).pathname
        .split('/')
        .pop();
      await as(cy)
        .post('/v1/invitations/accept', { token: firstToken })
        .expect(404);

      await as(ada)
        .delete(`/v1/publications/${pub.id}/invitations/${second.body.id}`)
        .expect(204);
      const secondToken = new URL(second.body.acceptUrl).pathname
        .split('/')
        .pop();
      await as(cy)
        .post('/v1/invitations/accept', { token: secondToken })
        .expect(404);
    });

    it('refuses to invite an existing member', async () => {
      const res = await as(ada)
        .post(`/v1/publications/${pub.id}/invitations`, { email: bob.email })
        .expect(409);
      expect(res.body.code).toBe('already_member');
    });

    it('does not let an admin invite an owner', async () => {
      const res = await as(bob)
        .post(`/v1/publications/${pub.id}/invitations`, {
          email: eve.email,
          role: 'OWNER',
        })
        .expect(403);
      expect(res.body.code).toBe('cannot_grant_owner');
    });

    it('lets only owners manage a pending owner invitation', async () => {
      const invitations = `/v1/publications/${pub.id}/invitations`;
      const ownerInvite = await as(ada)
        .post(invitations, { email: eve.email, role: 'OWNER' })
        .expect(201);
      await as(bob).delete(`${invitations}/${ownerInvite.body.id}`).expect(403);
      const replacement = await as(bob)
        .post(invitations, { email: eve.email, role: 'EDITOR' })
        .expect(403);
      expect(replacement.body.code).toBe('cannot_manage_owner');
      const list = await as(ada).get(invitations).expect(200);
      expect(list.body.items).toContainEqual(expect.objectContaining({
        id: ownerInvite.body.id,
        role: 'OWNER',
      }));
      await as(ada).delete(`${invitations}/${ownerInvite.body.id}`).expect(204);
    });

    it('adds an editor and a writer for the next tests', async () => {
      await addMember(ada, pub.id, cy, 'EDITOR');
      await addMember(bob, pub.id, dee, 'WRITER'); // admins can invite non-owners
    });
  });

  describe('verified invitations for each role', () => {
    it.each([
      { role: 'OWNER', team: 201, settings: 200, subscribers: 200, publishing: 200, removal: 204 },
      { role: 'ADMIN', team: 201, settings: 200, subscribers: 200, publishing: 200, removal: 403 },
      { role: 'EDITOR', team: 403, settings: 403, subscribers: 403, publishing: 200, removal: 403 },
      { role: 'WRITER', team: 403, settings: 403, subscribers: 403, publishing: 403, removal: 403 },
    ])('assigns $role and enforces its publication permissions', async ({
      role, team, settings, subscribers, publishing, removal,
    }) => {
      const invitee = await signUp(`invite-${role.toLowerCase()}`);
      const { body: publication } = await as(ada)
        .post('/v1/publications', { name: `${runId} ${role} review` })
        .expect(201);
      const base = `/v1/publications/${publication.id}`;
      const { body: invite } = await as(ada)
        .post(`${base}/invitations`, { email: invitee.email, role })
        .expect(201);
      const token = new URL(invite.acceptUrl).pathname.split('/').pop();
      await as(invitee).post('/v1/invitations/accept', { token }).expect(403);
      await as(invitee).post('/v1/invitations/verification', { token }).expect(200);
      const link = new URL(sendMail.mock.calls.at(-1)![2].split('\n\n')[1]);
      const verificationToken = new URLSearchParams(link.hash.slice(1)).get('verify');
      const joined = await as(invitee)
        .post('/v1/invitations/accept', { token, verificationToken })
        .expect(200);
      expect(joined.body).toMatchObject({ publicationId: publication.id, role });
      await as(invitee).post('/v1/invitations/accept', { token, verificationToken }).expect(404);

      const roster = await as(invitee).get(`${base}/members`).expect(200);
      expect(roster.body.items).toContainEqual(expect.objectContaining({ userId: invitee.id, role }));
      await as(invitee).post(`${base}/invitations`, { email: eve.email, role: 'WRITER' }).expect(team);
      await as(invitee).patch(base, { name: `${runId} ${role} reviewed` }).expect(settings);
      await as(invitee).get(`${base}/subscribers`).expect(subscribers);
      await as(invitee).get(`${base}/subscribers/summary`).expect(role === 'WRITER' ? 403 : 200);
      await as(invitee).post(`${base}/website`).expect(role === 'WRITER' ? 403 : 201);

      const { body: post } = await as(ada).post(`${base}/posts`, {
        title: 'Ready for publication',
        body: {
          root: { props: {} },
          content: [{ type: 'BodyText', props: { id: 'role-check-text', style: {}, html: '<p>Ready</p>' } }],
        },
      }).expect(201);
      await as(invitee).post(`${base}/posts/${post.id}/publish`, { version: post.version }).expect(publishing);
      await as(invitee).delete(base).expect(removal);
    });
  });

  describe('members and roles', () => {
    it('lists members with cursor pagination', async () => {
      const first = await as(dee)
        .get(`/v1/publications/${pub.id}/members?limit=2`)
        .expect(200);
      expect(first.body.items.map((m: { email: string }) => m.email)).toEqual([
        ada.email,
        bob.email,
      ]);
      expect(first.body.items[0]).toMatchObject({
        role: 'OWNER',
        status: 'ACTIVE',
      });
      const second = await as(dee)
        .get(
          `/v1/publications/${pub.id}/members?limit=2&cursor=${first.body.nextCursor}`,
        )
        .expect(200);
      expect(second.body.items.map((m: { email: string }) => m.email)).toEqual([
        cy.email,
        dee.email,
      ]);
      expect(second.body.nextCursor).toBeNull();
    });

    it('enforces the permission matrix', async () => {
      const editorPatch = await as(cy)
        .patch(`/v1/publications/${pub.id}`, { name: 'Nope' })
        .expect(403);
      expect(editorPatch.body.code).toBe('forbidden');
      await as(cy)
        .post(`/v1/publications/${pub.id}/invitations`, { email: eve.email })
        .expect(403);
      await as(bob).delete(`/v1/publications/${pub.id}`).expect(403); // only owners delete
      await as(bob)
        .patch(`/v1/publications/${pub.id}`, { name: `${runId} Café Weekly` })
        .expect(200);
    });

    it('stops an admin changing an owner', async () => {
      const res = await as(bob)
        .patch(`/v1/publications/${pub.id}/members/${ada.id}`, {
          role: 'WRITER',
        })
        .expect(403);
      expect(res.body.code).toBe('cannot_manage_owner');
    });

    it('protects the last owner, then allows leaving once there is another', async () => {
      const leave = await as(ada)
        .delete(`/v1/publications/${pub.id}/members/${ada.id}`)
        .expect(409);
      expect(leave.body.code).toBe('last_owner');
      await as(ada)
        .patch(`/v1/publications/${pub.id}/members/${ada.id}`, {
          role: 'ADMIN',
        })
        .expect(409);

      await as(ada)
        .patch(`/v1/publications/${pub.id}/members/${bob.id}`, {
          role: 'OWNER',
        })
        .expect(200);
      await as(bob)
        .patch(`/v1/publications/${pub.id}/members/${ada.id}`, {
          role: 'ADMIN',
        })
        .expect(200);
      await as(bob)
        .patch(`/v1/publications/${pub.id}/members/${ada.id}`, {
          role: 'OWNER',
        })
        .expect(200);
    });

    it('a suspended member loses access until reactivated', async () => {
      await as(ada)
        .patch(`/v1/publications/${pub.id}/members/${dee.id}`, {
          status: 'SUSPENDED',
        })
        .expect(200);
      await as(dee).get(`/v1/publications/${pub.id}`).expect(404);
      const me = await as(dee).get('/v1/auth/me').expect(200);
      expect(me.body.publications).toEqual([]);
      await as(ada)
        .patch(`/v1/publications/${pub.id}/members/${dee.id}`, {
          status: 'ACTIVE',
        })
        .expect(200);
      await as(dee).get(`/v1/publications/${pub.id}`).expect(200);
    });

    it('a writer can leave but not remove others', async () => {
      await as(dee)
        .delete(`/v1/publications/${pub.id}/members/${cy.id}`)
        .expect(403);
    });
  });

  describe('author profiles', () => {
    let guestId: string;

    it('lets an editor create a guest author, and rejects bad links', async () => {
      const guest = await as(cy)
        .post(`/v1/publications/${pub.id}/authors`, {
          displayName: 'Guest Writer',
          bio: 'Visiting',
        })
        .expect(201);
      expect(guest.body).toMatchObject({
        userId: null,
        status: 'ACTIVE',
        assignable: true,
      });
      guestId = guest.body.id;

      const outsider = await as(cy)
        .post(`/v1/publications/${pub.id}/authors`, {
          displayName: 'Eve',
          userId: eve.id,
        })
        .expect(400);
      expect(outsider.body.code).toBe('invalid_member');

      const duplicate = await as(cy)
        .post(`/v1/publications/${pub.id}/authors`, {
          displayName: 'Ada again',
          userId: ada.id,
        })
        .expect(409);
      expect(duplicate.body.code).toBe('author_profile_exists');
    });

    it('a writer can only assign and edit their own profile', async () => {
      const own = await prisma.authorProfile.findUniqueOrThrow({
        where: { publicationId_userId: { publicationId: pub.id, userId: dee.id } },
      });

      const list = await as(dee)
        .get(`/v1/publications/${pub.id}/authors`)
        .expect(200);
      const assignable = list.body.items.filter(
        (a: { assignable: boolean }) => a.assignable,
      );
      expect(assignable.map((a: { id: string }) => a.id)).toEqual([
        own.id,
      ]);

      await as(dee)
        .patch(`/v1/publications/${pub.id}/authors/${own.id}`, {
          bio: 'Hi, I write',
        })
        .expect(200);
      await as(dee)
        .patch(`/v1/publications/${pub.id}/authors/${own.id}`, {
          status: 'ARCHIVED',
        })
        .expect(403);
      await as(dee)
        .patch(`/v1/publications/${pub.id}/authors/${guestId}`, {
          bio: 'hijack',
        })
        .expect(403);
      await as(dee)
        .post(`/v1/publications/${pub.id}/authors`, { displayName: 'Fake' })
        .expect(403);
    });

    it('archived profiles stay listed but are not assignable', async () => {
      await as(cy)
        .patch(`/v1/publications/${pub.id}/authors/${guestId}`, {
          status: 'ARCHIVED',
        })
        .expect(200);
      const archived = await as(cy)
        .get(`/v1/publications/${pub.id}/authors?status=ARCHIVED`)
        .expect(200);
      expect(archived.body.items).toEqual([
        expect.objectContaining({ id: guestId, assignable: false }),
      ]);
    });

    it('does not reach authors of another publication', async () => {
      const other = await as(eve)
        .post('/v1/publications', { name: `${runId} Other` })
        .expect(201);
      const otherAuthors = await as(eve)
        .get(`/v1/publications/${other.body.id}/authors`)
        .expect(200);
      const foreignId = otherAuthors.body.items[0].id;
      // Ada is an owner here, but the author belongs to Eve's publication.
      const res = await as(ada)
        .patch(`/v1/publications/${pub.id}/authors/${foreignId}`, { bio: 'x' })
        .expect(404);
      expect(res.body.code).toBe('author_not_found');
    });
  });

  describe('deleting', () => {
    it('only the owner can delete, and it disappears for everyone', async () => {
      await as(cy).delete(`/v1/publications/${pub.id}`).expect(403);
      await as(ada).delete(`/v1/publications/${pub.id}`).expect(204);
      await as(ada).get(`/v1/publications/${pub.id}`).expect(404);
      const list = await as(bob).get('/v1/publications').expect(200);
      expect(list.body.items.map((p: { id: string }) => p.id)).not.toContain(
        pub.id,
      );
    });
  });
});
