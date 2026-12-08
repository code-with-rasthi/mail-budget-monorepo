# Status

Updated: 2026-12-07

## Completed

Stages 1–4: the custom editor shell, Flywill website template with reusable sections and shared parts, and one editable newsletter template with HTML preview/export at `/editor`. See Stage 4 below for the current website capabilities.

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

## Stage 4 — Flywill website template

Flywill is now the website editor's default. It adds 17 organised supplied assets, composed sections, reusable presets, shared header/footer documents, a blank-page fixture, responsive styles, positioning/motion controls, article queries, post/video/custom carousels, bundled-asset selection, and desktop/phone website preview. The standalone default preview is `/templates/flywill`.

The Puck root-zone integration is corrected to `root:default-zone`. Structural edits select after indexing. Website and newsletter sessions remain independent.

See [Flywill](flywill.md) for the implementation inventory and detailed test checklist. Stage 5 adds real page management and local draft saving. Backend queries/uploads, subscriptions and publishing are still future work. Flywill's email template has not been created in this stage.

Flywill validation: TypeScript, lint and production build passed; all 13 tests passed (6 newsletter + 7 website). All 17 supplied files were verified byte-for-byte against their renamed copies. Browser checks are documented in `flywill.md`.

## Page settings usability

Clicking the active website page row opens the right-hand page settings inspector. The redundant shortcut beneath Uploads was removed. Page settings show background colour with a picker/hex field, content width, outside spacing and title. Selecting a block returns to block styling. The inspector scrolls properly and page edits remain in Puck history. Default template colours are unchanged.

Page settings validation: TypeScript, lint, formatting, production build and all 13 existing tests passed. Browser checks confirmed page-row access, block-to-page inspector switching, live background changes and Undo restoring the original colour.

## Stage 5 — website pages and local drafts

Completed: five editable default Flywill pages (Home, About, Newsletter archive, Contact and Privacy), custom pages from a blank/starter layout, page switching, right-hand page settings, rename/URL, independent nested duplication, and confirmed deletion. The homepage is protected; duplicate/reserved/invalid URLs are rejected. Header/footer remain shared. Menu items can bind to stable page IDs, and the draft preview supports page selection and internal menu navigation.

A versioned workspace stores all pages, root settings, global parts, newsletter and the active document in localStorage. It includes load validation, the previous valid save as backup, recovery/download paths, visible save failures and stale-tab write protection. Any captured pre-storage experimental drafts are migrated during initial seeding. UI/history remains session-only. No new runtime dependencies were added.

Validation: all 23 tests passed (10 workspace, 6 newsletter, 7 website), TypeScript and lint passed, and the production build passed. Browser checks in an isolated Incognito session confirmed blank-page creation and generated URL, background editing, selected-page/background restoration on refresh, duplicate URL errors, name/URL changes, page duplication with copied styling, preview page switching, internal shared-menu navigation, and independent newsletter subject restoration after refresh. Deletion/home protection and recovery/error cases were exercised through the pure workspace/repository tests. The normal browser's existing Home draft was carried over; test pages stayed in the isolated session.

See [pages and local drafts](pages.md) for usage, storage keys and the backend boundary. Publishing/public routes, saved-template management, backend queries, uploads, subscriptions and sending remain future work.

## Background styling controls

Website Styles → Background now groups Solid/Gradient mode, colour controls and background opacity. Both gradient colours have pickers and hex inputs. Surface retains blur and corner controls. Explicit mode selection preserves stored gradient settings, while existing templates/drafts infer their original gradient mode. Zero-degree gradients render correctly, and gradient opacity applies to both stops without fading child content. Newsletter solid-background controls are unchanged.

Validation: all 26 tests passed, lint passed, and the production build passed with TypeScript validation. Browser checks confirmed the regrouped controls, both native colour pickers opening independently, existing Flywill gradient colours and a zero-degree angle updating the canvas.

## Flywill Home colours and combined global footer

Home’s hero uses a 180° gradient from #0082EA to #FFFFFF. The shared header uses #FFFFFF at 80% background opacity. Home’s page background is white. The subscription CTA and footer card now belong to one shared footer wrapper; Home no longer contains a separate CTA layer. The footer’s own spacing reaches the bottom of the page.

A one-time Flywill layout revision upgrades older local drafts, preserving authored CTA/footer content, menus, hero text/spacing and newsletter data. Later edits are not reset. Migration tests cover independent page sections, idempotence, valid restored data and preservation of the previous saved draft as backup.

Validation: all 29 tests passed, TypeScript and lint passed, and the production build passed. The existing saved workspace upgraded to four Home layers and remained correct after refresh. Desktop and phone previews showed the combined footer and the requested Home gradient/header appearance.

## Flywill white panel overlap

The white content panel now overlaps the lower hero: -192px top margin on desktop and -72px on phone, keeping its 24px side gutters and rounded corners. Hero spacing and lower decorative images reserve room for the subscription form and artwork. Phone margin-top and bottom-padding overrides are editable website block styles. Layout revision 2 upgrades saved Home data once while preserving revision 1 colours, the combined footer, authored content and subsequent edits.

Validation: all 30 tests passed, including the revision 2 migration preserving prior colours and footer content. TypeScript, lint and the production build passed.

Browser checks in an isolated session confirmed the rounded white panel overlapping the blue gradient on desktop, a smaller phone overlap, visible subscription fields, and correctly sized decorative images. The existing phone absolute-image width cap now overrides inline max-width styles.

## White panel over footer

Home’s white content panel now overlaps the footer gradient at its bottom edge. The Global footer reference moves up 192px on desktop and 72px on phone, below the panel’s stacking context. Shared footer rendering adds equivalent internal top padding, leaving the CTA and footer card clear of the panel without changing shared saved data or other pages. Phone padding-top overrides and the canvas edit button respect the same responsive breakpoint. Layout revision 3 migrates eligible saved Home pages once.

Validation: all 33 tests passed, including immutable footer rendering with separate desktop/phone clearance and the revision 3 saved-page migration. TypeScript, lint and the production build passed. The desktop editor check confirmed the blue gradient behind the rounded white edge, clear CTA content and the accessible footer edit button.

Manual phone rendering could not be checked in this turn: the test window was minimized, and the automation guard reported user input in the window. Phone margin/clearance behaviour is covered by the automated layout tests.

## Footer gradient colours

The shared footer background fades vertically from #FFFFFF at the top to #45A4F0 at the bottom, at 100% background opacity. The CTA remains transparent over this shared background. Layout revision 4 applies these colours once to existing saved Flywill footers, preserving content, spacing, Home overlap and later author edits.

Validation: all 34 tests passed, including preserving footer content/overlap and later author edits during the colour update. Lint for changed files, formatting and the production build (including TypeScript) passed.

## Unified padding control

Layout → Padding now contains an Elementor-style four-sided control for all website and newsletter blocks. Top/Right/Bottom/Left values can be linked or edited independently, with px, % and rem units and decimal values. The duplicated general, per-side and phone padding fields have been removed from their former locations. Website blocks have desktop/phone buttons; empty phone fields inherit desktop values, and Reset restores that inheritance. Newsletter padding applies at all sizes.

Existing numeric padding, individual side values and phone overrides retain their appearance without rewriting saved documents. Linked edits replace all previous side overrides. Relative units are rendered in the website canvas/preview and newsletter canvas/export. Email export includes pixel fallbacks, asymmetric image/column width calculations and button padding for Outlook; real inbox compatibility remains untested. Shared footer overlap adds presentation-only pixel clearance to the authored padding, including calc() for relative units, without changing the shared document.

Validation: all 42 tests passed, including legacy spacing, linked/unlinked edits, independent phone values, storage-safe padding data, all seven email block types in all three units, relative-unit image widths, unsafe-value normalization and relative-unit footer clearance. Changed-file ESLint, TypeScript and the production build passed. Browser checks in the isolated test session confirmed the four-sided layout for website and newsletter blocks, px/%/rem choices, linked decimal rem edits, separate right-side editing, inherited phone placeholders and Undo restoring the test changes. The normal browser draft was untouched.

## Unified website margins

Website Layout → Margin now sits immediately beneath Padding and uses the same four-sided control. It supports linked or independent sides, px/%/rem units, negative and decimal values, desktop/phone overrides, inheritance and phone Reset. Former Website layout margin fields were removed. Existing saved numeric margins, Flywill's -192px/-72px overlaps and automatic horizontal alignment retain their values without a migration. Explicit horizontal values override alignment; clearing them restores automatic margins. Newsletter outer spacing remains unchanged.

Padding and margin share the control presentation and input handling. Inputs retain incomplete negative/decimal text while typing and reflect external model updates such as Undo. Footer overlap clearance and the global-footer edit button now follow relative-unit margins as well as pixels, without changing the shared source document.

Validation: all 48 tests passed, including legacy overlap/centering, explicit zero/negative/relative margins, linked/unlinked edits, unit switching that preserves automatic margins, independent four-sided phone overrides, JSON roundtrip/reset and relative-unit footer clearance. Changed-file ESLint, TypeScript, formatting and the production build passed. Browser checks in the isolated test session confirmed placement beneath Padding, negative decimal input, automatic side margins, independent phone-side editing, the retained -72px phone overlap and Undo returning the original -192px desktop margin. Test edits were undone; the normal browser draft was untouched.

## Quieter canvas selection

Normal editing now hides Puck's inner drop-area outlines and tint, along with the block hover tint, while retaining the component selection outline and toolbar. The editor canvas scopes Puck's slot styling variables to entries without data-puck-dragging. During a drag the overrides stop applying, restoring the installed Puck drop-target styling. Empty slots retain their size and interactions; inline text focus guides remain available. Saved page data, authored colours, spacing and public previews are unchanged.

Validation: production build including TypeScript passed, formatting and git diff checks passed. Browser checks in the isolated editor confirmed clean hero and white-content-panel selections with their block outline and toolbar retained. Drag-state restoration was checked against the installed Puck drag lifecycle and CSS; no mid-drag browser screenshot was captured. No data changes or new unit tests were needed for this CSS-only update.

## Section library and visual presets

Website pages now have an Add section below action at the visible lower boundary of the selected Section/Container, with hover access when no section is selected. The library also opens from Templates → Browse section library and its preview cards. It offers an empty section and five Flywill designs: hero, latest articles, featured stories, AI Academy and subscription CTA. Categories, search and enlarged screenshot previews help choose a design before adding it. Header/footer editing and the newsletter keep their existing controls.

Insertion adds an independent editable Puck copy immediately after the target in the same parent. Without a section target, the sidebar adds before the shared footer. New sections are selected and saved by the existing local workspace. Preset top overlaps are removed from reusable copies; inserting between Flywill's overlapping neighbors clears the affected following overlap in the same undoable change. Existing section content and global parts are retained.

Five optimized WebP previews ship with the template assets. Clean rendering routes and capture instructions support refreshing them when presets change, without a backend or image-generation dependency. See [section library usage](flywill.md#section-library) and the [captured library](screenshots/section-library.jpg).

Validation: all 53 tests passed, covering nested/root insertion, independent IDs, stale targets, footer placement and overlap restoration. Browser checks in an isolated session confirmed the sidebar and canvas entry points, category/search filtering, enlarged image previews, Escape dismissal, root insertion with one Undo restoring both sections and overlap, nested empty-section insertion and restoration after refresh. The selected nested-section action was corrected during visual verification. The normal browser draft was untouched.

Final changed-file ESLint, formatting, git diff checks and the production build including TypeScript passed. No new runtime dependencies were added.
