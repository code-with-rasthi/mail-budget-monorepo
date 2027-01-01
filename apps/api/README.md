# @mail-budget/api

NestJS backend (ESM, Vitest, oxlint) with PostgreSQL through Prisma 7.

## Setup

```bash
docker compose up -d                     # from the repo root: starts Postgres 17
cp apps/api/.env.example apps/api/.env
pnpm install                             # also runs `prisma generate`
pnpm --filter @mail-budget/api db:migrate
pnpm --filter @mail-budget/api dev       # http://localhost:4000
```

`GET /health` returns `{"status":"ok","database":"up"}` when the database is reachable, else 503.

## Environment

Validated with Zod at startup (`src/config/env.ts`); the app won't start if a value is missing or wrong.

| Variable | Default | |
|---|---|---|
| `DATABASE_URL` | — | `postgresql://user:pass@host:5432/db` |
| `PORT` | `4000` | |
| `WEB_ORIGIN` | `http://localhost:3000` | Allowed CORS origin |
| `NODE_ENV` | `development` | |

## Database

| Command | What it does |
|---|---|
| `pnpm db:migrate` | Create a migration from schema changes and apply it (dev) |
| `pnpm db:deploy` | Apply pending migrations (CI / production) |
| `pnpm db:generate` | Regenerate the Prisma client into `src/generated/prisma` |
| `pnpm db:reset` | Drop the database and re-apply every migration |
| `pnpm db:studio` | Browse data in Prisma Studio |

The schema is `prisma/schema.prisma`. Conventions: UUIDv7 ids, snake_case tables and
columns, `timestamptz`, and every publication-owned row is deleted with its publication.
Inject `PrismaService` anywhere; `PrismaModule` is global.

## Tests

```bash
pnpm test        # unit
pnpm test:e2e    # needs Postgres running
```

## Auth

Users sign up with **email and password** or **Google**. Code lives in `src/auth/`.

| Route | Auth | What it does |
| --- | --- | --- |
| `POST /v1/auth/signup` `{ email, password, name? }` | public, 5/min per IP | Creates the account, signs in, returns the user (409 if the email is taken) |
| `POST /v1/auth/login` `{ email, password }` | public, 10/min per IP and 20 per 15 min per email | Signs in, returns the user (401 "Incorrect email or password") |
| `POST /v1/auth/forgot-password` `{ email }` | public, 5/min per IP | Emails a reset link if the account exists. Always 204 (503 when email is off) |
| `POST /v1/auth/reset-password` `{ token, password }` | public, 10/min per IP | Sets the password and signs out every device (400 `password_reset_invalid` for an old or used link) |
| `GET /v1/auth/providers` | public | Enabled OAuth providers (`["google"]` when configured) |
| `GET /v1/auth/google?redirectTo=/path` | public, 30/min per IP | Redirects to Google |
| `GET /v1/auth/google/callback` | public, 30/min per IP | Creates/links the user, sets cookies, redirects to the web app (`/onboarding` for new users, `/login?error=…` on failure) |
| `POST /v1/auth/refresh` | refresh cookie, 120/min per IP | Rotates the refresh token, issues a new access token |
| `POST /v1/auth/logout` | refresh cookie | Revokes the session, clears cookies |
| `GET /v1/auth/me` | signed in | Current user, `emailVerified`, `hasPassword`, linked providers, publications |

Request throttles use in-memory storage and apply per API process.

- **Passwords**: 8–128 characters, hashed with scrypt (`users.password_hash`).
- **Access token**: 15-minute JWT in the `mb_access` cookie (or `Authorization: Bearer`).
- **Refresh token**: random, 30 days, `mb_refresh` cookie scoped to `/v1/auth`; only its SHA-256 hash is stored in `sessions`. Each refresh replaces it.
- **Every route needs sign-in** (global `AuthGuard`) unless marked `@Public()`. Use `@CurrentUser()` to get `{ id, sessionId }`.
- **Google + existing email**: signing in with Google links to an existing account with the same email. Sign-up emails aren't verified yet, so if that account's email was unverified, its password and sessions are removed (Google proved who owns the inbox).
- **Password reset**: the emailed link works once, for 1 hour. A new link replaces the old one; repeat requests within a minute send nothing. It also verifies the email address, and lets Google-only users add a password (Google sign-in keeps working).
- To turn Google on, set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `.env` and register the redirect URI shown in `.env.example`.

## API conventions

- **Prefix**: every route is under `/v1` (except `GET /health`).
- **Errors** always look like `{ "code": "slug_taken", "message": "…", "fieldErrors": [{ "path": "slug", "message": "…" }] }`. Branch on `code`; show `message`.
- **Validation**: Zod schemas on `@Body/@Query/@Param({ schema })`; unknown fields are rejected on updates.
- **Lists**: `?limit=50&cursor=…` → `{ items, nextCursor }` (`null` at the end).

## Publications, members and authors

Everything under `/v1/publications/:publicationId/…` goes through `PublicationAccessGuard`: you need an **active** membership in a live publication, otherwise **404** (same answer as a missing publication, so nothing leaks). Each route then asks for a permission from the matrix in [`src/access/permissions.ts`](src/access/permissions.ts) (default `publication.read`); a role without it gets **403**.

| Route | Who | Notes |
| --- | --- | --- |
| `GET /v1/publications` | signed in | Your publications, each with your `role` and `permissions` |
| `POST /v1/publications` `{ name, slug?, … }` | signed in | You become owner; also creates email settings (replies go to your account email until you change `replyToEmail`) and your author profile. Slug is generated from the name if left out |
| `GET /v1/publications/slug-availability?slug=` | signed in | `{ available, reason?: invalid \| reserved \| taken }` |
| `GET /v1/publications/:id` | any member | |
| `PATCH /v1/publications/:id` | owner, admin | Settings, `logoAssetId`, `onboardingStep`, `onboardingCompleted: true` |
| `DELETE /v1/publications/:id` | owner | Soft delete |
| `GET …/members` | any member | Paginated |
| `PATCH …/members/:userId` `{ role?, status? }` | owner, admin | Admins can't touch owners or grant owner |
| `DELETE …/members/:userId` | owner, admin, or yourself (leave) | |
| `GET …/invitations`, `DELETE …/invitations/:id` | owner, admin | Lists or revokes invitations |
| `POST …/invitations` | owner, admin, 10/min per user | Returns `acceptUrl` once. Re-inviting replaces the old invite. Invites expire after 7 days. |
| `POST /v1/invitations/verification` `{ token }` | signed in, invited email, 5 per 10 min per user | Requests a verification email |
| `POST /v1/invitations/accept` `{ token }` | signed in, invited email, 10/min per user | Single use |
| `GET …/authors?status=` | any member | Each has `assignable` (writers: only their own profile) |
| `POST …/authors` | owner, admin, editor | Guest author, or `userId` to link a member |
| `PATCH …/authors/:id` | editor+, or a writer on their own name/bio/photo | |

When sending an invitation email, the API checks for earlier invitations in the
last 24 hours, including invitations created as links. It allows up to 20 per
publication, 20 per sender, and five per address, with a one-minute wait between
invitations to the same address from the same publication. It refuses email to
addresses with a recorded bounce or complaint in the applicable suppression records.

Rules worth knowing:

- **Last owner**: the last active owner can't be demoted, suspended or removed (409 `last_owner`). Membership changes lock the publication row, so concurrent edits can't remove every owner.
- **Suspended** members keep their row and bylines but lose access.
- **Author profiles** are public bylines, not permissions. Removing a member keeps their profile on old posts.
- **Assets**: signed upload creation at `POST …/assets/uploads` and completion at `POST …/assets/:assetId/complete` each allow 60 requests per minute per user.
- **Audit columns** (`created_by_id`, `updated_by_id`, `published_by_id`, `sent_by_id`) have no foreign key on purpose, so history survives a user being deleted.

## Posts and categories

All under `/v1/publications/:publicationId`.

| Route | Who |
| --- | --- |
| `GET categories` | any member |
| `POST categories`, `PATCH`/`DELETE categories/:id` | owner, admin, editor (`DELETE` returns 409 `category_in_use` while posts use it) |
| `GET posts?status&categoryId&authorId&q&inReview&mine&limit&cursor` | any member. Summaries only, newest change first |
| `POST posts`, `GET posts/:id` | any member can read; every role can create |
| `PATCH posts/:id` | editors edit any post; writers only their own drafts that were never published |
| `POST posts/:id/request-review` | same as `PATCH` |
| `POST posts/:id/publish {version}`, `POST posts/:id/unpublish` | owner, admin, editor |
| `DELETE posts/:id` | same as `PATCH` (soft delete; frees the slug) |

**Drafts and versions:**
- The `posts` row is the working draft. Every save must send the `version` it was based on.
  - If someone saved since, nothing is written. The API returns 409 `version_conflict`, and `details.current` holds the latest post, so the editor can merge or reload without losing work.
- Publishing copies the draft into an immutable `post_versions` row and points `published.versionId` at it. That row includes the author and category names as they were at that moment.
- Later saves change only the draft (`hasUnpublishedChanges: true`) until you publish again.
- Publishing a version that was already published reuses its snapshot.
- `publishedAt` is the first publish; `published.lastPublishedAt` is the latest.

**Documents:**
- `body` (the shared article body) and `emailLayout` (the newsletter around it) are Puck documents. They are checked in `src/documents/` against the editor's block types:
  - unique block ids, at most 8 levels and 400 blocks;
  - safe link and image URLs;
  - the Newsletter body block at most once, at the top level.
- Errors point at the block, e.g. `body.content.3.props.href`.
- `editor-contract.spec.ts` imports the editor's own starter documents from `apps/web`, so a change on either side that would break saving fails the tests.
- JSON requests may be up to 2 MB.

**Authors and categories:**
- `authorIds` and `categoryIds` are ordered (the first category is the primary one). A post has at most 10 authors and 5 categories, all from this publication.
- New posts default to the caller's own author profile. Invited members get no profile until someone creates one.
- Only newly added authors are checked: writers may add only their own profile, and authors already on the post may stay.

**Publishing requires** a title, some content, and at least one author whose profile is active. Otherwise the API returns 400 `cannot_publish` with `fieldErrors`.

## Welcome email

Settings > Welcome email is sent once to each new person who subscribes on the publication's website while its switch is on. Imported subscribers never get it.

- `POST /v1/public/sites/:slug/subscribe` writes a `welcome_emails` row in the same transaction as the new subscriber. The subscriber is its key, so there is one per person, ever.
- `WelcomeEmailsService` (`src/email/`) checks for due rows every 2 seconds, renders the design as it is saved at that moment through the web app, and sends it with the newsletter sender, reply address and unsubscribe links.
- Before sending it checks again that the subscriber is active, the switch is on and the publication exists; otherwise the row becomes `CANCELED`. Turning the switch off cancels everything still waiting.
- Failures where SES didn't take the email are tried 5 times over about 36 minutes. Refusals, designs that can't be rendered, and unclear answers such as a timeout become `FAILED` with the reason in `error`.
- Newsletters and welcome emails share one sending rate (`SendPacer`) and take turns, so a long newsletter doesn't hold welcome emails up.
- Bounces and complaints update the subscriber. Nothing is added to `email_sends`, so newsletter rates don't change.

Someone who unsubscribed becomes active again when they use the website form, without a second welcome email. Bounced and complained addresses stay off.

## Newsletter templates

**Catalog:**
- `GET /v1/templates?kind=email|website` and `GET /v1/templates/:id` (any signed-in user) return the product's built-in templates, which are immutable and versioned. Website templates (Cloudline) are applied with `POST /website/apply-template`, described below.
- They come from `prisma/catalog/*.json` and are seeded on startup.
- Those files are generated from the editor's defaults in `apps/web`. When the editor changes a default, `catalog.spec.ts` fails until you refresh it. The refresh bumps that entry's version; earlier versions and every copy stay as they were.

```bash
UPDATE_CATALOG=1 pnpm vitest run src/templates/catalog.spec.ts
```

**Publication templates,** under `/v1/publications/:publicationId/templates`. Any member can read them; owners, admins and editors change them.

| Route | Does |
| --- | --- |
| `GET /`, `GET /:id`, `GET /:id/versions` | List (summaries), one template with `saved` and `draft` designs, saved version history |
| `POST /` `{fromTemplateId, name?}` or `{name, body, email}` | New template saved as version 1. Copies from the catalog or this publication; nothing links back. Max 100 |
| `PUT /:id/draft` `{revision, name, body, email}` | Autosave the working draft. A draft equal to the saved version is dropped |
| `DELETE /:id/draft?revision=` | Discard the draft |
| `POST /:id/save` `{revision}` | Commit the draft as the next version (needs exactly one Newsletter body block and a footer) |
| `PATCH /:id` `{revision, description}` | Details |
| `DELETE /:id` | Archive. Existing posts keep their copies |

- **Concurrency:** every change sends `revision`. A stale one gets 409 `version_conflict` with the latest template in `details.current`.
- **Posts:** `POST /posts {emailTemplateId}` copies the template's saved body and email layout into the post and records `emailTemplateVersionId`. Later template saves never change existing posts.

## Website

Under `/v1/publications/:publicationId/website`. Any member can read it; owners, admins and editors change and publish it.

| Route | Does |
| --- | --- |
| `GET /` | Pages (no documents), parts, `revision`, `published` and `hasUnpublishedChanges`. 404 `website_not_found` until a template is applied |
| `POST /apply-template` `{templateId, replace?}` | Copies a catalog website template's pages, header, footer and article layout. If pages already exist, needs `replace: true`. The live site stays until the next publish |
| `POST /pages` `{title, path?, data? \| copyFromPageId?}` | New page. Without `path`, a free one is made from the title. Max 200 pages |
| `GET /pages/:id`, `PATCH /pages/:id` `{version, title?, path?, data?, seoTitle?, seoDescription?}` | Read or save a page draft |
| `DELETE /pages/:id` | Not the home page |
| `PUT /pages/order` `{pageIds}` | Page order (every page once) |
| `GET /parts/:part`, `PUT /parts/:part` `{version, data}` | `header`, `footer` or `article-layout` (renders every post) |
| `POST /publish` `{revision}` | Publishes all drafts together as the next immutable website version |
| `GET /versions` | Published versions, newest first |

**How drafts and publishing work:**
- Each page and part has its own `version`. A stale save gets 409 `version_conflict` with the latest document.
- Any draft change raises the website's `revision`.
- `publish` must send the revision the editor saw, so a change made meanwhile is never published unseen. Publishing the same revision twice does nothing.
- The live site is always one consistent snapshot of pages, header and footer (`website_versions`).

**Rules:**
- **Validation:** documents are checked in `src/documents/website-documents.ts` against the editor's block rules (types, slots, form and step limits). Every `href`/`url`/`src` anywhere in a block must be a safe URL.
- **Paths:** they follow the editor's rules: lowercase words and hyphens, the home page stays `/`, and reserved paths such as `/admin` and `/api` are refused.
- **Cloudline catalog:** generated from the editor's default workspace (`createDefaultWorkspace`), without the local "Services HTML test" QA page.
- **Not here yet:** serving the published site publicly (domains, SSR, article pages) is the next step in `backend.md`.

## Forms

Forms are authored as `Form` blocks in website pages. Publishing the website registers each one as a server form:
- **Identity:** a form is its page plus its block id, so a copied page gets an independent form.
- **Versions:** a field change creates a new immutable version.
- **Retired forms:** forms that leave the site are marked `isLive: false`.
- **Public site lookup:** the published snapshot's `forms` map (`pageId → blockId → formId`) tells the public site where to submit.
- **Not synced:** Form blocks in the header or footer.

**Public endpoint:**
- `POST /v1/public/forms/:formId/submissions` `{values: {fieldId: string | boolean}}` needs no sign-in and is limited to 10 requests per minute per IP.
- The publication comes from the form, never from the request.
- Answers are checked against the live version with the editor's rules: required fields, email, URL, phone and select choices, and 5,000 characters per answer. Unknown fields are refused.
- With an `Idempotency-Key` header, a retry returns the first submission (200) instead of storing a duplicate (201).
- Paused forms return 409 `form_closed`. Unknown or retired forms return 404.
- The IP is stored only as an HMAC, for abuse checks.

**Inbox,** under `/v1/publications/:publicationId/forms`:

| Route | Who |
| --- | --- |
| `GET /`, `GET /:formId` (definition and versions), `GET /:formId/submissions` (paginated, each with the fields of the version it answered) | owner, admin, editor |
| `PATCH /:formId` `{name?, acceptingSubmissions?}`, `DELETE /:formId/submissions/:id` | owner, admin |

**Not built yet:** notification emails (they need the outbox from the delivery step), a retention job, file uploads and multi-step forms. A form never subscribes anyone to the newsletter.

## Importing the editor's browser data

`POST /v1/publications/:publicationId/imports` (owners and admins) takes `{source: {workspace?, library?}, options?}`:
- `workspace` is the editor's website workspace.
- `library` is its post library: posts, authors and newsletter templates.
- The request may be up to 10 MB.
- Each user can make up to 10 import requests per minute.

Importing is always an explicit action. Nothing is uploaded on sign-in, and the browser copy should be kept until a real run succeeds.

| Option | Default | Does |
| --- | --- | --- |
| `dryRun` | `false` | Does the whole import, reports it, then rolls back. Run this first |
| `replaceWebsite` | `false` | Replace an existing website's drafts. The live site stays until you publish |
| `keepPublished` | `false` | Posts published in the browser go live here too. Otherwise they become drafts |
| `authorMap` | `{}` | Local author id → an existing profile here, for people the report lists in `ambiguousAuthors` |

**What happens:**
- **All or nothing:** a run happens in one transaction. Everything gets new server ids, and `imported_items` remembers what each local id became, so importing again skips it.
- **Bad items:** an invalid post or template is skipped and listed with the reason; the rest still import. A website with an invalid page is not imported at all.
- **Unsafe URLs:** links or images that can't be kept (unsafe, or `data:`/`blob:` URLs embedded in the browser) are blanked and listed in `warnings`.
- **Skipped content:** placeholder demo cards and the local "Services HTML test" page are skipped.
- **Authors:** imported as guest profiles. Old text bylines are split on `/`, `&` and `,` as `backend.md` describes. A profile with the same name as an existing one is never merged silently; it shows up in `ambiguousAuthors` for the owner to map.
- **Categories and covers:** text categories become categories. Cover URLs are kept in `coverUrl`.
- **Backup:** each real run stores the uploaded JSON in `import_runs.source` as a backup. `GET /imports` lists runs with their reports.
