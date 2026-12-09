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

Next: saved templates/replacement policy, shared article/rich-text model, the remaining website/email designs and inbox testing.

## 5. API and database

Use [Backend implementation handoff](backend.md) as the backend developer's starting specification. Implement publication identity/memberships/author permissions first, then versioned repositories and public publishing, followed by subscribers and queued email delivery. Author profile editing currently works locally; it does not implement team invitations or backend role checks.

Implement the repository contract using NestJS and a database, with authorization, validation, draft/published versions, and uploads. Then add subscribers, delivery jobs, sender/domain verification, and analytics. Define a local-draft migration policy.

## Cloudline milestone — completed before persistence

Implemented the first full website template with reusable primitives/sections, Posts, post/video/custom carousels, shared header/footer documents, a blank-page fixture, authored positioning, entrance motion, asset selection and website preview. Fixed the installed Puck root-zone integration. See `cloudline.md`.

Page CRUD and local persistence are now implemented. Saved-template management and server persistence remain future work. Article/YouTube/subscriber data are demo values; remaining website designs and all Cloudline email work remain separate milestones.
