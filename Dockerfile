# syntax=docker/dockerfile:1
# nomi image: API + static web app in one process, Node 22, non-root, production dependencies only.
# Build:  docker build --build-arg VERSION=1.2.3 -t nomi:1.2.3 .
ARG NODE_IMAGE=node:22-bookworm-slim

# ---- build: full dependency set, compiles shared, server and web ----
FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN npm ci
COPY tsconfig.base.json ./
COPY packages packages
COPY apps apps
RUN npm run build

# ---- prod-deps: only what the server needs at runtime ----
# better-sqlite3-multiple-ciphers and @node-rs/argon2 ship prebuilt glibc binaries for amd64 and arm64, so no compiler
# is needed. If a future version stops doing that, add python3 make g++ to this stage only (it is not the final image).
FROM ${NODE_IMAGE} AS prod-deps
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN npm ci --omit=dev --workspace=@nomi/server && npm cache clean --force

# ---- runtime ----
FROM ${NODE_IMAGE} AS runtime
ARG VERSION=dev
LABEL org.opencontainers.image.title="nomi" \
      org.opencontainers.image.description="Self-hosted expense tracker" \
      org.opencontainers.image.version="${VERSION}"
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    DATA_DIR=/data \
    SECRETS_DIR=/secrets \
    BACKUP_DIR=/backups \
    STATIC_DIR=/app/apps/web/dist
WORKDIR /app

COPY --from=prod-deps /app/node_modules ./node_modules
COPY package.json ./
COPY --from=build /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
COPY --from=build /app/apps/server/package.json ./apps/server/package.json
COPY --from=build /app/apps/server/dist ./apps/server/dist
COPY --from=build /app/apps/server/drizzle ./apps/server/drizzle
COPY --from=build /app/apps/web/dist ./apps/web/dist
COPY deploy/nomi /usr/local/bin/nomi

# Empty, node-owned mount points: a fresh named volume inherits this ownership, so no manual chown is needed.
RUN chmod 0755 /usr/local/bin/nomi \
 && mkdir -p /data /secrets /backups \
 && chown node:node /data /secrets /backups \
 && chmod 0700 /secrets /backups
USER node
VOLUME ["/data", "/secrets", "/backups"]
EXPOSE 3000

# No curl in the image: Node's own fetch.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]

# node handles SIGTERM itself (closes connections and the database, then exits); compose adds an init for zombie reaping.
CMD ["node", "apps/server/dist/main.js"]
