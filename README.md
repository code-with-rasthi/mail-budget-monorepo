# mail-budget

Monorepo for the newsletter platform: pnpm workspaces + Turborepo.

```
apps/
  web/   Next.js 16 (App Router, TypeScript, Tailwind)   → http://localhost:3000
  api/   NestJS 12 (ESM, Vitest, oxlint)                  → http://localhost:4000
packages/   shared code goes here (block registry, validation, email, types)
```

## Setup

Needs Node 22+ and pnpm. If `pnpm` isn't installed:

```bash
corepack enable pnpm
```

Then:

```bash
docker compose up -d                       # Postgres for the api
cp apps/api/.env.example apps/api/.env
pnpm install
pnpm --filter @mail-budget/api db:migrate  # create the tables
pnpm dev                                   # runs web and api together
```

Database details: [apps/api/README.md](apps/api/README.md).

## Commands

| Command                                    | What it does                           |
| ------------------------------------------ | -------------------------------------- |
| `pnpm dev`                                 | Start every app in watch mode          |
| `pnpm build`                               | Build every app (Turbo caches results) |
| `pnpm lint`                                | Lint every app                         |
| `pnpm test`                                | Run unit tests                         |
| `pnpm --filter @mail-budget/web dev`       | Run one app only                       |
| `pnpm --filter @mail-budget/api add <pkg>` | Add a dependency to one app            |

## Adding a shared package

Create `packages/<name>/package.json` with `"name": "@mail-budget/<name>"`, then add
`"@mail-budget/<name>": "workspace:*"` to the app that uses it and run `pnpm install`.
Keep shared packages free of Next and Nest imports so both apps can use them.

## Editors

Open [the editor](http://localhost:3000/editor). Website and Newsletter modes now
have separate working Puck documents and independent undo/redo history.

- Website: Cloudline Home, About, Newsletter archive, Contact, and Privacy starter pages; reusable layout, content, post, and carousel blocks.
- Newsletter: The Weekly Letter starter with Header, Text, Image, Button, Divider,
  Footer, and Two columns; subject/preview text; HTML preview/source/download.
- Both support selection, nested layers, inline text, live controls, insertion,
  drag/reorder, duplication, deletion, and undo/redo.

**Drafts save automatically in this browser.** Use the `+` beside Pages to add a blank page or copy a template layout. Each page has a menu for rename/URL, duplicate, and delete. Click a page row for its right-hand settings. Header/footer remain shared. Uploads, public website routing/publishing, rich article editing, and email sending are later milestones.
The email HTML is a browser-tested prototype; inbox/client testing is still needed.

| Path                     | Purpose                                                                       |
| ------------------------ | ----------------------------------------------------------------------------- |
| `src/components/editor/` | Shared shell, document/session helpers, panels, inspector, and email preview. |
| `src/puck/website/`      | Website registry and starter document.                                        |
| `src/puck/newsletter/`   | Newsletter registry, starter, pure email renderer, and tests.                 |
| `/editor`                | Website and newsletter editors with local draft saving.                       |
| `/preview`               | Earlier localStorage experiment, separate from these documents.               |

Run `pnpm --filter @mail-budget/web dev`; the API is not required.
Run renderer tests with `pnpm --filter @mail-budget/web test` (Node's built-in runner).
No new runtime packages were added.

Project notes: [scope and architecture](docs/project.md), [plan](docs/plan.md), and
[status and testing guide](docs/status.md).

## Cloudline website template

The Website editor now opens Cloudline AI. Open `/editor` to edit the default pages, create custom pages, or edit the shared header/footer, insert reusable sections from Templates, and configure Posts and Carousel widgets. The play button previews the current draft on desktop or phone. `/templates/cloudline` is the standalone default-template preview.

The 17 supplied assets are in `apps/web/public/templates/cloudline`, with a filename mapping in its README. Drafts, page settings, shared parts and the newsletter save to versioned localStorage; articles, subscription responses and YouTube links are demo data. See [Cloudline documentation](docs/cloudline.md) for architecture, controls, testing and limits.

See [page management and local drafts](docs/pages.md) for testing, storage, and backend migration notes.
