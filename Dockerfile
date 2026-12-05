# syntax=docker/dockerfile:1@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
# check=skip=SecretsUsedInArgOrEnv;error=true

FROM node:26.14.0-alpine@sha256:454d0b047f8c94058fee4e5c4c05c6ff84eb61989321c334cbb6f343f295a9eb AS base

# Install dependencies
FROM base AS deps
RUN apk add --no-cache libc6-compat
COPY --from=ghcr.io/pnpm/pnpm:12.26.0-alpine@sha256:27ec6758679a25d204f28b9748be32bfc94c9267f19ca69d29f423bb55bdc58d /opt/pnpm /opt/pnpm
ENV PATH=/opt/pnpm:$PATH
WORKDIR /app
COPY package.json pnpm-lock.yaml ./

# Cache the pnpm store and pnpm's metadata, which remembers verified lockfile entries.
# The base image already has the Node that devEngines.runtime pins.
RUN --mount=type=cache,id=s/ef8993ce-cfd2-4811-8cd1-005564b52ee4-/root/.local/share/pnpm/store,target=/root/.local/share/pnpm/store \
    --mount=type=cache,id=s/ef8993ce-cfd2-4811-8cd1-005564b52ee4-/root/.cache/pnpm,target=/root/.cache/pnpm \
    pnpm i --frozen-lockfile --ignore-scripts --no-runtime

# Build the app
FROM base AS builder
WORKDIR /app
# Next compiles the Go route handlers into one static binary, which the runner needs no Go for.
COPY --from=golang:1.27.4-alpine@sha256:70bd7ddea8b6cbe5d6943cde279d6b67feb10cc924fb9100d1d8757c1575b280 /usr/local/go /usr/local/go
ENV PATH=/usr/local/go/bin:$PATH
ARG SESSION_SECRET
ARG DISCORD_BOT_TOKEN
ARG DISCORD_GUILD_ID
ARG DISCORD_CHANNEL_ID
ARG LAST_FM_API_KEY
ARG ANTHROPIC_API_KEY
ARG TURSO_DATABASE_URL
ARG TURSO_AUTH_TOKEN
ARG NEXT_SERVER_ACTIONS_ENCRYPTION_KEY
ARG RAILWAY_ENVIRONMENT_ID
ARG RAILWAY_ENVIRONMENT_NAME
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# A tab still running an older deploy's JS then reloads instead of crashing on navigation.
ARG RAILWAY_GIT_COMMIT_SHA
ENV NEXT_DEPLOYMENT_ID=${RAILWAY_GIT_COMMIT_SHA}

# Use cache mount for Next.js build cache, then copy it out of the
# mount so it's available in the layer for the runner stage. The
# Turbopack cache is build-only and would just bloat the image.
# Keyed by environment, since PR previews building into one cache corrupt it.
RUN --mount=type=cache,id=s/ef8993ce-cfd2-4811-8cd1-005564b52ee4-${RAILWAY_ENVIRONMENT_ID}-/app/.next/cache,target=/app/.next/cache \
    --mount=type=cache,id=s/ef8993ce-cfd2-4811-8cd1-005564b52ee4-/root/.cache/go-build,target=/root/.cache/go-build \
    node --run build && \
    cp -r /app/.next/cache /app/.next/build-cache && \
    rm -rf /app/.next/build-cache/turbopack

# Production server
FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production

RUN addgroup --system --gid 1001 nodejs
RUN adduser --system --uid 1001 nextjs

# Set the correct permission for prerender cache
RUN mkdir .next && chown nextjs:nodejs .next

COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/.next/build-cache ./.next/cache

USER nextjs

EXPOSE 3000

ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

CMD ["node", "server.js"]
