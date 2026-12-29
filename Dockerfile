FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS base

ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
# Keep in sync with packageManager in package.json: corepack runs that version inside /app
RUN corepack enable && corepack prepare pnpm@10.29.3 --activate

WORKDIR /app

FROM base AS builder

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./

# postinstall copies hb-auth assets into public/auth/assets, so it must run before the build
RUN pnpm install --frozen-lockfile

COPY . .

RUN pnpm run build

FROM base AS prod-deps

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./

# Scripts skipped: postinstall only feeds public/, which is already baked into dist/client
RUN pnpm install --prod --frozen-lockfile --ignore-scripts

FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS runner

WORKDIR /app

RUN addgroup -S -g 1001 nodejs && \
    adduser -S -D -H -u 1001 -G nodejs astro

COPY --from=prod-deps --chown=1001:1001 /app/node_modules ./node_modules
COPY --from=builder --chown=1001:1001 /app/dist ./dist
COPY --from=builder --chown=1001:1001 /app/package.json ./
COPY --from=builder --chown=1001:1001 /app/scripts/start.mjs ./scripts/start.mjs

# Heap cap sized for the 256m container limit (no swap) set by hive-blog-service
ENV HOST=0.0.0.0 \
    PORT=4327 \
    NODE_ENV=production \
    NODE_OPTIONS=--max-old-space-size=192

USER 1001:1001

EXPOSE 4327

# /auth/worker.js answers HEAD without a body and never calls the Hive API
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --start-interval=1s --retries=3 \
    CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||4327)+'/auth/worker.js',{method:'HEAD'}).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]

# start.mjs validates the runtime env before listening
CMD ["node", "./scripts/start.mjs"]
