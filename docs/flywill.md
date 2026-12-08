# Flywill website template

Flywill is the first complete website template in Budgetly's Puck experiment. It is assembled from editable blocks and section presets, with sample publication data. The separate newsletter builder and its HTML renderer remain available.

## Try it

1. Run `pnpm --filter @mail-budget/web dev` and open `/editor`. Website opens Flywill Home.
2. Use Pages or the document selector to switch between the default pages, custom pages, Global header and Global footer. Use the + beside Pages for a blank page or starter layout; the page menu supports rename/URL, duplicate and delete.
3. Edit the global header or footer, then switch to another page. Pages reference the same shared part. Each document keeps its own undo/redo history.
4. Select an article collection. Change its count, category, source, order, image radius, or lead/list/grid layout. Queries use the sample article provider, scoped to the current publication and published status.
5. Open Templates to insert Hero, Latest articles, Featured stories, AI Academy, CTA, or header/footer layout copies. Copies receive new component IDs and anchors. Header/footer copies are independent; SitePart references are linked.
6. Use Elements to insert a Carousel. Choose Articles, YouTube videos, or Custom slides. For Custom slides, select the carousel, add a Slide, then add containers/text/images/buttons inside the slide.
7. Select an Image or Logo and open Uploads to choose one of the bundled assets. Actual customer uploads remain unimplemented.
8. Use the preview button for the current document, with desktop/375px phone modes. Motion, navigation, forms, carousels and video playback run in preview. The standalone `/templates/flywill` route always renders the default template, not the current unsaved draft.
9. Refresh to restore the locally saved workspace.

## Structure

- `apps/web/public/templates/flywill/{brand,decorations,articles,academy,icons}` — 17 supplied assets, copied unchanged and descriptively renamed. The asset README maps original filenames.
- `apps/web/src/puck/website/templates/flywill/assets.ts` — central asset references, ready for a later CDN mapping.
- `templates/flywill/data.ts` — six sample articles, menu items and three sample videos. YouTube URLs are deliberately dummy links, as requested.
- `templates/flywill/document.ts` — Home, blank page, shared header/footer documents and seven reusable section presets.
- `website/model.ts` — block props, layout styles, query/carousel contracts and palette metadata.
- `website/config.tsx` — Puck registry and native widget fields in the custom inspector.
- `website/widgets.tsx` — motion, navigation, forms, cards, carousels and media dialogs.
- `website/environment.tsx` — publication data, shared parts and editor/preview context.
- `website/queries.ts` — publication-scoped query selection, safe links, YouTube parsing and carousel boundaries.
- `website/document-utils.ts` — independent preset copying with regenerated component IDs and anchors.

## Layout and behaviour

The main white panel has 24px outer gutters. Header, content containers and footer use one shared maximum width, with fluid gutters for narrower viewports. Top/bottom corner controls are independent. Home’s hero fades from #0082EA at the top to white at the bottom. The sticky header uses white at 80% background opacity. The global footer contains both the subscription CTA and footer card on a shared light-to-blue gradient, with positioned cloud images in the CTA.

Section controls include content width, gutters, padding per side, margins, minimum height, overflow clipping, static/relative/absolute/sticky positioning, offsets, stacking, surface opacity, blur, gradients and corner radii. Text can use fluid sizing with an editable minimum. Images support left/right entrance fades, duration/delay and phone visibility.

Animations pause in the editor. Preview respects reduced motion. Puck's inline drag ref writes `position: relative`; authored positioning is preserved using scoped data-attribute CSS. Section slots use static positioning so their absolutely positioned children anchor to the section.

Featured stories use the large-centre-card preset. Academy uses equal cards. Post/video carousel controls include loop, arrows, dots, autoplay/interval, transition, gap, media radius and responsive visible counts. Autoplay pauses on hover/focus, while a video is open, when the document is hidden, and for reduced-motion users. Hidden post/video slides are removed from keyboard navigation. Custom slides use the same control vocabulary with a horizontally scrollable track, arrows, keyboard controls, dots and autoplay.

Shared site parts reference separate Puck documents. Recursive site-part references are blocked. Preview IDs are prefixed and anchor navigation is scoped to its own website root so preview links do not scroll the editor canvas.

The installed Puck version uses `root:default-zone`. Root insertion, sibling lookup and the newsletter's initial selector use that identifier. Structural edits are committed/indexed before selecting and scrolling to the result.

## Demo boundaries

- Documents and shared parts now save to a versioned browser-local workspace (see pages.md). There is no database/API dependency. Undo/redo history stays in memory and restarts after refresh.
- Subscribe forms validate email format and explicitly report that no subscription was saved.
- Article links open a sample article dialog; page-bound menu links work in the multi-page draft preview. Contact/Privacy are starter text and other external/section links are demonstration targets. Public routes and real article pages remain later work.
- The supplied assets include two Academy thumbnails. The first card uses a CSS placeholder. All three YouTube URLs point to the same public demo video and remain editable.
- The template does not fetch YouTube metadata, playlists, views or durations.
- No website publishing, domain setup, sender setup, sending or subscriber integration is included.
- This is a website template. Flywill's email template and remaining website/email designs are separate work.

## Validation

Run `pnpm --filter @mail-budget/web exec tsc --noEmit --incremental false`, `pnpm --filter @mail-budget/web lint`, `pnpm --filter @mail-budget/web test`, and `pnpm --filter @mail-budget/web build`.

The test command includes six existing newsletter-renderer tests and seven website tests for Puck root/nested sibling lookup, query isolation/filter/order/count, safe links, YouTube URL validation, carousel boundaries, and immutable preset copying.

Browser checks cover desktop/phone layout, sticky header and aligned widths, carousel navigation, mobile menu/anchor scrolling, sample video playback, nested video dialog dismissal, shared-header propagation and history across pages, preset insertion on the blank page, live query count/layout changes, individual carousel insertion, and nested custom-slide text editing.

Chrome's existing extension injects `cz-shortcut-listen` on the body, producing a development hydration notice. Application source was not changed to hide that extension-generated mismatch.

## Page settings access

Click a website page row under Pages to clear the selected block and open the same right-hand page inspector. Background colour (picker and hex field), content width, outside spacing and page title update Puck root props and participate in undo/redo. Selecting a block returns to its inspector. The page inspector scrolls independently at normal browser zoom. Header/footer document roots expose their title; their visual styling remains on the editable layout blocks. Newsletter navigation remains separate.

Page settings validation: TypeScript, lint, formatting, production build and all 13 existing tests passed. Browser checks confirmed page-row access, block-to-page inspector switching, live background changes and Undo restoring the original colour.

## Background controls

Select a website block and open Styles → Background. Choose Solid or Gradient. Solid exposes a colour picker and hex input; Gradient exposes Start colour and End colour, each with a native picker and hex input, plus an angle from 0° to 360°. Background opacity is grouped here and affects the fill without fading child content. Surface retains blur and corner controls.

The selected mode is stored as an optional `backgroundType` field. Existing templates/drafts with `gradientTo` continue to display their gradients without a migration. Switching to Solid keeps the end colour and angle for switching back. Newsletter controls continue to use solid backgrounds.

## Combined footer and saved-layout update

Home now has four top-level layers: Global header, Flywill hero, White content panel and Global footer. The footer contains one editable wrapper with the subscription CTA followed by the footer card; editing the global footer changes both across pages. The standalone CTA section preset remains available for intentional use elsewhere.

Flywill layout revision 1 upgrades older locally saved workspaces once. The Home CTA’s edited content moves into the shared footer, its separate Home block is removed, and equivalent CTA copies on other pages are removed while custom page-specific sections remain. Header/hero colours receive the requested defaults; unrelated text, menus, spacing and newsletter data are retained. The repository keeps the previous valid draft as its usual backup. Subsequent customer edits are preserved because the update does not run again for revision 1. Editor session/history keys include the layout revision so an old cached document cannot reintroduce the previous structure.

## White panel overlap

The White content panel overlaps the bottom of the hero with a -192px top margin on desktop and -72px at page widths of 620px or less. It retains its 24px outer gutters, rounded corners and normal page flow. Hero bottom padding reserves room for the overlap (220px desktop, 128px phone), and the lower cloud/plane are raised so the panel clears the form and main artwork. The hero has its own stacking context below the panel; the sticky header stays above both.

Padding and margin are grouped under Layout → Padding / Margin, with desktop/phone controls, linked or independent Top/Right/Bottom/Left values, and px, % or rem units. Margins accept negative values. Empty horizontal margin fields labelled auto retain alignment; clearing an explicit horizontal value restores it. Phone spacing overrides use the same page container breakpoint in the editor canvas and preview. Flywill layout revision 2 updates saved Home pages once and does not reapply revision 1 colours/footer changes or overwrite later author edits.

## Footer overlap

Home’s Global footer placement now has a -192px top margin on desktop and -72px on phone. The white content panel stays above it, retaining its rounded bottom corners and 24px gutters. The footer gradient begins behind the panel’s lower edge.

Shared footer rendering adds clearance equal to the negative margin to its first layout block’s top padding, including the phone override. This compensates for the overlap so the CTA, clouds and footer card retain their normal position below the white panel. The shared footer document itself is not modified, and pages with ordinary footer placement keep their existing layout. The editor’s Edit global footer button is offset below the covered area.

Adjust Home → Global footer → Layout → Margin → Top, choosing desktop or phone, to change the overlap; content clearance follows automatically, including rem and percentage margins. Phone padding top is available under Layout → Padding → Phone. Layout revision 3 updates only Home where the white content panel is directly followed by the shared footer, and preserves subsequent author edits.

## Footer gradient colours

The shared footer background fades vertically from #FFFFFF at the top to #45A4F0 at the bottom, at 100% background opacity. The CTA remains transparent over this shared background. Layout revision 4 applies these colours once to existing saved Flywill footers, preserving content, spacing, Home overlap and later author edits.

## Section library

On a website page, select a Section or Container in the canvas or Layers. Scroll until its bottom edge is visible and click **Add section below**. The action follows the selected section; hovering also exposes it when no section is selected. Inserting below a nested container keeps the new section inside the same parent.

Alternatively, open **Templates → Browse section library**, or choose one of its preview cards. With a section selected, the library adds below that section; otherwise it adds at the end of the page body before the global footer. An empty page also offers **Add first section**.

The library contains **Empty section**, **Flywill hero**, **Latest articles**, **Featured stories**, **AI Academy** and **Subscription CTA**. Filter by category or search, choose a card, then click **Add section**. **Preview** opens a larger image; **Back to library**, Cancel and Escape return without inserting. Every insertion copies editable Puck blocks with fresh IDs and anchors. It does not insert a screenshot or link future edits to the default preset.

Reusable sections start without their original top-overlap placement. If a root insertion separates the hero from Flywill's white panel, or the panel from its overlapping footer, the following neighbor's top overlap is cleared so the added section stays visible. One Undo restores both the insertion and that spacing change. Nested insertion leaves the surrounding Home overlaps intact. Saves and refresh restoration use the existing local workspace; Undo history restarts on refresh.

Header/footer remain shared website parts and are not offered in the body section library. Individual widgets remain in Elements; newsletter insertion is unchanged. User-saved presets and full-page template previews are future work.

Preview assets live in `apps/web/public/templates/flywill/previews`. Its README lists clean `/templates/flywill/sections/[preset]` rendering routes and recapture instructions. The static WebP images describe the shipped default designs, not a user's modified draft. Refresh them whenever a preset design changes.
