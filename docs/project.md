# Budgetly

Budgetly is an MVP newsletter platform. Users will create publications, customize website and email templates, publish articles on the web, and send articles to subscribers. Subscriber statistics, custom domains, publication subdomains, and verified senders are future capabilities.

## Foundation

Backend developers: start with [Backend implementation handoff](backend.md) for entity relationships, publication roles, proposed APIs, persistence/versioning and the publish/send pipeline. These are planned contracts; the API is currently a scaffold.

pnpm workspaces and Turborepo; Next.js, TypeScript, React, Tailwind, and Puck in `apps/web`; a NestJS scaffold in `apps/api`. The editor has no API or database dependency. Shared packages can be introduced once document schemas stabilize.

## Current editor

The first website template is **Cloudline**, using **Your Publication** placeholder branding. Default previews include Home, About, Services, archive and article pages at `/templates/cloudline/**`. About has four editable placeholder team cards in a configurable 4/2/1 grid. Services adds reusable process steps, configurable demo forms, formatted text and isolated Custom HTML, with a separate local HTML test draft. See [Cloudline usage](cloudline.md) and [Services guide](services.md).

`/editor` has editable Cloudline website starter pages, custom page creation and shared header/footer documents. Its Newsletter mode and `/content` open the same themed newsletter workspace with Blank, Default templates and My templates, using the existing shell styles/components and Puck's public composition API.

- Website: Section, Container, Heading, Text, Image, Logo, Button, Columns, Menu, SubscribeForm, Posts, Carousel, Slide, SocialLinks, SitePart.
- Newsletter: Header, Text, Image, Button, Divider, Footer, Two columns, Newsletter body.
- Article templates: data-bound breadcrumbs, title, excerpt, authors/avatars/date, social sharing, cover and shared body; responsive byline row.
- Both: nested layers, content/style controls, plain inline text, insertion, drag-and-drop, movement, duplication, deletion, and undo/redo.
- Newsletter: subject/preview text, separate left/right slots, HTML preview, source view, and download.

The versioned workspace saves pages, settings, shared parts, the legacy newsletter design, article layout and selected website document to localStorage. `/content` separately saves shared body documents, article metadata, per-post email layout snapshots, template drafts/saved versions and published local snapshots. Posts and templates are independent copies. Undo/redo histories stay in memory per document and restart on refresh. Server template management, customer uploads, production public routing/publishing, slash commands and email delivery remain later milestones.

## State and source structure

`apps/web/src/components/editor/editor-shell.tsx` mounts a single Puck provider at a time. Puck owns the active document. `editor-document.ts` derives layer/slot views and captures inactive-mode snapshots using public data/UI/history, including pending edits. Switching modes restores each document and its undo/redo branch without running two competing Puck keyboard contexts.

`editor-sidebar.tsx` supplies shared navigation, layers and element panels. `style-inspector.tsx` supplies reusable themed controls and supported email styles. `content/newsletter-workspace.tsx` composes them for post/template editing; `body-inspector.tsx` exposes body-renderer properties in the same style. `templates.ts` owns independent copies, legacy import, template drafts and explicit saves. `email-preview.tsx` opens exported HTML in a sandboxed iframe and downloads the same string.

Website definitions remain in `apps/web/src/puck/website/`. Newsletter files are in `apps/web/src/puck/newsletter/`:

- `model.ts`: typed newsletter components and root metadata.
- `config.tsx`: Puck block registry and editable browser rendering.
- `document.ts`: The Weekly Letter starter.
- `render.ts`: pure data-to-email-HTML renderer and shared style/URL normalization.
- `render.test.mjs`: Node tests for escaping, URLs, columns, validation, and immutability.
- `newsletter-blocks.module.css`: editor preview presentation and responsive columns.

The existing Suspense boundary and deterministic loading shell accommodate Puck's generated IDs under Next.js's cache configuration. The original `/preview`, `src/puck/config.tsx`, and storage helper still belong to the earlier localStorage experiment and are separate from these live documents.

## Newsletter output

Puck is the authoring interface. A separate dependency-free renderer converts the newsletter document into a complete HTML email with presentation tables, inline styles, a 600px container, mobile column stacking, preheader text, and an unsubscribe placeholder. It does not scrape the canvas or export React/editor DOM.

The renderer escapes text/attributes, restricts URL schemes, normalizes style values, and reports unsupported blocks or invalid column content. Export is blocked for missing content/footer or invalid image/button/unsubscribe URLs. Header, Footer, and Two columns stay outside column slots; Text, Image, Button, and Divider are allowed inside.

Newsletter fonts are limited to Arial, Verdana, Georgia, Times New Roman, and Courier New. Images require absolute HTTP(S) URLs and keep their aspect ratio. The starter uses a remote placeholder PNG; replace it with your publication's hosted image. `{{unsubscribe_url}}` is a template placeholder that the future sender must resolve. Subject is template metadata and an HTML title here; SMTP delivery is not implemented.

Browser preview and HTML download are tested. Actual Gmail, Outlook, Apple Mail, and delivery-provider rendering still need inbox tests before production sending. The implementation does not claim identical rendering across email clients.

## Next boundary

Replace the local workspace/content repositories with asynchronous API adapters, backed by publication ownership, validation, draft/published versions and asset metadata. Define server migration for local drafts and saved-template workflows. Extend the shared article/body model and rendering contracts as the remaining website/email designs are created. See [shared content](content.md) for the working local flow and its backend boundary.

References checked: [Puck composition](https://puckeditor.com/docs/editor/customize/composition), [Puck slots](https://puckeditor.com/docs/editor/api-reference/fields/slot), [Gmail CSS support](https://developers.google.com/workspace/gmail/design/css), and [Mailchimp email structure](https://templates.mailchimp.com/development/structure/). The installed Puck 0.24.2 declarations were also inspected.

## Cloudline reusable website architecture

The first full website template lives under `apps/web/src/puck/website/templates/cloudline`. Generic elements and data widgets compose named section presets, and those presets compose page documents. Shared SitePart blocks reference separate header/footer documents; ordinary inserted presets are independent copies. New pages can start blank with shared parts, or as an independent copy of a starter page.

The data/asset provider is separate from rendering. The current fixture provider can later be replaced by the publication API. Assets are bundled in `public/templates/cloudline`; page JSON stores references and style values. Customer-uploaded media will use object storage and database metadata later.

See [Cloudline](cloudline.md) for the concrete block registry, editor/preview behaviour, asset map and limits.

## Page workspace

`workspace-model.ts` owns page operations, URL validation, document cloning, schema checks and the local repository. `workspace-defaults.ts` builds the five default pages and migrates any captured experimental draft. `workspace-store.ts` exposes browser state through `useSyncExternalStore`, debounces autosaving and flushes on switching or leaving. `page-dialog.tsx` handles page metadata and confirmation. Menu links can reference stable page IDs, so URL changes update their destination. Website preview can switch pages and follow local page links without public routes. See [page management](pages.md).

## Customer publication dashboard

The customer workspace begins at `/dashboard`; every management destination is under `/dashboard/*`. It has its own scoped layout, CSS module, typed sample records and in-memory provider. The home page remains unchanged. Dashboard records do not enter the existing editors’ saved libraries. See [dashboard routes and backend integration boundaries](dashboard.md).
