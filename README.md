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

| Command | What it does |
|---|---|
| `pnpm dev` | Start every app in watch mode |
| `pnpm build` | Build every app (Turbo caches results) |
| `pnpm lint` | Lint every app |
| `pnpm test` | Run unit tests |
| `pnpm --filter @mail-budget/web dev` | Run one app only |
| `pnpm --filter @mail-budget/api add <pkg>` | Add a dependency to one app |

## Adding a shared package

Create `packages/<name>/package.json` with `"name": "@mail-budget/<name>"`, then add
`"@mail-budget/<name>": "workspace:*"` to the app that uses it and run `pnpm install`.
Keep shared packages free of Next and Nest imports so both apps can use them.

## Puck

`apps/web` includes a minimal Puck setup:

| Path | What it is |
|---|---|
| `src/puck/config.tsx` | The block list (Heading, Text). Add blocks here. |
| `src/puck/storage.ts` | Saves the page to `localStorage` until the API exists. |
| `/editor` | The default Puck editor. **Publish** saves the page. |
| `/preview` | Renders the published page with `<Render>`. |
