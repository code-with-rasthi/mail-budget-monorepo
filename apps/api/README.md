# @mail-budget/api

NestJS backend (ESM, Vitest, oxlint) with PostgreSQL through Prisma 7.

## Setup

```bash
docker compose up -d                     # from the repo root: starts Postgres 17
cp apps/api/.env.example apps/api/.env
pnpm install                             # also runs `prisma generate`
pnpm --filter @mail-budget/api db:migrate
pnpm --filter @mail-budget/api dev       # http://localhost:4000
```

`GET /health` returns `{"status":"ok","database":"up"}` when the database is reachable, else 503.

## Environment

Validated with Zod at startup (`src/config/env.ts`); the app won't start if a value is missing or wrong.

| Variable | Default | |
|---|---|---|
| `DATABASE_URL` | — | `postgresql://user:pass@host:5432/db` |
| `PORT` | `4000` | |
| `WEB_ORIGIN` | `http://localhost:3000` | Allowed CORS origin |
| `NODE_ENV` | `development` | |

## Database

| Command | What it does |
|---|---|
| `pnpm db:migrate` | Create a migration from schema changes and apply it (dev) |
| `pnpm db:deploy` | Apply pending migrations (CI / production) |
| `pnpm db:generate` | Regenerate the Prisma client into `src/generated/prisma` |
| `pnpm db:reset` | Drop the database and re-apply every migration |
| `pnpm db:studio` | Browse data in Prisma Studio |

The schema is `prisma/schema.prisma`. Conventions: UUIDv7 ids, snake_case tables and
columns, `timestamptz`, and every publication-owned row is deleted with its publication.
Inject `PrismaService` anywhere; `PrismaModule` is global.

## Tests

```bash
pnpm test        # unit
pnpm test:e2e    # needs Postgres running
```
