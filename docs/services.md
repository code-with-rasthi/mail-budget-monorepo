# Cloudline Services

Review the source template at `/templates/cloudline/services`. In `/editor`, choose **Pages → Services** to edit your website's copy. The one-time upgrade adds this page without resetting existing pages, local drafts or shared parts.

**Pages → Services HTML test** is a separate browser-local QA draft. Its process section uses Custom HTML; the default Services template uses the native Process Steps widget. The QA page is not part of the default template preview/catalogue. Exclude it from production website provisioning.

## Page and reusable sections

The cloud-only hero, services cards, process section, Why Your Publication section and inquiry section are reusable section presets. The existing site header and combined CTA/footer stay shared across this website's pages.

The services cards use exactly one placeholder image each, from `public/templates/cloudline/services/`. The desktop three-column grid has a tall left card and a wide lower-right card. The wide card has its title on the left and description on the right; they stack on phones. Container column/row spans reset on tablet/phone, giving two regular columns on tablet and one on phone. Text and images are individually editable.

The Why Your Publication paragraph uses Puck's native rich-text field. Bold text takes the block's **Bold / highlight colour**, while ordinary text keeps the base typography colour. Existing Text blocks keep their current behavior. No additional rich-text editor dependency was added.

## Process Steps

Select the process block in Layers. Add, remove or reorder steps in its Steps array; edit each title, description and icon. Choose **Horizontal** or **Timeline**. Connector colour/width, marker size/colours and icons are configurable. Background numbers and the curved variant have been removed from the native widget. Cloudline Services defaults to Horizontal. Both layouts become a timeline on narrow canvases. Existing curved blocks fall back to Horizontal immediately; workspace revision 2 also updates their saved setting and removes the obsolete background-number flag while preserving step content and styling. The separate authored Custom HTML sample remains independent of the widget.

## Form

Select the inquiry Form. Its Fields editor supports adding, removing, duplicating and reordering fields with stable IDs. Types are text, email, phone, URL, textarea, select and checkbox. Configure labels, placeholders, required flags, select choices and full/half width. Use stacked or two-column layout; phone always stacks.

Appearance covers input background/text/placeholder/border/focus colours, label colour/size/weight, spacing, field height/padding/radius, error colour and button colour/hover/size/radius/width/alignment. The block's shared Layout controls set the outer width and spacing. Field labels remain left aligned when the outer block is centred.

Inputs are disabled on the editing canvas so blocks can be selected. Open **Preview website** to test required, email, URL and choice validation; a preview never sends anything. On the published website the form sends the answers to the API, which saves them and emails the receivers. The visitor sees that the message was sent, or a clear reason why it was not. Answers and receivers are on the dashboard's **Messages** page.

A form only works on a website page. A Form placed in the header, the footer or the article layout has no server form, and tells the visitor that it can't send messages from there. File uploads and multi-step forms do not exist. See [backend rules](backend.md#contact-forms-and-their-emails).

## Custom HTML test

Select the Custom HTML block on Services HTML test. Edit **HTML markup**, **Isolated CSS**, and desktop/phone frame heights. Use Preview website to inspect the result. Source edits save with this local draft; the source Services template remains unchanged.

The block is a separate iframe with an empty sandbox and a fixed Content Security Policy. Its CSS can style its own body, headings and buttons without changing the parent page/editor. Scripts, form submission, embedded frames, plugins, remote stylesheets and remote fonts are blocked. HTTP(S) and data images are allowed. The containing editor and native widgets keep their normal application behavior.

This is browser isolation, not a claim that arbitrary HTML has been sanitized or is suitable for email. Keep the sandbox and CSP when adding server persistence. Never execute stored HTML on the server or pass it into an email renderer. Explicit frame heights avoid requiring a script for automatic resizing.

## Source and persistence

- `puck/website/builder-model.ts`: bounded models, validation, process geometry and HTML frame document.
- `builder-config.tsx`, `builder-widgets.tsx`, `builder-widgets.module.css`: editor fields and renderers.
- `templates/cloudline/services.ts`: reusable native template data.
- `process-html.ts`: the separate HTML/CSS process sample.
- `services-upgrade.ts`: independent test draft and one-time workspace upgrade.

Existing Services pages are preserved. URL collisions get an available suffix. Existing custom navigation is preserved; only shipped Services placeholder links are connected automatically. The workspace upgrade marker prevents intentionally deleted pages from reappearing. The existing workspace save/backup/conflict handling remains in use.
