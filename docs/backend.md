# Backend implementation handoff

Updated: 2026-12-10. Product: Publinn, a publication platform with website and newsletter builders.

This is the original build plan, kept for its product rules and reasons. **Most of it has since been built in `apps/api`, sometimes differently: when this page and the code disagree, the code is right.**

## Product rules to preserve

The first template is now **Cloudline**, with **Your Publication** demo branding and an About page containing static story/team blocks. Its source/assets use `templates/cloudline/`. Legacy local keys and prototype publication IDs containing `flywill` are retained only to preserve existing drafts; map these explicitly during authenticated imports rather than deriving a publication's name or domain from them. Static team cards remain independent of access roles/author profiles until an explicit data-binding feature is introduced.

1. A publication owns a website, pages, shared header/footer, article layout, newsletter templates, posts, authors and subscribers. A user can belong to multiple publications with different roles.
2. Default templates are immutable, versioned product assets. Selecting a website template copies its pages, parts and article layout into that publication's website. It never changes the source template or another publication.
3. Header/footer are shared across pages **within one website**. Posts share that website's article layout. Saved newsletter templates are copied into each post; later template edits do not rewrite existing posts or emails.
4. Each post has one structured body. The website article layout and the email’s single Article Content block (`EmailArticleBody`) render that same body. Email layouts with `layoutVersion: 2` use sections, containers and individual widgets around it. The Unsubscribe widget takes its URL from delivery context. Drafts may omit it, but email export, sending and saved templates require it. Legacy post layouts convert when opened in the editor. Welcome emails retain their own layout.
5. Saving a draft, saving a reusable template, publishing on the website and sending an email are separate operations. Sent content must be immutable. Editing a published post does not resend it.

## Current frontend sources

| Concern                                                      | Source under `apps/web/src/`                                        |
| ------------------------------------------------------------ | ------------------------------------------------------------------- |
| Article body, author profiles and local library shapes       | `content/model.ts`                                                  |
| Author migration, ordered selection and profile resolution   | `content/authors.ts`                                                |
| Local validation, draft saves, publish snapshots, repository | `content/library.ts`, `content/store.ts`                            |
| Post/template editor and profile manager                     | `content/newsletter-workspace.tsx`, `content/author-picker.tsx`     |
| Saved template drafts, explicit saves and independent copies | `content/templates.ts`, `content/template-defaults.ts`              |
| Email snapshot preparation                                   | `content/email-template.ts`                                         |
| Shared body renderers and rich text sanitization             | `content/render.ts`, `content/web-body.tsx`                         |
| Email data schema and HTML renderer                          | `puck/newsletter/model.ts`, `puck/newsletter/render.ts`             |
| Website schema, blocks and data-bound article widgets        | `puck/website/model.ts`, `config.tsx`, `content/website-blocks.tsx` |
| Website workspace, pages and shared parts                    | `components/editor/workspace-model.ts`, `workspace-store.ts`        |
| Immutable Cloudline defaults and article layout              | `puck/website/templates/cloudline/`                                 |
| Bundled default images/icons                                 | `apps/web/public/templates/cloudline/` (repo root relative)         |

The local keys are `budgetly:content:flywill:v1` and the workspace key exported by `workspace-model.ts`. Storage schema version 1 accepts additive author fields and legacy author text. The `flywill` publication ID and local limits are prototype constraints, not production tenancy or authorization. `/articles/[slug]` currently reads local published snapshots and is not a production public route. `/templates/cloudline/**` previews source defaults independently of user drafts.

Extract shared pure schemas/renderers into `packages/` when integrating the API. Keep those packages independent of Next.js/NestJS, browser APIs and editor UI. Port existing validation tests as contract tests. Server validation must be authoritative; frontend checks do not establish trust.

## Identity, membership and author profiles

Use an authenticated `users` identity and publication-scoped `memberships`. An author profile is a public byline, **not an access role**. A member may have an author profile; a guest author can have a byline without a login. Public API responses must exclude emails, invitation tokens and role/security data.

Permission matrix. The source of truth is `apps/api/src/access/permissions.ts`; the dashboard hides what a role cannot use in `apps/web/src/dashboard/access.ts`. The database keeps the older names `EDITOR` for Member and `WRITER` for Contributor.

| Capability                                                | Owner | Admin            | Member | Contributor                |
| --------------------------------------------------------- | ----- | ---------------- | ------ | -------------------------- |
| Read the publication, posts, categories and authors       | Yes   | Yes              | Yes    | Yes                        |
| Create, edit, preview and test posts                      | All   | All              | All    | All drafts never published |
| Publish, unpublish, send, schedule and stop emails        | Yes   | Yes              | Yes    | Send for review            |
| Send test emails                                         | Yes   | Yes              | Yes    | To their verified address only |
| Delete posts                                              | All   | All              | All    | Own drafts never published |
| Create and edit email templates                           | Yes   | Yes              | Yes    | Yes                        |
| Delete email templates                                    | Yes   | Yes              | Yes    | No                         |
| Media library                                             | Yes   | Yes              | Yes    | Yes                        |
| Manage guest authors                                      | Yes   | Yes              | Yes    | Yes                        |
| Link author profiles to team members                      | Yes   | Yes              | Yes    | No                         |
| Manage categories                                         | Yes   | Yes              | Yes    | No                         |
| Website builder and web templates                         | Yes   | Yes              | Yes    | Post preview only          |
| Publication, email, welcome email and onboarding settings | Yes   | Yes              | Yes    | No                         |
| Reports and email send results                            | Yes   | Yes              | Yes    | No                         |
| Subscriber list, forms and responses                      | Yes   | Yes              | Yes    | No                         |
| Import subscribers                                        | Yes   | Yes              | Yes    | No                         |
| Apply a do-not-send list                                  | Yes   | Yes              | No     | No                         |
| Export subscribers                                        | Yes   | Yes              | No     | No                         |
| Unsubscribe or delete segment members                     | Yes   | Yes              | No     | No                         |
| Free web address, domains and sending domains             | Yes   | Yes              | No     | No                         |
| Import content                                            | Yes   | Yes              | No     | No                         |
| Manage members and invitations                            | Yes   | Except the Owner | No     | No                         |
| Delete the publication, transfer ownership                | Yes   | No               | No     | No                         |

A publication has one Owner and any number of Admins. Nobody can be invited or promoted to Owner: only the Owner can hand it over with `POST /publications/:id/transfer-ownership`, which makes the old Owner an Admin in the same transaction. An old pending Owner invitation joins as Admin. Publications that already had several Owners keep them all until an Owner changes that.

Contributors cannot edit a post once it has been scheduled or published. They can view, preview and test it.

Enforce this on every API operation and queued action. Membership statuses: invited, active, suspended. Invitations are single-use, expiring and tied to the invited email/publication. Preserve at least one active Owner. Record `createdBy`, `updatedBy`, `publishedBy` and `sentBy` separately from visible authors. Cross-publication IDs must fail even when a user belongs to both publications. Reject unauthorized property updates rather than trusting hidden UI controls.

An editor chooses ordered `authorIds` (MVP maximum 10). The API validates all profiles belong to the post's publication, are active and are assignable by that member. Store ordering in `post_authors`. Require at least one author before publish/send. A profile contains `id`, `publicationId`, optional `userId`, `displayName`, `avatarAssetId`/resolved `avatarUrl`, `bio`, status and timestamps. No image is required: show initials; broken images also fall back to initials.

Current frontend keeps `author` text for old records/cards, plus `authorIds` and public `authors` snapshots. Migrate legacy text explicitly; do not match profiles across publications or silently merge unrelated same-name people. For the current local fixtures only, `/`, `&` and comma split the legacy byline. In production let the publication owner review ambiguous imports. Renaming a profile can update live web bylines; a prepared email retains the captured names/images. Use immutable/versioned image URLs so replacing a photo cannot mutate an already prepared email.

## Storage and core entities

Recommended foundation: PostgreSQL for relational data, object storage/CDN for images, and a durable job queue plus transactional outbox for sends. The NestJS API and a separate worker can remain in this monorepo. Choose ORM, auth provider, email provider, queue and hosting during backend setup; none are selected or installed by this document.

| Entities                                             | Required relationships/invariants                                                    |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------ |
| users, publications, memberships, invitations        | Tenant scope and role/status; unique membership per user/publication                 |
| author_profiles, assets                              | Publication-scoped profiles; optional linked user; validated asset ownership         |
| posts, post_versions, post_authors                   | Stable ID, unique publication/slug, draft vs published revision, ordered authors     |
| categories, post_categories                          | Publication-scoped categories with stable ID/slug; cards and archive fetch them      |
| websites, pages, website_versions, site_parts        | Page paths unique within site; one home; independent draft/published snapshots       |
| template_catalog, saved_templates, template_versions | Website/email/section kind, source ID/version, ownership; immutable catalog          |
| subscribers, consent_events, suppressions            | Publication/email uniqueness; subscribed/unsubscribed/pending state; opt-in evidence |
| campaigns, deliveries, outbox_jobs                   | Immutable content/layout snapshot; unique campaign/recipient delivery key            |
| domains, sender_identities                           | Verification status, provider IDs, DNS records, SSL state, tenant uniqueness         |
| provider_events, analytics_events                    | Webhook idempotency, campaign/post/publication scope; retention policy               |

Use JSON/JSONB for versioned Puck documents and rich-text/body structures; use relations for queryable author/category/membership/subscriber data. Store schema version and source template version. Do not put image binaries into database rows. Default template images can stay in the repository for MVP and move to a versioned CDN path later. Customer uploads go into object storage with DB metadata (owner, storage key, MIME, size, dimensions, processing status).

## Proposed API surface

All management routes below are authenticated and publication scoped under `/v1/publications/:publicationId`. Use server-derived identity, role checks, pagination, request limits and consistent errors (`code`, `message`, optional field errors). Return `404` or a non-leaking error for inaccessible resources.

| Endpoint family                                                                 | Responsibility                                                                      |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `GET/PATCH /`                                                                   | Publication details and allowed settings                                            |
| `/members`, `/invitations`                                                      | List/invite/update/revoke; invitation acceptance under authenticated account routes |
| `GET/POST /authors`, `PATCH /authors/:id`                                       | Public profiles and authorized fields; return assignable authors for writer         |
| `GET/POST /posts`, `GET/PATCH /posts/:id`                                       | Metadata/body draft, author IDs, category IDs, email audience/segments; search/filter/pagination |
| `GET /posts/audience/segments`, `POST /posts/audience/preview`                  | Saved segments with member counts and live recipient count preview for campaign targeting ([campaign-audiences.md](campaign-audiences.md)) |
| `GET /posts/access`                                                            | Whether a post can be made paid now ([reader-access.md](reader-access.md)) |
| `POST /posts/:id/publish`, `/unpublish`                                         | Publish website snapshot or remove public visibility                                |
| `POST /posts/:id/send`, `/email-sends`                                          | Email a post now or later, its status and results: see "The Send window"            |
| `/website`, `/website/pages`, `/website/parts/:part`, `/website/article-layout` | Draft documents and explicit publish operation                                      |
| `/templates`, `/templates/:id/draft`, `/templates/:id/save`                     | Publication-owned templates, separate working draft and saved version               |
| `POST /website/apply-template`                                                  | Clone a catalog version; explicit handling of existing website data                 |
| `/categories`                                                                   | Category CRUD; restrict deletion/merge if used                                      |
| `/assets/uploads`, `/assets/:id`                                                | Signed upload creation, completion validation, metadata and deletion safeguards     |
| `/subscribers`, `/subscriber-imports`, `/analytics`                             | Paginated management, validated asynchronous imports and aggregate metrics          |
| `/domains`, `/senders`, `/:id/verify`                                           | Attach/check identities, return provider DNS status                                 |

Global authenticated endpoints: current account, memberships/publications, creating a publication. Global catalog: `GET /v1/templates?kind=website|email|section` with name, category, preview URL, version and allowed block types. Return copied documents on use, never a live reference to catalog data. Don't expose another publication's saved templates as public catalog entries.

### Subscriber CSV transfers

In the Subscribers dashboard, Members and above can import Generic CSV or beehiiv files and view recent subscriber import receipts. Only Admins and the Owner can apply a separate do-not-send list, export eligible free readers or audience records, and see those receipts. Apply the Prisma migration before enabling the dashboard on an existing database. Set `SUBSCRIBER_TRANSFERS_ENABLED=false` and restart the API to pause transfers. Completed receipts remain available.

The API checks publication permissions on every transfer request and the dashboard origin on POST requests. Confirmations and downloads require a sign-in within the last 30 minutes. Previews expire after 30 minutes. The original CSV stays in browser memory between review and confirmation. The database stores a keyed fingerprint, approved row numbers and a receipt. Confirmation commits the bounded batch atomically and can be retried with the same preview. Imports accept up to 1 MiB and 10,000 data rows. Exports return up to 25,000 matching rows per file, with a continuation for larger audiences.

Import a beehiiv segment for the same newsletter using Active status and no suppression. Import source opt-outs separately before starting the first campaign. Do-not-send imports durably block addresses in the publication, including addresses without an existing subscription. A delivery worker must select only active recipients and recheck their status before sending. The transfer flow does not send campaigns or migrate paid entitlements.

The same transfer endpoints also accept `segmentId` (and `segmentColumns` on generic exports) so Members and above can import CSVs or pasted addresses into manual segments, and Admins and Owners can export any segment's members with chosen identity, subscription and 30-day activity columns. See [Segment CSV transfers](segment-transfers.md). For bulk tagging, unsubscribing and deleting segment members, see [Segment bulk actions](segment-bulk-actions.md).

Public endpoints, resolved to a publication by verified host/subdomain, must return **published** data only: site/page config, article by slug, archive with search/category/cursor, subscription/confirmation, and unsubscribe. Rate-limit and validate public writes. Profile/canonical URLs must use the publication's resolved public host, not `/editor` or an arbitrary client origin. Render published pages/articles on the server for SEO, Open Graph metadata and social sharing.

Example draft request (shape, not an existing route):

```json
{
  "version": 4,
  "title": "A useful AI update",
  "slug": "a-useful-ai-update",
  "excerpt": "What changed and why it matters.",
  "coverAssetId": "asset_123",
  "authorIds": ["author_1", "author_2"],
  "categoryIds": ["category_ai"],
  "body": { "schemaVersion": 1, "root": { "props": {} }, "content": [] },
  "emailTemplateVersionId": "template_version_5"
}
```

Post emails use the title as the subject and the excerpt as preview text. The API derives `emailSubject` and `emailPreheader` from those fields, even if an older client supplies custom values.

The frontend currently stores `category` as text and inline `emailTemplate` data; adapt these through a repository/DTO mapping rather than pretending stable category/template version IDs already exist. The server may accept an inline per-post layout draft after validation; published/campaign versions must resolve it into an immutable snapshot. Responses should include ordered public `authors` for rendering and an optional derived legacy byline string.

Use optimistic concurrency (`version` or ETag/If-Match). Reject stale saves with `409`/`412`, return the latest revision and preserve the client's unsaved document. Avoid silent last-write wins. Autosave draft revisions; explicit template save updates its committed version. A publish request must identify the expected draft version so a newer edit cannot be published accidentally.

## Publish and send pipeline

1. Validate membership, required title/slug/author/body, assets/categories and allowed document schema. Check unique slug and expected revision.
2. Build a website post revision and/or immutable campaign snapshot. The client chooses web, email or both; one click may orchestrate the two operations, but the results and errors remain distinct.
3. A campaign captures content, metadata, ordered author snapshots, email layout, template version, sender identity, recipient snapshot policy, public URL and asset versions. Scheduling uses explicit UTC instants plus user timezone for display.
4. In one transaction create campaign state and an outbox entry. A worker processes the outbox and creates recipient deliveries. Require an idempotency key for user send actions and a unique `(campaignId, subscriberId)` key. At-least-once processing requires deduplication and provider-aware retry handling; do not promise exactly-once delivery.
5. Revalidate the email renderer on the server. Existing `prepareArticleEmail` and `renderNewsletter` provide the source behavior: structured body, presentation tables, inline styles, absolute hosted images, subject/preheader and validation issues. Resolve unsubscribe/link tokens per recipient, produce a plain-text alternative and preserve final send artifacts. Never accept arbitrary client HTML as trusted output.
6. Verify sender/domain status; apply publication and provider suppression rules immediately before send. Do not email unsubscribed, bounced or complaint-suppressed recipients. Handle worker retries, cancellation and schedule changes with explicit campaign states and leases.
7. Verify provider webhook signatures; deduplicate event IDs, tolerate out-of-order/repeated events and persist delivery/bounce/complaint changes. Metrics should distinguish delivered/opens/clicks, including known privacy/bot limitations.

### The Send window

**Publish** puts a post on the website and never emails it. **Send** emails a post, and also publishes it on the channels chosen under "Where this post goes" (`publishOnWeb`, `sendEmail`). A post can be emailed once. An email-only post has no Publish button.

| Route (under `/v1/publications/:publicationId`) | Permission       | What it does                                                                                     |
| ----------------------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------ |
| `POST /posts/:id/publish`                       | `posts.publish`  | `{ version, email: false }`. Website only. `409 email_only` for a post that only goes out by email |
| `POST /posts/:id/send`                          | `posts.publish`  | `{ version, audience, scheduledAt?, timeZone? }`. Without a time it goes out after the undo time |
| `POST /posts/:id/test-emails`                   | `posts.publish`  | `{ to: [...] }`, up to 5 addresses                                                               |
| `POST /posts/:id/test-email`                    | `posts.edit`, plus `posts.publish` if the address is unverified | A test to the signed-in person's account address |
| `GET /email-sends/audiences`                    | `posts.publish`  | How many active readers each audience has: `EVERYONE`, `FREE`, `PAID`                            |
| `GET /email-sends`, `GET /email-sends/:id`      | `analytics.read` | Status and counts                                                                                |
| `POST /email-sends/:id/cancel`                  | `posts.publish`  | Stops it in the undo time or before its scheduled time. `409 send_started` after that            |
| `POST /email-sends/:id/reschedule`              | `posts.publish`  | `{ scheduledAt, timeZone }`, for a scheduled email only                                          |
| `POST /email-sends/:id/retry`                   | `posts.publish`  | Continues a failed email with the readers it did not reach                                       |

How a send runs:

- The request locks the post, checks its version, copies it into an immutable `PostVersion` and queues one `email_sends` row with the requested tier and the saved segment IDs. The unique index `email_sends_post_id_once_key` allows one send per post that was not stopped, so double clicks, two tabs or two servers cannot create a second one (`409 already_sent`). A send that failed before its first email is replaced by the next one.
- "Send now" waits 20 seconds on the server (`UNDO_MS`); a scheduled send waits for its time. Both are rows in the database, so a restart does not lose them. The worker checks for due sends every few seconds. Waiting sends use markers in the year 9999. Segment sends also keep their active and expired leases far ahead so the original worker leaves them alone. During deployment, targeted drafts can be saved after the send guards are installed. See [campaign audiences](campaign-audiences.md) for migration recovery and rollback.
- When it is due, the worker claims the send in one statement, so either the worker or a cancel wins, never both. It renders the copy and publishes it on its channels. For segment sends, that transaction stores a fixed recipient list from current membership. [Campaign audiences](campaign-audiences.md) covers audience errors and rollback. Up to 5 sends run at the same time, so a long one does not delay a scheduled one.
- A delivery row is written right before each email. An email whose outcome is unknown, such as a timeout or a 5xx answer from SES, is never sent again: a reader may miss a post, but does not get it twice.

What happens to a post that changes while its email waits:

- **Edited:** the email and the publication use the copy from the moment Send was pressed. Later edits stay in the draft. To include them, cancel and send again.
- **Published:** the newer version stays live; the email still contains the copy.
- **Unpublished, deleted, or Email turned off:** refused with `409 email_pending` until the email is stopped.
- **Cancelled:** the post goes back to what it was: a draft, unpublished, or live.

Other rules:

- The Send window suggests the publication's time zone, or the device's while the publication is still on the default UTC. The Posts list shows times in the device's time zone and names it.
- `email_send_plans` holds the chosen time zone and template version. `test_emails` records the last 24 hours of tests subject to the limits of 30 an hour per publication and 20 a day per address. Only your verified account address is exempt from those limits and the publication’s do-not-send list. The general request limit applies to both routes. Tests never contain a subscriber's unsubscribe link.
- An editor opened before Send existed gets `409 use_send` when it publishes a post for the first time, because it still promises an email.
- Delivered and bounced counts come from SES events. Locally emails are only written to the log, so these stay 0.

Use secret storage for provider keys; never place credentials in Puck data, browser storage or public API responses. Signed unsubscribe tokens must be scoped and tamper resistant. Implement appropriate one-click unsubscribe headers/endpoint behavior for production sending and confirm the selected provider's current requirements. Do real inbox compatibility tests in supported email clients; the browser preview is insufficient.

## Assets, documents and URL safety

Issue signed uploads to a publication-owned prefix, verify completed objects server-side, restrict size/MIME/dimensions and sanitize or rasterize untrusted SVG. Do not fetch arbitrary URLs server-side without SSRF protections. Do not delete referenced assets used by published pages or prepared campaigns. Allow versioned asset replacements.

Validate nesting/node/text limits, block allowlists, slot compatibility, style values, safe URL protocols and rich-text sanitization on every write and render boundary. Reuse existing renderer tests, but do not treat local `validLibrary` as an API authorization/schema validator. Website-only CSS/animations/positioning must not leak into the email renderer. Reject unknown blocks with actionable errors rather than silently dropping important content.

## Domains and sender identities

Reserve a unique publication subdomain (including reserved-name rules) and resolve hosts server-side to exactly one publication. Normalize domains, verify ownership before serving customer content, provision/renew TLS and handle removed domains safely. Custom web domains and email sender domains are separate identities/statuses.

Provider-generated DNS records and verification checks must come from the selected hosting/email services. Show record type/name/value and status, track pending/verified/failed, and recheck asynchronously. Configure DKIM/SPF/DMARC and return-path requirements according to the selected provider. Only an authorized verified sender may be used; reject arbitrary From addresses. Do not hardcode DNS values from this prototype.

## Integration sequence and acceptance checks

1. **Identity and tenancy:** auth, publications, memberships/roles, author profiles and assets. Test cross-publication access, role restrictions, invitations and last-owner protection.
2. **Persistent drafts:** repositories/API for website/pages/parts, posts and saved templates; shared schema validation, versions and conflict recovery. Test template cloning isolation and independent post copies. Back up and explicitly import local drafts after authentication; validate imports, remap IDs/asset references, assign ownership, deduplicate imports and retain originals until success. Do not silently upload browser data on login.
3. **Public website publishing:** published snapshots and domain-aware SSR, article header/body, archive search/category pagination, canonical/OG metadata. Test that unpublished drafts never appear publicly and slug changes have a redirect policy.
4. **Subscribers and delivery:** consent/subscription confirmation, unsubscribe/suppression, verified sender, one campaign worker and webhooks. Test duplicate sends/retries, stale revisions, scheduled cancellation, unsubscribe during a queued send and profile/template edits after snapshot creation.
5. **Custom domains and statistics:** ownership/DNS/TLS, free subdomains, delivery/aggregate reporting and audit visibility.

Backend work is ready to start with steps 1–2 while additional website pages are designed. Keep a vertical slice working before adding billing, automation journeys or advanced analytics. Those are not required by the current frontend MVP.

## Services forms and Custom HTML

The Services frontend adds website-only `ProcessSteps`, `Form`, `RichText` and `CustomHtml` blocks. Reject them in newsletter/email documents. See [Services usage and limits](services.md) for the implemented editor fields. `Services HTML test` is a local QA page, not a production template page; exclude it from customer provisioning.

Persist form definitions as versioned resources owned by a publication/site, with page/block references and stable field IDs. Duplicating a form must create an independent server form identity. The current maximum is 30 fields, with response strings capped at 5,000 characters. Support the defined field types, required flags, select choices and layout/theme metadata.

A service inquiry must not silently subscribe the sender to a newsletter; subscription requires its own explicit consent flow. No file uploads or multi-step forms are implemented. Add upload ownership, object storage, allowed sizes/types and server validation before introducing file fields.

### Contact forms and their emails

Publishing a website creates or updates one server form for each `Form` block on a page. The public website gets their IDs as `forms: { [pageId]: { [blockId]: formId } }`. A visitor's answers are checked against the published form, saved, and then emailed to the publication's receivers. Forms marked `subscriberOnboarding` are a separate flow and send no such email.

| Route (under `/v1/publications/:publicationId`)       | Permission                                        | What it does                                                     |
| ----------------------------------------------------- | ------------------------------------------------- | ---------------------------------------------------------------- |
| `GET /forms`, `PATCH /forms/:formId`                  | `forms.read` / `forms.manage`                     | List forms; rename, pause or resume one                          |
| `GET /forms/:formId/submissions[/:submissionId]`      | `forms.read`                                      | Answers, newest first with a cursor; or one answer               |
| `DELETE /forms/:formId/submissions/:submissionId`     | `forms.manage`                                    | Delete an answer                                                 |
| `GET /form-receivers`                                 | `forms.read`                                      | The switch and the receiver list                                 |
| `PATCH /form-receivers`, `POST /form-receivers`       | `forms.manage`                                    | Switch emails on or off; add an address                          |
| `POST /form-receivers/:receiverId/confirmation`       | `forms.manage`                                    | Send the confirmation email again                                |
| `DELETE /form-receivers/:receiverId`                  | `forms.manage`                                    | Remove an address                                                |

Public routes: `POST /v1/public/forms/:formId/submissions` (with `Idempotency-Key`), `POST /v1/public/form-receivers/confirm` and `/stop` (the secret of an emailed link in the body, no sign-in). The links open `/contact-emails/confirm` and `/contact-emails/stop` on the web app with the secret in the URL fragment. Opening a link changes nothing; pressing the button does.

| Table                         | Holds                                                                                            |
| ----------------------------- | ------------------------------------------------------------------------------------------------ |
| `form_email_settings`         | Per publication: emails on or off, and whether the Owner is on the list. No row means on and yes |
| `form_receivers`              | Addresses that were added, confirmed, stopped, blocked or removed                                |
| `form_receiver_confirmations` | Confirmation links: hash only, single use, valid for 3 days                                      |
| `form_email_checks`           | One row per answer the worker has looked at, with the outcome                                    |
| `form_notifications`          | One row per answer and address: state, attempts, provider message ID                             |

Receiver rules:

- At most 10 per publication. The Owner's account address is on the list from the start, without a row, and follows an ownership transfer. Removing it is permanent: a later Owner is not added by itself.
- An address gets emails once it is the verified account address of an active team member, or once it was confirmed by its link. A member who leaves stops receiving, unless they also confirmed the address by its link.
- Every notification has a link to stop. A stopped address must confirm again when it is added again.
- A hard bounce or complaint, from the same SES events as other email, blocks the address for that publication.
- Limits: 60 seconds between confirmation emails to one receiver, 20 a day per publication, 5 a day per address across all publications.

Notification rules:

- Saving an answer does not depend on email. A worker looks for saved answers of the last 24 hours without a `form_email_checks` row, and queues one email per receiver in one transaction. Answers saved while the tables do not exist yet are emailed after the migration.
- An email is marked as being sent before it goes out, so a restart never sends it twice. Only failures where the provider surely did not accept it are tried again, up to 5 attempts. A timeout, a lost connection or a 5xx answer is not one of those: the email becomes `FAILED`, and its `error` says that it may have been sent.
- At most 100 notification emails an hour per publication. Answers over the limit are saved without an email.
- Sent from `no-reply@` on the app domain, not the newsletter address, and not counted in newsletter statistics. Reply-To is the visitor's address when they gave a valid one. All visitor text is escaped, and line breaks are taken out of headers.
- The public form has a hidden field. When it is filled in, the API answers as usual and saves nothing.

Treat authored HTML/CSS as untrusted stored content. Retain the empty iframe sandbox and fixed CSP in public rendering, and never execute it on the server or feed it into the email renderer. Do not add an allow-scripts switch. HTML/CSS bounds and document validation must be enforced server-side as well as in the local prototype.

## Automations

Email workflows. Includes the catalog, drafts, their emails, copies, preflight (`ACTIVATE` and `PUBLISH_CHANGES`), test sends, activation (`FUTURE` and `INCLUDE_LAST_30_DAYS`), live changes (`NEW_ONLY` and `UNSENT_AND_NEW`), turn off (`FINISH` and `STOP`), delete, 30-second undo, form repair, the list of readers inside, manual reader management (add, send next, take out), dashboard and per-automation results, consent epochs, and the engine that lets readers in, moves them through waits, checks and tags, sends their emails and records what the provider reports about them. All ten triggers are implemented. `FORM_SUBMITTED` requires form confirmation, and `LINK_CLICKED`, `QUIET` and `FREE_OPEN_THRESHOLD` require email event tracking. Unmeasured or denominator-free rates are `null` with a reason, never a fabricated zero.

| Route (under `/v1/publications/:publicationId/automations`) | Permission                        | What it does                                                                 |
| ----------------------------------------------------------- | --------------------------------- | ---------------------------------------------------------------------------- |
| `GET /`                                                     | `analytics.read`                  | Automations, last changed first, with a cursor; publication monthly summary and per-automation totals |
| `GET /:id/results`                                          | `analytics.read`                  | Lifetime and monthly results, newsletter benchmark, health, per-email breakdown and weakest step |
| `GET /catalog`, `GET /options`                              | `publication.update`              | Goals, triggers, limits and capabilities; choices for the editor             |
| `POST /`                                                    | `publication.update`              | New draft: `name`, optional `starterKey`. Needs `Idempotency-Key`            |
| `GET /:id`, `PATCH /:id`                                    | `publication.update`              | Graph, schedule, problems, live version and email summaries; rename          |
| `PUT /:id/draft`                                            | `publication.update`              | Save the graph                                                               |
| `GET` and `PUT /:id/emails/:stepId`                         | `publication.update`              | One email: save a `design`, or only `subject` and `preheader`                |
| `POST /:id/emails/:stepId/copy`                             | `publication.update`              | Fill the step from `source: { type, id }`. Needs `Idempotency-Key`           |
| `POST /:id/preflight`                                       | `publication.update`              | Check a draft before turning it on: `expectedRevision`, `intent`             |
| `POST /:id/tests`                                           | `publication.update` (`+ posts.publish` for other addresses) | Email a test of the draft (202). Needs `Idempotency-Key` |
| `GET /:id/tests/:runId`                                     | `publication.update` (requester only) | Progress of a test, due times and why an email wasn't sent              |
| `POST /:id/activate`                                        | `publication.update` + `posts.publish` | Turn a ready automation on (`FUTURE` → 200, `INCLUDE_LAST_30_DAYS` → 202). Needs `Idempotency-Key` |
| `POST /:id/changes`                                         | `publication.update` + `posts.publish` | Publish changes to an `ON` automation (`NEW_ONLY` or `UNSENT_AND_NEW`). Returns new version, `impactedCount` and 30 s undo token. Needs `Idempotency-Key` |
| `POST /:id/turn-off`                                        | `publication.update` + `posts.publish` | Turn off (`FINISH` or `STOP`). Returns inside count, estimate (if predictable) and 30 s undo token. Needs `Idempotency-Key` |
| `DELETE /:id`                                               | `publication.update` (`+ posts.publish` when `ON`) | Soft-delete with `If-Match` revision, fence active runs like `STOP`, return 30 s undo token. Needs `Idempotency-Key` |
| `POST /:id/undo`                                            | Original op permissions (actor only) | Undo a recent `FINISH`, `STOP`, `DELETE` or `PUBLISH_CHANGES` within 30 s. Needs `Idempotency-Key` |
| `POST /:id/repair-form`                                     | `publication.update` + `posts.publish` | Replace an unavailable form binding and turn the automation on. Needs `Idempotency-Key` |
| `GET /:id/readers`                                          | `subscribers.manage`              | Readers inside now: `search`, `limit`, `cursor`; next email, holds, actions  |
| `POST /:id/readers/preview`                                 | `subscribers.manage`              | Who of one reader or one segment would enter: `subscriberId` or `segmentId`  |
| `POST /:id/readers`                                         | `subscribers.manage` + `posts.publish` | Add those readers: `selectionId`, `expectedRevision` → 202. Needs `Idempotency-Key` |
| `POST /:id/readers/:enrollmentId/send-next`                 | `subscribers.manage` + `posts.publish` | Send the reader's next email now. Needs `Idempotency-Key`                 |
| `DELETE /:id/readers/:enrollmentId`                         | `subscribers.manage`              | Take one reader out, with `If-Match`. Needs `Idempotency-Key`                |
| `GET /:id/operations/:operationId`                          | Original op permission (requester only) | Batch status, counts, skipped by reason and failure summary              |
| `POST /:id/copy`                                            | `publication.update`              | A separate automation with its own emails. Needs `Idempotency-Key`           |

- **Revisions.** Every edit sends `expectedRevision`, the automation's `revision` it was based on, and gets the new one back. A stale edit gets 409 `version_conflict` with `details.currentRevision`, and nothing is saved.
- **Emails.** A save adds a row to `automation_email_revisions` and points the step at it. Rows are never changed: a database trigger refuses it. `source` says where the content came from and stays when the email is edited. The subject and preview text live in `design.email.root.props`. A graph may only use an `emailRevisionId` saved for the same step of the same automation; otherwise 422 `invalid_email_revision`.
- **Drafts** may be unfinished: `issues` lists what is still missing, with `stepId` and `path`. An unknown step type, a duplicate step ID or an unsafe link is refused with 400 (`invalid_workflow`, `invalid_email`).
- **Copy sources.** `SENT_EMAIL` (an ID from `/options?kind=sent_emails`), `TEMPLATE`, `STARTER` and `AUTOMATION_EMAIL` (an `emailRevisionId`). The copy is detached. `notices` in the answer says in plain words what was changed, such as preview text cut at 300 characters. A sent email must have reached at least one reader. It is rebuilt from the snapshot and layout that were sent, with the post's title, byline, date and pictures written in as normal blocks and without the "Read online" link. The first-name field becomes `{{first_name|fallback}}`, which `personalize` in `src/email/subscriber-mailer.ts` fills in. Buttons that led to the post lead to its current address: it is the same post, and the old domain may be gone. When the layout was not kept, the answer is 422 `source_unavailable`. The sent HTML is never returned.
- **Paid posts.** A paid post is sent in two versions: `FULL` for paid readers and `OPENING` for free readers. Copying one needs `source.variant` to choose a version; without it the answer is 422 `variant_required`. The send's audience is not used to guess, because it doesn't record who got which version. Every other email, and a paid post sent before openings existed, has one version: `FULL` is the default and `OPENING` gets 422 `variant_unavailable`. Any other value gets 400 `validation_failed`. The email's `source` keeps `variant` and `paidPost`, also through edits and further copies, so a later check can warn before full paid content goes to free readers.
- **`Idempotency-Key`** (1 to 200 characters, no spaces) belongs to one person and one operation. The same request again gets the first answer, even if the automation changed since. The same key with another request gets 409 `idempotency_mismatch`. A refused request leaves the key free. `runCommand` in `src/automations/automation-commands.ts` reauthorizes active membership and the operation's permissions inside its transaction before returning a stored result or mismatch.
- **An automation's copy** is off when the original was ever turned on, otherwise a draft. It has no history.

### Who can do what

A suspended member, or someone of another publication, can do nothing here. The rows are tested in `test/roles.e2e-spec.ts`.

| Task | Permission | Owner, Admin | Member | Contributor |
| --- | --- | --- | --- | --- |
| See the list and results | `analytics.read` | yes | yes | no |
| Make, edit, check, copy and test (own address) | `publication.update` | yes | yes | no |
| Turn on or off, publish changes, repair, delete while on, test to other addresses | `publication.update` + `posts.publish` | yes | yes | no |
| See readers inside, preview an addition, take out | `subscribers.manage` | yes | yes | no |
| Add readers, send next | `subscribers.manage` + `posts.publish` | yes | yes | no |
| Choose a paid plan (`/options?kind=plans`) | `plans.manage` | yes | no | no |
| Choose a form (`/options?kind=forms`) | `publication.update` + `forms.read` | yes | yes | no |

Some things also belong to one person: a confirmation, a selection, a test and an operation can only be used or seen by whoever started them, and only that person can undo. Commands check the role again inside their transaction.

### Errors

Every error is `{ "code", "message", "fieldErrors"?, "details"? }`, with a `message` in plain English. These can come from any automation route; the sections below name the others.

| Status and `code` | When |
| --- | --- |
| 400 `validation_failed`, `invalid_cursor` | The body, query or cursor is malformed. `fieldErrors` has `path` and `message`. |
| 400 `idempotency_key_required` | A route that needs `Idempotency-Key` got none. |
| 401 `unauthorized`, 403 `forbidden` | Not signed in, or the role doesn't allow it. |
| 404 `automation_not_found` | Not in this publication, or deleted. |
| 409 `version_conflict` | Someone else changed it. `details.currentRevision` has the revision to load. |
| 409 `idempotency_mismatch` | The key was used for another request. |
| 409 `busy` | Something else holds what is needed. Try again with the same key. |
| 429 `rate_limited` | Too many requests. |

```json
{ "code": "version_conflict", "message": "This automation changed since you opened it. Your changes were not saved.", "details": { "currentRevision": 3 } }
```

### Drafts and their emails

**`GET /catalog`** says what can be built and what works on this server (lists shortened):

```json
{
  "schemaVersion": 1,
  "goals": [{ "key": "welcome-new-readers", "name": "Welcome new readers", "description": "Greet new website subscribers over three emails on days 0, 2 and 5.", "triggerType": "SIGNUP", "emailCount": 3, "requiresConfiguration": false, "available": true, "unavailableReason": null }],
  "triggers": [{ "type": "FORM_SUBMITTED", "label": "Submits a form", "description": "Starts after a verified submission to a selected live form.", "scratchAvailable": true, "available": false, "unavailableReason": "form_identity_unavailable" }],
  "emailStarters": [{ "key": "best-stories", "name": "Best stories", "description": "Point readers to the pieces that best show what you write." }],
  "stepTypes": ["EMAIL", "WAIT", "CHECK", "ADD_TAG", "END"], "audiences": ["EVERYONE", "SEGMENT"], "reEntryPolicies": ["ONCE", "EVERY_TIME"],
  "checkRules": ["OPENED", "CLICKED", "PAID", "IN_SEGMENT"], "waitUnits": ["HOUR", "DAY", "WEEK"], "specialDateOccasions": ["SIGNUP_ANNIVERSARY"],
  "defaults": { "reEntry": "ONCE", "overlapPolicy": "SKIP_OVERLAP", "undoWindowSeconds": 30, "billingHoldExpiryHours": 72, "maxSteps": 100, "maxNestedChecks": 10, "previewTextRequired": true, "quietDays": 30, "freeOpenThreshold": 5 },
  "capabilities": { "admissionEnabled": true, "dispatchEnabled": true, "formConfirmationEnabled": false, "readerTimezone": false, "websiteClicks": false, "externalLinkVerification": false, "paymentsAvailable": false }
}
```

**`GET /options?kind=…&search=…&limit=50&cursor=…`** answers `{ "items": [], "nextCursor": null }`. For readers, use `GET /subscribers`.

| `kind` | An item |
| --- | --- |
| `forms` | `id`, `name`, `isLive`, `acceptingSubmissions`, `version`, `subscriberOnboarding`, `monthSubmissions`, `emailFields` and `checkboxFields` (each `id`, `label`) |
| `segments` | `id`, `name`, `type`, `memberCount` |
| `tags`, `plans` | `id`, `name`, and for plans `status` |
| `sent_emails` | `id`, `postId`, `subject`, `sentCount`, `sentAt`. Only emails that reached someone |
| `starters` | `key`, `name`, `description`, `subject`, `preheader`, `starterVersion` |
| `tracked_links` | `url`, `clickCount`, `lastClickedAt`. Of the last 90 days, or of one `sendId` or `postId` |

**`POST /`** with `{ "name": "Welcome new readers", "starterKey": "welcome-new-readers" }` answers 201 with the automation. Without `starterKey` the draft is empty. The same representation comes back from `GET /:id`, `PATCH /:id`, `PUT /:id/draft`, `POST /:id/copy` and the commands below, which add their own fields:

```json
{
  "id": "01900000-0000-7000-8000-000000000010", "name": "Welcome new readers", "state": "DRAFT", "revision": 1,
  "graph": {
    "schemaVersion": 1, "trigger": { "type": "SIGNUP" }, "audience": { "type": "EVERYONE" }, "reEntry": "ONCE", "first": "email_1",
    "steps": [
      { "id": "email_1", "type": "EMAIL", "emailRevisionId": "01900000-0000-7000-8000-000000000020", "next": "wait_1" },
      { "id": "wait_1", "type": "WAIT", "amount": 2, "unit": "DAY", "next": null }
    ]
  },
  "emails": [{ "stepId": "email_1", "emailRevisionId": "01900000-0000-7000-8000-000000000020", "emailRevision": 1, "subject": "Welcome, {{first_name}}", "preheader": "Glad you’re here.", "source": { "type": "WORKFLOW_STARTER", "id": "welcome-new-readers", "stepId": "email_1", "version": 1 }, "savedAt": "2026-12-28T19:00:00.000Z" }],
  "schedule": {
    "offsetMode": "nominal", "timeZone": "UTC", "timeZoneSource": "publication", "emailCount": 1,
    "emails": [{ "stepId": "email_1", "ordinal": 1, "offsetDays": 0, "offsetHours": 0, "waits": [], "branchPath": [], "conditional": false, "hasCalendarRules": false, "ambiguousOffset": false, "offsetMode": "nominal", "scheduledAt": null }]
  },
  "issues": [], "liveVersion": null, "hasUnpublishedChanges": true,
  "allowedCommands": ["RENAME", "SAVE_DRAFT", "SAVE_EMAIL", "COPY_EMAIL", "COPY", "DELETE", "PREFLIGHT", "ACTIVATE"], "allowedChangeScopes": [],
  "offReason": null, "lastForm": null, "drainMode": null, "draining": null, "drainingCount": null, "attentionReason": null, "attention": null, "undo": null,
  "metrics": { "inside": null, "completed": null, "held": null, "failed": null, "failures": null, "unavailableReason": "draft" },
  "firstActivatedAt": null, "lastActivatedAt": null, "createdAt": "2026-12-28T19:00:00.000Z", "updatedAt": "2026-12-28T19:00:00.000Z"
}
```

`emails` is in the order of the steps. The steps a graph can have, besides those above:

```json
[
  { "id": "wait_2", "type": "WAIT", "amount": 1, "unit": "WEEK", "localTime": "09:00", "skipWeekends": true, "next": "check_1" },
  { "id": "check_1", "type": "CHECK", "rule": { "type": "OPENED", "emailStepId": "email_1", "waitStepId": "wait_2" }, "yes": null, "no": "tag_1" },
  { "id": "tag_1", "type": "ADD_TAG", "tagId": "01900000-0000-7000-8000-000000000090", "next": "end" },
  { "id": "end", "type": "END" }
]
```

| Request | Body | Answer |
| --- | --- | --- |
| `PATCH /:id` | `{ "expectedRevision": 1, "name": "Welcome series" }` | 200, the automation |
| `PUT /:id/draft` | `{ "expectedRevision": 2, "graph": { … } }` | 200, the automation. 400 `invalid_workflow` with `details.issues`, 422 `invalid_email_revision` |
| `GET /:id/emails/email_1` | | 200, the email |
| `PUT /:id/emails/email_1` | `{ "expectedRevision": 3, "subject": "Welcome!" }`, `preheader`, or a whole `design` | 200, the email. 400 `invalid_email` |
| `POST /:id/emails/email_1/copy` | `{ "expectedRevision": 4, "source": { "type": "STARTER", "id": "best-stories" } }` | 201, the email with `notices`. 422 `source_unavailable`, `variant_required` or `variant_unavailable` |
| `POST /:id/copy` | `{ "expectedRevision": 5 }` | 201, the new automation: `"name": "Copy of Welcome series"`, `"revision": 1` |

An email has the automation's new `revision` and its own `emailRevision`:

```json
{ "stepId": "email_1", "revision": 4, "emailRevisionId": "01900000-0000-7000-8000-000000000021", "emailRevision": 2, "subject": "Welcome!", "preheader": "Glad you’re here.", "source": { "type": "WORKFLOW_STARTER", "id": "welcome-new-readers", "stepId": "email_1", "version": 1 }, "savedAt": "2026-12-28T19:05:00.000Z", "design": { "email": {}, "body": {} } }
```

### Preflight

`POST /:id/preflight` with `{"expectedRevision":12,"intent":"ACTIVATE"}` checks the saved draft. It renders every email with the real renderer, outside any transaction, and never sends, queues or enrolls. The only thing it saves is a confirmation. One person can check 10 times a minute, then gets 429. For an automation that is already on, use `PUBLISH_CHANGES`.

A problem that can be corrected is not an error: the answer is 200 with `ready: false`.

```json
{
  "revision": 12, "intent": "ACTIVATE", "ready": false,
  "issues": [
    { "code": "subject_required", "stepId": "email_3", "path": "email.root.props.subject", "message": "Enter a subject line for this email" }
  ],
  "warnings": [], "emailCount": 3,
  "linkChecks": [
    { "stepId": "email_1", "blockId": "cta", "url": "https://jane.example.com/about", "syntax": "valid", "internal": "valid", "reachability": "unverified" }
  ],
  "affectedReaders": { "future": 0, "last30Days": 40, "last30DaysNotWelcomed": 12 },
  "estimatedMonthly": 38, "estimatedMonthlyUnavailableReason": null,
  "eligibleRecent": 40, "alreadyWelcomed": 28,
  "conflicts": { "welcomeEmail": { "choices": ["REPLACE", "BOTH"], "queuedToCancel": 2, "sending": 0 }, "otherSignupAutomations": [] },
  "checkedAt": "2026-12-28T19:00:00.000Z", "confirmationId": null, "expiresAt": null
}
```

When it is ready, `ready` is `true`, `issues` is empty, `confirmationId` is a UUID and `expiresAt` is 15 minutes after `checkedAt`. `warnings` never stop it.

Errors look like `{"code":"version_conflict","message":"This automation changed since you opened it. Load it again to check it.","details":{"currentRevision":13}}`: 400 `validation_failed`, 403 `forbidden`, 404 `automation_not_found`, 409 `version_conflict` (also when the draft changes during the check), 409 `already_on` (for `ACTIVATE` while `ON`), 409 `not_on` (for `PUBLISH_CHANGES` while not `ON`), 409 `preflight_stale` (the publication's name, logo or mailing address changed during the check).

- **Issues** come from the graph, its references, the trigger (`trigger_unavailable`, `form_identity_unavailable` while form confirmation is off or has no page), each email (`subject_required`, `preheader_required`, `empty_body`, `blank_link`, `unsafe_link`, `invalid_link`, `cannot_render`, `address_not_in_email`, `unsubscribe_link_missing`, `unsubscribe_link_misused`...), clicks a check can never see (`check_link_not_in_email`, `check_email_without_links`), opens or clicks that a check needs but aren't tracked (`open_tracking_off`, `click_tracking_off`, `tracking_unavailable` when emails go through SES without `EMAIL_EVENTS_QUEUE_URL`), and sending (`sender_required`, `mailing_address_required`, `email_unavailable`, `emails_paused`). `render_unavailable` means the renderer didn't answer: try again.
- **Rendering.** An email with issues of its own isn't rendered, so the address, the unsubscribe link and clicks are checked once those are corrected. The address and the unsubscribe link must be visible in the rendered email. The address has to be there as a whole: `1 Main St` is not found in `11 Main St`, `2/1 Main St` or `1 Main Street`. A link counts as clickable only with visible text or a picture in it. Text is judged as a reader without a name gets it, so `{{first_name|…}}` needs a visible fallback. **Known limit:** text in the same colour as its background counts as visible. Email colours are inherited in ways that can't be worked out reliably, and a publisher would have to choose this on purpose. At most five emails are rendered at once per API process. The subject, preview text and body are judged after the same placeholders are removed as when sending: both use `sendableEmail` in `src/automations/email-placeholders.ts`.
- **Checked again at the end.** Everything that can change outside the draft (references, tracking, sender, address, plan and own pages) is read in one snapshot after rendering, by `AutomationReadinessService.check`. Activation calls it again in its transaction, together with `requireConfirmation`.
- **Links.** `syntax` is `valid`, `blank` or `unsafe`. `internal` is only for links to this publication's website: `valid`, `missing` (an issue, `internal_link_not_found`), or `unknown` when the database can't tell, such as a file. Under `/subscribe` only the pages the web app has are valid; addresses that only take a form, such as `/subscribe/unsubscribe`, are `missing`. The lists are in `workflow-links.service.ts`, and a test compares them with the web app. `reachability` is `unverified` for every web address: the API never opens one, so this must not be shown as "works". A link without a host, such as `/about` or `#top`, is an issue (`relative_link`), because only full addresses are checked against the website's pages. A placeholder in the website or email address of a link, such as `https://{{company}}`, is an issue (`invalid_link`, `syntax` is `unsafe`), because the sent link would lead nowhere; in the rest of the address it is fine.
- **Numbers** are for `SIGNUP` automations and `null` otherwise. `eligibleRecent` is the website signups of the last 30 days who are active, not on the do-not-send list and in the audience's segment. `alreadyWelcomed` of them have a welcome email that was sent, is being sent or failed. `estimatedMonthly` is website signups per 30 days over at most 90 days, whatever happened to them since; with a segment, those in it now. It is `null` with a reason (`no_signup_history`, `not_enough_history` for less than 30 days, `audience_incomplete`, `not_a_signup_automation`).
- **Paid content.** `paid_content_for_free_readers` warns about an email copied from the full version of a paid post, unless only paying readers can reach it: right after `STARTS_PAYING` or the "yes" side of a paid check, with no wait in between.
- **The confirmation** (`automation_confirmations`) belongs to one person, automation, revision, live version and intent. It keeps the welcome email's switch and revision, a digest of the name, website address, logo and mailing address the emails were rendered with, a digest of the displayed active `SIGNUP` automations and their live versions (`otherSignupDigest`), and counts with SHA-256 digests of the recent signups and, when the welcome email is on, of the queued welcome emails: no names, addresses or IDs of readers. Preflight retries `RepeatableRead` serialization conflicts (`P2034` / `40001`) up to 3 times before returning 409 `preflight_stale`. Activation loads the confirmation with `requireConfirmation` in `src/automations/automation-confirmations.ts`, inside its transaction and under its locks. That gives 404 `confirmation_not_found`, 409 `version_conflict`, or 409 `preflight_stale` with the new counts or `otherSignupAutomations`.

### Activation, signals and consent epochs

`POST /:id/activate` requires both `publication.update` and `posts.publish` (rechecked inside `runCommand` before any replay/mismatch and again under lock), plus an `Idempotency-Key` header. Email designs are preloaded and validated in bounded batches (5 per batch) outside the exclusive lock; if preloaded revisions do not match the locked automation, activation returns `409 version_conflict` without loading designs under the lock. Inside the transaction, activation takes the blocking per-publication registry lock first and every subsequent row lock (`publications`, `publication_members`, `automations`, `domains`, `email_settings`, `websites`, `segments`, `tags`, `paid_plans`, `forms`, `posts`, `email_sends`, `automation_confirmations`, and queued `welcome_emails` under `REPLACE`) with `NOWAIT`. On lock contention (`55P03`) or deadlock/serialization (`40P01`/`P2034`), activation rolls back immediately (releasing the registry lock for signups and worker retries), retries briefly outside the transaction, and then returns `409 busy` (`"Something else is changing right now. Try again."`) with the `Idempotency-Key` still free. Account billing and subscriber limits (`emailsPaused`) are checked by readiness without an owner-level lock because they can change at any moment after activation and the sender checks them before every send. Expired confirmation cleanup uses `FOR UPDATE SKIP LOCKED` so it never deletes a confirmation currently locked by activation.

Request (`welcomePolicy` is required when `SIGNUP` conflicts with an enabled legacy welcome email, and omitted otherwise):

```json
{
  "expectedRevision": 12,
  "confirmationId": "00000000-0000-4000-8000-000000000001",
  "audience": "FUTURE",
  "welcomePolicy": "REPLACE"
}
```

Response (`200 OK` for `FUTURE`, `202 Accepted` for `INCLUDE_LAST_30_DAYS`): returns the updated automation view (`state: "ON"`, bumped `revision`, `liveVersion`, `hasUnpublishedChanges: false`, `firstActivatedAt`, `lastActivatedAt`, `allowedCommands`) together with the activation metadata (`batchId` is `null` for `FUTURE`, and the frozen batch UUID for `INCLUDE_LAST_30_DAYS`, preserved identically on replay):

```json
{
  "id": "01900000-0000-7000-8000-000000000010",
  "state": "ON",
  "revision": 13,
  "liveVersion": { "id": "01900000-0000-7000-8000-000000000020", "number": 1, "sourceRevision": 12, "trigger": { "type": "SIGNUP" }, "emailCount": 3, "publishedAt": "2026-12-28T20:00:00.000Z" },
  "hasUnpublishedChanges": false,
  "generation": { "id": "01900000-0000-7000-8000-000000000030", "number": 1, "openedAt": "2026-12-28T20:00:00.000Z" },
  "audience": "INCLUDE_LAST_30_DAYS",
  "welcomePolicy": "REPLACE",
  "canceledWelcomes": 2,
  "replacedQueuedIncluded": 1,
  "batchId": "01900000-0000-7000-8000-000000000040"
}
```

`GET /:id/operations/:operationId` returns requester-scoped batch progress and enforces the original operation's permissions (404 for another requester or publication, 403 if the requester lost permission):

```json
{
  "id": "01900000-0000-7000-8000-000000000040",
  "automationId": "01900000-0000-7000-8000-000000000010",
  "versionId": "01900000-0000-7000-8000-000000000020",
  "generationId": "01900000-0000-7000-8000-000000000030",
  "generation": 1,
  "kind": "BACKFILL_30D",
  "status": "PENDING",
  "total": 12,
  "pending": 12,
  "processed": 0,
  "enrolled": 0,
  "failed": 0,
  "skipped": 0,
  "skippedByReason": {},
  "excludedAtActivation": { "already_welcomed": 28 },
  "replacedQueuedIncluded": 1,
  "failureSummary": null,
  "lookbackStart": "2026-11-28T20:00:00.000Z",
  "cutoffAt": "2026-12-28T20:00:00.000Z",
  "createdAt": "2026-12-28T20:00:00.000Z",
  "completedAt": null
}
```

Errors:
- `400 validation_failed` / `400 idempotency_key_required`
- `403 forbidden` (role lacks `publication.update` or `posts.publish`, including demotion while waiting)
- `404 publication_not_found` / `404 automation_not_found` / `404 confirmation_not_found` / `404 operation_not_found`
- `409 version_conflict` (`details.currentRevision`), `409 already_on`, `409 busy` (`"Something else is changing right now. Try again."`), `409 preflight_stale` (expired/missing confirmation, changed live version, changed publication render inputs, changed active signup automations, or changed eligible 30-day IDs/epochs/welcome/queued snapshot or post-cutoff signups with updated `details`), `409 idempotency_mismatch`
- `422 audience_not_allowed` (`INCLUDE_LAST_30_DAYS` is only for `SIGNUP` automations), `422 welcome_policy_required`, `422 welcome_conflict_absent`, `422 automation_not_ready` (`details.issues` from re-running `AutomationReadinessService.check` under lock)

- **30-day backfill batches (`automation_batches` / `automation_batch_members`).** `INCLUDE_LAST_30_DAYS` is allowed for `SIGNUP` automations only. Preview and activation both use `confirmation.checkedAt` as the fixed cutoff (`[lookbackStart, checkedAt]`), while any eligible signup after `checkedAt` still returns `409 preflight_stale`. Under the exclusive registry lock (with a short `lock_timeout` so locked subscriber or welcome rows retry cleanly and return `409 busy` instead of timing out), activation runs one single-pass set-based insert into `automation_batch_members` that also computes and verifies the exact sort-free multiset digest (rolling back on any drift). Under `REPLACE`, `SENT`, `SENDING` and `FAILED` legacy welcomes are reported separately in `excludedAtActivation.already_welcomed` while eligible canceled `QUEUED` welcomes are included and counted in `replacedQueuedIncluded`. `total = pending + enrolled + skipped + failed` and `processed + pending = total` always hold; deleting the last `PENDING` member (single, bulk, or cascade) automatically transitions the batch to `COMPLETED`. The admission worker processes pending batches in chunks.
- **Immutable versions & generations.** Activation publishes an immutable `automation_versions` row (enforced by a database trigger; only `published_by_id` may be cleared) and opens a monotonic `automation_activation_generations` row (at most one open per automation, recording `welcome_policy`). No external or renderer calls run inside the activation transaction.
- **Registry lock and cutover.** `src/automations/automation-registry-lock.ts` takes a per-publication PostgreSQL transactional advisory lock (`automation-registry:<publicationId>`): **shared** for source operations and workers (website signup routing, segment membership diffs, payment syncs, form event/proof/confirmation handling, engagement routing, date scans, admission, final legacy welcome and automation email claims, and worker retries transitioning back to `QUEUED`), and **exclusive** for activation, lifecycle commands, legacy welcome-settings writes, website changes that can remove forms, and form reconciliation. Activation, interactive commands, website changes and welcome-settings writes bound lock waits (~3 s within a 3.5 s retry budget) and return `409 busy` on contention; form reconciliation skips a busy publication until its next pass. Mail and renderer calls run outside the lock. See the [canonical lock order](../apps/api/src/automations/automation-registry-lock.ts).
- **Legacy welcome cutover & web contract.** `REPLACE` uses shared transaction-aware logic (`disableLegacyWelcomeEmail` in `src/publications/publications.service.ts`) to disable `welcomeEmailEnabled`, bump `welcomeEmailRevision` (invalidating stale editors), keep saved content, and cancel only the exact confirmed `QUEUED` `welcome_emails` set (`SENT`, `SENDING`, `FAILED` stay untouched; a count mismatch rolls back with 409 `preflight_stale`). `BOTH` leaves the legacy welcome enabled. **Note for the web team:** while an open `SIGNUP` automation activated with `REPLACE` is live, turning the legacy welcome email back on via `PUT /welcome-email` or `PATCH /welcome-email` requires the caller's current `revision` (optional field in both schemas, from `GET /welcome-email/design`), otherwise the API returns `409 version_conflict` with `details.currentRevision`. Content-only edits (`enabled: false` or `PUT /welcome-email/design`) stay allowed, and when no open `REPLACE` signup automation exists, omitting `revision` behaves unchanged.
- **`SIGNUP` signals.** `SubscribersService.addFromWebsite` calls `recordSignupSignals` in the same transaction only for genuinely new eligible website readers (not existing addresses, reactivations, imports, manual creates or suppressed attempts). Signals are written only for currently open `SIGNUP` generations, capture `generationId`, `generation`, `versionId` and `Subscriber.automationConsentEpoch`, and are unique per `(publicationId, eventKey, automationId)`.
- **Consent epoch.** `subscribers.automation_consent_epoch` defaults to `0` and is incremented by a database trigger on every transition away from `ACTIVE` (unsubscribe links, reader routes, bounces/complaints, suppression imports, segment bulk unsubscribe, raw SQL). Reactivation never decrements or restores it.

### Admission and the engine

Two switches, both off by default and independent of each other (`GET /catalog` shows them):

| Switch | On | Off |
| --- | --- | --- |
| `AUTOMATIONS_ADMISSION_ENABLED` | Signals and batches become enrollments. | They stay pending and enter when it is turned on. Runs already inside go on. |
| `AUTOMATIONS_DISPATCH_ENABLED` | Email steps send. | Nothing is handed to the provider. Waits, checks and tags go on. A run at an email is held with `dispatch_disabled` and goes on when the switch is on again. |

Emails go out with the same mail modes as newsletters, in every environment. So a development server sends real emails through SES if someone sets `SES_CONFIGURATION_SET` there and turns `AUTOMATIONS_DISPATCH_ENABLED` on. Both take a deliberate change; dispatch is off by default.

**Workers.** `AutomationAdmissionService`, `AutomationExecutionService` and `AutomationSendingService` (see Emails) run every 2 seconds and keep going while there is work; not in test mode, where tests call `runPass(now)` or `work(now)`. The first two claim with `FOR UPDATE SKIP LOCKED`, take turns between publications, and hold a claim for 2 minutes. Each signal, each chunk of 100 batch members and each step is one transaction, so a crash loses nothing and repeats nothing. A write needs the same lease token, revision, step and status, so a worker that lost its claim changes nothing. An error is tried again after 15 s, 1 min, 5 min and 30 min; the fifth makes the signal, batch member or run `FAILED`. Members of a chunk that failed are tried again one by one, and later batches don't wait for them; a member that keeps failing gets `admission_error`, and the batch still completes, with a `failureSummary`. When the server stops, it finishes the step it is in and gives the rest back.

**Who enters.** Admission locks the reader, ends runs that lost their consent, and then checks in this order. A signal keeps the answer in `status` and `skip_reason`, a batch member too, and `GET /:id/operations/:operationId` counts them.

| `skip_reason` | Meaning |
| --- | --- |
| `publication_deleted`, `automation_deleted` | Deleted before the reader entered. |
| `generation_canceled`, `generation_closed` | The activation that saw the event was stopped or has ended. |
| `subscriber_not_active` | Unsubscribed, bounced, complained or suppressed. |
| `consent_changed` | Left and came back since the event. |
| `subscriber_not_free` | The reader had paid access when the free-open signal was processed. |
| `not_quiet` | An open arrived before admission and ruled out the quiet period. |
| `opens_not_reached` | The reader had too few qualifying opens after late events were accounted for. |
| `do_not_send` | The address is on the do-not-send list. |
| `not_in_segment` | Not in the audience's segment now. Rule-based segments are usually refreshed daily. |
| `payment_problem_resolved` | The payment that started it has been settled. |
| `duplicate_event` | This event already started a run, even one that ended. The signup signal, 30-day backfill and manual entry into a signup automation share the key `signup:<subscriberId>`. |
| `already_enrolled` | `ONCE`: was inside before, in any version. Also for readers added by hand, whatever the rule. |
| `already_inside` | `EVERY_TIME`: still inside, or the event happened during an earlier run, however late it is processed. A run lasts from the event that started it (`occurred_at`) until just before `ended_at`: an event at the end or later may enter. Runs from before the reader left and came back don't count. |

The audience decides who may enter. It isn't checked again during a run: to stop readers who left the segment, use an "in segment" check.

**Runs** (`automation_enrollments.status`). One `RUNNING` run per automation and reader, kept by a partial unique index.

| Status | `reason` |
| --- | --- |
| `RUNNING` | None. A held run has `hold_reason` and `held_at`. |
| `COMPLETED` | `completed`: reached an End step or the end of a path. |
| `EXITED` (can't go on) | `unsubscribed`, `bounced`, `complained`, `suppressed`, `consent_changed`, `do_not_send`, `publication_deleted`, `payment_problem_resolved` (the payment that started the run was settled before an email went out) |
| `REMOVED` (taken out on purpose) | `generation_canceled`, `automation_deleted`, `taken_out` (one reader, by hand) |
| `FAILED` (something broke) | `tag_not_found`, `step_not_found`, `execution_error`, and for emails `send_unknown`, `send_failed`, `send_rejected`, `cannot_render`, `email_not_found`, `hold_expired` |

All of this is checked again before every step. Unsubscribing, a hard bounce, a complaint, a suppression import, a bulk unsubscribe and deleting the publication also end runs at once, in the same transaction, through `automation-reconciliation.ts`. New code that takes a reader out of `ACTIVE` must call `endRunsWithoutConsent`. For changes made straight in the database, the worker looks once a minute, 500 readers at a time; the counts leave such runs out at once. A run that ended never comes back. Deleting a reader deletes their signals, runs and steps.

**Steps** (`automation_step_executions`, one row per run and step). `WAITING`, `HELD`, `COMPLETED`, `CANCELED` or `FAILED`, with the due time of a wait and the answer of a check. Up to ten steps follow each other in one turn.

- **Wait:** the due time is calculated once and saved (see Scheduling rules). The row's `metadata` says which time zone was used.
- **Check:** paid (the reader's tier, or a paid subscription to the chosen plan) and segment membership are read at the step. What is missing never counts as "no": the run is held with `plan_not_found`, `segment_not_found` or `segment_not_ready` (rules not calculated yet) and looked at again every hour.
- **Add tag:** adds the tag in the step's transaction, once. If the publisher takes it off later, it stays off.
- **Email:** the step is `WAITING` until `AutomationSendingService` has sent its email. The step ends when the provider accepted it.
- **Checks for opens and clicks:** yes if the reader opened the email, or clicked it (any link, or the chosen one), while the check's wait lasted: from its start up to, but not including, its due time, however late the worker comes. The wait is the `waitStepId` of the rule, or the one right before the check. Without a wait, it is the time from the acceptance until the check is first looked at. The answer comes from what has arrived when the check is decided, and is final: a later event is recorded but moves nobody. Nothing seen is only a "no" if it would have been seen. Otherwise the run is held: `open_tracking_off` or `click_tracking_off` (the email was sent untracked), `open_tracking_interrupted` or `click_tracking_interrupted` (tracking was turned off after it was sent, an early event had to be dropped, or this server can't receive events now: SES without `EMAIL_EVENTS_QUEUE_URL`, or production without SES). A held check is looked at again every hour, and goes on if an open or click from the right time still arrives. Otherwise only taking the reader out ends such a hold; it shows in `metrics.held` and `attentionReason`.

**Emails** (`automation_deliveries`, one per email step of a run). The engine queues the row in the step's transaction. The sender takes one email at a time, taking turns between publications, and shares `SendPacer`, the transport, the mail modes, the sender address and the unsubscribe links with newsletters through `PublicationMailService`. It renders the design (kept in memory, as it is the same for every reader), checks that the finished email still has the publication's mailing address (not only as what stands in for a missing name) and an unsubscribe link, fills in what is the reader's own, and waits for its turn, all without holding locks. Then one short transaction, the final gate, checks everything again: its claim, the run, the generation, the reader's consent and status, do-not-send, the switch, the plan, the address, the content, the publication's details, the sender, and the reader's address and name. It takes the registry lock first, shared, so an automation can't be turned off halfway, then the email settings, so tracking can't either. If the run is over, nothing is sent. If the content, sender or reader changed, it starts over. Otherwise the row turns `SENDING`, and only the transport call is left. That must start within 30 seconds and may take 60, less than the 2 minutes of the claim. A worker that is later than that sends nothing and puts the email back. If it was called `UNKNOWN` in the meantime, the row becomes `FAILED` (`not_handed_over`). Before returning any email to the queue, the worker locks the reader and run and cancels the delivery if the run has ended.

| `state` | Meaning |
| --- | --- |
| `QUEUED` | Not sent. Waiting for its turn, for another attempt or for a hold to end. |
| `SENDING` | Handed to the provider, or about to be. Never sent again from here unless it certainly wasn't sent. |
| `ACCEPTED` | The provider took it. `message_id`, `accepted_at` and the run's next position are saved together. |
| `FAILED` | Certainly not sent. The run is `FAILED` with the same reason; `error` has the details. |
| `CANCELED` | The run ended first. |
| `UNKNOWN` | It may have been sent. The run is `FAILED` with `send_unknown`. |

Only a short list counts as certainly not sent (`automation-send-errors.ts`): throttling and failures before there was a connection are tried again after 15 s, 1 min, 5 min and 30 min, and the fifth is `send_failed`; a refusal of the message is `send_rejected`; a refusal of our account or credentials holds the email. Everything else is `UNKNOWN`, a 5xx answer too, because SES can give one after it accepted the email, and an acceptance by SES without a message id, because no event could be matched to it. Newsletters, the welcome email and form emails use the same list (`certainlyNotSent` and `maybeSent` in `subscriber-mailer.ts`), but don’t hold: a refusal of our account fails the email, and an error of our own before the request, such as credentials that couldn’t be loaded, is tried again. They have no `UNKNOWN`: a newsletter delivery with `error` and `sent_at` but no `message_id` may have been sent, and a welcome or form email is `FAILED` with an `error` that says so. The `error` of an automation email and the log only have a known code and a fixed description, never the provider's words, which can hold the reader's address. `email_revision_id`, `track_opens` and `track_clicks` are what applied when it was sent. The columns for delivery, opens, clicks, bounces and complaints are filled from provider events.

*Provider events.* They come through the one consumer for all email, `EmailEventsService`, which matches them by `message_id`; `automation-feedback.ts` applies them. First and last times are kept, so repeated and late events change nothing they shouldn't. A permanent bounce or a complaint stops all email to the reader, as for newsletters, and ends their runs at once. Opens and clicks only count if the email was sent with tracking and it isn't turned off now, and not if SES says that a bot probably made them (`isBotEvent`: `Likely`). Newsletters still count those. An event whose message id is another than the saved one of its email, or that of its early events, is dropped, and suppresses nobody. Newsletter and welcome events are handled as before, and automation emails are not in newsletter figures.

| Table | What it holds |
| --- | --- |
| `automation_deliveries` | First delivery, first and last open, first click, bounce and complaint. `opens_incomplete` and `clicks_incomplete` are set by a database trigger when the publication turns tracking off after the email went out, and by the API when an early event had to be dropped. |
| `automation_clicks` | Each link clicked, once per email, with the first time. Unsubscribe links are left out. |
| `automation_observations` | Every open and click that a check of a running run may still ask about, and nothing else. Deleted when no check can ask any more, or the run ends. |
| `automation_unmatched_events` | Events that came before `message_id` was saved: type, link and times, or only the proof that SES took the email while tracking is off. At most 100 per email. Applied together with the acceptance, and deleted then. If the run ended before that, the email still becomes `ACCEPTED` within a minute, and the run stays as it is. |

All of them are deleted with the reader. No IP address, device or address is kept.

Early events are recognised by the SES message tag `automation_delivery`, which every automation email carries. It is the `EmailTags` field of `SendEmail`, which `TaggingSesTransport` adds to Nest's transport and signs. Events without it and without a known message id are dropped, so nothing about other email, such as a sign-in link, is kept. The tag also settles an `UNKNOWN` email: any event for it proves that SES took it, and the row becomes `ACCEPTED` with the time SES gives. Its run stays `FAILED` with `send_unknown`, and nothing is sent. If an event shows that an email that is still queued went out after all, it isn't sent again either: the row is settled within a minute, also while dispatch is off.

*Personal parts.* The unsubscribe address is signed for one reader, so SES is told not to track that link (`ses:no-track`), and `email-placeholders.ts` keeps `{{unsubscribe_url}}` only as the whole address of a link and takes it out anywhere else, and preflight refuses those (`unsubscribe_link_misused`). A placeholder with markup in it, such as `{{first_<b>name</b>}}`, is put together first. Preflight and the sender use the same functions.

*Holds.* What stops one email stops its whole publication, so its runs at an email are held together, and one is tried again every 5 minutes. The holds marked * are about one email's content and only hold the runs at that email of that version. Only the worker that still has the claim can hold anything. Holds don't use up attempts. `hold_reason` is one of:

| `hold_reason` | Ends when |
| --- | --- |
| `emails_paused` | The owner's plan allows emails again. |
| `sender_required`, `mailing_address_required` | The publisher completes the email settings. |
| `email_unavailable` | The server can send email (mode `off` has no SES). |
| `render_unavailable` * | The web app answers. |
| `address_not_in_email`, `unsubscribe_link_missing` * | The finished email has the publication's current mailing address and an unsubscribe link again. The address was typed by hand and is out of date: turn on a version with the new one, or put the address back. |
| `provider_unavailable` | SES accepts our account or credentials again. |
| `dispatch_disabled` | An operator turns `AUTOMATIONS_DISPATCH_ENABLED` on. |

An email that is still blocked 72 hours after it was first due and blocked makes its run `FAILED` with `hold_expired`; the delivery's `error` names the hold. Time with dispatch off doesn't count, and the 72 hours start again after it: the limit is there for what a publisher can fix, the switch is ours and off until rollout, and counting it would fail every waiting reader when it is turned on. Before turning dispatch on after a long time, turn off automations whose emails are out of date.

*Unknown sends.* A timeout, a lost connection, a 5xx answer or a server that stopped between the handover and saving the answer leaves no way to tell whether the reader got the email. A row that stays `SENDING` for 2 minutes becomes `UNKNOWN`. It is never sent again automatically, and its run doesn't go on. Most settle by themselves: once SES reports anything about the email, the row becomes `ACCEPTED`, so what stays `UNKNOWN` for a few hours was probably never sent. What an operator does:

1. Find them: `GET /:id` shows `metrics.failures` with `send_unknown`, and the log has a warning per email. `SELECT id, subscriber_id, step_id, claimed_at, error FROM automation_deliveries WHERE state = 'UNKNOWN'`.
2. Look for the reader's address around `claimed_at` in SES message insights, if those are turned on. Otherwise only the reader can tell.
3. Many at once mean a provider or network problem, or a server that was killed: turn dispatch off, solve that first, then turn it on again.
4. Leave the rows as they are. Don't set one back to `QUEUED`: if it did go out, the reader gets it twice. No command continues such a run.

**Counts.** `metrics.inside` (running, held ones included) and `metrics.completed` cover all versions, excluding canceled or reversibly fenced generations immediately; the list also exposes `metrics.draining`, `metrics.drainingCount`, `drainMode` and `undo`. `GET /:id` exposes `offReason`, `drainMode`, `draining`, `drainingCount`, `undo` (actor-scoped availability while the 30 s window is open and the revision is unchanged), `metrics.held`, `metrics.failed` with `metrics.failures` (`reason` and `count`), and `attentionReason` with `attention` (see What needs attention). In the list, anything in `attention` sets `needsAttention`. Drafts have `null` with `unavailableReason: "draft"`.

### Scheduling rules

`computeWaitDueAt` in `workflow-schedule.ts` has them all. The schedule preview, the engine, the readers list and tests with real waits use it.

| Rule | How it works |
| --- | --- |
| Starting point | The end of the step before the wait. After an email that is when the provider accepted it. As the first step, it is when the reader entered. A worker that comes late doesn't move it. |
| `HOUR` | Elapsed time, 1 to 8,760. With `localTime`, the first such time after it. |
| `DAY`, `WEEK` | The same local time, that many days (1 to 365) or weeks (1 to 52) later. With `localTime` (`"09:00"`), at that time on that day. |
| `skipWeekends` | Saturday and Sunday become Monday, at the same local time. |
| Clock changes | A local time that doesn't exist moves forward to the next one that does. Of one that happens twice, the first counts. |
| Time zone | The publication's, or UTC. `useReaderTimezone` falls back to the same, because readers have no saved zone (`capabilities.readerTimezone: false`). |
| Later changes | A wait that has started keeps its time, also when the publication's time zone changes. |
| Removed emails | The waits around it stay, so days 0, 2 and 5 without the middle email become 0 and 5. |
| Days in the preview | `offsetDays` counts from entering. With `ambiguousOffset` or `hasCalendarRules` the real day depends on when someone enters. |

### Turning off, deleting and undo

All three commands use `runCommand` (idempotent per actor, publication, operation and `Idempotency-Key`), compare-and-swap revisions (`expectedRevision`, or the `If-Match` header for `DELETE`, accepting `"12"`, `W/"12"` or `12`), the exclusive per-publication registry lock, and the same canonical lock order and bounded busy retry (`409 busy`) as activation.

- **`POST /:id/turn-off`** (`200 OK`) takes `{ expectedRevision, mode: "FINISH" | "STOP" }`:
  - **`FINISH`** (when `ON`): closes admission on the open generation, marks it `draining` while runs remain, sets `state: "OFF"`, `offReason: "manual_finish"`, `drainMode: "FINISH"`. Pending signals and batch members not yet admitted are skipped with `generation_closed`. Returns `insideCount`, `estimatedLastDueAt` (computed from the active runs' remaining waits with `computeWaitDueAt`, anchoring unstarted waits to the previous step's `completedAt` or `enteredAt` just as the engine does, otherwise `null` with `estimatedLastDueAtUnavailableReason`: `no_readers_inside`, `held_runs`, `conditional_branches`, `step_not_found`, or `calendar_rules_unbounded`), and a 30-second `undo` token. A database trigger clears `draining` when the generation's last `RUNNING` enrollment ends or is deleted, and the finalizer also sweeps any closed draining generation left empty by a concurrent race.
  - **`STOP`** (when `ON`, or when `OFF` with draining/active runs): immediately closes and fences every open and draining generation (`canceledAt = now`, `pendingCancelUntil = now + 30 s`, including generations `FINISH` already closed), sets `state: "OFF"` and `drainMode: "STOP"` with `offReason: "manual_stop"` unless it already records why the form became unavailable, and returns `insideCount`, `estimatedLastDueAt: null`, `estimatedLastDueAtUnavailableReason: "stopped"`, and a 30-second `undo` token. Both the execution worker (`step`) and the sending worker's final gate hold the shared registry lock, so once `STOP` or `DELETE` answers, no step can commit and no delivery can newly become `SENDING`. While paused for undo, `claim()` skips fenced generations without touching retry schedules, stored open/click observations are kept, nothing more is sent or executed, and pending signals/batch members skip with `generation_canceled`. An email already handed over (`SENDING`) is still recorded with its true delivery result (`ACCEPTED`/`FAILED`/`UNKNOWN`, plus unmatched event reconciliation); if the generation is already finally cancelled when settling (including via `closeProven`), the run ends as `REMOVED` at `canceledAt` without advancing its cursor. Once the 30 s window ends (or immediately if superseded by reactivation or delete), the finalizer marks the generations `canceled = true` (keeping the original `canceledAt`), sweeps `RUNNING` enrollments (including waiting, parked and held runs, whether `AUTOMATIONS_DISPATCH_ENABLED` is on or off) to `REMOVED` (`generation_canceled`) with `endedAt = canceledAt` in bounded batches of 1,000 while bounding per-publication lock waits so one blocked publication does not stall others, cancels open steps, observations and `QUEUED` deliveries, and resumes cleanly after a crash. Turning on again never releases old stopped work.
- **`DELETE /:id`** (`200 OK`) requires `If-Match` (a complete `"12"`, `W/"12"` or `12` revision) and `Idempotency-Key`. Soft-deletes the automation (`deletedAt`), fences all open and draining generations like `STOP` (`canceledAt = now`, `cancelReason: "automation_deleted"`), hides it from every ordinary read and write (`404 automation_not_found`), keeps its full history, and returns `{ id, revision, deletedAt, fencedRuns, undo }`.
- **`POST /:id/undo`** (`200 OK`) takes `{ expectedRevision, token }`. The token is bound to actor (`403 forbidden` for another member of the same publication; `404 undo_not_found` across publications or automations), publication, automation, revision (`409 version_conflict` or `409 undo_conflict`), and a 30-second window (`409 undo_expired` at or after `expiresAt`, `409 undo_already_used` if reused). When valid and nothing conflicting happened (no intervening edit, reactivation, newly enabled legacy welcome email, or other active `SIGNUP` automation whose `(id, liveVersionId)` pair was not active at turn-off):
  - Reversibly fenced generations are unfenced (`canceledAt = null`, `pendingCancelUntil = null`) and kept closed (`draining = true` while runs remain), so existing active runs resume with their stored observations intact without resending accepted emails, rewriting delivery retry delays, or replaying old signals/batches.
  - When restoring `ON`, a fresh activation generation is opened for the same live version for future events only (ordinary welcome email retries compare replacement `versionId`s so reopening the same version does not falsely cancel an in-flight retry); events from the off/deleted interval are never replayed, and `ONCE` / overlap rules still prevent duplicating runs still inside earlier generations.
  - Consent changes during the window (unsubscribes, bounces, complaints, suppressions, epoch changes) are never undone and are reconciled before counting.
  - Response returns the updated automation view, `undoneOperation`, `generation` (new generation if restored `ON`), `restored`, `notRestored`, and a plain-English `summary`.
- **Reactivating after `OFF`** uses the normal preflight and activation flow. Any prior pending `STOP` undo window is finalized immediately under lock so old stopped runs can never resume. `INCLUDE_LAST_30_DAYS` preflight and backfill freeze exclude readers who already entered the automation under the same history and overlap rules as admission. Draining runs from an earlier `FINISH` continue unaffected, and `ONCE` / overlap rules still apply across generations.

`POST /:id/turn-off` with `{ "expectedRevision": 8, "mode": "FINISH" }` answers with the automation and:

```json
{
  "state": "OFF", "revision": 9, "offReason": "manual_finish", "drainMode": "FINISH", "draining": true, "drainingCount": 2,
  "mode": "FINISH", "insideCount": 2, "estimatedLastDueAt": "2027-01-03T19:40:00.000Z", "estimatedLastDueAtUnavailableReason": null,
  "undo": { "token": "y2SQ-v-vWTr62GnBgAdKrDxrlmhrW5oHyC9P1t36Ick", "operation": "TURN_OFF_FINISH", "expiresAt": "2026-12-29T19:41:23.000Z" }
}
```

`DELETE /:id` with `If-Match: "10"`:

```json
{ "id": "01900000-0000-7000-8000-000000000010", "revision": 11, "deletedAt": "2026-12-29T19:42:00.000Z", "fencedRuns": 2, "undo": { "token": "…", "operation": "DELETE", "expiresAt": "2026-12-29T19:42:30.000Z" } }
```

`POST /:id/undo` with `{ "expectedRevision": 9, "token": "…" }` answers with the automation and:

```json
{
  "state": "ON", "revision": 10, "undoneOperation": "TURN_OFF_FINISH",
  "generation": { "id": "01900000-0000-7000-8000-000000000032", "number": 3, "openedAt": "2026-12-29T19:41:00.000Z" },
  "restored": { "automationRestored": false, "state": "ON", "admissionReopened": true, "activeRunsResumed": 2 },
  "notRestored": { "missedEventsReplayed": false, "sentEmailsRecalled": false, "consentChangedRuns": 0, "endedDuringWindowRuns": 0, "skippedSignalsOrBatchesReplayed": false },
  "summary": "Automation turned back on for future events. 2 active readers resumed. Events from while it was off were not replayed."
}
```

Errors: `400 validation_failed` / `idempotency_key_required`, `403 forbidden`, `404 automation_not_found` / `undo_not_found`, `409 not_on` / `already_off` / `version_conflict` / `busy` / `idempotency_mismatch` / `undo_expired` / `undo_already_used` / `undo_conflict`.

### Readers inside

`GET /:id/readers?search=ann&limit=50&cursor=…` (`AutomationReadersListService`, `Cache-Control: private, no-store`) lists the runs that `metrics.inside` counts: running, of a reader who is subscribed and didn't leave in between. Older versions and an automation that is finishing (`FINISH`) are included. A run is left out once the automation was stopped or deleted, also while that can be undone.

- **Order:** last entered first, then by run ID. The cursor is the last row's place in that order, so someone who enters or leaves in the meantime causes no gaps or repeats. New readers appear on a fresh first page.
- **Search:** part of the name or email, at most 254 characters, any case. `%`, `_` and `\` are ordinary characters.

```json
{
  "items": [
    {
      "enrollmentId": "01900000-0000-7000-8000-000000000060",
      "revision": 6,
      "versionId": "01900000-0000-7000-8000-000000000020", "versionNumber": 1,
      "draining": false,
      "enteredAt": "2026-05-04T10:00:00.000Z",
      "subscriber": { "id": "01900000-0000-7000-8000-000000000070", "name": "Ann", "email": "ann@example.com", "subscribedAt": "2026-04-24T10:00:00.000Z" },
      "currentStep": { "stepId": "wait_1", "type": "WAIT" },
      "nextEmail": { "stepId": "email_2", "emailRevisionId": "01900000-0000-7000-8000-000000000080", "subject": "A few good places to start", "dueAt": "2026-05-06T10:00:00.000Z" },
      "nextStep": { "type": "EMAIL", "stepId": "email_2", "dueAt": "2026-05-06T10:00:00.000Z" },
      "timeZone": "Australia/Melbourne", "timeZoneSource": "publication",
      "opened": 1, "delivered": 1,
      "status": "WAITING", "waitingReason": "waiting_for_email", "waitingMessage": "Waiting for the next email.",
      "hold": null,
      "allowedActions": ["SEND_NEXT", "TAKE_OUT"]
    }
  ],
  "nextCursor": null
}
```

- **`nextEmail`** is what the reader will get: from the graph of their own version, with the changes published for unsent emails. The subject still has its placeholders, such as `{{first_name}}`. It is `null` when a check comes first, because nobody knows yet which way it goes, and when no email follows. `nextStep` then has the check (`CHECK`) or the end (`END`, or `null` at the end of a path). Both come from `inspectNextStep`, which send next uses too.
- **`dueAt`:** a wait that has started keeps its saved time. When two waits follow each other, the time of the second is an estimate until it starts: it is calculated with the engine's `computeWaitDueAt` from the planned end of the first, and can still move a little. For an email or check that is due already, it is when it became due, or the next attempt after an error. `timeZone` is the one the wait was calculated in, and `timeZoneSource` is `publication` or `utc`; readers have no time zone of their own.
- **`opened` and `delivered`** are emails of this run. `delivered` only counts emails that arrived and whose opens could be seen: sent with tracking on, and not interrupted since.
- **Send next** takes `revision` as `expectedEnrollmentRevision` and `nextEmail.stepId` as `expectedStepId`. `SEND_NEXT` is in `allowedActions` when only waits come before the email and the person also has `posts.publish`. **Take out** takes `revision` in `If-Match`.

| `status` | `waitingReason` |
| --- | --- |
| `WAITING`: a wait goes on | `waiting_for_email`, `check_comes_first`, `tag_comes_first` (the email comes after a tag, so it can't be sent early), `finishing` (no more emails) |
| `DUE`: it goes on as soon as it can | `email_due`, `email_retrying`, and `check_comes_first`, `tag_comes_first`, `finishing` |
| `SENDING` | `email_sending` |
| `HELD` | `null`. `hold` has `reason`, `heldAt`, and `summary` and `action` in plain English |

Errors: 400 `validation_failed` or `invalid_cursor`, 403 `forbidden`, 404 `automation_not_found`. Measured with 50,000 readers inside, 100,000 runs and 80,000 subscribers: about 15 ms for a page of 100, first or deep, and 40 to 75 ms for a search. No index was added.

### What needs attention

`GET /:id` and `GET /:id/results` have `attention`, or `null` when all is well. `attentionReason` is the code of its first item, and `needsAttention` in the list and `health` in the results follow it.

```json
{
  "reason": "plan_not_found",
  "summary": "Some readers are held at a check because its paid plan was deleted.",
  "action": "Take these readers out. For new readers, choose another plan in the check and publish the change.",
  "items": [
    { "kind": "HOLD", "code": "plan_not_found", "count": 3, "summary": "…", "action": "…" },
    { "kind": "FAILURE", "code": "send_unknown", "count": 1, "summary": "…", "action": "…" }
  ]
}
```

Items come in this order: `OFF` (the automation turned itself off, `count` is `null`), `HOLD` (readers held now) and `FAILURE` (readers whose run failed in the last 30 days, such as `send_unknown`, a last email that may or may not have arrived). Within a kind, the most readers come first. A failed run never goes on, so after 30 days it only counts in `metrics.failures`. The words for every code are in `automation-attention.ts`; a new hold or failure reason needs its text there.

### Watching automations (operators)

Every API server logs one line every five minutes, from `AutomationDiagnosticsService`: JSON with `"event":"automations.diagnostics"`, over all publications. It has only numbers and reason codes: no readers, no publications, no test emails. On demand, `snapshot()` gives the same numbers.

```json
{
  "event": "automations.diagnostics", "measuredAt": "2026-06-15T12:00:00.000Z",
  "switches": { "admissionEnabled": true, "dispatchEnabled": true, "formConfirmationEnabled": false },
  "oldestDueAgeSeconds": { "overall": 4, "signals": 2, "enrollments": 4, "deliveries": 1, "batches": null },
  "queueDepth": { "total": 12, "pendingSignals": 3, "dueSignals": 3, "pendingBatchMembers": 0, "dueEnrollments": 5, "queuedDeliveries": 3, "sendingDeliveries": 1, "pendingEngagements": 0, "pendingFormEvents": 0, "queuedFormProofs": 0 },
  "unknownSends": { "deliveries": 0, "failedRuns": 0 },
  "suppressedSends": { "canceledDeliveries": 0, "exitedRuns": 7, "skippedSignals": 1, "skippedBatchMembers": 0, "bouncedDeliveries": 2, "complainedDeliveries": 0 },
  "eventMatchingLag": { "eventsConfigured": true, "queueEmptyAgeSeconds": 40, "unmatchedEventCount": 0, "oldestUnmatchedAgeSeconds": null, "pendingEngagementCount": 0, "oldestPendingEngagementAgeSeconds": null },
  "batchFailures": { "batchesWithFailures": 0, "failedMembers": 0, "failedSignals": 0, "failedRuns": 0, "failedFormProofs": 0, "failedRunsByReason": {} },
  "holds": { "total": 0, "byReason": {}, "oldestHeldAgeSeconds": null, "oldestNonDispatchHeldAgeSeconds": null }
}
```

| Measurement | Look closer when |
| --- | --- |
| `oldestDueAgeSeconds` | It keeps growing while its switch is on: a worker is behind or stuck. Held runs aren't in it. With a switch off, its own queue grows, and that is expected. |
| `queueDepth` | It keeps growing. `queuedDeliveries` includes held emails. |
| `unknownSends` | It goes up. See Unknown sends above. `deliveries` goes down again when an event settles one, `failedRuns` doesn't. |
| `suppressedSends` | It jumps: many readers left or bounced at once. |
| `eventMatchingLag` | `queueEmptyAgeSeconds` is above 300 with SES, or an oldest age keeps growing: opens, clicks and bounces arrive late, and checks may answer "no". |
| `batchFailures` | Any number goes up. |
| `holds` | `oldestNonDispatchHeldAgeSeconds` gets near 259200: after 72 hours a held email fails. |

Queues, ages and holds are the situation now. `suppressedSends`, `batchFailures` and `unknownSends.failedRuns` are totals so far, so compare two lines. With 100,000 runs and 150,000 emails, one line takes about 65 ms on one database connection.

### Adding readers, sending the next email, taking out

`AutomationReadersService`. Preview and confirmation recheck the role under the membership row lock. Preview locks the automation and the chosen segment or subscriber before counting. Expired selection cleanup runs in a separate transaction and skips locked rows. The mutating commands use `runCommand` and the shared registry lock, and try again for a few seconds before `409 busy`. See `automation-registry-lock.ts` for the lock order.

**`POST /:id/readers/preview`** with `{ "segmentId": "…" }` or `{ "subscriberId": "…" }` changes nothing for readers and answers:

```json
{
  "revision": 13, "chosen": 320, "skipped": 48, "entering": 272,
  "skippedByReason": { "already_enrolled": 48 },
  "selectionId": "01900000-0000-7000-8000-000000000050", "expiresAt": "2026-12-28T20:15:00.000Z"
}
```

The reasons are those of admission (see Who enters): `subscriber_not_active`, `do_not_send`, `not_in_segment` (the automation's own audience) and `already_enrolled`. Someone who was ever inside is never added again, also when the automation allows repeated entry. If nobody can enter, `selectionId` and `expiresAt` are `null`. A selection lasts 15 minutes and belongs to one person, automation and live version. It keeps the chosen reader or segment and a digest of the IDs and consent epochs of those who would enter, so it is deleted with that reader or segment. For a starts-paying automation, preview includes `warnings` with `paid_content_for_free_readers` for any full paid copy that entering free readers can reach.

**`POST /:id/readers`** with `{ "expectedRevision": 13, "selectionId": "…" }` looks at the readers again. If the same ones would enter, they become a `MANUAL_ADD` batch, the selection is consumed in the same transaction, and the answer is 202 with `operationId` and the counts. `GET /:id/operations/:operationId` shows the progress; those skipped in the preview are in `excludedAtActivation`, not in `total`. If others would enter, the answer is 409 `preflight_stale` with the new counts in `details`, and nothing is saved. The batch works like the one for the last 30 days: readers start at the first step on the day they enter, everyone is checked again at that moment, and turning off or deleting skips the rest. Manual runs keep the `MANUAL_ADD` entry kind and create no form proofs or payment signals. Signup automations reserve the reader’s signup event key for the manual run, including after that run ends.

**`POST /:id/readers/:enrollmentId/send-next`** with `{ "expectedEnrollmentRevision": 4, "expectedStepId": "email_2" }`, where the step is the email to send, ends the waits in front of that email now. The run goes to the email, and the engine and the sender do the rest, so it is still one email per step, with every check, hold and switch that applies to other emails. The answer is 200 with the new `revision` and the resolved `emailRevisionId` (including any active `UNSENT_AND_NEW` content override for that run's version). Later waits count from when the email is really accepted. An ended wait has `endedByHand` and `plannedDueAt` in its `metadata`, and its `due_at` is the earlier of the scheduled end and the time of the command. Later engagement checks use that end of the observation window. It also works while an automation that is off finishes.

**`DELETE /:id/readers/:enrollmentId`** with the run's revision in `If-Match` ends that run as `REMOVED` with `taken_out`. A queued email is canceled, also when a worker is preparing it. One that is being handed to the provider can't be called back: `emailBeingSent` is `true`, its result is still recorded, and nothing follows. The subscription, tags, sent emails and other automations stay as they are. This is the way out for held runs, such as those with a missing plan or segment or with tracking off. It works while the automation is on, finishing, or paused for turn-off undo. Undo counts these readers in `notRestored.endedDuringWindowRuns`. Once cancellation is final or the undo window expires, both reader commands refuse the run.

The three answers, in this order: 202 for adding, 200 for send next, 200 for take out.

```json
[
  { "operationId": "01900000-0000-7000-8000-000000000041", "automationId": "01900000-0000-7000-8000-000000000010", "revision": 13, "chosen": 320, "skipped": 48, "entering": 272, "skippedByReason": { "already_enrolled": 48 } },
  { "enrollmentId": "01900000-0000-7000-8000-000000000060", "revision": 5, "stepId": "email_2", "emailRevisionId": "01900000-0000-7000-8000-000000000080", "dueAt": "2026-12-29T19:40:53.000Z" },
  { "enrollmentId": "01900000-0000-7000-8000-000000000061", "revision": 5, "status": "REMOVED", "endedAt": "2026-12-29T19:40:53.000Z", "emailBeingSent": false }
]
```

| Error | When |
| --- | --- |
| 404 `automation_not_found`, `enrollment_not_found`, `subscriber_not_found`, `segment_not_found`, `selection_not_found` | Not in this publication or automation, or deleted. A selection also when it was used or is someone else's. |
| 409 `not_on` | Adding readers to an automation that is off. |
| 409 `manual_add_requires_payment_problem` | Preview or confirmation for an automation that needs a failed invoice. |
| 409 `segment_not_ready` | The segment has never been calculated. |
| 409 `version_conflict` | The automation, or the reader's run, has another revision (`details.currentRevision`). A run's revision goes up with everything that happens to it. |
| 409 `preflight_stale` | The selection expired, or its readers or the live version changed. |
| 409 `reader_not_inside` | The run ended, its generation was canceled, or its pause expired. |
| 409 `automation_paused` | Send next, within the 30 seconds in which stopping can be undone. |
| 409 `next_email_unclear`, `no_next_email` | A check or tag comes first (`details.stepId`), or no email follows. |
| 409 `email_already_due`, `next_email_changed` | The email is already on its way, waiting to be sent or held, or another one is next (`details.nextEmailStepId`). |
| 409 `busy` | A worker is moving this reader, or something else holds what is needed. Try again. |

Measured on a laptop with 50,000 readers in one segment: 0.4 s for the preview, 1.4 s for the confirmation, and 34 s until everyone was inside, in chunks of 100.

### Publishing changes while on

The detail response exposes `PUBLISH_CHANGES` and `allowedChangeScopes` when an automation is on and its draft differs from the live graph. Use `POST /:id/preflight` with `intent: "PUBLISH_CHANGES"` and the saved `expectedRevision`. It runs the usual email and workflow checks and includes `changeScopes` keyed by `NEW_ONLY` and `UNSENT_AND_NEW`. Each scope has `available`, `reason` and `impactedCount`. A ready confirmation records the choices with the actor, draft and live version. The count is a snapshot of readers inside. The command returns the count at the switch, which can change as readers enter, progress or send.

`POST /:id/changes` takes `{ expectedRevision, confirmationId, scope }` and an `Idempotency-Key`. It requires `publication.update` and `posts.publish`, uses the same bounded lock wait as activation, and returns the live version, new revision, `impactedCount` and `undo`. Retry a lost response with the same key. A signup routing change checks the legacy welcome conflict and can require `welcomePolicy: "REPLACE" | "BOTH"`. Publishing does not backfill earlier signups. An edit that keeps the same signup routing carries its welcome policy forward without canceling queued welcomes.

```json
{ "expectedRevision": 7, "confirmationId": "01900000-0000-7000-8000-000000000051", "scope": "UNSENT_AND_NEW" }
```

The answer is the automation and:

```json
{
  "revision": 8, "liveVersion": { "id": "01900000-0000-7000-8000-000000000022", "number": 2, "sourceRevision": 7, "trigger": { "type": "SIGNUP" }, "emailCount": 3, "publishedAt": "2026-12-29T19:40:53.000Z" },
  "generation": { "id": "01900000-0000-7000-8000-000000000031", "number": 2, "openedAt": "2026-12-29T19:40:53.000Z" },
  "scope": "UNSENT_AND_NEW", "impactedCount": 3, "welcomePolicy": null, "canceledWelcomes": 0, "batchId": null,
  "undo": { "token": "…", "operation": "PUBLISH_CHANGES", "expiresAt": "2026-12-29T19:41:23.000Z" }
}
```

- **`NEW_ONLY`** sends future events to the new version. Existing runs and already captured signals, batches and form submissions keep their version. A later signal for the same reader waits for a pending signal from before the switch. Removing a step uses this scope. Past executions and deliveries still count under the removed step's ID.
- **`UNSENT_AND_NEW`** applies the edited email steps to compatible earlier versions. The trigger, audience, re-entry, step IDs, waits and paths must match. A structural edit returns `409 scope_not_allowed` and can be published with `NEW_ONLY`. The count includes readers who can still reach a changed email, including both paths of an undecided check. The final gate chooses the latest applicable email revision. A stale render claim is given back and rendered again. Content holds on updated emails retry immediately. The handoff keeps its revision through any retry after a confirmed provider refusal. If the worker knows the first handoff never started, the next claim can pick up the change.
- **Undo** uses the existing route within 30 seconds and requires the same actor and revision. It opens a new published version using the previous graph and removes only the overrides introduced by that publish. Readers and signals that entered during the window keep the version they received. Undo leaves send history and the legacy welcome setting intact, and returns `409 undo_conflict` if another change happened or if the previous `FORM_SUBMITTED` form or `SIGNUP` welcome routing can no longer be restored.

Errors: `400 validation_failed` / `idempotency_key_required`, `403 forbidden`, `404 automation_not_found` / `confirmation_not_found`, `409 not_on` / `no_unpublished_changes` / `scope_not_allowed` / `version_conflict` / `preflight_stale` / `busy` / `idempotency_mismatch`, `422 welcome_policy_required` / `welcome_conflict_absent` / `automation_not_ready`.

### Segment and payment triggers

Signals for `SEGMENT_JOINED`, `STARTS_PAYING`, `STOPS_PAYING` and `PAYMENT_PROBLEM` are written in the same transaction as the underlying change, using `recordSignals` / `recordSignalsFromQuerySql` in `src/automations/automation-signals.ts`. Each source acquires `lockAutomationRegistryShared(tx, publicationId)` first as described in the registry lock order, so activation and source updates serialize cleanly without deadlocks, never enrolling pre-activation events and never losing post-activation events. Legacy welcome-settings writes (`PublicationsService`) reuse activation's bounded exclusive lock wait and return `409 busy` on contention, and payment sync transactions use a 35 s timeout so a 50,000-reader refresh plus a bounded exclusive waiter cannot time out Stripe processing. All four match only open generations through the indexed `(publication_id, trigger_type, trigger_resource_id)` binding and capture only active readers (with their `automation_consent_epoch`). No payment amounts, currency, Stripe IDs or account details ever enter `automation_signals`.

- **`SEGMENT_JOINED`.** Inserted set-wise inside `membershipDiffQuery` (refreshes and rule edits on already-calculated segments) and `addManualMembersQuery` (manual CSV/paste imports), keyed by `segment_joined:<changeId>` from `segment_membership_changes.id`. Initial fills (`SegmentsService.create`), static backfills (`initializeStaticSegments`), duplicates, unchanged refreshes and historical rows never emit signals.
- **`STARTS_PAYING` / `STOPS_PAYING`.** Captured in `ReaderSubscriptionsService.sync` (shared by Stripe webhooks, daily reconciliation, checkout reuse and `ReaderPlanService`) after strict `checkedAt < askedAt` freshness protection (a same-millisecond tie with differing state re-reads Stripe outside the transaction, up to 3 retries, throwing a retryable `503 stripe_sync_conflict` if retries run out). Takes one entitlement snapshot under lock and derives the post-change state from it plus the accepted subscription change, using only the accepted row's non-null `planId` for selected-plan signals (preventing false `STARTS_PAYING` or `STOPS_PAYING` on concurrent plan deletion) while comparing via `tierFor` across all subscriptions for any-plan (`triggerResourceId: null`). `TRIALING`, `ACTIVE` and `PAST_DUE` count as paid; scheduled cancellation (`cancelAtPeriodEnd: true`) does not end access. Signal `occurredAt` is the acceptance time under lock (not `askedAt`), keyed by `starts_paying:<subscriptionId>:<planId|any>:<transitionSeq>` / `stops_paying:...`.
- **`PAYMENT_PROBLEM`.** Reconciled on both `ReaderSubscriptionsService.sync` and `ReaderPaymentsService.save` (which uses the same bounded same-millisecond re-read and `503 stripe_sync_conflict` protection on `paymentsCheckedAt`): the first transaction where `subscription.status = 'PAST_DUE'` and an invoice is `OPEN` with `attemptCount > 0` stamps `reader_payments.payment_problem_at` (even when no automation matches or the reader is inactive; the migration stamps all existing `OPEN` invoices with `attempt_count > 0` regardless of subscription status). Signals are emitted only for invoices marked in that transaction, using the acceptance time under lock, keyed once per invoice (`payment_problem:<paymentId>`) with `context: { paymentId }`. `isPaymentProblemUnresolved` in `src/payments/payment-problem.ts` checks the exact failed-card criteria (`PAST_DUE` + `OPEN` + `attemptCount > 0`) and is used at admission (`skip_reason: "payment_problem_resolved"` when already resolved) and at the final gate before every email of the run (`AutomationSendingService.check`): the reader's lock, which payment syncs take too, makes the two take turns. Once settled, nothing is sent and the run ends `EXITED` with `payment_problem_resolved`.

### Form trigger (`FORM_SUBMITTED`) and reader confirmation

Ordinary website forms do not carry a signed reader identity, so an address match alone never starts an automation. Everything for `FORM_SUBMITTED` is gated behind `AUTOMATIONS_FORM_CONFIRMATION_ENABLED=true` **and** a non-empty `AUTOMATIONS_FORM_CONFIRMATION_URL` (base URL of the confirmation page, which the web app has to provide; it has none now). When either is unset/off, `GET /catalog` reports `formConfirmationEnabled: false`, preflight returns `form_identity_unavailable`, `FormsService.submit` runs unchanged, no verification notice is queued and `POST /v1/public/automation-confirmations` refuses every request.

- **Versioned binding & orphan forms.** A `FORM_SUBMITTED` trigger binds `formId`, an `email` field (`emailFieldId`) and a dedicated `checkbox` field (`consentFieldId`) in the form's live definition (`src/forms/form-rules.ts`). Onboarding forms and orphaned forms (`isLive: true` with `pageId: null` after page deletion) are refused across readiness, reconciliation, event processing, dispatch and confirmation. At submission, `values[consentFieldId]` must be literal `true` — submitting a form never implies consent.
- **Uniform public capture (`FormsService.submit`).** When the switch is off or no live automation is bound to the form, submission behavior is unchanged. Otherwise, after inserting `form_submissions` in a repeatable-read transaction with 10 s headroom, matching the generation visible at insertion (without taking the registry lock or locking subscribers), `recordFormSubmissionEvents` runs inside a `SAVEPOINT` with short local `lock_timeout` (250 ms) and `statement_timeout` (500 ms) restored afterwards, so slow or failing capture can never delay, time out or lose an ordinary contact submission or its notification email. It inserts one `automation_form_events` row per `(submissionId, emailHash)` via a single uniform `LEFT JOIN subscribers` + `LEFT JOIN do_not_send` statement (no FK to `subscribers`), capturing `subscriber_id` and `consent_epoch` only when the reader is `ACTIVE` and not on `do_not_send`. Traps, `Idempotency-Key` retries and closed forms are skipped. Readers are never created, subscribed or reactivated.
- **Async event-to-proof & notice worker (`AutomationFormNoticeService`).** A worker step converts `PENDING` `automation_form_events` into a single `automation_form_proofs` row per `(submissionId, emailHash)` with one `automation_form_proof_targets` row per still-valid bound automation + generation. It takes locks in canonical order (`registry shared -> publication throttle -> distinct address locks sorted -> IP lock once -> form_submissions FOR KEY SHARE -> subscribers FOR KEY SHARE -> automation_form_events FOR UPDATE`), reads the clock after acquiring final locks, handles deleted submissions or readers without creating proofs, clears reader-identifying fields (`subscriber_id`, `consent_epoch`, `email_hash`, `submission_id`) on finished events and on single/bulk subscriber deletion, and deletes finished events after 2 hours. Both publication intake (60/hour) and IP intake (10/hour) allowances are charged in `automation_form_throttle_events` (hash-only, survives deletion, pruned after 25 hours) for every opted-in event before membership lookup; address allowance is 5/day across publications (rechecked again at dispatch). Events and queued notices older than 1 hour from submission expire without sending. Notice dispatch respects `AUTOMATIONS_DISPATCH_ENABLED`, shares `Mailer` and `SendPacer`, reads the clock after final locks and again right before handoff, generates a fresh 32-byte random token at dispatch (storing only its SHA-256 hex digest `token_hash` and a 30-minute `expires_at`), and sends one plain-text notice per `(submission, address)` with no form answers or marketing copy linking to `<AUTOMATIONS_FORM_CONFIRMATION_URL>#token=<token>`. Error handling uses strict `sendFailure` (`src/automations/automation-send-errors.ts`): only provably unsent `retry` failures retry (up to 5 attempts within 1 hour); SES 5xx, timeouts, interrupted sends and unclassified exceptions are `unknown` and are never resent.
- **Bounces and complaints of the notice.** `EmailEventsService` stops all email to the reader, as for a welcome email. It finds the notice by its message id, and by the SES tag `automation_form_proof` (the proof's id) while there is none, so also while it is being sent and when the answer was lost. Notice opens and clicks are ignored.
- **Public confirmation (`POST /v1/public/automation-confirmations`).** `@Public()`, `Cache-Control: no-store`, rate-limited (`30/min`), strict Zod body `{ "token": "..." }`, answers 200 `{ "confirmed": true }`. `GET` is not supported and never consumes proofs. Invalid tokens and bodies that fail schema validation get `400 {"code":"confirmation_invalid","message":"This confirmation link is invalid or has expired."}` with `Cache-Control: no-store`. Under canonical lock order (`registry shared -> subscriber -> proof`), it reads the clock after final locks, rechecks switch/URL, purpose, 30-minute expiry, live non-orphan form, subscriber `ACTIVE` status, matching `automation_consent_epoch`, `do_not_send` and every target's open generation and bound fields; consumes the proof and inserts one unique `AutomationSignal` (`sourceKind: "FORM_SUBMITTED"`, `eventKey: "form:<submissionId>"`) per still-valid target in one transaction, or rejects with the generic error if none is valid. No tokens, emails or reader details appear in responses or logs.
- **Proof invalidation & form unavailability (`src/automations/automation-form-trigger.ts`).** Outstanding targets/proofs are invalidated when the form is removed or replaced, its live version changes a bound field, a generation closes, or subscriber consent changes (`endRunsWithoutConsent` / `endPublicationRuns`); a proof is invalidated once no valid targets remain. When a form becomes unavailable (`FormsService.syncPublished`, `WebsiteService.deletePage`, `WebsiteService.replaceDrafts` including non-dry-run website-replacing imports which validate outside the lock, or cascade/orphan deletion detected by periodic reconciliation), `disableAutomationsForUnavailableForms` turns dependent automations `OFF` (`drainMode: "FINISH"`, preserving `lastForm: { id, name }` and `offReason`), stops new admissions, invalidates outstanding proofs, and lets current runs finish without resetting historical counts. A closed form (`acceptingSubmissions: false`) is not treated as unavailable. Every website change that can take a form away (publish, page deletion, choosing a template, a replacing import, subscriber onboarding) waits at most about 3 s for the registry lock and then answers `409 busy`; the reconciliation skips a busy publication until the next minute.

### Engagement and time-based triggers

All four write `automation_signals`. Admission rechecks consent, audience, generation and any engagement evidence that can change.

**From an email event to a signal.** `EmailEventsService` writes one row in `automation_engagements` in the transaction that saves an open or click, before newsletter statistics drop repeats. It has the reader, the newsletter send or automation email, a hash of the complete link (never the URL), the first and last time, the reader's consent epoch, and whether they were free. Engagement excludes form confirmation notices, events that SES marks as bots, system links (unsubscribe, preferences, confirmation), test emails, readers who aren't active, events while tracking is off, and events from before the reader last subscribed (`subscribers.automation_consent_since`, set by a trigger). Newsletter statistics still count bots.

`AutomationScanService.routePass` polls every two seconds and turns each qualifying row into signals in its own transaction. It looks for the generations that were open when it happened, closed since or not. A row of an automation email that isn't accepted yet waits, and is dropped if the event was about another email. A row that fails is tried again after 15 s, 1, 5 and then every 30 minutes, while the others go on, and never touches the event or the send. A click is deleted when it is done. An open stays, because it counts towards later thresholds and shows who isn't quiet, until the reader unsubscribes or is deleted, alone or in bulk.

- **`LINK_CLICKED`**: any link or one URL, optionally of one `sendId` or `postId` (those never match automation emails). Once per automation, email and link (`click:nl:<sendId>:<subscriberId>:<linkHash>`, `click:auto:<deliveryId>:<linkHash>`). An automation never starts itself, directly or through others, and clicks lead from one automation to the next at most `MAX_CLICK_CHAIN_DEPTH` (3) times. Website clicks aren't supported (`capabilities.websiteClicks: false`).
- **`FREE_OPEN_THRESHOLD`**: the reader opened that many emails, newsletters and automation emails, for the first time since the automation was turned on (preserved across contiguous live changes), and was free when each open was recorded. Once per reader and threshold (`free_open_threshold:<subscriberId>:<threshold>`). If an earlier open arrives before the reader enters and there are too few after all, the signal is skipped as `opens_not_reached`, and used again when the threshold is really reached. A reader who pays by then is skipped as `subscriber_not_free`.
- **`QUIET`**: a daily scan for active readers with no open for N days (default 30) and at least one tracked email in that time that arrived: a delivery event, open or click. The N days must be complete since the latest of: the reader was added here, last subscribed, open tracking was turned on again (`email_settings.opens_tracked_since`, set by a trigger), and events may have been lost. An email without tracking in that time leaves the reader out. Once per quiet period (`quiet:<subscriberId>:<days>:<never|lastOpenMs>`). If an open arrives before the reader enters, the signal is skipped as `not_quiet` and doesn't count as a period.
- **`SPECIAL_DATE`**: only the first signup anniversary (`specialDateOccasions`), on the publication's calendar, or UTC's (`capabilities.readerTimezone: false`). February 29 becomes February 28. Once per reader and automation (`special_date:SIGNUP_ANNIVERSARY:<subscriberId>`), whatever the time zone is changed to.

**Reading the events queue.** With SES, the consumer saves in `email_event_reading` when it last found its queue empty, at most once a minute, and not within five minutes of an event that failed. `QUIET` scans wait, five minutes at a time, until that is less than five minutes ago. If the queue wasn't empty for longer than it keeps messages (4 days, see `infra/lib/email-stack.ts`), the N days start again. Without SES in development and in tests there is nothing to wait for. Where events can't be received at all, the catalog and preflight report `tracking_unavailable` for the three triggers that need them; preflight reports `open_tracking_off` and `click_tracking_off` when the publication turned tracking off.

**Scans.** The worker checks for due date scans once a minute. `AutomationScanService.runPass` keeps one row in `automation_trigger_scans` per open `QUIET` or `SPECIAL_DATE` generation. It catches up missed days one at a time, 1,000 readers per transaction, with a 2-minute lease. A day is finished in the time zone it started with. A chunk that fails is tried again from there after 15 s, 1, 5 and then 30 minutes. A scan of 50,000 readers takes about 5 seconds.

### Repairing a form trigger

`POST /v1/publications/:publicationId/automations/:automationId/repair-form` requires `publication.update`, `posts.publish` and an `Idempotency-Key`. It is available when the automation is off because its published form binding became unavailable. The detail view exposes the cause in `attentionReason` and includes `REPAIR_FORM` in `allowedCommands` when the draft still matches the published workflow.

```json
{
  "expectedRevision": 12,
  "formId": "00000000-0000-4000-8000-000000000001",
  "emailFieldId": "f_email",
  "consentFieldId": "f_consent"
}
```

Choose a live form in this publication or remap fields on the original form after publishing its updated definition. Repair checks the live email field, opt-in checkbox and reader verification configuration. It rechecks workflow and sending readiness through activation and serializes with website changes using the same bounded registry lock. It publishes a new version with the repaired trigger and opens a fresh generation in one transaction. The `200 OK` response has the activation shape with `audience: "FUTURE"` and `batchId: null`. The name, history and totals carry forward, and draining readers finish on their original version. Submissions made while the automation was off stay out of the new generation.

Repair returns `409 unpublished_changes` if the draft differs from the published workflow, `409 form_repair_not_available` for an ineligible state, and `404 form_not_found` for an unknown form or one outside the publication. Invalid live fields, identity settings and other readiness problems return `422 automation_not_ready` with `details.issues`. Changes to the publication name, logo or mailing address during rendering return `409 preflight_stale`. The normal `409 version_conflict`, `409 idempotency_mismatch` and `409 busy` rules apply.

Undo of a turn-off or delete that would restore a form-triggered automation to `ON` checks the published form, its current field mapping and reader verification readiness under the same registry lock. If the form, fields or verification setup are unusable, undo returns `409 undo_conflict` with the reason and leaves the undo token available until it expires. Undoing a `STOP` or `DELETE` of an automation that was already `OFF` restores it to `OFF` without reopening form admission.

### Test emails

`POST /:id/tests` emails the saved draft, whether the automation is on or not. `AutomationTestsService` does all of it, in `automation_test_runs` and `automation_test_messages`.

```json
{ "expectedRevision": 12, "to": ["you@example.com", "friend@example.com"], "timing": "REAL_WAITS" }
```

```json
{ "testRunId": "01900000-0000-7000-8000-000000000020", "messageCount": 6, "estimatedLastSendAt": "2026-05-09T10:00:00.000Z" }
```

- **Addresses:** one to five different ones. For the own-address exemption, the address must be the requester’s verified account address both when the test starts and when the email goes out. The exempt address gets the requester’s first name. Other addresses require `posts.publish`, follow the limits and suppression rules, and get the greeting without a name. Permissions are checked again at dispatch.
- **Timing:** `NOW` skips the waits. `REAL_WAITS` plans all emails when the test starts, with the engine's `computeWaitDueAt` and the publication's time zone. Each written email goes out once, in path order (yes before no). Checks aren't answered: an email after one is timed along its own path, and an email that several paths lead to along the first of them.
- **Content** is frozen: later edits don't change a test. Name, logo and mailing address are those of the moment an email is sent.
- **Not ready:** 422 `email_not_ready` with `details.issues` (`code`, `stepId`, `path`, `message`) for email issues and a missing or invalid first step. An unfinished trigger, audience, check or tag can still be tested. 422 `no_emails` without an email step.
- **Limits** are shared with post tests (`src/email/test-emails.ts`). The limits for other addresses are 30 an hour per publication and 20 a day per address across publications. The whole plan has to fit when it starts (429 `too_many_tests`, 409 `address_blocked`), and each email is checked and counted again at dispatch. Both test types lock the normalized addresses in sorted order before counting. At automation dispatch the matching subscriber row is locked before the do-not-send list. A refused email fails and the rest goes on.
- **Sending** uses the newsletters' sender, pace and transport, `[Test]` in the subject and an unsubscribe link that does nothing. Each worker takes one turn per publication with due work. Rendering and pacing have 45 seconds together, and the transport has 60 seconds. Transient preparation errors retry every minute for up to ten attempts. Each email is handed over at most once. A worker that misses the 30-second handoff deadline skips transport and records `not_prepared`. An SES response without a provider message ID is `UNKNOWN`. The missed handoff failure or a late provider answer can settle the message from that claim after the lease expires. Only the current lease holder can advance the test.
- **Separate from readers:** no run, tag, trigger, count or statistic, and no `automation_delivery` tag. Events about a test match nothing and are dropped.
- **Stops:** deleting the automation cancels queued messages and marks in-flight messages `UNKNOWN`. Undo keeps those outcomes. A member who leaves the team takes their tests with them. A role or status change is checked at dispatch. A deleted publication’s tests are closed by cleanup, even with email off. Tests can run while the automation is off, while the plan is paused, or while `AUTOMATIONS_DISPATCH_ENABLED` is off.

`GET /:id/tests/:runId` answers only the person who started it; everyone else gets 404 `test_not_found`:

```json
{
  "testRunId": "01900000-0000-7000-8000-000000000020", "timing": "NOW", "finished": true,
  "startedAt": "2026-05-04T10:00:00.000Z", "finishedAt": "2026-05-04T10:00:05.000Z", "estimatedLastSendAt": "2026-05-04T10:00:00.000Z",
  "messageCount": 1, "sent": 1, "waiting": 0, "notSent": 0,
  "messages": [{ "stepId": "email_1", "emailRevisionId": "01900000-0000-7000-8000-000000000021", "subject": "Welcome!", "to": "you@example.com", "dueAt": "2026-05-04T10:00:00.000Z", "sentAt": "2026-05-04T10:00:04.000Z", "state": "ACCEPTED", "failure": null }]
}
```

| `state`             | `failure.code`                                                                                 |
| ------------------- | ---------------------------------------------------------------------------------------------- |
| `QUEUED`, `SENDING` | `null`                                                                                         |
| `ACCEPTED`          | `null`: the provider took it                                                                   |
| `FAILED`            | `too_many_tests`, `address_blocked`, `cannot_render`, `not_prepared`, `send_failed`: not sent   |
| `UNKNOWN`           | `send_unknown`: it may have been sent, so it isn't sent again                                  |
| `CANCELED`          | `automation_deleted`, `access_lost`                                                            |

A test is deleted seven days after it finished, even with email off. An authorized retry with the original `Idempotency-Key` returns the stored result after email is turned off. New tests return 503 `email_unavailable` in that mode. Starting or replaying a test returns retryable 409 `busy` if a transaction lock stays held for three seconds. Other errors include `400 validation_failed` / `idempotency_key_required`, `404 automation_not_found`, and `409 version_conflict` / `idempotency_mismatch`.

### Dashboard metrics and results

`GET /` (summary and rows), `GET /:id` (detail) and `GET /:id/results` use the same queries (`src/automations/automation-metrics.ts`), each in one database snapshot, so their numbers agree. `GET /` and `GET /:id/results` need `analytics.read`: Contributors get `403 forbidden`. A deleted automation and one of another publication answer `404 automation_not_found`. Nothing here has reader data.

**What counts.**

| Number | Definition |
| --- | --- |
| Sent (`accepted`) | Emails the provider accepted. Tests, and emails that are waiting, failed, canceled or uncertain, never count |
| `delivered` ("Got it") | Accepted emails with a delivery event |
| Open and click rate | 100 × delivered emails that were opened (clicked) / delivered emails whose opens (clicks) could be tracked. Five opens, or two links clicked in one email, count once. An open without a delivery event counts nowhere. `openEligibleDelivered` and `clickEligibleDelivered` are the denominators, `opened` and `clicked` in the results the counts |
| Tracking | Judged per email and per metric: left out when tracking was off when it was sent, or was turned off since |
| `inside` / `insideNow` | Running runs, also of an automation that is finishing after it was turned off. Not those of readers who left, or of runs that were stopped, even while that can still be undone |
| `completed` | Runs that reached a normal end, including an early one on a check. Not failed runs or readers taken out |
| `allEmailsFinished` | Completed runs that were sent every email of the version they were on. When a check leads to different emails, no run can get all of them. `hasConditionalPaths` says whether any version has emails that some readers skip |

A reader who goes through twice has two runs, which count separately. Deleting a reader deletes their runs and emails, so past numbers go down.

**Rates.** Rounded once, to one decimal. `openedDeltaPp` is the difference of the unrounded rates in percentage points. Without a denominator a rate is `null`, with a reason: `no_deliveries`, `tracking_off`, `tracking_interrupted`, `tracking_unknown` (old newsletters), `never_activated` (a newsletter comparison without a start) or `draft`. A measured `0` stays `0`.

**Periods.** An email belongs to the time it was accepted, however late it was opened. The month is the publication's local one (UTC if its time zone is unknown), from its first moment until now. It is compared with last month until the same local day and time, or with all of last month when it didn't have that day (March 31). A time skipped by daylight saving moves forward, and of a repeated one the first counts. All periods include `from` and exclude `to`, so `to` is one millisecond from now. `completedThisMonth` and `completedPreviousMonth` go by when the run ended.

- `GET /` summary: this month, for the whole publication. It includes what automations sent that were deleted since, but not their readers.
- Rows and results: since the automation was first turned on, over all its versions. In a row, `metrics.unavailableReason` is about `openRate`; `emailCount` is the number of email steps, not of emails sent.
- Newsletters: ordinary newsletter emails of the same publication, counted one by one with the same rules, by when each was sent. `newsletterOpened` covers the same month so far, `newsletterBenchmark` the time since the automation was first turned on. The counters on a send are never used.

**Emails in the results.** Current ones come first, as last published: `ordinal`, `offset`, revision and subject. Then removed ones that were sent, with `removed: true`, no `ordinal` or `offset`, and the last revision that was sent. `revisions` splits the totals by the content that was actually sent, also when a change reached readers who were already inside. `editable` means the step is also in the draft. There is no thumbnail, since none is stored.

`weakestStep` is the lowest open rate, before rounding, of the editable emails with tracked deliveries. It needs at least two of them and a difference; otherwise `weakestStepUnavailableReason` is `not_enough_comparable_steps`, `no_difference` or `draft`.

`activityState` is `draft`, `empty` (no reader entered yet) or `has_activity`. `health` is `draft`, `healthy` or `needs_attention` (see What needs attention). For a draft all numbers are `null`.

**Speed.** Measured locally with 50,000 runs and 130,000 automation emails in the publication, 1.3 million newsletter emails, and as much again in another publication: list about 0.2 s, results 0.4 s (0.2 s of it the newsletter comparison over half a year), detail 0.05 s. No extra index or stored totals are needed at this size.

Example `GET /v1/publications/:publicationId/automations` summary:

```json
{
  "items": [
    {
      "id": "01900000-0000-7000-8000-000000000010",
      "name": "Welcome new readers",
      "state": "ON",
      "emailCount": 3,
      "metrics": {
        "inside": 12, "completed": 48, "openRate": 62.5,
        "needsAttention": false, "draining": false, "drainingCount": 0,
        "unavailableReason": null
      }
    }
  ],
  "nextCursor": null,
  "summary": {
    "draft": 1, "on": 2, "off": 0,
    "metrics": {
      "sent": 120, "sentPrevious": 100, "sentDelta": 20, "sentDeltaPercent": 20,
      "opened": 66.7, "openedUnavailableReason": null,
      "openedPrevious": 33.3, "openedPreviousUnavailableReason": null, "openedDeltaPp": 33.3,
      "newsletterOpened": 42.5, "newsletterOpenedUnavailableReason": null,
      "insideNow": 12,
      "period": {
        "timeZone": "America/New_York",
        "from": "2026-06-01T04:00:00.000Z",
        "to": "2026-06-15T12:00:00.001Z",
        "previousFrom": "2026-05-01T04:00:00.000Z",
        "previousTo": "2026-05-15T12:00:00.001Z"
      }
    }
  }
}
```

Example `GET /v1/publications/:publicationId/automations/:automationId/results` (one of three emails and one of its two revisions shown):

```json
{
  "automationId": "01900000-0000-7000-8000-000000000010",
  "name": "Welcome new readers",
  "state": "ON",
  "revision": 4,
  "firstActivatedAt": "2026-05-01T04:00:00.000Z",
  "lastActivatedAt": "2026-05-01T04:00:00.000Z",
  "activityState": "has_activity",
  "health": "healthy",
  "attentionReason": null, "attention": null,
  "offReason": null,
  "drainMode": null,
  "draining": false,
  "drainingCount": 0,
  "hasConditionalPaths": false,
  "summary": {
    "insideNow": 12,
    "completed": 48,
    "completedThisMonth": 20,
    "completedPreviousMonth": 15,
    "completedMonthDelta": 5,
    "allEmailsFinished": 48,
    "held": 0,
    "failed": 0,
    "failures": [],
    "accepted": 156,
    "delivered": 150,
    "opened": 90,
    "openEligibleDelivered": 144,
    "openRate": 62.5,
    "openRateUnavailableReason": null,
    "clicked": 28,
    "clickEligibleDelivered": 150,
    "clickRate": 18.7,
    "clickRateUnavailableReason": null,
    "newsletterBenchmark": {
      "openRate": 45.2,
      "openRateUnavailableReason": null,
      "clickRate": 9.4,
      "clickRateUnavailableReason": null,
      "period": { "from": "2026-05-01T04:00:00.000Z", "to": "2026-06-15T12:00:00.001Z" }
    },
    "monthPeriod": {
      "timeZone": "America/New_York",
      "from": "2026-06-01T04:00:00.000Z",
      "to": "2026-06-15T12:00:00.001Z",
      "previousFrom": "2026-05-01T04:00:00.000Z",
      "previousTo": "2026-05-15T12:00:00.001Z"
    },
    "unavailableReason": null
  },
  "weakestStep": { "stepId": "email_3", "ordinal": 3, "subject": "Best stories", "openRate": 50 },
  "weakestStepUnavailableReason": null,
  "emails": [
    {
      "stepId": "email_1",
      "ordinal": 1,
      "removed": false,
      "editable": true,
      "emailRevisionId": "01900000-0000-7000-8000-000000000021",
      "emailRevision": 2,
      "subject": "Updated Welcome v2",
      "preheader": "Fresh preview",
      "offset": { "days": 0, "hours": 0, "hasCalendarRules": false, "ambiguous": false, "conditional": false },
      "accepted": 60,
      "delivered": 58,
      "opened": 40,
      "openEligibleDelivered": 58,
      "openRate": 69,
      "openRateUnavailableReason": null,
      "clicked": 12,
      "clickEligibleDelivered": 58,
      "clickRate": 20.7,
      "clickRateUnavailableReason": null,
      "revisions": [
        {
          "emailRevisionId": "01900000-0000-7000-8000-000000000020",
          "emailRevision": 1,
          "subject": "Welcome!",
          "accepted": 20, "delivered": 20, "opened": 12, "openEligibleDelivered": 20, "openRate": 60, "openRateUnavailableReason": null,
          "clicked": 4, "clickEligibleDelivered": 20, "clickRate": 20, "clickRateUnavailableReason": null
        }
      ]
    }
  ]
}
```

### Rollout

Everything is off until an operator turns it on. The switches and the confirmation address are environment variables of the API, off by default; on AWS they are settings in `infra/cdk.json` (see [infra/README.md](../infra/README.md#automations)). Changing one needs a restart of the API, which on AWS is a deploy.

**Order**

1. Apply the migrations, then start the new version on every API server. The migrations only add. Those with foreign keys or indexes on `subscribers` need a quiet moment. If one that builds an index concurrently is interrupted, drop the invalid index before trying again.
2. Check that events arrive: `EMAIL_EVENTS_QUEUE_URL` is set and `eventMatchingLag.queueEmptyAgeSeconds` stays below 300. Every server must be able to read automation events before the first email goes out.
3. Send tests to your own address (`POST /:id/tests`). They don't need a switch.
4. Look at the queue. Signals that were saved while admission was off enter as soon as it is on, however old they are. Turn off automations that shouldn't start that way.
5. Turn on `AUTOMATIONS_ADMISSION_ENABLED` and `AUTOMATIONS_DISPATCH_ENABLED` together, before anyone chooses `REPLACE` for the welcome email. With `REPLACE` and a switch off, new readers get no welcome until it is on.
6. Turn on `AUTOMATIONS_FORM_CONFIRMATION_ENABLED` last, once the web app has the confirmation page and `AUTOMATIONS_FORM_CONFIRMATION_URL` leads to it.

**Measure before each step**, in the log line described under Watching automations, and compare it with the line of an hour before:

| Before turning on | Should be |
| --- | --- |
| Admission | `queueDepth.pendingSignals` and `pendingBatchMembers` are what you expect to enter. `batchFailures` is 0. |
| Dispatch | `queueDepth.queuedDeliveries` is what you expect to send. `holds.byReason` has only `dispatch_disabled`. `unknownSends` is 0. |
| More publications | `oldestDueAgeSeconds` stays below a minute, `unknownSends` and `suppressedSends` don't jump, and `eventMatchingLag` stays small. |

**Stop**

| To stop | Do | What goes on |
| --- | --- | --- |
| New readers | `AUTOMATIONS_ADMISSION_ENABLED=false` | Readers inside go on and get their emails. New signals wait and enter later. |
| Sending | `AUTOMATIONS_DISPATCH_ENABLED=false` | Readers still enter, and waits, checks and tags go on. Emails wait without a time limit. Opens, clicks and bounces of sent emails are still recorded. Confirmation notices stop too; test emails don't. |
| One automation | `POST /:id/turn-off` with `STOP` | Everything else. |

**Roll back**

1. Turn both switches off and wait two minutes, so that emails being handed over are settled. `queueDepth.sendingDeliveries` must be 0.
2. Start the previous version. Keep the database as it is: no run is lost, and readers who unsubscribe meanwhile stay out, because a database trigger notes it. What the older version doesn't know, it doesn't record: signups and other events of that time start nothing later, and a version from before automation emails misses their opens, bounces and complaints. So go back no further than needed.
3. A welcome email that `REPLACE` turned off stays off. Turn it on again in the settings of the publications concerned.
4. Before going on, look at `unknownSends` and settle them as described under Unknown sends. Then follow the order above again.

**Before launch.** Open points about the API:

| Subject | What to decide or do |
| --- | --- |
| Settings | Set alerts on the diagnostics line: oldest due age, unknown sends, failures, holds. Every server writes the line. |
| Real SES | Try the message tags `automation_delivery` and `automation_form_proof`, and `isBotEvent`, with real events. Turn on message insights to look into unknown sends. |
| Tracking off | SES adds its pixel and links even then; the API ignores the results. Leaving them out needs another permission in AWS. |
| SES outage | A 5xx answer makes emails `UNKNOWN` and ends those runs, so turn dispatch off early. Newsletters and the welcome email still send again after a 5xx, and can arrive twice. |
| Event outage | Checks answer "no" for opens that didn't arrive. Events lost for good look like silence to `QUIET`. |
| Old signals | Decide whether signals saved while admission is off should expire. |
| Large publications | Including the last 30 days takes 1.1 s for 50,000 signups, during which signups wait; with 200,000, some fail. A segment refresh of 50,000 readers holds the lock for about 6 s, and commands answer `busy`. Measure content changes and the reports again above 50,000 readers. |
| Mailing address | Changing it holds emails with a hand-typed copy of the old one, which fail after 72 hours. |
| Tests | Decide whether the dispatch switch also stops test emails, and how long a test with real waits may take. |
| Form confirmation | Check the notice limits (60 an hour per publication, 5 a day per address, 10 an hour per IP address) against real traffic. |
| Deleted readers | Their runs and emails go too, so past numbers go down. Decide whether to keep anonymous totals. |
| Time zone | Changing the publication's zone can make a few readers miss the anniversary email. |
| Web app | Needs: the confirmation page; "try again" for `busy`; the current `revision` when turning the welcome email back on; the change scopes, with `NEW_ONLY` offered after `scope_not_allowed`; the undo bar. |

## External sharing references

Article share controls open provider share dialogs for the current public article URL; they do not post from the user's account automatically. Production public metadata must be available to link crawlers. Provider references: [X Web Intent](https://developer.x.com/en/docs/x-for-websites/tweet-button/guides/web-intent), [LinkedIn Share plugin](https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/plugins/share-plugin), [Facebook Share button](https://developers.facebook.com/docs/plugins/share-button/). Recheck provider behavior during deployment.

## Website registry integration contract

The frontend now has a code-backed, immutable website template registry (`puck/website/templates/registry.ts`), containing Cloudline and the first Logoipsum Home milestone. Default template data/assets can remain bundled or CDN-hosted. A website copy stores the source `templateId` and positive integer `templateVersion`, a local UUID `instanceId`, an optional `websiteName`, owned pages/parts/article layout, and optional page `templatePageId` metadata for rebinding starter-layout links. These identities are distinct from `publicationId` and authenticated membership.

For API integration, validate available template IDs/versions when creating a website, clone source data into publication-owned records, and map local website/page/component IDs during import while preserving links and shared-part references. Existing saved documents with retired template IDs must remain readable; source template updates must not overwrite owned content. Legacy `flywill` resolves to Cloudline only as an explicit template alias. Current frontend compatibility upgrades run only for unversioned legacy documents; versioned copies keep their saved source version.

The prototype stores inactive website copies under `budgetly:website-copies:v1`, while the active workspace retains its original storage key and backup/conflict protection. Replace this repository boundary with publication-authorized API persistence later. The local copy switcher is a prototype design workspace, not publication creation or a production multi-tenant website service. It does not copy posts, authors, subscribers or the independent newsletter-template library. Dashboard demo template selections are still separate and need explicit adapter wiring.

### Website responsive style payload

Persist website Puck `props.style` JSON losslessly, including `responsive.desktop`, `responsive.tablet`, `responsive.mobile`, `hideDesktop`, `hideTablet`, `hideMobile` and `cssClass`. Desktop values remain flat; the `.desktop` map marks explicitly authored properties for the legacy layout cascade. Tablet inherits desktop; mobile inherits tablet, with legacy phone overrides read before new mobile overrides. Absence means inheritance; preserve explicit `0`, `false` and an empty background image (remove image). Reset deletes keys; never materialize inherited values on save. Breakpoints currently use >850px desktop, 620-850px tablet, <=620px mobile. Old styles without `responsive` must keep their automatic layout. There is no storage-key/schema-version change.

The web renderer derives per-device CSS variables and shared-footer overlap clearance; these derived values are not API fields. Device selection, inspector tabs and zoom are editor UI state. Visibility is independent per device. Validate lengths, enum choices and class tokens in the server schema; retain compatible legacy style keys during migration. Local image uploads currently embed bounded raster data URLs; replace this picker with authenticated media uploads/object-storage URLs when integrating the backend, and migrate embedded images as assets rather than silently discarding them. The email renderer does not consume website responsive overrides.

Preserve optional `style.styleVersion` (1 or 2) and Menu/SubscribeForm `props.theme` through saves, clones and published snapshots. Version 2 identifies new neutral widget styling; an absent version means legacy compatibility and must not be rewritten automatically. New insertions may coexist with legacy blocks in the same document. Theme objects contain only authored keys, with renderer defaults for absent values. Menu themes support active/hover/popup colours, gap and popup radius. Subscribe themes support field/input/placeholder/submit colours, form/submit radii and input/submit font sizes. They are currently global across devices; do not convert them into responsive style overrides. No storage-key change or data migration is required for this addition.

Preserve optional SubscribeForm `props.layout`: `auto`, `inline` or `stacked`. Absence is automatic: new noncompact forms stack at an available form width of 320px or less; legacy (`styleVersion` absent/1) and compact forms remain inline. Explicit Inline/Stacked takes precedence. This is renderer layout metadata, not a subscription endpoint or consent record. Preserve page `templatePageId` during website import so article breadcrumbs can resolve an owned archive with a customized URL. Position offsets remain optional CSS strings such as `0px`, `10%`, `auto` or empty; they are not numeric spacing fields. The private Builder QA/Widget QA pages created for authoring checks must not become default customer template pages.

## Shared demo article provider

The independent fixture factory at `content/demo/articles.ts` supplies 20 fictional full article documents, author profiles and taxonomy for design development. See [Demo content](demo-content.md). It returns detached publication-scoped records and is never merged into the browser's saved content library. Old article drafts, published snapshots and template fixture sources are retained unchanged.

Posts and article Carousel blocks support optional `dataSource: "publication" | "placeholder" | "demo"`. Absence means publication data. Preserve this setting in page JSON; the provider resolves fixtures at render time, rather than embedding article copies into the page. Replace the publication source with authenticated/public API data later. Never seed demo records, fictional author profiles or access labels into customer publications automatically.

The fixture's `DemoArticle` demonstrates subtitle, excerpt, categories/tags (stable IDs/slugs/names), ordered author references/snapshots, cover URL/alt/dimensions, publication/update timestamps, reading minutes, language and free/premium display metadata. This does not yet extend the real post editing form or enforce paid access. The existing `category` string remains the primary display/query category, alongside a richer `categories` array for the future card builder. Backend taxonomy, access enforcement and real-content validation remain separate implementation work. There is no database migration or storage-key change in this fixture addition.

## Website button presentation payload

Preserve optional Button `props.icon`, `props.iconStyle` and Button/SubscribeForm `props.hover` in page documents, copies and published snapshots. The icon is `none` or a stable ID from `puck/website/button-icons.ts`; SVG markup is code-owned and is not stored in customer JSON. Icon style stores before/after position, size (8–64px), gap (0–64px), inherit/custom colour mode and colour. Hover stores `enabled`, duration (0–2000ms) and optional background/text/border/icon colours and a None/Soft/Medium/Strong shadow. Only authored hover properties override the normal style; colour values are six-digit hex or transparent. These settings currently apply across devices. Match the frontend allowlist and bounds in server validation.

SubscribeForm `props.showIcon` is optional: absence means true. Hiding the icon retains its saved URL and compact flag, while rendering a text-labelled submit button. Preserve absent props rather than populating defaults in legacy documents; text arrows already inside Button labels must remain literal content. No storage-key/schema migration, subscription endpoint or email-renderer change is required for these website presentation fields. See [Button controls](button-controls.md).

## Page-specific shared-part visibility

Preserve optional website page `root.props.showHeader` and `root.props.showFooter` booleans in saves, copies and published snapshots. Absence retains existing SitePart references and device-specific visibility, including standalone pages that have no references. False hides all matching linked parts on that page at every device size. It does not delete references or change the publication's shared header/footer documents. True permits existing references to render; Advanced per-device visibility continues to apply.

The editor inserts a missing reference when the user explicitly enables its switch, using a fresh component ID and full style defaults. Toggling and insertion are one document/history change. Do not add references or populate flags automatically during reads/imports. Preserve hidden placement styles, IDs, legacy zones and source template versions. The renderer safely fills absent placement-style defaults without modifying the stored document. There is no database or local storage-key migration in this addition.
