# Cloudline website template

The template is named **Cloudline** and its editable demo branding is **Your Publication**. Default previews now live under `/templates/cloudline`, including `/templates/cloudline/about`. Previous `/templates/flywill/**` links redirect to the corresponding new preview or bundled asset.

## About page and team cards

The About page uses the existing shared header and combined subscription CTA/footer, a cloud-only gradient hero, an overlapping white panel, a two-column placeholder story and four placeholder team members. Story and team images live in `apps/web/public/templates/cloudline/about/`. The wordmark is a neutral publication envelope icon with editable demo text, independent of the original brand artwork.

Each team card is a Container with Image, Heading and Text children. Select the member Container in Layers, then use **Duplicate** on the right to copy the whole card; edit the new photo, name and role. The team grid remains editable through **Layout → Direction: Grid → Columns / Tablet columns / Mobile columns**. Defaults are 4 / 2 / 1, switching at page/canvas widths of 850px and 620px. Container queries make editor previews respond to their canvas width. These controls also work for other website grids and Columns blocks.

About hero, Our story and Our team are reusable section presets. Thumbnails for these sections and the rebranded CTA are lightweight SVG previews; the other existing section screenshots are retained. Team cards are static website content and do not grant publication membership or author permissions.

The one-time upgrade changes known shipped branding, bundled asset URLs and the untouched About starter. Custom About layouts, custom copy, renamed page URLs, author identities and other documents are preserved. Legacy block IDs, prototype publication IDs and localStorage keys remain stable for compatibility; they are not displayed as template branding. Existing local content receives the same bounded branding/asset migration. Recovery backups and conflict checks remain in use.

Article headers now use data-bound breadcrumbs, title, excerpt, author profiles/avatars/date and X/LinkedIn/Facebook sharing above the cover/shared body. See [content usage](content.md) and [backend handoff](backend.md). Untouched legacy article layouts upgrade; authored layouts and the original template/user-copy isolation remain intact.

Cloudline is the first complete website template in Budgetly's Puck experiment. It is assembled from editable blocks and section presets, with sample publication data. The separate newsletter builder and its HTML renderer remain available.

## Try it

1. Run `pnpm --filter @mail-budget/web dev` and open `/editor`. Website opens Cloudline Home.
2. Use Pages or the document selector to switch between the default pages, custom pages, Global header and Global footer. Use the + beside Pages for a blank page or starter layout; the page menu supports rename/URL, duplicate and delete.
3. Edit the global header or footer, then switch to another page. Pages reference the same shared part. Each document keeps its own undo/redo history.
4. Select an article collection. Change its count, category, source, order, image radius, or lead/list/grid layout. Queries use the sample article provider, scoped to the current publication and published status.
5. Open Templates to insert Hero, Latest articles, Featured stories, AI Academy, CTA, or header/footer layout copies. Copies receive new component IDs and anchors. Header/footer copies are independent; SitePart references are linked.
6. Use Elements to insert a Carousel. Choose Articles, YouTube videos, or Custom slides. For Custom slides, select the carousel, add a Slide, then add containers/text/images/buttons inside the slide.
7. Select an Image or Logo and open Uploads to choose one of the bundled assets. Actual customer uploads remain unimplemented.
8. Use the preview button for the current document, with desktop/375px phone modes. Motion, navigation, forms, carousels and video playback run in preview. The standalone `/templates/cloudline` route always renders the default template, not the current unsaved draft.
9. Refresh to restore the locally saved workspace.

## Structure

- `apps/web/public/templates/cloudline/{brand,decorations,articles,academy,icons}` — 17 supplied assets, copied unchanged and descriptively renamed. The asset README maps original filenames.
- `apps/web/src/puck/website/templates/cloudline/assets.ts` — central asset references, ready for a later CDN mapping.
- `templates/cloudline/data.ts` — six sample articles, menu items and three sample videos. YouTube URLs are deliberately dummy links, as requested.
- `templates/cloudline/document.ts` — Home, blank page, shared header/footer documents and seven reusable section presets.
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
- This is a website template. Cloudline's email template and remaining website/email designs are separate work.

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

Home now has four top-level layers: Global header, Cloudline hero, White content panel and Global footer. The footer contains one editable wrapper with the subscription CTA followed by the footer card; editing the global footer changes both across pages. The standalone CTA section preset remains available for intentional use elsewhere.

Cloudline layout revision 1 upgrades older locally saved workspaces once. The Home CTA’s edited content moves into the shared footer, its separate Home block is removed, and equivalent CTA copies on other pages are removed while custom page-specific sections remain. Header/hero colours receive the requested defaults; unrelated text, menus, spacing and newsletter data are retained. The repository keeps the previous valid draft as its usual backup. Subsequent customer edits are preserved because the update does not run again for revision 1. Editor session/history keys include the layout revision so an old cached document cannot reintroduce the previous structure.

## White panel overlap

The White content panel overlaps the bottom of the hero with a -192px top margin on desktop and -72px at page widths of 620px or less. It retains its 24px outer gutters, rounded corners and normal page flow. Hero bottom padding reserves room for the overlap (220px desktop, 128px phone), and the lower cloud/plane are raised so the panel clears the form and main artwork. The hero has its own stacking context below the panel; the sticky header stays above both.

Padding and margin are grouped under Layout → Padding / Margin, with desktop/phone controls, linked or independent Top/Right/Bottom/Left values, and px, % or rem units. Margins accept negative values. Empty horizontal margin fields labelled auto retain alignment; clearing an explicit horizontal value restores it. Phone spacing overrides use the same page container breakpoint in the editor canvas and preview. Cloudline layout revision 2 updates saved Home pages once and does not reapply revision 1 colours/footer changes or overwrite later author edits.

## Footer overlap

Home’s Global footer placement now has a -192px top margin on desktop and -72px on phone. The white content panel stays above it, retaining its rounded bottom corners and 24px gutters. The footer gradient begins behind the panel’s lower edge.

Shared footer rendering adds clearance equal to the negative margin to its first layout block’s top padding, including the phone override. This compensates for the overlap so the CTA, clouds and footer card retain their normal position below the white panel. The shared footer document itself is not modified, and pages with ordinary footer placement keep their existing layout. The editor’s Edit global footer button is offset below the covered area.

Adjust Home → Global footer → Layout → Margin → Top, choosing desktop or phone, to change the overlap; content clearance follows automatically, including rem and percentage margins. Phone padding top is available under Layout → Padding → Phone. Layout revision 3 updates only Home where the white content panel is directly followed by the shared footer, and preserves subsequent author edits.

## Footer gradient colours

The shared footer background fades vertically from #FFFFFF at the top to #45A4F0 at the bottom, at 100% background opacity. The CTA remains transparent over this shared background. Layout revision 4 applies these colours once to existing saved Cloudline footers, preserving content, spacing, Home overlap and later author edits.

## Section library

On a website page, select a Section or Container in the canvas or Layers. Scroll until its bottom edge is visible and click **Add section below**. The action follows the selected section; hovering also exposes it when no section is selected. Inserting below a nested container keeps the new section inside the same parent.

Alternatively, open **Templates → Browse section library**, or choose one of its preview cards. With a section selected, the library adds below that section; otherwise it adds at the end of the page body before the global footer. An empty page also offers **Add first section**.

The library contains **Empty section**, **Cloudline hero**, **Latest articles**, **Featured stories**, **AI Academy** and **Subscription CTA**. Filter by category or search, choose a card, then click **Add section**. **Preview** opens a larger image; **Back to library**, Cancel and Escape return without inserting. Every insertion copies editable Puck blocks with fresh IDs and anchors. It does not insert a screenshot or link future edits to the default preset.

Reusable sections start without their original top-overlap placement. If a root insertion separates the hero from Cloudline's white panel, or the panel from its overlapping footer, the following neighbor's top overlap is cleared so the added section stays visible. One Undo restores both the insertion and that spacing change. Nested insertion leaves the surrounding Home overlaps intact. Saves and refresh restoration use the existing local workspace; Undo history restarts on refresh.

Header/footer remain shared website parts and are not offered in the body section library. Individual widgets remain in Elements; newsletter insertion is unchanged. User-saved presets and full-page template previews are future work.

Preview assets live in `apps/web/public/templates/cloudline/previews`. Its README lists clean `/templates/cloudline/sections/[preset]` rendering routes and recapture instructions. The static WebP images describe the shipped default designs, not a user's modified draft. Refresh them whenever a preset design changes.

## Relevant inspector controls

Select a block to see properties and styles supported by its renderer. Headings expose heading level and typography; images expose source/alt/fit; buttons expose label/link. Section and Container expose direction, gap and grid columns, while a custom Slide uses its child widgets and spacing. Logo, social links, menus, forms, posts and carousels have their own supported control profiles. Shared padding, margin, backgrounds, borders and effects are available where applicable.

Some options depend on the active mode: choose Grid for column count, Fixed sizing for numeric width/height, a positioned mode for offsets, an entrance animation for duration/delay, and autoplay for its interval. Carousel Articles/YouTube/Custom sources expose their respective fields. Shared content width and outer gutter are layout controls; legacy enabled values on other blocks stay accessible. Max/min size and overflow are under Size. Hide on phone is under Visibility.

On a Global header/footer reference, edit placement in the page inspector or choose **Edit global header/footer** to change the shared design and sticky behaviour. Newsletter blocks have a separate set of controls matched to the exported email HTML. Switching modes or selections retains hidden settings in the saved document, including for Undo and refresh; no data migration is required.

The supported-control registry is `apps/web/src/puck/shared/inspector-controls.ts`, checked against every website/newsletter component type. Add a profile when introducing a new block, expose only controls its renderer uses, and use Puck's field resolver for conditional widget properties. Per-part form/card typography and other new design capabilities require renderer work before exposing those controls.

## Newsletter archive page

Open **Pages → Newsletter archive**. Its four top-level layers are Global header, Newsletter archive hero, Archive content panel and Global footer. The hero contains editable heading/text/cloud elements; the panel contains **Archive content → Newsletter archive posts**. Header/footer reference the shared website designs. The reference menu now highlights the current page rather than always highlighting its first item.

Select the Posts widget and choose **Post layout → Alternating rows (2 / 3)** to reuse this layout elsewhere. **Archive layout** exposes initial articles, load-more batch, category filter, category badges, Load more visibility and card spacing. Image radius and metadata are separate Posts properties. Rows repeat 2/3 on desktop, use up to two cards on tablet, and stack to one card at page widths of 620px or less. Other post layouts retain their existing appearance.

The default archive uses **Content source → Dummy articles (placeholder)**: 18 clearly labelled dummy stories and one shared `/templates/cloudline/articles/post-placeholder.svg` asset. It initially shows ten stories and adds five at a time, hiding Load more when exhausted. **Publication articles** uses the publication dataset supplied by the website environment, currently the existing sample articles. Backend integration will supply real publication articles and category metadata there; category management and real server pagination are not implemented yet. The local query count limits the widget to at most 24 results.

Use **Preview website** to try category filtering, Load more, article previews and the phone layout. Filter categories and card badges are derived from the query's available article metadata. Selecting a category restarts display pagination; changing a query/layout/source or reopening Preview restarts viewer state. The category selected by a visitor is not saved as a template property. For a permanent category-specific widget, use the Posts article query's Category field.

The short hero uses the existing cloud assets. Its white panel overlaps the hero by 64px on desktop/40px on phone; the footer overlaps the panel by 120px/60px with the existing automatic content clearance. All placement values remain editable in the normal inspector.

Layout revision 5 replaces only the untouched old archive starter, retaining the page's identity/name/URL and the previous draft backup. Edited archives are left intact. To use the new design separately, add a page and choose the **Newsletter archive** starting layout. Home and its sample article data are not replaced by this archive update.

Revision 6 also recognizes starters that were opened in Puck before the update, ignoring harmless editor-injected defaults during comparison. Refresh the editor to apply it; there is no need to clear local storage. Authored changes continue to prevent automatic replacement.

### Archive search

Select **Archive content panel → Archive content → Newsletter archive posts** in Layers. Under **Archive layout**, use **Enable search** to show or hide the search input. **Search placeholder** appears while search is enabled. These settings save with the website's Posts widget. Search is enabled by default, including in older drafts that have no search setting; an explicitly disabled setting stays disabled. No draft reset or migration is required.

In **Preview website** or the default archive preview, type to filter article titles. Matching ignores case and repeated whitespace, and combines with the chosen category before pagination. Search/category changes restart the initial article count. **Clear** removes the search while retaining the category. An empty result shows a message and hides Load more. The viewer's search and category selection are temporary; only the widget's authored settings are saved. Inputs remain disabled on the editing canvas so block selection is available.

Search currently covers the widget's local query results, limited to 24 articles. Searching the full publication, fetching matching articles and server pagination will be connected when the backend exists. Other Posts layouts do not show archive search controls.

## Review the default template

Services is available at `/templates/cloudline/services` and **Editor → Pages → Services**. Its reusable process/form widgets, single-image service cards and separate **Services HTML test** draft are documented in the [Services guide](services.md).

Open the Budgetly home page and use the **Cloudline AI** template card, or visit:

- `/templates/cloudline` — default Home.
- `/templates/cloudline/newsletter` — default Newsletter archive.

The preview toolbar and publication header connect these pages. Logos return to the preview Home, View all articles opens its archive, and Academy links return to the Home section. Unfinished pages show a notice instead of navigating to a missing route. The preview toolbar also links back to Budgetly and to the existing editor; opening the editor does not replace the current draft.

These routes use the default code-defined pages and shared header/footer, independently of browser-local drafts. Review authored changes through **Editor → Preview website**. `/preview` remains the original Puck experiment. Add completed pages to the `flywillPreviewPages` registry, a route, and the default document map as their designs are finished. The route preparation makes independent copies and scopes navigation without changing the source template.

## Shared article and newsletter body

The default preview now also includes `/templates/cloudline/articles/dummy-article-1`. Home/archive cards open matching fixture articles through one reusable article layout. This is a basic Cloudline article foundation; the detailed article-page reference can refine it later.

Use `/content` to write an article once and preview its draft in the website and email templates. **Publish locally** creates an independent published snapshot for `/articles/[slug]`; later draft edits remain unpublished. **Editor → Website → Edit article template** customizes the shared article layout. **Editor → Newsletter → Use shared body** connects the selected article to the email template while retaining header/footer. See [shared content usage](content.md), including how to switch the archive from dummy stories to publication articles.
