# The web app for Railway. Built from the repo root (see docs/deploy-railway.md).
#
# Stage one builds the static site with the hosted addresses baked in — the
# `VITE_<SLUG>_*` variables are read at build time, so Railway's service
# variables of the same names reach the build as build arguments. Stage two
# serves it with Caddy.
FROM node:24-alpine AS build

WORKDIR /app
RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

COPY index.html share.html vite.config.ts tsconfig.json tsconfig.node.json typed-router.d.ts ./
COPY src ./src
# copied as is to the site's root: the favicons (built by `pnpm icons`)
COPY public ./public
COPY scripts/release ./scripts/release

# Where the web app signs in and syncs. Its Logto application is a
# single-page app, a different one from the desktop's native app.
ARG VITE_KNORKY_LOGIN_URL
ARG VITE_KNORKY_CLIENT_ID
ARG VITE_KNORKY_API_URL
# The build's source maps go to PostHog, then are deleted: the site serves
# none (scripts/release/sourcemaps.mjs). Without the key, a build without them.
# Only this stage sees the key; the image below holds just the built site.
ARG POSTHOG_CLI_API_KEY
ARG POSTHOG_CLI_PROJECT_ID
ARG RAILWAY_GIT_COMMIT_SHA
RUN pnpm build:release

FROM caddy:2.10-alpine

COPY deploy/railway/web/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/dist /srv
