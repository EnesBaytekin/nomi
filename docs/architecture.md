# nomi architecture

Mobile-first, self-hosted, multi-user expense tracker PWA. UI text is Turkish, currency is TRY, code identifiers are English. This document is the contract for all work packages.

## Stack

- npm workspaces: `apps/server`, `apps/web`, `packages/shared`. TypeScript strict everywhere. Node 22.
- Server: Fastify, Zod, Drizzle with SQL migrations, SQLite (WAL).
- Web: React, Vite, TanStack Query, Tailwind, `vite-plugin-pwa`, hand-drawn SVG charts (no chart library; lazy-loaded with the statistics route).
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
  kind CHECK(kind IN ('spending','investment','income')),
  PK(user_id,id), UNIQUE(user_id,name))

expense_types(user_id, id, category_id, name, icon, sort_order, archived_at,
  PK(user_id,id), UNIQUE(user_id,name),
  FK(user_id,category_id) -> categories ON DELETE RESTRICT)

expenses(user_id, id /*client UUID*/, type_id,
  amount_minor INTEGER CHECK(amount_minor > 0),
  direction TEXT NOT NULL DEFAULT 'expense' CHECK(direction IN ('expense','income')),
  occurred_at INTEGER /*UTC ms*/, local_date TEXT /*YYYY-MM-DD*/,
  note, created_at, updated_at,
  PK(user_id,id), FK(user_id,type_id) -> expense_types ON DELETE RESTRICT)
  INDEX(user_id, local_date)
  INDEX(user_id, type_id, local_date)
  INDEX(user_id, occurred_at DESC, id)

monthly_incomes(user_id FK, month /*YYYY-MM*/, amount_minor, PK(user_id,month))
```

- `expenses` holds both kinds of entry: `amount_minor` is always positive and `direction` says whether it is an expense or an income. Table and route names stay `expenses`.
- Natural sign: for `spending` and `investment` categories net = sum(expense) - sum(income), which can be negative for a day, month or category (a refund). For `income` categories net = sum(income) - sum(expense). A refund is an income entry on a spending type: it reduces that type and category on the day the refund happened.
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
| Gelir | income | Ek gelir |

Investment is reported separately and excluded from spending totals. Income categories are excluded from both.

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

- `/` is the entry screen, mobile first. Top to bottom: status/toast row, one row with a `Gider | Gelir` switch plus the `Şimdi` and `Not` chips, then the working area, then a full-width submit button (`Gider ekle` / `Gelir ekle`). The working area is two columns: the amount above a keypad of square keys on the left (pinned to the bottom, taking all width the types do not need) and one narrow, tall, vertically scrolling column of type buttons on the right (48px+ rows with icon and full name, coloured by category, a fade at the bottom shows there is more). Flow: amount, tap type, tap button. Fits 360x640 without page scrolling. Desktop: centred panel, digit keys and Enter work.
- Direction decides which types are listed. `Gider`: spending and investment types in the user's order, income-kind types hidden. `Gelir`: income-kind types first, then a small `İade` heading and the other types (an income on a spending type is a refund). A selection survives a switch only if that type is still listed. In `Gelir` mode the amount, toast and button carry a `+` and green colour. After saving the direction returns to `Gider`. An expense never goes on an income-kind type: the entry screen, the outbox dialog (changing a rejected item's type) and the history editor all filter by the same rule (`lib/entryTypes.ts`).
- Fixed user-defined type order, nothing preselected, no search or dropdown. Time defaults to now (`Şimdi` chip); note optional and collapsed.
- After saving: clear the form, show a `Geri al` toast and today's total. Today's total (`lib/todayTotal.ts`) is net spending: expenses minus refunds on spending-kind types, unsent creates included, investment and income-kind types excluded, a missing direction means expense, and a type missing from the catalog counts as spending. It can be negative.
- Outbox: write to IndexedDB first, then send. Flush on open, on `online`, after refresh. Same UUID and payload returns the existing row; a different payload returns 409. The payload includes `direction`; a missing `direction` means `expense`, so outbox items stored before this release replay unchanged.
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
GET    /api/expenses?from&to&direction=expense|income&typeIds&categoryIds&cursor
POST   /api/expenses               PATCH|DELETE /api/expenses/:id
GET    /api/incomes                PUT    /api/incomes/:month
GET    /api/stats/series?from&to&bucket=day|week|month&groupBy=none|type|category&ids&scope=spending|investment|income|all
GET    /api/stats/compare?month&groupBy=type|category
GET    /api/stats/salary?month
GET    /api/stats/bounds
```

- `POST /api/expenses` takes `direction` (default `expense`); `PATCH` takes an optional `direction` with no default, so a note-only edit never changes an income entry. `direction` is part of idempotency payload equality.
- Statistics aggregates are signed safe integers (natural sign above). `scope` is `spending` (default), `investment`, `income`, or `all` (= spending + investment, unchanged meaning). Series restricted by `ids` use each item's natural sign and ignore `scope`.
- `series` fills empty buckets with zero.
- `compare` for the current month uses days 1..N against days 1..N of last month (clamped to month length) and the average of the previous 3 months over the same days; a finished month is compared as a full month against full previous months. The average only covers months not earlier than the month of the user's first expense entry with direction `expense` (`averageMonths`, 0-3). Compare covers spending categories only. Return amounts and percentages; `percent` is null when the base is 0 or negative; "new" (`isNew`) only when the base is exactly 0 and the current value is above 0.
- `salary` returns spending, investment and income categories with a non-zero net (negatives included; totals are summed before zero rows are dropped), `extraIncomeMinor` (net of income categories) and `remainderMinor = salary + extraIncome - spending - investment`. The remainder is null only when the salary is missing and `extraIncomeMinor` is 0 (otherwise a missing salary counts as 0); `overspentMinor = max(0, -remainder)`. Changing a category between spending and investment leaves the remainder unchanged.
- `bounds` returns `{ firstDate }`, the local date of the user's first entry of any direction, or null.

## Navigation and statistics tabs

Bottom navigation: Giriş, Geçmiş, İstatistik, Ayarlar.

All statistics wording is neutral (no second person) and every number is written out next to its bar or point, so nothing depends on colour alone.

Charts use one zoomable `TimeChart` (SVG, `features/stats/timechart`). Data comes from `GET /api/stats/bounds` plus ONE daily series over the whole history (`from = max(firstDate, today - 3659 days)`, only the total or at most 5 chosen ids). Zooming and panning only change the visible window; buckets (day up to 45 visible days, week up to 270, otherwise month) are summed from prefix sums on the client, so they never refetch. Query keys live under the `stats` prefix, so existing invalidation covers them. Gestures: drag and pinch, the +, -, Tümü and arrow buttons, and keys; the mouse pointer is captured on press so a release outside the plot never leaves it stuck; the wheel zooms only after a click in the chart (or with Ctrl), so page scrolling is never trapped.

1. Özet: today, this week, this month and the daily average, plus this month's income (salary + extra income) and remainder or overspending when known; one sentence on the change from last month; a bar `TimeChart` that opens on the selected month and zooms/pans over all history (the selected bucket links to `/gecmis?bas=..&bit=..`); top categories or types.
2. Karşılaştır, one question per card: "Bu ay, geçen aya göre" (one plain sentence plus two labelled bars; baseline is last month or, when an earlier month exists, the average of up to 3 previous months); "Nerede değişti?" (per category or type, biggest change first, paired bars on one scale, worded difference such as "₺300,00 fazla", "az", "yeni", "değişmedi", short list with "Tümünü göster"; tapping a row adds it to the chart below); "Zaman içinde" (line `TimeChart`, default total spending, up to 5 chosen categories or types, quick ranges 1 ay, 3 ay, 1 yıl, Tümü). Totals that are zero or negative (refunds) are worded, never drawn as negative bars, and shares are not shown when the total is not positive.
3. Maaşım nereye gitti: salary plus extra income (toplam gelir) split into spending by category, investment and remainder. Works with extra income and no salary. Categories whose net is negative (refunds exceeded spending) are listed as credits, not drawn as bars; overspending is marked on the bar.
4. Geçmiş (its own screen at `/gecmis`, replacing the former Harcamalar tab; code in `features/history`): all entries of both directions, newest first, grouped by day, with all dates shown by default and a `Daha fazla yükle` page button. Each day header shows the day net per kind where non-zero (`Gider`, `Gelir`, `Yatırım`, as money effect), and says the total is not complete yet while the day continues on an unloaded page. Unsent outbox items appear in the list marked `gönderilmedi` (not duplicated once sent; entries with a queued delete are hidden). Filters are collapsed by default and live in the URL: `bas`, `bit` (dates), `yon` (`gider`|`gelir`), `kat`, `tur` (comma separated ids); statistics screens link here with them. Entries are editable (including direction) and deletable; any change refreshes statistics, bounds, today and history queries. Expenses show `−₺…`, income `+₺…` (green; the sign never relies on colour alone); income on a spending type is labelled `iade`. Old `/istatistik?sekme=harcamalar&...` URLs redirect to it keeping their filters.

Cached data of an older shape (IndexedDB catalog without a valid category kind) is validated on load and dropped, so the server copy replaces it instead of breaking the screen.

## Deployment and releases

- Development machine is for testing only. Production is another machine behind a Cloudflare Tunnel.
- Configuration via `.env`: host port, bind address (default `127.0.0.1`), public origin (used for the exact `Origin` check), trusted proxy setting. `deploy/env.example` documents all of them (the root `.env.example` is for development).
- Client IP for rate limiting comes from proxy headers only when the trusted proxy setting allows it; otherwise the socket address is used.
- Data and secrets are separate mounts. On first start, with no database present, the app generates missing secrets. If a database exists but its key is missing, it refuses to start and never generates a replacement.
- Pushing a `v*` tag runs GitHub Actions: lint, typecheck, test, build the image, `docker save | gzip`, smoke-test, then publish a GitHub Release.
- Release assets: `docker-compose.yml`, `env.example`, the image `.tar.gz`, and SHA-256 checksums. The compose file references the loaded local image by the release version and never pulls or builds.
- End-user install: download the assets, `docker load`, copy `env.example` to `.env`, `docker compose up -d`, create a user with the CLI. No source checkout needed.

## Migrations and rollback

- Migrations are SQL files applied by `runMigrations`, shared by the server and the CLI. A migration is pending when the newest `__drizzle_migrations.created_at` is older than the newest journal `when` (a new journal entry must have a larger `when` than the previous one). A missing table means a fresh database.
- Before applying anything to an existing database, an encrypted `pre-migrate-<tag>-<stamp>.db` snapshot is written to the backup directory, even when `BACKUP_ENABLED=false`. If the snapshot fails, startup aborts before the database is touched. The newest 3 of these are kept; `backup list` shows them and `restore` accepts them. A fresh database takes no snapshot.
- Foreign keys are switched off outside any transaction (read back to confirm) while `migrate()` runs, then always switched on and verified again, because drizzle wraps all files in one transaction and a `PRAGMA` inside the SQL would be a no-op. The rebuild of `categories` (`DROP TABLE` would otherwise fail under `ON DELETE RESTRICT`) therefore works. `expenses` is never rebuilt: `ALTER TABLE ADD COLUMN`.
- Migration `0001_income_entries`: `categories` rebuilt via `__new_categories` to allow kind `income`; `expenses.direction` added (existing rows become `expense`); every user gets a `Gelir` category with an `Ek gelir` type (UUIDs from `randomblob`; a numeric suffix such as `Gelir (2)` on a name collision, archived types included; the user's own rows are never converted); a guard table filled from `pragma_foreign_key_check` with `CHECK(n = 0)` makes any foreign key violation roll the whole migration back.
- Rollback means restoring the pre-migrate snapshot: stop the app, run the `restore` command with the `pre-migrate-*` file, and start the previous version.

## Backups

Daily encrypted snapshot, 14 daily and 6 monthly kept, copied off the server. A snapshot must be unreadable without the key. The key is never stored beside backups.
