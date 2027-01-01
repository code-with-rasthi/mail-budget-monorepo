# Publinn web app image (dashboard, editors and public sites). Build from the repo root:
#   docker build -f apps/web/Dockerfile -t mail-budget-web \
#     --build-arg NEXT_PUBLIC_API_URL=https://api.mailbudget.app .
# NEXT_PUBLIC_* values are inlined into the browser code at build time, so they are build
# arguments, not run-time settings: build one image per environment.

ARG NODE_VERSION=24

FROM node:${NODE_VERSION}-alpine AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH COREPACK_ENABLE_DOWNLOAD_PROMPT=0 NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /repo

# Install with only the manifests first so dependency layers stay cached between code changes.
FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc ./
COPY apps/web/package.json apps/web/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter @mail-budget/web...

FROM deps AS build
ARG NEXT_PUBLIC_API_URL=http://localhost:4000
ARG NEXT_PUBLIC_SITE_DOMAIN=mailbudget.app
# Empty hides the Automations screens, "api" shows them (docs/automations.md).
ARG NEXT_PUBLIC_AUTOMATIONS=
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL NEXT_PUBLIC_SITE_DOMAIN=$NEXT_PUBLIC_SITE_DOMAIN \
    NEXT_PUBLIC_AUTOMATIONS=$NEXT_PUBLIC_AUTOMATIONS
COPY apps/web apps/web
RUN pnpm --filter @mail-budget/web run build

FROM node:${NODE_VERSION}-alpine AS runtime
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /app
# The standalone server mirrors the repo layout (outputFileTracingRoot is the repo root).
COPY --from=build --chown=node:node /repo/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=node:node /repo/apps/web/public ./apps/web/public
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/" >/dev/null || exit 1
CMD ["node", "apps/web/server.js"]
