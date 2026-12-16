#!/usr/bin/env bash
# Smoke test of a RELEASE, exactly as an end user would run it: only the three downloaded files are used.
#   scripts/smoke-test.sh <dir containing docker-compose.yml, env.example and nomi-image-*.tar.gz>
# Needs a running Docker daemon. Destroys the compose project's volumes at the end (use a throwaway directory).
set -euo pipefail

dir=${1:?usage: smoke-test.sh <release-dir>}
cd "$dir"
src=$PWD
port=${NOMI_SMOKE_PORT:-38080}
work=$(mktemp -d)
cp docker-compose.yml env.example "$work/"
archive=$(ls nomi-image-*.tar.gz)
cd "$work"

cleanup() {
  status=$?
  docker compose logs --no-color --tail 80 app 2>&1 || true
  docker compose down --volumes --remove-orphans >/dev/null 2>&1 || true
  rm -rf "$work"
  exit "$status"
}
trap cleanup EXIT

step() { printf '\n== %s\n' "$*"; }
fail() { echo "SMOKE TEST FAILED: $*" >&2; exit 1; }

step "load image from the saved archive"
gunzip -c "$src/$archive" | docker load

step "configure like an end user"
cp env.example .env
sed -i "s|^NOMI_PORT=.*|NOMI_PORT=$port|" .env
docker compose config --quiet

# Runs a Node snippet inside the app container with the database opened through its real key file.
db_exec() {
  docker compose exec -T app node -e '
    const D = require("better-sqlite3");
    const k = require("fs").readFileSync("/secrets/db_key", "utf8").trim();
    const db = new D("/data/nomi.db");
    db.pragma("cipher = \x27sqlcipher\x27");
    db.pragma("key = \"x\x27" + k + "\x27\"");
    '"$1"'
  '
}

wait_health() {
  for _ in $(seq 1 60); do
    if curl -fsS "http://127.0.0.1:$port/api/health" | grep -q '"status":"ok"'; then return 0; fi
    sleep 1
  done
  fail "health endpoint did not answer"
}

step "start"
docker compose up -d --wait --wait-timeout 120
wait_health
curl -fsS "http://127.0.0.1:$port/" | grep -qi '<div id="root">' || fail "web app is not served at /"
[ "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$port/api/does-not-exist")" = 404 ] || fail "unknown API path is not 404"
curl -fsSI "http://127.0.0.1:$port/" | grep -qi "^content-security-policy:.*frame-ancestors 'none'" || fail "CSP header missing"
[ "$(docker compose exec -T app id -u)" != 0 ] || fail "container runs as root"
docker compose exec -T app test ! -w /app || fail "root filesystem is writable"
docker compose exec -T app nomi backup list >/dev/null || fail "nomi command is not usable"

step "data survives a restart"
db_exec 'db.exec("CREATE TABLE IF NOT EXISTS smoke_marker(v TEXT); INSERT INTO smoke_marker VALUES (\x27alive\x27)"); console.log("rows:", db.prepare("SELECT count(*) AS n FROM smoke_marker").get().n);'
docker compose restart app
wait_health
out=$(db_exec 'console.log("rows:", db.prepare("SELECT count(*) AS n FROM smoke_marker").get().n);')
echo "$out"
[ "$out" = "rows: 1" ] || fail "marker row did not survive the restart"

step "backup command writes an encrypted snapshot"
docker compose exec -T app nomi backup
snap=$(docker compose exec -T app sh -c 'ls /backups/nomi-*.db | head -1' | tr -d '\r')
[ -n "$snap" ] || fail "no snapshot written"
if docker compose exec -T app sh -c "head -c 15 '$snap'" | grep -q 'SQLite format 3'; then fail "snapshot is not encrypted"; fi

step "refuses to start when the key is missing and a database exists"
docker compose stop app
docker compose run --rm --no-deps -T --entrypoint sh app -c 'rm -f /secrets/db_key'
set +e
out=$(docker compose run --rm --no-deps -T app 2>&1)
code=$?
set -e
echo "$out" | tail -5
[ "$code" -ne 0 ] || fail "app started without its key"
echo "$out" | grep -q "Refusing to start" || fail "missing-key error message not found"
docker compose run --rm --no-deps -T --entrypoint sh app -c '[ ! -e /secrets/db_key ]' || fail "a replacement key was generated"

echo
echo "SMOKE TEST PASSED"
