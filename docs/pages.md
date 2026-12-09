# Website pages and local drafts

Open `/editor`. A fresh workspace has Cloudline Home, About, Newsletter archive, Services, Contact and Privacy pages. These are editable starter layouts; Contact and Privacy contain text to replace before publishing. The prototype also includes a separate **Services HTML test** QA draft; see the [Services guide](services.md). The test draft does not belong to the default template catalogue or production customer provisioning.

## Using pages

- Click `+` beside Pages. Enter a name and URL, and choose Blank page or a starter layout. The URL is generated from the name until you edit it.
- Click a page row to switch documents and open its settings on the right. Each page has independent content, background, width, spacing and title.
- Open the page's `…` menu for Rename / URL, Duplicate or Delete. The home page keeps `/` and cannot be deleted. Delete requires a confirmation in the application.
- Header and footer are linked through SitePart blocks. Edit global header/footer once to change every page that references them. A new blank page includes both references.
- New pages are not automatically added to menus. Edit the shared Menu block and choose **Link to a page** for an item. This stores a page ID and follows subsequent URL changes. Choose Custom link for an external URL or a section link; a linked page can also use a `#section` in its Link field.
- The play button opens the current draft. Use Preview page or an internal menu link to visit another draft page. The preview does not publish public routes.

## Storage boundary

`workspace-model.ts` defines a version 1 workspace with template ID, page records (ID, name, path, Puck data), shared header/footer, newsletter and active document. All website and newsletter authored data save automatically to `budgetly:workspace:flywill:v1`. UI selection and undo/redo histories are cached only during the open editor session and restart after refresh.

`createWorkspaceRepository(storage)` provides `load` and `save`. `workspace-store.ts` connects it to React, debounces document saves by 350ms, saves immediately on page actions/switching, and flushes pending data when the page hides. Storage failures show Not saved with retry/download actions. The browser/device/origin owns this draft; this is not an account-based backup or publication.

The previous valid save is retained under `:backup`. An unreadable primary can load that backup; explicitly saving the recovery first retains the original under `:recovery`. If neither can be read, the recovery screen allows downloading the original and starting a new local workspace. Schema versions and block structure are checked before rendering/saving. Another tab's changed storage value blocks writes from the stale tab rather than overwriting it; download any needed work and reload.

The old editor fixture handoff, when present, is migrated once while seeding the new workspace: Home, shared parts, newsletter, and any modified blank page are retained. The original `budgetly:editor-fixtures:v1` snapshot is kept for recovery. The separate old `/preview` experiment is unaffected. `/templates/cloudline` continues to show the bundled default template.

When backend work begins, replace the repository with an asynchronous API adapter and server schema migrations. Add publication ownership, authorization, server URL uniqueness, draft/published versions and object-storage media references. Keep Puck data and stable page IDs; do not bind blocks to localStorage. Saved-template creation/replacement and public website routing remain separate features.

## Validation

Run `pnpm --filter @mail-budget/web test`, `lint`, and `build`. The workspace tests cover URLs, page CRUD/home protection, independent nested copies, shared references, document separation, persistence, malformed/future-version data, backup recovery, failed writes and stale-tab protection.

For manual testing, create a page, change its background/title, switch to Home and back, and refresh. Rename its URL and inspect a page-bound menu link. Duplicate a page and edit the copy; confirm the source stays unchanged. Preview desktop/phone and follow page links. Switch to Newsletter and verify its subject/content survive refresh. Storage is browser-local until the API milestone.
