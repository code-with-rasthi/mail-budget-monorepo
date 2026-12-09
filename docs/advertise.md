# Cloudline Advertise and Sponsor

Default source previews:

- `/templates/cloudline/advertise`
- `/templates/cloudline/sponsor`

In `/editor`, choose **Pages → Advertise** or **Sponsor** to edit the website's own copy. A one-time `advertiseRevision: 1` workspace upgrade adds missing starter pages and connects shipped Advertise menu placeholders. It preserves custom pages, URLs, content, external links and later deletions. URL collisions receive an available suffix; page-bound buttons continue to resolve by page ID.

## Responsive background images

Select a website **Section** or **Container**, then open **Styles → Background → Background type → Image**.

- Desktop: image URL, Cover/Contain/Auto, nine image positions and repeat mode.
- Phone: inherit the desktop image, choose a custom URL, or remove the image. Size, position and repeat can be independently overridden. A blank custom image falls back to desktop; use None to remove it deliberately.
- Background colour is the fallback behind the image. Background opacity affects the background, not text. Solid/gradient colours remain stored when switching modes.

Images use a decorative background layer, so meaningful editorial images with captions/alt text should remain Image blocks. Only root-relative and HTTP(S) image URLs are rendered. Existing bundled placeholders are used for this template; no external stock photography was added.

The breakpoint follows the existing website canvas width: phone overrides apply at 620px and below. Tablet inherits desktop. This also works in the editor's Phone canvas and website preview.

## Responsive layout

Section/Container **Layout → Responsive layout** has Desktop/Phone tabs. Desktop exposes minimum height and child content alignment. The existing toolbar controls desktop vertical placement.

Phone supports optional minimum height, vertical/content alignment, direction, width sizing, fixed width and maximum width. Blank fields and Inherit desktop preserve authored desktop values; explicit zero is retained. Reset phone layout removes overrides. Grid column counts and four-sided padding/margin continue using the existing controls.

Explicit child content alignment overrides the previous automatic horizontal margins. Authored numeric margins remain in effect, including independent phone margins. Changing text alignment still affects the text itself.

The Our readers preset is a background-image Container with a normal-flow text-card Container. Desktop uses a landscape placeholder, left alignment, a narrow card and a shorter panel. Phone uses a portrait placeholder, a taller panel, bottom alignment and a full-width card. There are no duplicate desktop/mobile content blocks and no special Readers widget.

## Advertise sections

The cloud-only hero, readers panel, image/four-card placement section, sponsorship Steps, Testimonials, FAQ rows and dark sponsor CTA are editable Puck data. Each is also a section-library preset with a schematic preview. The CTA gradient is `#07254A` to `#09366E`; the existing paper-plane decoration is reused.

The existing ProcessSteps block is labelled **Steps** in the editor. Its stored type remains unchanged. It offers Horizontal and Timeline, with no background numbers. FAQs are ordinary grid rows with editable Heading and Text blocks, stacked on phones; duplicate a row to add a question.

## Testimonials

Testimonials is a dedicated content widget using the existing custom-slide carousel behavior. Add/remove/duplicate/reorder items; edit quote, name/company, role, avatar URL and logo URL. The shipped quotes explicitly identify themselves as samples.

Choose centred quote or cards. Shared appearance controls cover card background (including `transparent`), padding, border/radius, alignment, quote/author/role colours and sizes, avatar size/shape and a decorative quote mark. Carousel controls cover 1–3 desktop items, phone item count, gap, arrows/dots, autoplay interval, transition and looping. Hover/focus pause and reduced-motion behavior come from the shared carousel. These blocks are website-only and are rejected by the email document validator.

Image fields currently reference template assets or URLs. Production uploads remain an asset-library/backend task.

## Sponsor and new-tab links

Sponsor is a standalone Puck page: a small logo, heading, introductory text and a white Form card on a cloud gradient. It contains no shared header/footer SitePart blocks and its default source preview hides the template-review toolbar. A root `fullHeight` flag makes this single-section layout fill the viewport.

Buttons now support **Link to a page** and **Open in new tab**. Existing buttons retain their current behavior. Continue and both CTA links point to the Sponsor page by ID, with browser-native new-tab links and `noopener noreferrer`. The editing canvas prevents navigation; test links in Preview website.

The default template opens `/templates/cloudline/sponsor`. An owned draft opens `/preview/website?page=<page-id>` in a new tab, reading the saved workspace on that browser/origin without saving or publishing it. The originating preview flushes pending workspace storage before navigation. The standalone preview has no workspace save subscription, so it cannot overwrite another editor tab. Missing/invalid saved pages show a recovery link instead of resetting browser data. This route is a local development preview, not a public hosted website or shareable account-based preview.

## Form and backend handoff

The sponsorship Form has stable fields `name` (required text), `email` (required email) and `placement` (required select). Users can edit fields and styles with the existing Form widget. Valid submission reports a demo result; values are neither sent nor saved.

The [backend form contract](backend.md#services-forms-and-custom-html) also applies to sponsorship requests: publication-owned, versioned form definitions, published-schema validation, scoped submissions, abuse limits and queued notifications. Do not interpret a sponsorship inquiry as newsletter subscription consent. Public `/advertise` and `/sponsor` routes will eventually be resolved through the publication's domain and published website snapshot.

## Main source files

- `puck/shared/responsive-layout.ts`: optional phone layout values.
- `puck/website/background.ts`: background image sources/inheritance and CSS variables.
- `components/editor/responsive-controls.tsx`: scoped inspector controls.
- `puck/website/testimonials-model.ts`, `testimonials.tsx`: structured quote data and carousel-backed rendering.
- `puck/website/page-links.ts`, `website-link.tsx`: page IDs and native link targets.
- `components/editor/standalone-draft-preview.tsx`: saved browser-local preview.
- `puck/website/templates/cloudline/advertise.ts`, `advertise-upgrade.ts`: default page data and non-destructive seeding.
