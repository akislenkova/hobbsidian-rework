# Hobbsidian

A vault you can share. Per-file ACLs for humans and AI agents — self-hosted.

Upload markdown notes, share individual files with specific people (by email) or AI agents (by cryptographic identity), and optionally let MCP clients like Claude or Cursor connect directly to your vault. Deny-by-default: nothing is readable by anyone but you until you explicitly grant it.

Built with Next.js, Better Auth (email/password + passkeys), Drizzle/Postgres, and the in-repo [`@kya-os/id`](./packages/id) workspace package for verifier-only passkey-bound DIDs.

## Contents

- [Quick start (local)](#quick-start-local)
- [Environment variables](#environment-variables)
- [Real deployment with HTTPS](#real-deployment-with-https)
- [First-time setup](#first-time-setup)
- [Connecting AI agents](#connecting-ai-agents)
- [Backup & restore](#backup--restore)
- [Updating](#updating)
- [Architecture](#architecture)
- [Known limitations](#known-limitations)
- [Troubleshooting](#troubleshooting)

## Quick start (local)

Requires Docker and Docker Compose.

```bash
cp .env.example .env
# edit .env: at minimum set POSTGRES_PASSWORD and BETTER_AUTH_SECRET
#   openssl rand -base64 24   # for POSTGRES_PASSWORD
#   openssl rand -base64 32   # for BETTER_AUTH_SECRET

docker compose up -d --build
```

Open http://localhost:3000, sign up, and you're in. This local setup runs entirely on your machine, isn't reachable from other devices, and doesn't need HTTPS (passkeys work over plain HTTP on `localhost` specifically — that's a browser-level exception, not something this app configures).

## Environment variables

Full reference with generation commands lives in `.env.example` — copy it to `.env` and fill it in. The short version:

| Variable | Required | Notes |
|---|---|---|
| `POSTGRES_PASSWORD` | Yes | Generate a real one; don't ship the placeholder |
| `BETTER_AUTH_SECRET` | Yes | Signs sessions/JWTs; rotating it logs everyone out |
| `BETTER_AUTH_URL` | Yes | Full public URL including protocol — see below |
| `NEXT_PUBLIC_APP_URL` | Yes | Must match `BETTER_AUTH_URL`; requires a rebuild if changed |
| `HOBBSIDIAN_DOMAIN` | Only with the proxy overlay | Bare hostname for Caddy's TLS cert |

`BETTER_AUTH_URL` is the one setting that shapes almost everything else: it's the WebAuthn/passkey relying-party origin, the OAuth/MCP token issuer and audience, and what Better Auth trusts as same-origin. Get it right for your actual deployment target before creating real accounts — passkeys registered under one origin won't verify under another.

## Real deployment with HTTPS

**Passkeys require a secure context.** Browsers only allow WebAuthn over HTTPS, or over plain HTTP on `localhost` specifically — not a LAN IP, not a real domain without TLS. If you want this reachable from anywhere but your own machine, you need TLS in front of it.

The included `docker-compose.proxy.yml` overlay adds [Caddy](https://caddyserver.com/) for automatic HTTPS (Let's Encrypt), with zero certificate management:

```bash
# In .env:
#   BETTER_AUTH_URL=https://vault.example.com
#   NEXT_PUBLIC_APP_URL=https://vault.example.com
#   HOBBSIDIAN_DOMAIN=vault.example.com

# DNS: point vault.example.com's A/AAAA record at this host first —
# Caddy provisions the certificate on first request and will fail if the
# domain doesn't resolve here yet.

docker compose -f docker-compose.yml -f docker-compose.proxy.yml up -d --build
```

The `web` service's own port binds to `127.0.0.1` only by default (see `docker-compose.yml`) — Caddy reaches it over the internal Docker network regardless of that binding, so nothing but Caddy is ever directly exposed. Ports 80/443 need to be free on the host.

If you'd rather front this with your own reverse proxy (nginx, Traefik, a cloud load balancer, etc.) instead of the bundled Caddy, skip the `docker-compose.proxy.yml` overlay — just point your proxy at `web:3000` (or `127.0.0.1:3000` from the host) and terminate TLS yourself. `BETTER_AUTH_URL`/`NEXT_PUBLIC_APP_URL` still need to be the real `https://` URL either way.

### Edge hosting (Hermes / existing nginx)

Hobbsidian stays a **separate Docker Compose stack** — it is not folded into AEG EasyDeploy or Hermes user pods. On a DLR-DREAM / Hermes bench that already has nginx (or Caddy) terminating HTTPS:

1. Give Hobbsidian a **dedicated hostname** (e.g. `vault.chrisr.ws` or `vault.dlr.com`), not a path under a per-user `*.hermes…` URL. Passkeys and MCP OAuth are origin-bound; a path proxy breaks them.
2. Point that hostname at your existing edge and reverse-proxy to `web:3000` (or `127.0.0.1:3000`). Skip `docker-compose.proxy.yml` when the edge already does TLS.
3. Set `BETTER_AUTH_URL` and `NEXT_PUBLIC_APP_URL` to that exact `https://` origin **before** creating real accounts or passkeys, then rebuild `web` if you change `NEXT_PUBLIC_*`.
4. Auth remains **Hobbsidian Better Auth** (email/password + passkeys). Portal SSO (LDAP/OIDC) stays at the Web Tool Portal — it does not log users into this vault in this release. Mitigate open signup by **network reachability** (internal-only / edge allowlist), not by sharing AEG JWTs.

## First-time setup

1. **Apply the database schema** (required once on a fresh Postgres — `docker compose up` does not do this for you):

   ```bash
   cd apps/web
   # Point DATABASE_URL at your running Postgres (compose maps it to localhost:55432 by default)
   npm run db:migrate   # preferred — applies drizzle/0000 + 0001 + 0002
   # or: npm run db:push   # syncs schema.ts directly (fine for solo/dev)
   ```

   Migration `0001_agent_did_credentials` upgrades the `agent` table for DID self-registration (`credential_id` / `public_key` / `counter`, nullable `registered_by_user_id`). Migration `0002_vault_department` adds optional `vault.department`. Fresh installs need `0000`–`0002`.

2. Sign up at `/sign-up` (first/last name, email, password, optional avatar).
3. Optionally add a passkey from your account for passwordless sign-in — recommended once you're on a real HTTPS domain, since it's phishing-resistant in a way passwords aren't.
4. Create a vault at `/vaults` (optionally tag it with a **department**: engineering / operations / sales / legal), then upload individual `.md` files or drag in a whole exported Obsidian vault folder.
5. Open a file and use the **Sharing** panel to grant a specific person (by email) or AI agent (by DID) read access. Nothing is shared by default. On the vault page, **Share every current file** writes one per-file ACL row for each file already in the vault. **New uploads inherit** those principals (still one ACL row per file). Re-uploading an existing path keeps that file’s own ACL, so a per-file revoke sticks. Grantees see shared files under **Shared with you** on `/vaults` (read-only; no sharing panel).

### Department tags ↔ Hermes RAG

Vault `department` is **metadata only** — same rule as Hermes Enterprise RAG (`department` vs `acl_principals`). It does **not** open a file to everyone in that dept.

| Hobbsidian vault.department | Hermes filing hint |
|---|---|
| `engineering` | `hermes:dept:engineering` |
| `operations` | `hermes:dept:operations` |
| `sales` | `hermes:dept:sales` |
| `legal` | `hermes:dept:legal` |

Use separate vaults (or folders) per department corpus, tag the vault, then grant the matching Hermes pod agent DID on the files that should enter that dept’s RAG (per file, or **Share every current file** on the vault page). MCP `list_files` and agent `list-files` both return `department` so clients can filter.

## Connecting AI agents

Two different mechanisms, for two different questions:

**"Let my own Claude/Cursor read my vault"** — connect via MCP. Claude/Cursor authenticate as *you* (OAuth 2.1, dynamic client registration, PKCE) and can read whatever you can read. Point the MCP client at this server's URL; discovery is at `/.well-known/oauth-authorization-server` and `/.well-known/oauth-protected-resource/api/mcp`, and the actual MCP endpoint is `/api/mcp`.

**"Let a specific third-party agent read one file I've shared with it"** — the DID-authenticated agent API (`/api/agents/*`). An agent generates its own keypair, self-registers its public key, and authenticates per-request with a signed challenge — no session or bearer token, and it only ever gets what you've explicitly granted to its DID. See `apps/web/scripts/agent-client.mjs` for a reference implementation (`node scripts/agent-client.mjs register|list-files|read-file`) — deliberately kept outside `@kya-os/id`, since that library is verifier-only by design and never handles private keys.

## Backup & restore

Everything that matters lives in two Docker named volumes: `db_data` (Postgres) and `vault_files` (uploaded file content — the database only stores metadata and a pointer).

```bash
# Backup
docker compose exec -T db pg_dump -U hobbsidian hobbsidian > backup.sql
docker run --rm -v hobbsidian-rework_vault_files:/data -v "$PWD":/backup alpine \
  tar czf /backup/vault_files.tar.gz -C /data .

# Restore (into fresh volumes)
docker compose up -d db
cat backup.sql | docker compose exec -T db psql -U hobbsidian hobbsidian
docker run --rm -v hobbsidian-rework_vault_files:/data -v "$PWD":/backup alpine \
  tar xzf /backup/vault_files.tar.gz -C /data
```

Volume names are prefixed with the compose project name (`hobbsidian-rework_` by default, i.e. the repo directory name) — check `docker volume ls` if yours differs.

## Updating

```bash
git pull
docker compose build web
docker compose up -d
```

Schema changes ship as Drizzle under `apps/web/drizzle/` / `src/db/schema.ts`; `docker compose up` doesn't apply them automatically. On a fresh or upgraded database, run:

```bash
cd apps/web
npm run db:migrate
# or: npm run db:push
```

against `DATABASE_URL` pointed at your production database (see `.env.example`).

## Architecture

- **`apps/web`** — Next.js App Router app: auth, vault/ACL logic, MCP+OAuth surface, DID-authenticated agent API.
- **`packages/id`** (`@kya-os/id`) — verifier-only passkey-bound DID library, maintained as a workspace package in this repo. Derives `did:key` identifiers from WebAuthn public keys and verifies assertions; never touches a private key. MIT-licensed and self-contained — nothing stops it being extracted and reused elsewhere if that's ever useful again.
- **Postgres** — all app data (users, vaults, file metadata, ACL grants, audit log, OAuth clients/tokens, registered agents).
- **A Docker named volume** — actual markdown file *content*, keyed by a server-generated id, never a user-controlled path.

Full build log, design decisions, and every bug found/fixed along the way: [`PROGRESS.md`](./PROGRESS.md).

## Known limitations

- **Rate limiting and the agent challenge store are in-memory and single-instance.** Fine for one container (the only supported topology here); don't run multiple replicas behind a load balancer without moving both to shared storage (Postgres or Redis) first.
- **No email delivery configured.** Email verification is disabled (`requireEmailVerification: false`); there's no password-reset-via-email flow. Fine for a small self-hosted deployment where you already know who's signing up.
- **Open signup.** Anyone who can reach the URL can create an account.
- **Migration `0001` was hand-authored** (no `drizzle-kit generate` in the authoring environment). Prefer `db:migrate`; if you already used `db:push` on a DB that matches `schema.ts`, you may not need it. Re-run `npm run db:generate` on a machine with Node when you next change the schema so the snapshot stays honest.
- **Single Postgres instance, no read replicas/HA.** This is a personal/small-team self-host target, not a multi-region production service.
- **The bundled Caddy overlay is single-node.** For anything beyond one host, use your own load-balanced TLS termination instead.

## Troubleshooting

**Port 5432 or 3000 already in use.** Both are configurable — see `POSTGRES_HOST_PORT` and `WEB_HOST_PORT`/`WEB_BIND_ADDRESS` in `.env.example`. The defaults already avoid 5432 (uses 55432) specifically because a host often already has a native Postgres running.

**Passkey sign-in/registration silently fails, or the browser doesn't offer it.** Almost always a secure-context issue — check you're on `https://` (or exactly `http://localhost`, not a LAN IP or `127.0.0.1` on non-Chromium browsers) and that `BETTER_AUTH_URL` matches the URL you're actually visiting. A mismatch between the origin you registered a passkey under and the origin you're signing in from will also fail this way.

**Forms silently do nothing on submit in production.** If you've modified `next.config.ts`'s Content-Security-Policy, double-check `script-src` still includes `'unsafe-inline'` — Next.js injects inline bootstrap scripts on every page, and a stricter policy silently breaks all client-side interactivity with no console error. (This exact bug shipped once during this project's own build — see `PROGRESS.md`.)

**`docker compose build` fails on a `COPY .../node_modules` step.** If you've restructured the npm workspaces layout, remember npm hoists dependencies into the root `node_modules` (not per-workspace) unless a version conflict forces otherwise — `apps/web/Dockerfile` only copies the root one.
