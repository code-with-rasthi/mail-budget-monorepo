# Mail Budget API image. Build from the repo root:
#   docker build -f apps/api/Dockerfile -t mail-budget-api .
# Targets:
#   runtime (default) - the API server on port 4000
#   migrate           - applies database migrations (`prisma migrate deploy`) and exits
# Configuration comes from environment variables at run time (see apps/api/.env.example);
# nothing secret is baked into the image.

ARG NODE_VERSION=24

FROM node:${NODE_VERSION}-alpine AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /repo

# Install with only the manifests first so dependency layers stay cached between code changes.
FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc ./
COPY apps/api/package.json apps/api/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter @mail-budget/api... --ignore-scripts

FROM deps AS build
COPY apps/api apps/api
# prisma.config.ts reads DATABASE_URL; generating the client doesn't connect, so a placeholder is enough.
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build pnpm --filter @mail-budget/api run build
# A self-contained copy of the API with production dependencies only.
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm --filter @mail-budget/api deploy --prod --legacy --ignore-scripts /out \
 && cp -r apps/api/dist /out/dist \
 && mkdir -p /out/prisma && cp -r apps/api/prisma/catalog /out/prisma/catalog

# Runs `prisma migrate deploy` against DATABASE_URL. Keeps the dev dependencies the Prisma CLI needs.
FROM build AS migrate
WORKDIR /repo/apps/api
CMD ["pnpm", "exec", "prisma", "migrate", "deploy"]

FROM node:${NODE_VERSION}-alpine AS runtime
ENV NODE_ENV=production PORT=4000
WORKDIR /app
COPY --from=build --chown=node:node /out ./
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/health" >/dev/null || exit 1
CMD ["node", "dist/main.js"]
