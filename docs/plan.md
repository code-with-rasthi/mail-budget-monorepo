# Editor plan

Cloudline now has Home, About, Services, archive and article template previews. About uses reusable story/team sections and responsive 4/2/1 cards. Services adds process steps, configurable demo forms, formatted text and a separate isolated Custom HTML test draft. See [Services guide](services.md). Next designs can reuse these primitives; backend implementation remains specified in [backend handoff](backend.md).

## 1. Static interface — completed

Custom toolbar, rail, collapsible pages/layers, and styling inspector.

## 2. Website canvas — completed

One editable Home page with six blocks, nested slots, live styling, inline text, drag/reorder, duplicate/delete, and undo/redo.

## 3. Newsletter template builder — completed

- Separate Puck document and seven email-focused blocks.
- One editable starter: The Weekly Letter.
- Independent left/right column slots and supported-block restrictions.
- Subject, preview text, footer details, and email-specific style controls.
- Independent documents/history across mode switching.
- Table-based HTML renderer, sandboxed preview, source view, validation, and download.
- Renderer tests and browser verification; no new runtime dependencies.

This is an authoring/export prototype. Actual inbox compatibility and sending remain later checks.

## 4. Local drafts and pages — completed

- Versioned workspace containing pages, root settings, shared parts, newsletter and active document.
- Autosave, load validation, previous-save backup, recovery download and visible save errors.
- Five default website pages; create blank/from-layout, rename/URL, duplicate, delete and switch.
- Protected homepage, duplicate/reserved URL validation, stable page links and multi-page preview.
- Per-document in-memory history; authored data survives refresh.

Website template registration and independent local website copies are implemented. Next: shared style settings, the remaining final website/email designs and inbox testing.

Neutral defaults for newly inserted website widgets are implemented, retaining legacy draft appearance. Menu and subscription-form appearance controls are available. A complete blank-page Studio Journal website was authored and inspected on desktop/tablet/mobile, with live insertion, duplication, Layers/canvas movement and responsive Undo/Redo checks. New nested-width, subscription-layout, article-fit and breadcrumb fixes are covered by regression tests. The separate Widget QA page has editable examples of the remaining widgets. Finish its preview interactions, new subscription layout/validation, article-widget controls and final reload once native browser capture is available; see the precise verification boundary in [status](status.md). Then proceed to the final template designs.

## 5. API and database

Use [Backend implementation handoff](backend.md) as the backend developer's starting specification. Implement publication identity/memberships/author permissions first, then versioned repositories and public publishing, followed by subscribers and queued email delivery. Author profile editing currently works locally; it does not implement team invitations or backend role checks.

Implement the repository contract using NestJS and a database, with authorization, validation, draft/published versions, and uploads. Then add subscribers, delivery jobs, sender/domain verification, and analytics. Define a local-draft migration policy.

## Cloudline milestone — completed before persistence

Implemented the first full website template with reusable primitives/sections, Posts, post/video/custom carousels, shared header/footer documents, a blank-page fixture, authored positioning, entrance motion, asset selection and website preview. Fixed the installed Puck root-zone integration. See `cloudline.md`.

Page CRUD and local persistence are now implemented. The shared website registry and local website-copy selection are now implemented; customer-saved section/page presets and server persistence remain future work. Article/YouTube/subscriber data are demo values; remaining website designs and all Cloudline email work remain separate milestones.

## Website template registry — completed

Cloudline is registered behind the shared website template contract. The editor loads its starter pages, presets, preview metadata, assets and insertion defaults from that entry. Customers can create an independent local website copy and return to previous copies without replacing the default design. Registry/copy tests cover immutable source data, fresh IDs, scoped assets/presets, page and anchor binding, legacy compatibility and storage/conflict failure preservation. Backend integration and dashboard wiring remain separate tasks.

## Website responsive editing - implemented

Synchronized desktop/tablet/mobile canvas and style controls, inherited overrides with group/device resets, Content/Style/Advanced inspector tabs, compact CSS ID/classes, independent device visibility and browser-local image selection/uploads. Old drafts, template copies and Puck history retain their document data. The email editor keeps its existing renderer/controls. Backend persistence and media integration remain covered by the handoff.
