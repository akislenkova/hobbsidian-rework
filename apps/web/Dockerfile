# syntax=docker/dockerfile:1
FROM node:24-alpine AS base
WORKDIR /repo

FROM base AS deps
COPY package.json ./
COPY apps/web/package.json apps/web/package.json
COPY packages/id/package.json packages/id/package.json
RUN npm install --workspaces --include-workspace-root

FROM base AS build
# npm workspaces hoists everything into the root node_modules (with
# symlinks for workspace-local packages like @kya-os/id) unless a version
# conflict forces a nested install — neither apps/web nor packages/id gets
# its own node_modules here, so only the root one needs copying.
COPY --from=deps /repo/node_modules ./node_modules
COPY . .
RUN npm run build --workspace=@kya-os/id
ENV NEXT_TELEMETRY_DISABLED=1
# `next build` evaluates src/lib/auth.ts at the module level (for route
# analysis) even for routes that end up statically prerendered, and that
# module eagerly constructs a DB client and reads BETTER_AUTH_SECRET/URL —
# so these must be *set* at build time, even though nothing at build time
# actually connects to Postgres (the driver connects lazily on first query,
# and no build-time code path issues one). The real values are supplied at
# container runtime via docker-compose.yml's `environment:` block instead;
# NEXT_PUBLIC_APP_URL is the one exception that must match the real
# deployment URL, since Next.js inlines NEXT_PUBLIC_* into the client
# bundle at build time and can't be overridden at runtime — override it
# with `docker compose build --build-arg NEXT_PUBLIC_APP_URL=https://your-domain`
# if not serving on localhost:3000.
ARG NEXT_PUBLIC_APP_URL=http://localhost:3000
ENV NEXT_PUBLIC_APP_URL=${NEXT_PUBLIC_APP_URL}
ENV DATABASE_URL=postgres://placeholder:placeholder@localhost:5432/placeholder
ENV BETTER_AUTH_SECRET=placeholder-build-time-only-not-used-to-sign-anything
ENV BETTER_AUTH_URL=${NEXT_PUBLIC_APP_URL}
RUN npm run build --workspace=web

FROM base AS runner
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
RUN addgroup -S nodejs && adduser -S nextjs -G nodejs
# docker-compose.yml mounts a named volume at this exact path
# (VAULT_STORAGE_DIR=/data/vault-files) — Docker seeds a *fresh* named
# volume with whatever's already at that path in the image, ownership
# included, on first mount. Without this, a brand new volume inherits root
# ownership (Docker's default for an unseeded mount point) while the
# app runs as the unprivileged `nextjs` user below, and every file upload
# fails with EACCES. Caught by actually running the built image against a
# fresh volume and trying to upload a file, not by anything short of that.
RUN mkdir -p /data/vault-files && chown -R nextjs:nodejs /data/vault-files
COPY --from=build /repo/apps/web/public ./apps/web/public
COPY --from=build --chown=nextjs:nodejs /repo/apps/web/.next/standalone ./
COPY --from=build --chown=nextjs:nodejs /repo/apps/web/.next/static ./apps/web/.next/static
USER nextjs
EXPOSE 3000
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
CMD ["node", "apps/web/server.js"]
