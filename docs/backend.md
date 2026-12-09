# Backend implementation handoff

Updated: 2026-12-09. Product: Budgetly, a publication platform with website and newsletter builders.

This is the backend build specification and integration boundary. **The backend features below are proposed work, not implemented endpoints.** `apps/api` currently contains a NestJS scaffold. Editors and public previews currently use browser storage and fixtures. Real invitations, permissions, subscriptions, publishing, domains and email delivery require server implementation.

## Product rules to preserve

The first template is now **Cloudline**, with **Your Publication** demo branding and an About page containing static story/team blocks. Its source/assets use `templates/cloudline/`. Legacy local keys and prototype publication IDs containing `flywill` are retained only to preserve existing drafts; map these explicitly during authenticated imports rather than deriving a publication's name or domain from them. Static team cards remain independent of access roles/author profiles until an explicit data-binding feature is introduced.

1. A publication owns a website, pages, shared header/footer, article layout, newsletter templates, posts, authors and subscribers. A user can belong to multiple publications with different roles.
2. Default templates are immutable, versioned product assets. Selecting a website template copies its pages, parts and article layout into that publication's website. It never changes the source template or another publication.
3. Header/footer are shared across pages **within one website**. Posts share that website's article layout. Saved newsletter templates are copied into each post; later template edits do not rewrite existing posts or emails.
4. Each post has one structured main body. The website article layout renders this body; the selected email layout renders it through its Newsletter body block. Do not scrape the editor DOM or store email HTML as the source article body.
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

Proposed MVP permission matrix:

| Capability                               | Owner | Admin           | Editor                   | Writer             |
| ---------------------------------------- | ----- | --------------- | ------------------------ | ------------------ |
| Read publication workspace               | Yes   | Yes             | Yes                      | Yes                |
| Create/edit posts                        | All   | All             | All                      | Own drafts         |
| Assign same-publication authors          | Yes   | Yes             | Yes                      | Own linked profile |
| Publish/schedule/send posts              | Yes   | Yes             | Yes                      | Submit for review  |
| Edit website and reusable templates      | Yes   | Yes             | Yes                      | No                 |
| Manage author directory                  | Yes   | Yes             | Yes                      | Own name/image/bio |
| Manage members/invitations               | Yes   | Non-owner roles | No                       | No                 |
| Subscriber exports/imports and analytics | Yes   | Yes             | Read aggregate analytics | No                 |
| Configure domains/senders                | Yes   | Yes             | No                       | No                 |
| Transfer ownership/delete publication    | Yes   | No              | No                       | No                 |

Enforce this on every API operation and queued action. Membership statuses: invited, active, suspended. Invitations are single-use, expiring and tied to the invited email/publication. Only owners can grant ownership; preserve at least one active owner. Record `createdBy`, `updatedBy`, `publishedBy` and `sentBy` separately from visible authors. Cross-publication IDs must fail even when a user belongs to both publications. Reject unauthorized property updates rather than trusting hidden UI controls.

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
| `GET/POST /posts`, `GET/PATCH /posts/:id`                                       | Metadata/body draft, author IDs, category IDs; search/filter/pagination             |
| `POST /posts/:id/publish`, `/unpublish`                                         | Publish website snapshot or remove public visibility                                |
| `POST /posts/:id/campaigns`                                                     | Prepare/schedule a separate immutable send, return campaign/job status              |
| `/website`, `/website/pages`, `/website/parts/:part`, `/website/article-layout` | Draft documents and explicit publish operation                                      |
| `/templates`, `/templates/:id/draft`, `/templates/:id/save`                     | Publication-owned templates, separate working draft and saved version               |
| `POST /website/apply-template`                                                  | Clone a catalog version; explicit handling of existing website data                 |
| `/categories`                                                                   | Category CRUD; restrict deletion/merge if used                                      |
| `/assets/uploads`, `/assets/:id`                                                | Signed upload creation, completion validation, metadata and deletion safeguards     |
| `/subscribers`, `/subscriber-imports`, `/analytics`                             | Paginated management, validated asynchronous imports and aggregate metrics          |
| `/domains`, `/senders`, `/:id/verify`                                           | Attach/check identities, return provider DNS status                                 |

Global authenticated endpoints: current account, memberships/publications, creating a publication. Global catalog: `GET /v1/templates?kind=website|email|section` with name, category, preview URL, version and allowed block types. Return copied documents on use, never a live reference to catalog data. Don't expose another publication's saved templates as public catalog entries.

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
  "emailSubject": "This week's AI update",
  "emailPreheader": "Three practical ideas.",
  "body": { "schemaVersion": 1, "root": { "props": {} }, "content": [] },
  "emailTemplateVersionId": "template_version_5"
}
```

The frontend currently stores `category` as text and inline `emailTemplate` data; adapt these through a repository/DTO mapping rather than pretending stable category/template version IDs already exist. The server may accept an inline per-post layout draft after validation; published/campaign versions must resolve it into an immutable snapshot. Responses should include ordered public `authors` for rendering and an optional derived legacy byline string.

Use optimistic concurrency (`version` or ETag/If-Match). Reject stale saves with `409`/`412`, return the latest revision and preserve the client's unsaved document. Avoid silent last-write wins. Autosave draft revisions; explicit template save updates its committed version. A publish request must identify the expected draft version so a newer edit cannot be published accidentally.

## Publish and send pipeline

1. Validate membership, required title/slug/author/body, assets/categories and allowed document schema. Check unique slug and expected revision.
2. Build a website post revision and/or immutable campaign snapshot. The client chooses web, email or both; one click may orchestrate the two operations, but the results and errors remain distinct.
3. A campaign captures content, metadata, ordered author snapshots, email layout, template version, sender identity, subscriber segment/snapshot policy, public URL and asset versions. Scheduling uses explicit UTC instants plus user timezone for display.
4. In one transaction create campaign state and an outbox entry. A worker processes the outbox and creates recipient deliveries. Require an idempotency key for user send actions and a unique `(campaignId, subscriberId)` key. At-least-once processing requires deduplication and provider-aware retry handling; do not promise exactly-once delivery.
5. Revalidate the email renderer on the server. Existing `prepareArticleEmail` and `renderNewsletter` provide the source behavior: structured body, presentation tables, inline styles, absolute hosted images, subject/preheader and validation issues. Resolve unsubscribe/link tokens per recipient, produce a plain-text alternative and preserve final send artifacts. Never accept arbitrary client HTML as trusted output.
6. Verify sender/domain status; apply publication and provider suppression rules immediately before send. Do not email unsubscribed, bounced or complaint-suppressed recipients. Handle worker retries, cancellation and schedule changes with explicit campaign states and leases.
7. Verify provider webhook signatures; deduplicate event IDs, tolerate out-of-order/repeated events and persist delivery/bounce/complaint changes. Metrics should distinguish delivered/opens/clicks, including known privacy/bot limitations.

Use secret storage for provider keys; never place credentials in Puck data, browser storage or public API responses. Signed unsubscribe tokens must be scoped and tamper resistant. Implement appropriate one-click unsubscribe headers/endpoint behavior for production sending and confirm the selected provider's current requirements. Do real inbox compatibility tests in supported email clients; the browser preview is insufficient.

## Assets, documents and URL safety

Issue signed uploads to a publication-owned prefix, verify completed objects server-side, restrict size/MIME/dimensions and sanitize or rasterize untrusted SVG. Do not fetch arbitrary URLs server-side without SSRF protections. Do not delete referenced assets used by published pages or prepared campaigns. Allow versioned asset replacements.

Validate nesting/node/text limits, block allowlists, slot compatibility, style values, safe URL protocols and rich-text sanitization on every write and render boundary. Reuse existing renderer tests, but do not treat local `validLibrary` as an API authorization/schema validator. Website-only CSS/animations/positioning must not leak into the email renderer. Reject unknown blocks with actionable errors rather than silently dropping important content.

## Domains and sender identities

Reserve a unique publication subdomain (including reserved-name rules) and resolve hosts server-side to exactly one publication. Normalize domains, verify ownership before serving customer content, provision/renew TLS and handle removed domains safely. Custom web domains and email sender domains are separate identities/statuses.

Provider-generated DNS records and verification checks must come from the selected hosting/email services. Show record type/name/value and status, track pending/verified/failed, and recheck asynchronously. Configure DKIM/SPF/DMARC and return-path requirements according to the selected provider. Only an authorized verified sender may be used; reject arbitrary From addresses. Do not hardcode DNS values from this prototype.

## Integration sequence and acceptance checks

1. **Identity and tenancy:** auth, publications, memberships/roles, author profiles and assets. Test cross-publication access, writer restrictions, invitations and last-owner protection.
2. **Persistent drafts:** repositories/API for website/pages/parts, posts and saved templates; shared schema validation, versions and conflict recovery. Test template cloning isolation and independent post copies. Back up and explicitly import local drafts after authentication; validate imports, remap IDs/asset references, assign ownership, deduplicate imports and retain originals until success. Do not silently upload browser data on login.
3. **Public website publishing:** published snapshots and domain-aware SSR, article header/body, archive search/category pagination, canonical/OG metadata. Test that unpublished drafts never appear publicly and slug changes have a redirect policy.
4. **Subscribers and delivery:** consent/subscription confirmation, unsubscribe/suppression, verified sender, one campaign worker and webhooks. Test duplicate sends/retries, stale revisions, scheduled cancellation, unsubscribe during a queued send and profile/template edits after snapshot creation.
5. **Custom domains and statistics:** ownership/DNS/TLS, free subdomains, delivery/aggregate reporting and audit visibility.

Backend work is ready to start with steps 1–2 while additional website pages are designed. Keep a vertical slice working before adding billing, complex segmentation, automation journeys or advanced analytics. Those are not required by the current frontend MVP.

## Services forms and Custom HTML

The Services frontend adds website-only `ProcessSteps`, `Form`, `RichText` and `CustomHtml` blocks. Reject them in newsletter/email documents. See [Services usage and limits](services.md) for the implemented editor fields. `Services HTML test` is a local QA page, not a production template page; exclude it from customer provisioning.

Persist form definitions as versioned resources owned by a publication/site, with page/block references and stable field IDs. Duplicating a form must create an independent server form identity. The current maximum is 30 fields, with response strings capped at 5,000 characters. Support the defined field types, required flags, select choices and layout/theme metadata.

Proposed contracts, not existing endpoints: authenticated `GET/POST /forms`, `PATCH /forms/:formId`, paginated `GET /forms/:formId/submissions`, and public `POST /forms/:formId/submissions`. Resolve the publication from the serving host and load the published form schema server-side. Revalidate types, required fields, choice values and size limits; reject unknown fields. Never trust a client-supplied publication, recipient or notification address. Enforce publication-scoped submission access, rate limits, retention and abuse controls. Use idempotency and an outbox for any notification delivery. A service inquiry must not silently subscribe the sender to a newsletter; subscription requires its own explicit consent flow.

No file uploads or multi-step forms are implemented. Add upload ownership, object storage, allowed sizes/types and server validation before introducing file fields. The current form validates locally and explicitly reports that no request was sent or saved.

Treat authored HTML/CSS as untrusted stored content. Retain the empty iframe sandbox and fixed CSP in public rendering, and never execute it on the server or feed it into the email renderer. Do not add an allow-scripts switch. HTML/CSS bounds and document validation must be enforced server-side as well as in the local prototype.

## External sharing references

Article share controls open provider share dialogs for the current public article URL; they do not post from the user's account automatically. Production public metadata must be available to link crawlers. Provider references: [X Web Intent](https://developer.x.com/en/docs/x-for-websites/tweet-button/guides/web-intent), [LinkedIn Share plugin](https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/plugins/share-plugin), [Facebook Share button](https://developers.facebook.com/docs/plugins/share-button/). Recheck provider behavior during deployment.
