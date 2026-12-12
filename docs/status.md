# Status

Updated: 2026-12-11

## Logoipsum — header, hero and global footer

Registered Logoipsum version 1 alongside Cloudline. The first Home milestone includes a white global header, original architectural hero image, editable signup/title/caption/inset card, and one burgundy global footer containing its CTA, three original photos, branding, links, contact text and social profiles. All authored content uses existing Puck blocks; no template-specific runtime widget or fixed page screenshot was introduced. The original assets are organized under `public/templates/logoipsum/{brand,hero,footer,icons,previews}`.

Review `/templates/logoipsum`, with desktop/tablet/mobile controls. Create an independent editable copy through Editor → Templates → Default templates → Logoipsum → Create website copy. Existing drafts/default selection remain unchanged. Only Home is provisioned at this stage; unfinished menu destinations show a notice in the default preview. The registry's blank page and neutral article foundation are available for subsequent design work. See [Logoipsum usage](logoipsum.md).

Validation: 166 tests, full lint, standalone TypeScript, formatting/diff checks and the production build including TypeScript/all 73 pages pass. New tests use the actual Logoipsum definition to check valid/renderable native blocks, source/master isolation, copied IDs and home links, responsive settings, original asset files, text-only signup buttons and repository persistence/history snapshots. Live private-browser review covered desktop/tablet/mobile layouts, original imagery, floating mobile photo clearance, footer links/grid and the header Subscribe anchor. Corrected the Facebook asset's aspect ratio so its border remains circular. The editor-copy browser spot check was interrupted when the private QA window closed and the normal browser was in active use; no live copy-edit/Undo claim is made for this template. The actual copy/storage path is covered by automated tests, and the normal browser's draft was not edited.

## Page-specific header and footer switches

Select a page in Pages to open Page settings, then use **Header and footer → Show header / Show footer**. These switches apply only to that page and all device widths; Advanced per-device visibility still applies. Hiding retains the linked layers, IDs and placement. Showing a missing part adds a fresh linked reference at the beginning/end of the page, with complete style defaults, in one Puck history change. The controls are not shown when editing a global part or the article layout.

Optional root `showHeader`/`showFooter` flags preserve legacy and standalone pages without migration or new storage keys. Shared designs, other pages and template masters remain unchanged. Rendering fills missing placement-style defaults without rewriting saved data or changing its legacy style version. No dependencies, dashboard or email-renderer changes.

Validation: 163 automated tests cover existing placements/device styles, missing/nested/legacy-zone references, unique IDs, renderable insertion defaults, persistence, independent copies, history snapshots and invalid flags. Full lint and production build including TypeScript/all 72 pages pass. Live Incognito verification covered hide/show with retained layers, Undo/Redo, desktop/tablet/mobile previews, another page retaining its parts, save/reload, fresh history after reload and standalone footer insertion with single-step Undo/Redo. A partial-style rendering failure found during that check was fixed and the saved page recovered. Normal browser drafts were not edited.

## Website button icons, hover and signup visibility

Website Buttons now offer None plus ten bundled SVG icons in Content. Style exposes before/after placement, size, spacing, match-text/custom colour, reset and opt-in hover background, text, border, icon colour, shadow and transition. Hover has keyboard-focus parity and reduced-motion support. SubscribeForm adds a Content toggle for its existing icon and submit hover styling; hiding the icon on an arrow-only compact form exposes a labelled text button. Uploaded signup icons retain their original colours. See [Button controls](button-controls.md).

All new props are optional. Existing literal arrows, absent icon/hover settings, signup image URLs, template masters and saved drafts are retained without migration. Edits use Puck custom-field changes and its existing history. No storage keys, dependencies, dashboard or newsletter/email renderer changes were introduced.

Validation: 159 automated tests, full web ESLint, formatting/diff checks and the production build including TypeScript and all 72 pages pass. A new Button QA page in a separate Incognito session verified the ten-choice picker, icon selection Undo/Redo, size/zero spacing/after-text/custom colour, rendered hover background/text/icon colours, signup hide/Undo/Redo and compact-mode fallback. Desktop/tablet/mobile previews, native required-email validation, local-only submit feedback and saving/reloading authored settings passed. A new size edit after reload also passed Undo/Redo; history intentionally restarts on reload. Normal browser drafts were not edited. Logoipsum header/hero implementation remains the next task.

## Shared template-independent demo articles

Added `content/demo/articles.ts`, a detached fixture factory with 20 fictional articles (18 published, 2 drafts), 6 categories, 8 tags and 4 authors. Articles include varied titles/subtitles/excerpts, ordered author snapshots, multi-category/tag references, dates, reading times, featured/access metadata, image dimensions/alt text and editable-format sample bodies. Four labelled cover shapes and four initials avatars live under `public/demo-content`; the new dataset has no template-specific identity, assets or content imports.

Posts and article carousels offer the opt-in **Shared demo articles** content source. Existing publication/legacy placeholder sources and saved drafts retain their behavior. Demo cards preview their body/metadata in a local modal; shared fixture records are never added to the content repository. Missing Carousel dataSource continues to mean publication articles. Primary-category query behavior remains unchanged; the richer metadata is ready for the forthcoming card builder. See [Demo content usage](demo-content.md).

Validation: 153 automated tests, full web ESLint, standalone TypeScript, formatting, git diff checks and the production build (all 72 pages) pass. Tests cover complete metadata/references, valid/renderable bodies, local assets, detached publication/template copies, published/featured/category/manual queries and byte-for-byte preservation of existing saved content when selecting demo data. No dependencies, repository migrations or storage keys were changed. Live browser checks from the earlier blank-page QA remain a separate outstanding task.

## Blank-page website and widget QA

Built a complete Studio Journal page from the editor's blank starter in the independent private **Blank-page QA** website: header/navigation, hero with image/button, two independently editable cards, subscription footer and social links. Desktop, tablet and mobile previews were inspected. Verified mobile stacking and nested shared-width bounds, menu popup styling/navigation, hash navigation, duplicate independence, Elements-to-canvas insertion, canvas reordering, Layers reordering and cross-container moves. Real Puck Undo/Redo was exercised for responsive padding, menu layout, duplication, insertions and moves; temporary moves were restored. The normal browser's saved website was not edited.

The separate **Widget QA** page exercises Posts, article/video/custom carousels, Horizontal/Timeline Steps, Testimonials, a two-column inquiry Form, Rich Text, Custom HTML and Logo. Live editing checks covered conditional carousel/query controls, archive search toggling with Undo, custom slide composition, testimonial content/card styling, form half/full-width fields, adding a field with Undo/Redo, rich-text typing/bold/colour/size, HTML/CSS editing and frame heights, script-disabled HTML rendering in the editor, and logo content/link editing.

Fixed new shared-width containers overflowing padded parents while retaining legacy sizing. Added SubscribeForm Automatic/Inline/Stacked layouts: new automatic forms stack below 320px of available form width; legacy and compact automatic forms retain inline rendering. Article covers now honor Original fit, and article breadcrumbs follow owned template-page identities after URL changes. CSS-string position offsets already support zero and were retained, with regression coverage.

Validation: 148 automated tests, full web ESLint, subsequent changed-file lint and the production build including TypeScript and all 72 generated pages pass. The suite covers legacy/responsive styles, bounds, fit, CSS zero offsets, template-page paths, layout resolution, immutable data, repository roundtrips and independent copies. No dependencies, storage keys, dashboard behavior or email renderer changes were introduced by this QA pass.

Still pending live QA: Widget QA search/filter/load-more and carousel interactions in preview, inquiry/subscribe validation after these changes, subscription layout appearance at all devices, article-widget inspector/preview checks, final Widget QA tablet/mobile pass and full authored-site reload. Replace the temporary testimonial avatar URL `/editor/avatar.svg` with a valid bundled placeholder during that pass. The native browser helper repeatedly failed with `could not capture accessibility state for browser window 13896572`, including after reconnection/reset. These checks are not claimed complete; prior automated storage tests do not substitute for that final live reload. QA pages are browser-local, not shipped template pages; per-document history intentionally restarts on reload.

## Website Fit canvas jitter fix

Fit previously measured the scrolling viewport's width while zoom changed its content height. Near the overflow threshold, a vertical scrollbar could change that width again, repeatedly changing zoom. The website viewport now reserves a stable scrollbar gutter. Fit uses the observed content-box width, rounds down with a pixel of clearance, and applies deduplicated zoom updates in an animation frame outside ResizeObserver delivery. Manual zoom, the real device widths, selection-overlay compensation, saved documents and Puck history are unchanged. Newsletter canvases are not affected.

Validation: live Builder QA checks confirmed a steady desktop frame in successive captures, tablet/mobile device switching, vertical-scrollbar changes, sidebar collapse/expand and restoring desktop Fit. The page's content and empty Undo/Redo history remained unchanged throughout these view-only checks. TypeScript, changed-file ESLint, all 143 tests and git diff checks pass. This fixes canvas sizing; it does not claim completion of the earlier full blank-website authoring/Undo scenario.

## Neutral website widget styling

New website blocks use style version 2: mobile CSS no longer forces their row gaps to 10px, images to 92px/34%, or button text/padding to Cloudline's compact values. New horizontal containers automatically stack on mobile until direction is explicitly authored. New menu typography inherits its own block; menu state/popup colours, spacing and radius are editable. Subscription forms expose input/submit colours, font sizes and radii. Those widget-owned appearance controls are shared across devices and labelled accordingly; common block styles remain responsive.

Existing saved blocks without a style version keep legacy rendering without being migrated or rewritten. Cloudline source sections explicitly retain that appearance. New blocks inserted into an existing website use the new defaults. All edits still use Puck's document actions; no storage keys, history engine, dashboard or email renderer were changed.

Validation: 143 tests pass, including neutral/legacy style isolation, mobile stacking, authored appearance values, invalid-value normalization, save/reload and independent page-copy checks. Full ESLint, standalone TypeScript and the production build (72 pages) pass. Browser testing used an independent private website copy named Blank-page QA with a Builder QA blank page. Creating the page, removing only its shared-part references, adding containers/heading/menu and restoring the result after reload were verified. The normal browser draft was untouched. Repeated native browser failures ("could not capture accessibility state" and lost cached window geometry) prevented completion of the full desktop/tablet/mobile build and live Undo/Redo checks for these new controls. Those checks remain outstanding; automated snapshot tests do not substitute for live Puck history verification.

## Website responsive editor

The website canvas now exposes Desktop (1200px), Tablet (768px) and Mobile (375px), with Fit zoom that preserves the real layout width. Device dropdowns in responsive style groups and padding/margin controls stay synchronized with the canvas. Tablet/mobile styles inherit larger-device values until overridden; group and device resets remove overrides. Existing phone fields, explicit zero values, mixed spacing units, automatic grids, image backgrounds and footer overlap remain compatible. Visibility is independent per device and hidden blocks remain accessible in Layers.

The inspector now has Content, Style and Advanced tabs, relevant widget-specific fields, keyboard tab navigation, a compact CSS ID field and CSS classes. Image content offers template assets, URL entry and browser-local raster uploads (up to 1 MB). Website preview includes tablet. No backend, dependency or storage-key change; newsletter/email controls retain their existing behavior. Style edits continue through Puck's public replace action, while device/tab/zoom changes remain outside document history.

Validation: 138 automated tests pass, including responsive inheritance/reset, rendered CSS values, legacy compatibility, grid direction, footer clearance and draft storage/page-copy isolation. Full lint, subsequent changed-file lint, and the production build including TypeScript and all 72 pages passed. Browser verification is complete in the user-provided Incognito window: canvas and style dropdowns stay synchronized; desktop remains unchanged by tablet edits; mobile inherits tablet, supports independent overrides and resets; Undo/Redo works for edits and resets across device switches. Explicit zero padding, existing mobile bottom padding, clearing/resetting spacing, and tablet/mobile website previews were checked. Temporary styling and a duplicated button were restored; the normal browser draft was not edited.

Selection overlays now cancel the website canvas zoom because Puck's non-iframe measurements are already scaled visual pixels. This corrects the previously undersized section outline and tool positions without changing the website content scale. Browser checks confirmed the hero/content-panel boundaries at Fit/75% zoom and a selected button boundary plus duplicate/Undo/Redo at 125%. Changed-file lint and the production build passed after the fix.

## Website template registry and independent copies

Cloudline is the first entry in the shared website template registry. Default pages/layouts, shared parts, article layout, section previews/presets, assets and widget defaults are supplied by each design. Generic editor panels/renderers no longer load Cloudline data directly. Registry masters are detached and frozen. New copies have fresh website/page/block IDs, pinned source versions and rebound page/anchor/legacy-zone references. Starter layouts and newly inserted menus retain page bindings after owned page URL changes.

Editor → Templates now offers Create website copy and Your websites → Open. Switching archives the current website before activating another; save failures keep the current document active. Existing Cloudline/Flywill drafts retain their contents and bounded legacy upgrades, while versioned copies and unknown template identities stay untouched. The active storage key is unchanged; inactive copies use a separate browser-local archive. The existing newsletter library and dashboard fixtures remain separate.

Validation: 125 automated tests, full lint and the production build including TypeScript passed. In an isolated browser, two named copies retained different edits after switching/reload, new-copy Undo/Redo worked, copied About navigation resolved correctly, assets/sections loaded from Cloudline's entry, and cancellation left the current website unchanged. The normal browser's saved draft was not edited. No runtime dependencies were added.

## Editor dragging

The website and newsletter workspaces share pointer drag controls for Elements, Texts, selected canvas blocks and the named Layers tree. Drag an Elements card onto the canvas, or select a canvas block and use its grip above the upper-left corner. Layers have a grip on each row: the top/bottom edges reorder siblings, the middle of a container inserts inside it, and expanded multi-slot containers expose explicit Left/Right column targets. Blocks can also move between Layers and the canvas. Empty containers accept drops; moving into a descendant, unsupported email column content and stale destinations are rejected.

Blue target outlines and insertion lines show eligible canvas destinations. Layers show before/after lines or an inside highlight. Edge scrolling and Escape cancellation are supported. Changes commit through Puck's public insert/move/reorder actions, preserving document IDs, the existing Undo/Redo history and local saving; no document schema, storage keys or dependencies changed. The website inline block ref is stable during editor updates.

Validation: 120 automated tests passed, covering insertion allowlists, empty containers, columns, page-level moves, cycles, insertion indexes and horizontal/grid placement in addition to the existing suite. Changed-file lint and the production build, including TypeScript and all 72 generated pages, passed. Isolated browser checks verified Elements-to-canvas insertion, canvas and Layers reordering, moves into/out of containers, insertion/move Undo and Redo, cross-container Undo, newsletter body/email layout insertion and Undo, and saved document reloads without modifying the normal browser's draft. Full web lint also passed. The disposable Incognito session was closed.

## Customer publication dashboard

Added an isolated customer workspace at `/dashboard` with 11 destinations, a responsive grouped sidebar, shared controls and publication-scoped in-memory fixtures. Overview and Posts follow the supplied references. Subscribers, media, website/email templates, website/email management, domains, publications and General/Branding/Team/Notifications settings support local demo workflows. The marketing home page and all existing editors, storage keys, Puck definitions and template assets are unchanged.

See [dashboard routes, usage and integration limits](dashboard.md). Dashboard records are independent of editor documents. Domain checks, email tests and publication statuses are explicitly simulated.

Validation: full web lint passed with no warnings; TypeScript and the production build passed; all 110 tests passed, including four dashboard import/fixture tests. HTTP smoke checks returned 200 for all 11 dashboard pages plus the homepage, editor/content/preview routes, local article route and Cloudline previews (21 checks total), with no redirects. Git checks confirmed the homepage, existing editor/content/Puck source and template assets are unchanged.

Browser verification covered the desktop overview/posts/media/settings layouts, the 390px phone overview/subscribers/navigation drawer, post search/creation/duplication/pagination, subscriber import validation and publication isolation, template duplication/selection, simulated domain verification and a real local image-selection preview. Fixed phone table overflow and short-window sidebar fit; the rebuilt phone document has equal client and scroll widths. Escape closes dialogs and returns focus to the triggering button. Refresh restores the initial fixtures, and tested flows produced no browser console errors.

## Services process and wide-card refinements

Process Steps now offers only Horizontal and Timeline. Removed the curved renderer and background-number option/rendering. Horizontal is the Cloudline Services default, with a straight connector between markers and automatic timeline stacking on phones. The section-library thumbnail reflects the horizontal design.

The wide fourth service card places its title on the left and description on the right, stacking on phones. Workspace Services revision 2 updates removed process settings and the shipped stacked wide-card body while retaining edited text, images, step content, other styling, custom layouts and deleted pages. The separate Custom HTML test content remains independently authored.

Validation: all 106 tests, full web lint and the production build including TypeScript passed. Browser screenshots confirmed the desktop horizontal process without background numbers, the left/right card body, the narrow vertical timeline and stacked card text. The new migration test covers custom data preservation, legacy zones/shared blocks, retained timelines, deleted-page behavior and repeat-load stability.

## Cloudline Services and HTML test draft

Added a cloud-only Services hero, responsive asymmetric service cards with one placeholder image each, editable Process Steps (now Horizontal/Timeline), formatted Why Your Publication text, and a configurable demo Form. Form fields support add/remove/duplicate/reorder, required/type/choice validation, stacked/two-column layout and input/label/button styling. Grid Containers support desktop row/column spans that reset on tablet/phone.

Custom HTML renders authored HTML/CSS inside a separate empty-sandbox iframe with a fixed restrictive CSP and explicit desktop/phone heights. A separate Services HTML test page is seeded into the prototype's local working workspace; it does not change the native default template or belong in production customer provisioning. A one-time bounded upgrade preserves existing pages and custom navigation. See [Services guide](services.md) and [backend handoff](backend.md) for form APIs and server-side requirements.

Initial validation: all 105 tests, full web lint, TypeScript and the production build passed. Tests cover form validation, malformed field definitions, normalized appearance, fixed HTML CSP/source limits, website/email block boundaries and independent one-time draft upgrades. Browser checks in an isolated Incognito workspace confirmed the single-image card layout, the original process variants, required-field errors, a valid demo submission, and field duplication/Undo. Native process/card narrow-screen rendering was subsequently verified above; Custom HTML editing still needs a manual browser pass. No runtime dependencies were added.

## Cloudline branding and About page

Renamed the website template to Cloudline, replaced shipped publication branding and logo with Your Publication, moved source/assets/previews under `templates/cloudline`, and retained redirects from previous preview/asset URLs. The About page contains a cloud-only hero, overlapping white panel, placeholder story and four editable placeholder member cards, followed by the existing global CTA/footer. Story/team/hero presets are available in the section library.

Website Section/Container grids and Columns now support independent desktop/tablet/mobile column counts (up to four), with responsive canvas-width rules at 850px and 620px. The team starts at 4/2/1. Duplicate a member Container to add another complete card.

A one-time bounded migration upgrades known shipped branding and the untouched About starter while preserving custom pages/content, saved URLs, IDs, author profiles, backups and conflict guards. Legacy storage/publication identifiers remain compatible. See [Cloudline usage](cloudline.md) and [backend handoff](backend.md).

Validation: all 99 tests passed, including legacy branding/About migration, custom-page preservation, independent responsive column counts and inserting sections next to the About panel. Full web lint and the production build including TypeScript passed. Browser checks in a fresh Incognito session confirmed neutral branding, About navigation, desktop/tablet/phone 4/2/1 cards, whole-card duplication and Undo. Default previews and old-route/asset redirects were checked without altering the normal browser's saved drafts. No runtime dependencies were added.

## Article header, author profiles and backend handoff

Added reusable Puck breadcrumbs, excerpt, author/avatars/date and sharing widgets with a responsive byline row to the Cloudline article layout. The old metadata widget remains supported. Local post settings now manage author profiles and ordered multi-author selection, with image/initial fallbacks. Legacy author data migrates without resetting content; untouched old article layouts upgrade while edited layouts stay intact. Publishing captures author snapshots and live website bylines can resolve current profiles.

[Backend implementation handoff](backend.md) now specifies publication roles, author/member separation, entities, proposed APIs, template-copy/version rules, publishing and email queues, subscribers, assets, domains and implementation order. Real authentication, invitations, role enforcement and sending remain unimplemented server work. See [content usage](content.md) for the local author workflow.

Validation: 94 tests passed, including legacy author migration, publication-scoped ordered selection, immutable published/email snapshots, safe share URLs and preservation of edited article layouts. TypeScript, changed-file ESLint and the production build passed. The isolated browser session verified profile creation, broken-image initials, author order, local publication, refresh persistence, responsive website preview and the matching email byline. No runtime dependencies were added.

## Completed

Stages 1–4: the custom editor shell, Cloudline website template with reusable sections and shared parts, and one editable newsletter template with HTML preview/export at `/editor`. See Stage 4 below for the current website capabilities.

## Newsletter features

- Header, Text, Image, Button, Divider, Footer, and Two columns.
- Inline plain text and inspector editing, subject/preview text, and unsubscribe details.
- Email-specific fonts, pixel sizes, spacing, colors, borders, image widths, and divider controls.
- Independent column insertion, cross-column dragging, movement, duplication/deletion, and undo/redo.
- Website/newsletter documents and history restored independently when switching modes.
- A 600px table-based HTML export, desktop/phone preview, HTML source, and actual file download.
- Validation blocks export for missing content/footer and invalid URLs.
- No database, sending integration, local draft storage, or new runtime dependencies.

## Validation

- `pnpm --filter @mail-budget/web exec tsc --noEmit --incremental false` — passed.
- `pnpm --filter @mail-budget/web lint` — passed without lint warnings.
- `pnpm --filter @mail-budget/web test` — all 6 renderer tests passed. Node emits a module-type detection notice for the TypeScript renderer under the existing package configuration.
- `pnpm --filter @mail-budget/web build` — passed, including prerendering.
- Browser checks passed:
  - Text, font size, color, subject, and preview text update the newsletter.
  - Website/newsletter edits stay separate; undo and redo survive mode switches, including an edit switched away before the history debounce completes.
  - HTML preview/source reflect edited content and metadata; mobile columns display as stacked blocks.
  - All seven block types can be inserted. Header insertion from inside a column is correctly placed outside the columns.
  - Right-column text and left-column images reach the intended slots.
  - A real pointer drag moved text between columns; Undo restored the move.
  - Duplicating a columns block preserved both slots; delete/undo recovered the contents.
  - Divider, button, footer/unsubscribe, and inline-text controls update their rendered output.
  - Deleting the footer opens a validation message and disables HTML download.
  - Preview dismisses with Escape and returns focus to the preview button.
  - Refresh resets both documents and removes test blocks.
- Export downloaded to `C:\Users\mrahi\Downloads\budgetly-newsletter.html` (7,850 bytes). File inspection confirmed the doctype, starter content, both column classes, unsubscribe placeholder, and absence of scripts/editor markup.

## Try it

1. Run `pnpm --filter @mail-budget/web dev`, open `http://localhost:3000/editor`, and choose Newsletter at the bottom left.
2. Select Lead heading or Introduction. Edit on the canvas or use Text content and Typography in the inspector.
3. Edit Subject and Preview text in the Pages panel.
4. Select This week in two stories. Choose Add to column → Left/Right, then use Elements to insert a block. Drag with the six-dot handle to move content between columns.
5. Try Duplicate, Delete, Undo, and Redo. Switch to Website and back to confirm documents remain separate.
6. Click the play icon for the HTML preview, phone preview, and source view. Export HTML or Download HTML saves the template file.
7. Refresh to restore the starter documents.

## Limits and next

Current drafts save locally (see Stage 5). Page management is implemented; saved templates, customer uploads, website publishing, rich article editing, slash commands and delivery remain unimplemented. The old `/preview` route is still the earlier localStorage experiment.

Replace the demo image/address/content for real use. The sender must fill `{{unsubscribe_url}}`; SMTP subject/delivery and Gmail/Outlook/Apple Mail inbox tests are not part of this milestone. Browser preview does not prove email-client compatibility.

Next: backend repository integration, saved-template workflows and shared article content.

## Stage 4 — Cloudline website template

Cloudline is now the website editor's default. It adds 17 organised supplied assets, composed sections, reusable presets, shared header/footer documents, a blank-page fixture, responsive styles, positioning/motion controls, article queries, post/video/custom carousels, bundled-asset selection, and desktop/phone website preview. The standalone default preview is `/templates/cloudline`.

The Puck root-zone integration is corrected to `root:default-zone`. Structural edits select after indexing. Website and newsletter sessions remain independent.

See [Cloudline](cloudline.md) for the implementation inventory and detailed test checklist. Stage 5 adds real page management and local draft saving. Backend queries/uploads, subscriptions and publishing are still future work. Cloudline's email template has not been created in this stage.

Cloudline validation: TypeScript, lint and production build passed; all 13 tests passed (6 newsletter + 7 website). All 17 supplied files were verified byte-for-byte against their renamed copies. Browser checks are documented in `cloudline.md`.

## Page settings usability

Clicking the active website page row opens the right-hand page settings inspector. The redundant shortcut beneath Uploads was removed. Page settings show background colour with a picker/hex field, content width, outside spacing and title. Selecting a block returns to block styling. The inspector scrolls properly and page edits remain in Puck history. Default template colours are unchanged.

Page settings validation: TypeScript, lint, formatting, production build and all 13 existing tests passed. Browser checks confirmed page-row access, block-to-page inspector switching, live background changes and Undo restoring the original colour.

## Stage 5 — website pages and local drafts

Completed: five editable default Cloudline pages (Home, About, Newsletter archive, Contact and Privacy), custom pages from a blank/starter layout, page switching, right-hand page settings, rename/URL, independent nested duplication, and confirmed deletion. The homepage is protected; duplicate/reserved/invalid URLs are rejected. Header/footer remain shared. Menu items can bind to stable page IDs, and the draft preview supports page selection and internal menu navigation.

A versioned workspace stores all pages, root settings, global parts, newsletter and the active document in localStorage. It includes load validation, the previous valid save as backup, recovery/download paths, visible save failures and stale-tab write protection. Any captured pre-storage experimental drafts are migrated during initial seeding. UI/history remains session-only. No new runtime dependencies were added.

Validation: all 23 tests passed (10 workspace, 6 newsletter, 7 website), TypeScript and lint passed, and the production build passed. Browser checks in an isolated Incognito session confirmed blank-page creation and generated URL, background editing, selected-page/background restoration on refresh, duplicate URL errors, name/URL changes, page duplication with copied styling, preview page switching, internal shared-menu navigation, and independent newsletter subject restoration after refresh. Deletion/home protection and recovery/error cases were exercised through the pure workspace/repository tests. The normal browser's existing Home draft was carried over; test pages stayed in the isolated session.

See [pages and local drafts](pages.md) for usage, storage keys and the backend boundary. Publishing/public routes, saved-template management, backend queries, uploads, subscriptions and sending remain future work.

## Background styling controls

Website Styles → Background now groups Solid/Gradient mode, colour controls and background opacity. Both gradient colours have pickers and hex inputs. Surface retains blur and corner controls. Explicit mode selection preserves stored gradient settings, while existing templates/drafts infer their original gradient mode. Zero-degree gradients render correctly, and gradient opacity applies to both stops without fading child content. Newsletter solid-background controls are unchanged.

Validation: all 26 tests passed, lint passed, and the production build passed with TypeScript validation. Browser checks confirmed the regrouped controls, both native colour pickers opening independently, existing Cloudline gradient colours and a zero-degree angle updating the canvas.

## Cloudline Home colours and combined global footer

Home’s hero uses a 180° gradient from #0082EA to #FFFFFF. The shared header uses #FFFFFF at 80% background opacity. Home’s page background is white. The subscription CTA and footer card now belong to one shared footer wrapper; Home no longer contains a separate CTA layer. The footer’s own spacing reaches the bottom of the page.

A one-time Cloudline layout revision upgrades older local drafts, preserving authored CTA/footer content, menus, hero text/spacing and newsletter data. Later edits are not reset. Migration tests cover independent page sections, idempotence, valid restored data and preservation of the previous saved draft as backup.

Validation: all 29 tests passed, TypeScript and lint passed, and the production build passed. The existing saved workspace upgraded to four Home layers and remained correct after refresh. Desktop and phone previews showed the combined footer and the requested Home gradient/header appearance.

## Cloudline white panel overlap

The white content panel now overlaps the lower hero: -192px top margin on desktop and -72px on phone, keeping its 24px side gutters and rounded corners. Hero spacing and lower decorative images reserve room for the subscription form and artwork. Phone margin-top and bottom-padding overrides are editable website block styles. Layout revision 2 upgrades saved Home data once while preserving revision 1 colours, the combined footer, authored content and subsequent edits.

Validation: all 30 tests passed, including the revision 2 migration preserving prior colours and footer content. TypeScript, lint and the production build passed.

Browser checks in an isolated session confirmed the rounded white panel overlapping the blue gradient on desktop, a smaller phone overlap, visible subscription fields, and correctly sized decorative images. The existing phone absolute-image width cap now overrides inline max-width styles.

## White panel over footer

Home’s white content panel now overlaps the footer gradient at its bottom edge. The Global footer reference moves up 192px on desktop and 72px on phone, below the panel’s stacking context. Shared footer rendering adds equivalent internal top padding, leaving the CTA and footer card clear of the panel without changing shared saved data or other pages. Phone padding-top overrides and the canvas edit button respect the same responsive breakpoint. Layout revision 3 migrates eligible saved Home pages once.

Validation: all 33 tests passed, including immutable footer rendering with separate desktop/phone clearance and the revision 3 saved-page migration. TypeScript, lint and the production build passed. The desktop editor check confirmed the blue gradient behind the rounded white edge, clear CTA content and the accessible footer edit button.

Manual phone rendering could not be checked in this turn: the test window was minimized, and the automation guard reported user input in the window. Phone margin/clearance behaviour is covered by the automated layout tests.

## Footer gradient colours

The shared footer background fades vertically from #FFFFFF at the top to #45A4F0 at the bottom, at 100% background opacity. The CTA remains transparent over this shared background. Layout revision 4 applies these colours once to existing saved Cloudline footers, preserving content, spacing, Home overlap and later author edits.

Validation: all 34 tests passed, including preserving footer content/overlap and later author edits during the colour update. Lint for changed files, formatting and the production build (including TypeScript) passed.

## Unified padding control

Layout → Padding now contains an Elementor-style four-sided control for all website and newsletter blocks. Top/Right/Bottom/Left values can be linked or edited independently, with px, % and rem units and decimal values. The duplicated general, per-side and phone padding fields have been removed from their former locations. Website blocks have desktop/phone buttons; empty phone fields inherit desktop values, and Reset restores that inheritance. Newsletter padding applies at all sizes.

Existing numeric padding, individual side values and phone overrides retain their appearance without rewriting saved documents. Linked edits replace all previous side overrides. Relative units are rendered in the website canvas/preview and newsletter canvas/export. Email export includes pixel fallbacks, asymmetric image/column width calculations and button padding for Outlook; real inbox compatibility remains untested. Shared footer overlap adds presentation-only pixel clearance to the authored padding, including calc() for relative units, without changing the shared document.

Validation: all 42 tests passed, including legacy spacing, linked/unlinked edits, independent phone values, storage-safe padding data, all seven email block types in all three units, relative-unit image widths, unsafe-value normalization and relative-unit footer clearance. Changed-file ESLint, TypeScript and the production build passed. Browser checks in the isolated test session confirmed the four-sided layout for website and newsletter blocks, px/%/rem choices, linked decimal rem edits, separate right-side editing, inherited phone placeholders and Undo restoring the test changes. The normal browser draft was untouched.

## Unified website margins

Website Layout → Margin now sits immediately beneath Padding and uses the same four-sided control. It supports linked or independent sides, px/%/rem units, negative and decimal values, desktop/phone overrides, inheritance and phone Reset. Former Website layout margin fields were removed. Existing saved numeric margins, Cloudline's -192px/-72px overlaps and automatic horizontal alignment retain their values without a migration. Explicit horizontal values override alignment; clearing them restores automatic margins. Newsletter outer spacing remains unchanged.

Padding and margin share the control presentation and input handling. Inputs retain incomplete negative/decimal text while typing and reflect external model updates such as Undo. Footer overlap clearance and the global-footer edit button now follow relative-unit margins as well as pixels, without changing the shared source document.

Validation: all 48 tests passed, including legacy overlap/centering, explicit zero/negative/relative margins, linked/unlinked edits, unit switching that preserves automatic margins, independent four-sided phone overrides, JSON roundtrip/reset and relative-unit footer clearance. Changed-file ESLint, TypeScript, formatting and the production build passed. Browser checks in the isolated test session confirmed placement beneath Padding, negative decimal input, automatic side margins, independent phone-side editing, the retained -72px phone overlap and Undo returning the original -192px desktop margin. Test edits were undone; the normal browser draft was untouched.

## Quieter canvas selection

Normal editing now hides Puck's inner drop-area outlines and tint, along with the block hover tint, while retaining the component selection outline and toolbar. The editor canvas scopes Puck's slot styling variables to entries without data-puck-dragging. During a drag the overrides stop applying, restoring the installed Puck drop-target styling. Empty slots retain their size and interactions; inline text focus guides remain available. Saved page data, authored colours, spacing and public previews are unchanged.

Validation: production build including TypeScript passed, formatting and git diff checks passed. Browser checks in the isolated editor confirmed clean hero and white-content-panel selections with their block outline and toolbar retained. Drag-state restoration was checked against the installed Puck drag lifecycle and CSS; no mid-drag browser screenshot was captured. No data changes or new unit tests were needed for this CSS-only update.

## Section library and visual presets

Website pages now have an Add section below action at the visible lower boundary of the selected Section/Container, with hover access when no section is selected. The library also opens from Templates → Browse section library and its preview cards. It offers an empty section and five Cloudline designs: hero, latest articles, featured stories, AI Academy and subscription CTA. Categories, search and enlarged screenshot previews help choose a design before adding it. Header/footer editing and the newsletter keep their existing controls.

Insertion adds an independent editable Puck copy immediately after the target in the same parent. Without a section target, the sidebar adds before the shared footer. New sections are selected and saved by the existing local workspace. Preset top overlaps are removed from reusable copies; inserting between Cloudline's overlapping neighbors clears the affected following overlap in the same undoable change. Existing section content and global parts are retained.

Five optimized WebP previews ship with the template assets. Clean rendering routes and capture instructions support refreshing them when presets change, without a backend or image-generation dependency. See [section library usage](cloudline.md#section-library) and the [captured library](screenshots/section-library.jpg).

Validation: all 53 tests passed, covering nested/root insertion, independent IDs, stale targets, footer placement and overlap restoration. Browser checks in an isolated session confirmed the sidebar and canvas entry points, category/search filtering, enlarged image previews, Escape dismissal, root insertion with one Undo restoring both sections and overlap, nested empty-section insertion and restoration after refresh. The selected nested-section action was corrected during visual verification. The normal browser draft was untouched.

Final changed-file ESLint, formatting, git diff checks and the production build including TypeScript passed. No new runtime dependencies were added.

## Block-specific inspector

The right inspector now selects a typed control profile for each of the 15 website and seven newsletter component types, rather than relying on shared icon categories. Heading/text get copy and typography, images get image properties, and only actual buttons get button label/link controls. Section/Container expose their child layout; Slides omit unsupported slot direction/gap settings. Logo omits image-fit controls its renderer does not consume. Posts, forms, menus and social links retain their own Puck property fields.

Shared header/footer references expose page placement and an Edit global header/footer action. Their visual appearance and sticky behaviour are edited in the shared document. Existing values remain stored and rendered; switching selection or hiding a control does not reset data. Legacy shared-width/gutter settings remain accessible when already enabled on another website block.

Grid columns appear for Grid layouts, numeric dimensions appear only for Fixed sizing, position offsets hide for Static, and motion timing appears only with an entrance animation. Visibility is a separate group. Carousel source fields, layout-dependent card counts and autoplay timing follow their active settings. Compact subscribe forms omit the unused submit label; manual article queries omit ignored date-order controls. Email profiles omit unsupported website positioning, motion, effects, image fitting and heights.

Validation: all 57 tests passed, including renderer-specific profiles, website/email separation, conditional controls and immutable saved settings. Changed-file ESLint passed. Browser checks in the isolated Incognito session covered section grid controls, heading/image differences, static offsets, shared footer placement/edit access, social-link fields, email image/divider/column controls, carousel article/video switching and autoplay timing. Undo restored test changes, original article query and Home spacing. The normal browser draft was untouched.

The production build including TypeScript passed. No database migration or new dependencies were needed.

## Cloudline newsletter archive

The Newsletter archive starter now matches the supplied page structure: shared sticky header, short editable gradient/cloud hero, rounded overlapping white panel, article collection, and the shared subscription/footer. The active menu item follows the preview/editor page. Hero text, decorations and panel styling remain Puck blocks.

Posts now offers **Alternating rows (2 / 3)** alongside its existing layouts. It exposes content source, query, image radius, metadata and archive settings: initial count, load-more batch, category filter/badges, button visibility and card spacing. Ten cards appear initially, followed by five per click. Rows retain their article ordering and become two columns on smaller tablets and one on phone. Filter and Load more interactions run in website Preview; the editing canvas retains block selection.

The archive uses 18 explicitly dummy articles, one bundled `articles/post-placeholder.svg`, and four sample categories. This dataset is separate from Home's stories. Category options and badges come from article metadata. Publication articles currently use the existing sample publication data; API fetching, category management, server pagination and real article-detail pages remain backend/content work. The local query limit remains 24 articles. Viewer filter/pagination state is transient; authored widget settings save in the existing local workspace.

Layout revision 5 upgrades only an untouched legacy archive starter. Edited/removed archives are preserved, as are Home, shared parts, newsletter content, page names and URLs. The new design remains available as a page starter. Upgrades keep the repository's prior valid draft backup and do not reapply to later edits.

Validation: all 63 tests passed, including alternating order, category/query isolation, pagination boundaries, single-placeholder fixtures, menu state and safe/idempotent saved-archive upgrades. TypeScript, changed-file ESLint, formatting and the production build passed. Browser checks confirmed migration, two/three-card rows, sticky active Newsletter navigation, 10→15 Load more, category filtering to five matching posts with the exhausted button hidden, a one-column phone layout, footer alignment and dummy article preview. Editing the initial count to five persisted through refresh; it was restored to ten in the isolated session. See [archive usage](cloudline.md#newsletter-archive-page) and the [verified layout](screenshots/newsletter-archive.jpg).

## Opened archive starter upgrade fix

Revision 6 retries the archive update for drafts that revision 5 skipped after the old starter had been opened in Puck. The comparison ignores equivalent injected defaults: a false root partOnly flag, the generated root ID, empty zones and empty readOnly records. Content, styles, nonempty zones/permissions and authored root settings still participate in comparison, so edited archives remain protected. No storage reset is needed.

Validation: all 65 tests passed, including the opened revision-5 starter and protection of authored content/root settings/permissions/zones. The user's normal browser showed the old starter before the fix and the new gradient hero, four layers, dummy articles and placeholder images afterward. The upgraded archive remained visible and saved after a second refresh.

## Default template review links

The Budgetly home page now has a Cloudline template card linking to `/templates/cloudline` (Home) and `/templates/cloudline/newsletter` (Newsletter archive). Both routes render cloned default Puck documents and shared parts directly from code. They do not load the editor workspace or consult local storage. A preview toolbar links between completed pages, back to Budgetly and to the existing editor.

Default header/footer navigation is bound using the same helper as new editor workspaces. Completed internal links stay within the preview routes, logos return to the preview Home, and Home's default View all articles buttons open the archive. Cross-page Academy/section links preserve their anchors. Links to unfinished page IDs show a dismissible notice. Both preview routes are marked noindex. Existing customer drafts are not changed or reseeded.

Validation: all 67 tests passed, including preview link scoping, cross-page hashes, immutable template copies and preservation of custom URLs. HTTP checks confirmed the home card and both preview routes return 200 with the expected default content and navigation. Native browser control could not reliably reach the isolated test window in this turn; live click-through verification remains a manual check.

Changed-file ESLint, TypeScript, formatting and the production build passed; the build includes the standalone archive preview route. No runtime dependencies or draft migrations were added.

## Optional archive search

The Posts widget's Alternating rows layout now supports **Archive layout → Enable search** and an editable **Search placeholder**. Search is enabled in the default Cloudline archive. Older saved archives receive render/control defaults without a reset or migration; explicit disabled settings and custom placeholders are preserved. The placeholder control hides while search is disabled without removing its saved value.

Title search ignores case and repeated whitespace and combines with category filtering before pagination. Changing search/category resets Load more to the initial count. Clear search retains the category and returns focus to the input. No matches show an empty-results message and no Load more button. Search and category state remain temporary; authored settings save in the existing local workspace. Inputs are active in Preview and disabled on the editing canvas. The controls stack on phone widths.

Search operates on the widget's existing local query results (at most 24 articles). Full-publication search and server pagination remain backend work. No dependencies were added.

Validation: all 70 tests passed, covering combined title/category matching, literal and whitespace searches, pagination resets, clearing while retaining the category and immutable legacy defaults. Changed-file ESLint and the production build including TypeScript passed. HTTP verification confirmed the archive preview returns 200 with the search input, placeholder, dummy cards and Load more. Live typing and inspector toggle verification could not be completed because browser control was unavailable and native actions could not reliably target the preview window.

## Shared content and reusable article layout

`/content` now authors one Puck body for both website and email output, with built-in rich text, headings, images, buttons, dividers, containers and two columns. Article/email metadata saves alongside the body. Local published snapshots remain separate from drafts. The content repository validates data, retains backups, protects invalid originals and detects cross-tab conflicts; editing pauses on external changes or write failures with JSON download available.

One reusable article template adds data-bound title, metadata, cover and body widgets to the website registry and relevant inspector profiles. Existing workspaces receive this template only if absent; other authored documents are preserved. Website preview follows article links and allows article selection. Default fixture routes live under `/templates/cloudline/articles/[slug]`, independently of drafts; `/articles/[slug]` previews browser-local published content. The article layout is a foundation pending a detailed article design reference.

The email registry has a Newsletter body block. Use shared body replaces sample story blocks while retaining header/footer in one undoable action. The content editor previews older starters through an adapted copy without changing their stored document. Email title/preview text come from the article. Both output channels rebuild the supported formatted content; email uses inline styles/tables and absolute asset URLs. A detached prepared-email payload supports future delivery snapshots, but no sending or queue persistence is implemented.

Browser verification in the isolated Incognito session confirmed creating/editing a story, the identical body in web/email previews, desktop/phone layouts, local publication, refresh persistence, and a later draft change staying off the published page. Article-template editing and email article selection worked. The shared-body conversion was corrected to explicitly record Puck history; Undo restored the original eight-block email starter. The normal browser draft was untouched. See [content usage](content.md).

Validation: all 81 tests passed, including shared rendering, rich-text/URL validation, independent published snapshots, template adaptation, immutable prepared-email payloads, local roundtrips, invalid-data retention, conflicts and workspace compatibility. Changed-file ESLint and the production build including TypeScript passed. HTTP checks confirmed the content/editor entry links, default article links and rendered article body; an unknown default article returns 404. No runtime dependencies were added.

## Themed newsletter editor and reusable templates

The previous default-Puck `/content` screen is replaced by the Budgetly editor layout from the supplied references: matching rail, collapsible posts/templates/layers panel, centered email canvas, Undo/Redo, zoom/devices and themed property inspector. Website → Newsletter switches to this same interface. Content and Email layout panes share one active Puck provider, with separate per-document session histories. The website editor's existing interface remains available through the bottom Website control.

New post opens Blank, Default templates and My templates. Weekly Letter is the current default; Customize creates an owned copy. Save as template captures body and email layout together. Saved templates have independently autosaved working drafts and an explicit Save template action; starting a post uses the committed version. Each new post receives cloned content, IDs and email layout. Its changes leave the reusable source and other posts intact. Selected document and authored data survive refresh. Existing newsletter designs import once; original workspace/page/article data is retained.

Per-post email layouts now persist with draft/published snapshots, and prepared emails use the chosen layout. Publication checks include a single shared-body slot and email export validation. Generated root IDs and empty Puck metadata do not create false template draft indicators. Templates are stored in the existing versioned local content repository, retaining conflict, backup and recovery guards. Additional default designs, backend persistence and delivery remain future work.

Browser checks in the isolated Incognito session covered the themed layout, blank creation, inline text, context-specific style fields, font-size edits with Undo, saving to My templates, starting from a saved template, independent post content/header edits, correct email rendering, refresh restoration, explicit template commit/reuse, phone canvas, panel collapse and website/newsletter switching. The normal browser draft was untouched.

Validation: all 89 tests passed, including legacy template import, blank/template copies, fresh IDs, independent template drafts and committed starters, metadata normalization, per-post layout snapshots, prepared-email selection and local roundtrips. Production build including TypeScript, changed-file ESLint, formatting and git diff checks passed. The first shipped newsletter design remains Weekly Letter; no new runtime dependencies were added.

## Cloudline Advertise and Sponsor with responsive backgrounds

Sections and Containers now expose image backgrounds under Styles > Background, with Desktop/Phone sources, size, position and repeat controls. Phone can inherit, use a custom image or remove the image. Layout adds independent phone minimum height, child/vertical alignment, direction and width overrides. Explicit child alignment takes precedence over automatic margins while preserving authored numeric margins. All settings use the existing saved Puck document and Undo history; email controls remain unchanged.

Cloudline includes Advertise and standalone Sponsor default pages, reusable section presets and schematic previews. Advertise uses existing dummy images, cloud-only hero, responsive readers panel, image/four-card placements, horizontal Steps, a dedicated Testimonials widget backed by the shared carousel, FAQ grid rows and the specified dark gradient CTA. Steps retains its stored ProcessSteps type and horizontal/timeline variants. Sponsor has no shared header/footer, fills the viewport and uses the existing demo Form.

A one-time workspace upgrade adds missing pages without replacing owned pages, custom URLs/content or later deletions. Page-bound Buttons support native new-tab navigation; template previews open the default Sponsor, while owned previews open the saved browser-local page at /preview/website?page=<id>. Default templates remain independent of customer edits. Existing dashboard work was preserved.

Validation: all 115 web tests passed, full ESLint plus final changed-file lint passed, final production build including TypeScript and 72 prerendered pages passed, and formatting/diff checks passed. Browser checks covered desktop/phone backgrounds and reader-card placement, inspector edits, refresh persistence, phone-image removal and Undo, testimonial navigation, required/valid demo form submission, new-tab default and saved Sponsor links, and the header/footer-free full-height Sponsor layout. No runtime dependencies were added. See [Advertise editor usage and backend handoff](advertise.md).
