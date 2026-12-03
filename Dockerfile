# syntax=docker/dockerfile:1

# The CardLens companion server as a container: plan 2026-12-02 Phase 3, cardlens step 2.
# ONE image, two roles: CARDLENS_ROLE=public | owner (deploy/compose.yaml runs one service per
# role on the same SQLite volume). Production is still the NSSM service on server-pc running
# `tsx server/index.ts` in the default role `all`; deploy/RUNBOOK.md has the cutover.
# Nothing here may hold a secret. node:sqlite is built in: no native modules.

ARG NODE_IMAGE=node:24.19.0-alpine3.24

# ---- Build stage: all deps, then esbuild bundles the server and the store tool ----
# The NSSM service runs the TypeScript through tsx; the image runs plain bundled JS instead, so
# the runtime needs neither tsx nor any dev dependency. Packages stay external (installed below).
FROM ${NODE_IMAGE} AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY server/ server/
COPY src/ src/
RUN node_modules/.bin/esbuild server/index.ts server/tools/store-cli.ts \
      --bundle --platform=node --target=node24 --format=esm --packages=external \
      --sourcemap --outdir=dist-server --out-extension:.js=.mjs \
 && test -s dist-server/index.mjs && test -s dist-server/tools/store-cli.mjs

# ---- Production deps only (express, cors, compression, zod; pure JS) ----
FROM ${NODE_IMAGE} AS deps
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund

# ---- Runtime: node, the bundle, production node_modules. No npm, no sources. ----
FROM ${NODE_IMAGE} AS runtime

LABEL org.opencontainers.image.source="https://github.com/vekbui96/cardlens" \
      org.opencontainers.image.description="CardLens companion server (public and owner roles)"

# Package managers are not needed at runtime. Fixed non-root user 10001 (compose `user:`).
# /data (cardlens.db + binder images, irreplaceable) and /cache (rebuildable catalog caches) are
# the only writable paths; /index (the card index, owner only) is mounted read-only.
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx \
           /usr/local/bin/corepack /opt/yarn-* /usr/local/bin/yarn /usr/local/bin/yarnpkg \
 && addgroup -S -g 10001 app \
 && adduser -S -D -H -u 10001 -G app -s /sbin/nologin app \
 && mkdir -p /data /cache /index \
 && chown 10001:10001 /data /cache

WORKDIR /app
# package.json carries "type": "module".
COPY --chown=root:root package.json ./
COPY --from=deps --chown=root:root /src/node_modules/ node_modules/
COPY --from=build --chown=root:root /src/dist-server/ dist-server/

# Container layout. The role is NOT set here: compose sets it per service, and an image run
# without one is `all` (both halves in one process, as the NSSM service runs today).
# CARDLENS_STORE=sqlite: a container only ever runs after the SQLite cutover.
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8787 \
    CARDLENS_STORE=sqlite \
    CARDLENS_DB=/data/cardlens.db \
    COLLECTION_FILE=/data/collection.json \
    BINDERS_FILE=/data/binders.json \
    SHARES_FILE=/data/shares.json \
    BINDER_IMAGES_DIR=/data/binder-images \
    PRINTINGS_DIR=/cache/printings \
    SEALED_DIR=/cache/sealed \
    CATALOG_PRICES_DIR=/cache/catalog-prices \
    CARD_INDEX_DIR=/index \
    RECOGNITION_URL=http://recognition:8200

USER 10001:10001
EXPOSE 8787
VOLUME ["/data", "/cache"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]

# Exec form: node is PID 1 and gets SIGTERM (server/index.ts closes the listener and exits).
ENTRYPOINT ["node", "--enable-source-maps", "dist-server/index.mjs"]
