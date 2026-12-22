# syntax=docker/dockerfile:1@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
# check=skip=SecretsUsedInArgOrEnv;error=true

FROM oven/bun:1.5.0-alpine@sha256:7e147893b5d516a55e86dddb9e2613c9ff255533f43d88ae870f5fc86e897645 AS base

# Install dependencies
FROM base AS deps
WORKDIR /app
COPY package.json bun.lock ./
RUN --mount=type=cache,id=s/ef8993ce-cfd2-4811-8cd1-005564b52ee4-/root/.bun/install/cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile --ignore-scripts

# Build the app
FROM base AS builder
WORKDIR /app
ARG SESSION_SECRET
ARG DISCORD_BOT_TOKEN
ARG DISCORD_GUILD_ID
ARG DISCORD_CHANNEL_ID
ARG LAST_FM_API_KEY
ARG ANTHROPIC_API_KEY
ARG DATABASE_PUBLIC_URL
ARG NEXT_SERVER_ACTIONS_ENCRYPTION_KEY
ARG RAILWAY_ENVIRONMENT_ID
ARG RAILWAY_ENVIRONMENT_NAME
COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Use cache mount for Next.js build cache, then copy it out of the
# mount so it's available in the layer for the runner stage. The
# Turbopack cache is build-only and would just bloat the image.
# Keyed by environment, since PR previews building into one cache corrupt it.
# Builds can't reach the private network that the app has its DATABASE_URL on.
RUN --mount=type=cache,id=s/ef8993ce-cfd2-4811-8cd1-005564b52ee4-${RAILWAY_ENVIRONMENT_ID}-/app/.next/cache,target=/app/.next/cache \
    DATABASE_URL="${DATABASE_PUBLIC_URL}?sslmode=require" bun run build && \
    cp -r /app/.next/cache /app/.next/build-cache && \
    rm -rf /app/.next/build-cache/turbopack

# Compile the server to machine code. In place, modules keep their paths on disk, so Next still
# writes its caches under .next: this stage's /app has to match the runner's.
FROM base AS compiler
WORKDIR /app
COPY --from=builder /app/.next/standalone ./
# The build has type checked already, and standalone leaves out the packages' types.
RUN echo '{"compilerOptions":{"noCheck":true,"allowImportingTsExtensions":true}}' > tsconfig.json && \
    bun compile ./server.js ".next/server/**/*.js" cache-handler/index.ts app/lib/postgres.ts \
    --compile-in-place --outfile server

# Production server
FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production

# Set the correct permission for prerender cache
RUN mkdir .next && chown bun:bun .next

COPY --from=compiler --chown=bun:bun /app ./
COPY --from=builder --chown=bun:bun /app/.next/static ./.next/static
COPY --from=builder --chown=bun:bun /app/.next/build-cache ./.next/cache

USER bun

EXPOSE 3000

ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

CMD ["./server"]
