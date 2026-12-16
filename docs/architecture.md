# nomi architecture

Mobile-first, self-hosted, multi-user expense tracker PWA. UI text is Turkish, currency is TRY, code identifiers are English. This document is the contract for all work packages.

## Stack

- npm workspaces: `apps/server`, `apps/web`, `packages/shared`. TypeScript strict everywhere. Node 22.
- Server: Fastify, Zod, Drizzle with SQL migrations, SQLite (WAL).
- Web: React, Vite, TanStack Query, Tailwind, `vite-plugin-pwa`, Recharts (lazy-loaded on the statistics route).
- Tests: Vitest. Lint: ESLint.
- Deployment: one Docker Compose service, `app` (API + static files, one origin, no CORS). HTTPS is terminated by the user's own Cloudflare Tunnel; no bundled reverse proxy.

## Database and encryption

- Relational, not time-series: data is small, editable and relational.
- Whole database encrypted with `better-sqlite3-multiple-ciphers`, aliased as `better-sqlite3` so Drizzle uses it.
- Random 256-bit key read from a secret file outside the data volume. Opening without the correct key must fail.
- Accepted limit: root on the running server can read the key. Losing the key loses all data.
- All SQL lives in repository modules to keep a later PostgreSQL migration contained.
- `PRAGMA foreign_keys=ON`, `journal_mode=WAL`.

## Schema

```sql
users(id PK, username UNIQUE COLLATE NOCASE, password_hash,
  timezone DEFAULT 'Europe/Istanbul', currency DEFAULT 'TRY', created_at, disabled_at)

sessions(id PK, user_id FK, gen INT, gen_confirmed_at, expires_at,
  revoked_at, created_at, last_seen_at, user_agent)           INDEX(user_id)

categories(user_id FK, id, name, color, sort_order,
  kind CHECK(kind IN ('spending','investment')),
  PK(user_id,id), UNIQUE(user_id,name))

expense_types(user_id, id, category_id, name, icon, sort_order, archived_at,
  PK(user_id,id), UNIQUE(user_id,name),
  FK(user_id,category_id) -> categories ON DELETE RESTRICT)

expenses(user_id, id /*client UUID*/, type_id,
  amount_minor INTEGER CHECK(amount_minor > 0),
  occurred_at INTEGER /*UTC ms*/, local_date TEXT /*YYYY-MM-DD*/,
  note, created_at, updated_at,
  PK(user_id,id), FK(user_id,type_id) -> expense_types ON DELETE RESTRICT)
  INDEX(user_id, local_date)
  INDEX(user_id, type_id, local_date)
  INDEX(user_id, occurred_at DESC, id)

monthly_incomes(user_id FK, month /*YYYY-MM*/, amount_minor, PK(user_id,month))
```

- Money is integer kuruş, never floats. Display with `Intl.NumberFormat('tr-TR')`.
- The server derives `local_date` from `occurred_at` and the user's timezone on write. Weeks start Monday.
- Expenses store the type only. Category totals are always computed through types, so moving a type regroups its history.
- Deleting a type: hard-delete if unused, otherwise archive. A category is deletable only when empty.
- Salary: one amount per month, carried forward until changed.
- Isolation: every repository function takes `userId` first; another user's id returns 404.

Seed per user:

| Category | kind | Types |
|---|---|---|
| Yeme İçme | spending | Yemek, Abur cubur |
| Ulaşım ve Seyahat | spending | Ulaşım, Konaklama |
| Dijital | spending | Yapay zeka, Sunucu, Telefon |
| Kişisel ve Sosyal | spending | Kişisel, Eğlence, Hediye |
| Yatırım | investment | Altın, Borsa |

Investment is reported separately and excluded from spending totals.

## Auth

- Access token: 10-minute HS256 JWT (`sub`, `sid`, `gen`), kept in JS memory, sent as Bearer. Each request checks the session row, so revocation is immediate.
- Refresh token: cookie chosen by the scheme of the validated `Origin`. https: `__Secure-nomi_rt`; `HttpOnly; Secure; SameSite=Strict; Path=/api/auth; Max-Age=7d`. http: `nomi_rt` with the same attributes but no `Secure` (browsers drop Secure cookies on plain http, so the session would die on every reload). Refresh and logout read only the cookie of the request's scheme, so a cookie planted over http is never usable on https; clearing (logout, failed refresh, revoking the current session) targets the same variant.
- Every refresh sets `expires_at = now + 7d` and reissues the cookie. No absolute cap. Refresh on cold start, and on resume when the access token has expired.
- Refresh token value is `sid.gen.HMAC(REFRESH_KEY, sid|gen)`. After checking MAC, expiry and revocation, in one transaction:
  1. `gen == current`: increment, clear `gen_confirmed_at`, return the new token.
  2. `gen == current - 1` and current is unconfirmed, or was confirmed under 60 s ago: return the same current token without advancing.
  3. Otherwise: reuse. Revoke the session.
- Current gen is confirmed when an API call first uses an access JWT carrying it.
- Client wraps refresh in `navigator.locks`. Only a definitive 401 from refresh leads to login; network errors and 5xx never do.
- Same-origin check on `/api/auth/*`: the host:port of `Origin` must equal the raw `Host` header (case-insensitive, default ports normalised; scheme not compared because TLS may end at a tunnel; `X-Forwarded-Host` is never used). `null`, malformed and non-http(s) origins get 403 `FORBIDDEN`; a missing `Origin` is allowed only for GET/HEAD. So any address works (localhost, LAN IP, Tailscale, tunnel domain) and cross-site requests are blocked. `PUBLIC_ORIGIN` is optional: one extra exactly-matched origin for proxies that rewrite `Host`.
- Plain http sends the password and session unencrypted: suitable for trusted networks or Tailscale only. Installing as an app and offline use (service worker) need https; the web app tolerates insecure contexts (no `navigator.locks`, `crypto.randomUUID`, service worker). Strict CSP, no third-party scripts.
- argon2id (`@node-rs/argon2`, 19 MiB, t=2, p=1 or stronger), 12-character minimum, dummy verify for unknown usernames.
- Login rate limits per IP and per username, with backoff instead of lockout.
- Password change revokes other sessions. Sessions can be listed and revoked.
- No registration endpoint. A CLI creates users (with seed data) and resets passwords.

## Entry and offline

- `/` is the entry screen: amount, in-app keypad with comma, all active types as a 4-column tile grid, `Harcama ekle`. Flow: amount, tap type, tap button.
- Fixed user-defined type order, nothing preselected, no search or dropdown. Time defaults to now (`Şimdi` chip); note optional and collapsed.
- After saving: clear the form, show a `Geri al` toast and today's total.
- Fits 360x640 without scrolling. Desktop: centred panel, digit keys and Enter work.
- Outbox: write to IndexedDB first, then send. Flush on open, on `online`, after refresh. Same UUID and payload returns the existing row; a different payload returns 409.
- Undo removes an unsent item; if a send was attempted, queue a DELETE after the create.
- Outbox items are tagged by user, survive session expiry, and logout warns if any are unsent.
- Entry renders from cached types before refresh completes. The service worker caches the app shell only, never API responses.

## API

```
GET    /api/health
POST   /api/auth/login | refresh | logout
POST   /api/auth/password
GET    /api/auth/sessions          DELETE /api/auth/sessions/:id
GET    /api/me                     PATCH  /api/me
GET|POST /api/categories           PATCH|DELETE /api/categories/:id
GET|POST /api/types                PATCH|DELETE /api/types/:id
GET    /api/expenses?from&to&typeIds&categoryIds&cursor
POST   /api/expenses               PATCH|DELETE /api/expenses/:id
GET    /api/incomes                PUT    /api/incomes/:month
GET    /api/stats/series?from&to&bucket=day|week|month&groupBy=none|type|category&ids
GET    /api/stats/compare?month&groupBy=type|category
GET    /api/stats/salary?month
```

- `series` fills empty buckets with zero.
- `compare` for the current month uses days 1..N against days 1..N of last month (clamped to month length) and the average of the previous 3 months over the same days; a finished month is compared as a full month against full previous months. The average only covers months not earlier than the month of the user's first expense (`averageMonths`, 0-3). Return amounts and percentages; mark "new" when the earlier value is zero.

## Statistics tabs

1. Özet: today, this week, this month, change from last month, daily bars, top areas.
2. Karşılaştır: up to 5 types or categories, day/week/month, ranked increases and decreases.
3. Maaşım nereye gitti: salary split into spending by category, investment and remainder. Handles overspending and missing salary.
4. Harcamalar: expenses with date and time, grouped by day with daily totals, filterable and editable.

## Deployment and releases

- Development machine is for testing only. Production is another machine behind a Cloudflare Tunnel.
- Configuration via `.env`: host port, bind address (default `127.0.0.1`), public origin (used for the exact `Origin` check), trusted proxy setting. `deploy/env.example` documents all of them (the root `.env.example` is for development).
- Client IP for rate limiting comes from proxy headers only when the trusted proxy setting allows it; otherwise the socket address is used.
- Data and secrets are separate mounts. On first start, with no database present, the app generates missing secrets. If a database exists but its key is missing, it refuses to start and never generates a replacement.
- Pushing a `v*` tag runs GitHub Actions: lint, typecheck, test, build the image, `docker save | gzip`, smoke-test, then publish a GitHub Release.
- Release assets: `docker-compose.yml`, `env.example`, the image `.tar.gz`, and SHA-256 checksums. The compose file references the loaded local image by the release version and never pulls or builds.
- End-user install: download the assets, `docker load`, copy `env.example` to `.env`, `docker compose up -d`, create a user with the CLI. No source checkout needed.

## Backups

Daily encrypted snapshot, 14 daily and 6 monthly kept, copied off the server. A snapshot must be unreadable without the key. The key is never stored beside backups.
