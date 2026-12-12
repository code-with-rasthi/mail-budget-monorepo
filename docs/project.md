# Budgetly

Budgetly is an MVP newsletter platform. Users will create publications, customize website and email templates, publish articles on the web, and send articles to subscribers. Subscriber statistics, custom domains, publication subdomains, and verified senders are future capabilities.

## Foundation

Backend developers: start with [Backend implementation handoff](backend.md) for entity relationships, publication roles, proposed APIs, persistence/versioning and the publish/send pipeline. These are planned contracts; the API is currently a scaffold.

pnpm workspaces and Turborepo; Next.js, TypeScript, React, Tailwind, and Puck in `apps/web`; a NestJS scaffold in `apps/api`. The editor has no API or database dependency. Shared packages can be introduced once document schemas stabilize.

## Current editor

**Logoipsum** is registered alongside Cloudline, starting with its global header, architectural signup hero and combined burgundy subscription/footer. Preview at `/templates/logoipsum`; create a customer copy from **Editor → Templates → Default templates → Logoipsum**. Original logo/photos and white social/brand variants live under `public/templates/logoipsum`. The design uses existing editable Puck elements and per-device styles. Only Home is provided in this milestone; remaining Home sections, finished inner pages and the final article design follow. See [Logoipsum usage](logoipsum.md).

Page settings includes **Show header** and **Show footer** switches under Header and footer. Hiding retains that page's linked part and its placement; showing a missing part inserts a new shared reference. Other pages and shared designs are unchanged. Device visibility still applies. Changes save with the page and use Puck Undo/Redo; standalone pages keep their original appearance until explicitly changed.

Website Buttons include ten built-in SVG icons, before/after placement, size/gap/colour and optional hover controls. SubscribeForm has a show/hide icon toggle with a labelled fallback for compact forms. Saved blocks retain their existing defaults until edited. These website-only fields use Puck history and browser-local persistence; see [Button controls](button-controls.md).

Shared fictional articles are available to every website design through Posts/Carousel → Content source → Shared demo articles. The factory under `content/demo/articles.ts` and local `public/demo-content` assets are separate from customer drafts and the existing Cloudline fixtures. See [Demo content](demo-content.md) for fields, selection and integration boundaries.

The first website template is **Cloudline**, using **Your Publication** placeholder branding. Default previews include Home, About, Services, archive and article pages at `/templates/cloudline/**`. About has four editable placeholder team cards in a configurable 4/2/1 grid. Services adds reusable process steps, configurable demo forms, formatted text and isolated Custom HTML, with a separate local HTML test draft. See [Cloudline usage](cloudline.md) and [Services guide](services.md).

`/editor` has editable Cloudline website starter pages, custom page creation and shared header/footer documents. Its Newsletter mode and `/content` open the same themed newsletter workspace with Blank, Default templates and My templates, using the existing shell styles/components and Puck's public composition API.

- Website: Section, Container, Heading, Text, Image, Logo, Button, Columns, Menu, SubscribeForm, Posts, Carousel, Slide, SocialLinks, SitePart.
- Newsletter: Header, Text, Image, Button, Divider, Footer, Two columns, Newsletter body.
- Article templates: data-bound breadcrumbs, title, excerpt, authors/avatars/date, social sharing, cover and shared body; responsive byline row.
- Both: nested layers, content/style controls, plain inline text, insertion, drag-and-drop, movement, duplication, deletion, and undo/redo.
- Newsletter: subject/preview text, separate left/right slots, HTML preview, source view, and download.

The versioned workspace saves pages, settings, shared parts, the legacy newsletter design, article layout and selected website document to localStorage. `/content` separately saves shared body documents, article metadata, per-post email layout snapshots, template drafts/saved versions and published local snapshots. Posts and templates are independent copies. Undo/redo histories stay in memory per document and restart on refresh. Server template management, customer uploads, production public routing/publishing, slash commands and email delivery remain later milestones.

Subscription widgets offer Automatic, Inline and Stacked form layouts. Automatic stacks new full forms when their available width is at most 320px; legacy and compact forms remain inline unless explicitly changed. New shared-width containers are bounded by their parent. Article cover fit uses the same Cover/Contain/Original mapping as Image, and article breadcrumb destinations resolve owned pages via `templatePageId` before legacy IDs. See [status](status.md) for completed blank-page/device/history checks and remaining live widget-preview QA.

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

## Website template registry and local copies

The editor reads website designs from `apps/web/src/puck/website/templates/registry.ts`. Cloudline is the first registered design. Its `cloudline/template.ts` supplies default pages, blank/starter layouts, shared parts, article layout, section metadata/thumbnails, assets and block insertion defaults. Generic renderers and editor panels do not import Cloudline's design data. Shared neutral insertion assets live under `public/editor/assets`.

To add another design, create its documents/assets and a `WebsiteTemplate` definition in its own template folder, then add it to the registry. Provide a blank layout, exactly one home page, unique page/preset IDs and a positive version. Template aliases support old names without turning them into publication identities. The registry validates and freezes detached source definitions; mutations never enter the customer document.

Use **Editor → Templates → Default templates → Create website copy**. Enter a website name. The current website is archived under **Your websites**, and a fresh copy opens with independent pages, Puck IDs, header/footer and article layout. The copy stores `templateId`, `templateVersion` and `instanceId`; default pages retain `templatePageId` for stable starter-layout/menu bindings after URL changes. Explicit anchor names remain intact and page/implicit-anchor/legacy-zone references are rebound. Reusing a preset or adding a page always copies its data.

**Your websites → Open …** restores an archived local website with its edits. The active document keeps the existing workspace key, backup, recovery and concurrent-tab checks. Inactive copies use `budgetly:website-copies:v1`. Saving the current copy happens before activation; storage/quota/conflict failures keep it active. Undo/Redo remains per document in memory; opening another website starts a new history and clears the old editor session cache. Posts, newsletter libraries, subscribers and publication identity are not duplicated by this website action.

Existing unversioned Cloudline/Flywill drafts continue through their bounded compatibility migrations. Versioned website copies are pinned to their source version and do not receive design replacements when a default changes. Unknown/removed template IDs retain their saved documents and use neutral insertion defaults rather than being relabelled or reset to Cloudline. No API or database dependency was added. The dashboard's demo template records remain separate; publication ownership and server persistence are the future adapter boundary.

## Website responsive editing

The website inspector uses Content, Style and Advanced tabs. Image sources/uploads/alt text, copy and links are shared content. Common visual styles live in Style; CSS ID/classes, per-device visibility, positioning and motion live in Advanced. Widget-specific fields are grouped by purpose and retain their native Puck validation.

Desktop/tablet/mobile canvas widths are 1200/768/375 CSS pixels. Fit zoom scales the artboard without changing its responsive breakpoint. The compact device dropdowns in style groups and spacing controls share the canvas selection. The website preview also exposes all three devices. Existing breakpoints stay at 850px and 620px.

Desktop values remain in `props.style`. Optional `style.responsive.tablet` and `.mobile` contain only overridden properties, with inheritance from desktop to tablet to mobile. `.desktop` records explicitly authored base styles so old automatic phone sizing does not override a new desktop edit. The flat desktop values are authoritative. Reset removes an override, rather than copying the current inherited value. Reset device removes its visual overrides; content and visibility remain unchanged. Legacy `*Mobile`/`columnsTablet` settings are read without rewriting old drafts, and are cleared when that group is reset. Untouched templates retain their automatic grid/stacking behavior. Presentation-only footer clearance is derived per device, not saved into the template.

Visibility flags (`hideDesktop`, `hideTablet`, `hideMobile`) are independent. Hidden blocks remain accessible in Layers. CSS classes accept space-separated class tokens; CSS ID is a compact single-line Advanced field. Uploaded raster images are stored as data URLs in the local draft, limited to 1 MB per file; visible quota/save errors remain applicable. An API-backed asset picker is still future integration. Responsive settings travel with the Puck document through autosave, independent website copies and undo/redo. Device selection/tab/zoom are UI state and do not add history entries. Newsletter/email styling is unchanged.

### Neutral widget styling

New website elements use `style.styleVersion: 2`. Their authored image dimensions, button typography/padding and container gaps no longer inherit Cloudline's forced mobile reductions. New horizontal rows stack on mobile unless their direction has been explicitly authored for a device. Menu and Subscribe form expose widget-owned appearance fields in Style (link states, popup colours/radius/spacing, input/submit colours, sizes and radii). These internal appearance fields are shared across devices; the block's common styles remain responsive.

Missing `styleVersion`, or version 1, keeps compatibility styling at render time without changing a saved draft. Cloudline's existing source sections explicitly retain version 1. New elements inserted into an existing website still receive version 2. Keep future template choices in authored data rather than adding global widget CSS overrides.
