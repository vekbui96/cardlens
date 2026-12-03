#!/usr/bin/env bash
# Smoke test for the container image in BOTH roles, run through deploy/compose.yaml itself (the
# file a cutover would use), with throwaway config and empty volumes. Used by
# .github/workflows/ci.yml (job "image").
#
#   bash deploy/ci-smoke.sh <tag>     # image ghcr.io/vekbui96/cardlens:<tag>, built locally
#
# Needs: docker with compose v2, curl, jq, sudo (writes /srv/secrets). Linux only: it talks to
# the public container on its edge-network IP (the public service publishes no ports) and to the
# owner on its published loopback port.
set -euo pipefail

TAG="${1:?usage: ci-smoke.sh <tag>}"
IMAGE="ghcr.io/vekbui96/cardlens:${TAG}"
HERE="$(cd "$(dirname "$0")" && pwd)"
COMPOSE=(docker compose -f "$HERE/compose.yaml")
TOKEN="smoke-owner-token"
OWNER_PORT=18789
INDEX_DIR="$(mktemp -d)"
export TAG CARDLENS_OWNER_BIND=127.0.0.1 CARDLENS_OWNER_PORT="$OWNER_PORT" CARD_INDEX_HOST_DIR="$INDEX_DIR"

fail() { echo "SMOKE FAIL: $*" >&2; exit 1; }
ok() { echo "ok - $*"; }

cleanup() {
  status=$?
  if [ "$status" -ne 0 ]; then
    echo "---- container logs ----" >&2
    "${COMPOSE[@]}" logs --no-color 2>&1 | tail -n 120 >&2 || true
  fi
  "${COMPOSE[@]}" down --volumes --remove-orphans >/dev/null 2>&1 || true
  docker volume rm cardlens-data cardlens-cache >/dev/null 2>&1 || true
  exit "$status"
}
trap cleanup EXIT

# 1. The image: default user 10001, only the runtime in /app, no package managers.
uid="$(docker run --rm --entrypoint id "$IMAGE" -u)"
[ "$uid" = "10001" ] || fail "image default uid is $uid, want 10001"
contents="$(docker run --rm --entrypoint sh "$IMAGE" -c 'ls -A /app | tr "\n" " "')"
[ "$contents" = "dist-server node_modules package.json " ] || fail "/app holds: $contents"
docker run --rm --entrypoint sh "$IMAGE" -c '! command -v npm && ! command -v yarn && ! command -v corepack' >/dev/null \
  || fail "a package manager is still in the image"
ok "image USER 10001; /app holds dist-server, node_modules, package.json; no npm/yarn/corepack"

# 2. A bad role or a split role on JSON refuses to start (the flag must never be guessed).
if out="$(docker run --rm -e CARDLENS_ROLE=both "$IMAGE" 2>&1)"; then fail "started with CARDLENS_ROLE=both"; fi
echo "$out" | grep -q 'CARDLENS_ROLE must be' || fail "unexpected refusal: $out"
if out="$(docker run --rm -e CARDLENS_ROLE=public -e CARDLENS_STORE=json "$IMAGE" 2>&1)"; then
  fail "public started on the json backend"
fi
echo "$out" | grep -q 'needs CARDLENS_STORE=sqlite' || fail "unexpected refusal: $out"
ok "refuses CARDLENS_ROLE=both, and a split role on json"

# 3. Throwaway config, one file per role. HOST=127.0.0.1 and a Windows path are what a copied
#    NSSM env would carry: compose `environment:` must override both.
sudo mkdir -p /srv/secrets
printf '%s\n' 'ALLOWED_ORIGINS=https://vekbui96.github.io' 'HOST=127.0.0.1' \
  | sudo tee /srv/secrets/cardlens-public.env >/dev/null
printf '%s\n' "COLLECTION_TOKEN=$TOKEN" 'TARGET_TOKEN=smoke-target-token' 'ALLOWED_ORIGINS=https://vekbui96.github.io' \
  'COLLECTION_FILE=D:/services/data/collection.json' 'VALUE_HISTORY_JOB=off' \
  | sudo tee /srv/secrets/cardlens-owner.env >/dev/null
sudo chown "$(id -u):$(id -g)" /srv/secrets/cardlens-public.env /srv/secrets/cardlens-owner.env
chmod 600 /srv/secrets/cardlens-public.env /srv/secrets/cardlens-owner.env
docker network inspect edge >/dev/null 2>&1 || docker network create --subnet 172.30.0.0/24 edge >/dev/null
docker network inspect recognition_internal >/dev/null 2>&1 \
  || docker network create --internal recognition_internal >/dev/null

# 4. Empty volumes, then the database the way the cutover makes it: the store tool's import
#    (here of an empty data folder) creates and migrates cardlens.db. Without it both roles
#    refuse the stores (a missing database never silently becomes an empty one).
"${COMPOSE[@]}" up --no-start >/dev/null 2>&1
docker run --rm -v cardlens-data:/data --entrypoint node "$IMAGE" dist-server/tools/store-cli.mjs \
  import --data /data --db /data/cardlens.db | tail -n 1 | grep -q '^RESULT' || fail "store import"
ok "cardlens.db created by the bundled store tool (as uid 10001)"

# 5. Up, both healthy.
"${COMPOSE[@]}" up -d --wait --wait-timeout 120
pub_id="$("${COMPOSE[@]}" ps -q public)"
own_id="$("${COMPOSE[@]}" ps -q owner)"
[ -n "$pub_id" ] && [ -n "$own_id" ] || fail "missing a container"
pip="$(docker inspect -f '{{(index .NetworkSettings.Networks "edge").IPAddress}}' "$pub_id")"
PUB="http://$pip:8787"
OWN="http://127.0.0.1:$OWNER_PORT"
curl -fsS "$PUB/api/health" | jq -e '.ok == true and .role == "public"' >/dev/null || fail "public health"
curl -fsS "$OWN/api/health" | jq -e '.ok == true and .role == "owner"' >/dev/null || fail "owner health"
docker logs "$pub_id" 2>&1 | grep -q 'stores: sqlite at /data/cardlens.db (read-only)' || fail "public store not read-only"
docker logs "$own_id" 2>&1 | grep -q 'stores: sqlite at /data/cardlens.db$' || fail "owner store line"
ok "both roles healthy (compose healthchecks passed); public opened the database read-only"

# 6. Network shape: public has no host ports and the edge alias; owner one loopback port and no edge.
ports="$(docker inspect -f '{{json .NetworkSettings.Ports}}' "$pub_id" | jq '[.[] | select(. != null)] | length')"
[ "$ports" = "0" ] || fail "public publishes host ports: $(docker port "$pub_id")"
docker inspect -f '{{json (index .NetworkSettings.Networks "edge").Aliases}}' "$pub_id" \
  | jq -e 'index("cardlens-public") != null' >/dev/null || fail "no cardlens-public alias on edge"
docker port "$own_id" | grep -q "^8787/tcp -> 127.0.0.1:$OWNER_PORT$" || fail "owner port: $(docker port "$own_id")"
docker inspect -f '{{json .NetworkSettings.Networks}}' "$own_id" | jq -e 'has("edge") | not' >/dev/null \
  || fail "owner is on edge"
docker inspect -f '{{json .NetworkSettings.Networks}}' "$own_id" | jq -e 'has("recognition_internal")' >/dev/null \
  || fail "owner is not on recognition_internal"
ok "public: edge alias, no ports; owner: 127.0.0.1:$OWNER_PORT, recognition_internal, not on edge"

# 7. The public role cannot reach an owner route, even with the token.
auth=(-H "Authorization: Bearer $TOKEN")
for spec in "GET /api/collection" "GET /api/binders" "GET /api/share" "GET /api/value-history" \
  "POST /api/collection/merge" "POST /api/share" "POST /api/metrics" "GET /api/target/state"; do
  set -- $spec
  code="$(curl -s -o /dev/null -w '%{http_code}' -X "$1" "${auth[@]}" -H 'Content-Type: application/json' -d '{}' "$PUB$2")"
  [ "$code" = "404" ] || fail "public $spec answered $code, want 404"
done
code="$(curl -s -o /dev/null -w '%{http_code}' -X POST "$OWN/api/session")"
[ "$code" = "404" ] || fail "owner serves the companion relay ($code)"
curl -fsS -X POST "$PUB/api/session" | jq -e '.code | length > 0' >/dev/null || fail "public relay"
ok "public 404s every owner route with the token; relay only on public"

# 8. Owner: token gate, then writes that the public container serves from the shared volume.
code="$(curl -s -o /dev/null -w '%{http_code}' "$OWN/api/collection")"
[ "$code" = "401" ] || fail "owner collection without token answered $code"
now="$(date +%s)000"
curl -fsS "${auth[@]}" -H 'Content-Type: application/json' \
  -d "{\"rows\":[{\"cardId\":\"sv1-1\",\"setId\":\"sv1\",\"finish\":\"normal\",\"at\":$now}]}" \
  "$OWN/api/collection/merge" | jq -e '.rows | length == 1' >/dev/null || fail "owner merge"
sid="$(curl -fsS "${auth[@]}" -H 'Content-Type: application/json' -d '{"setId":"sv1","setName":"Scarlet & Violet"}' \
  "$OWN/api/share" | jq -r .id)"
curl -fsS "$PUB/api/share/$sid" | jq -e '.kind == "set" and (.owned | length) == 1' >/dev/null \
  || fail "public did not serve the owner's share"
day="$(date -u +%F)"
curl -fsS "${auth[@]}" -H 'Content-Type: application/json' -d "{\"days\":{\"$day\":{\"sync.ok\":2}}}" \
  "$OWN/api/metrics" | jq -e '.ok == true' >/dev/null || fail "owner metrics write"
curl -fsS "$PUB/api/metrics/summary?days=1" | jq -e '.totals["sync.ok"] == 2' >/dev/null || fail "public summary"
curl -fsS "${auth[@]}" -X DELETE "$OWN/api/share/$sid" >/dev/null || fail "owner revoke"
code="$(curl -s -o /dev/null -w '%{http_code}' "$PUB/api/share/$sid")"
[ "$code" = "404" ] || fail "revoked share still served by public ($code)"
docker exec "$own_id" sh -c 'stat -c "%u" /data/cardlens.db' | grep -qx 10001 || fail "cardlens.db not owned by 10001"
ok "owner writes (merge, share, metrics, revoke) are served by public on the next request"

# 9. Both: node is PID 1 as uid 10001; root filesystem read-only; /tmp writable.
for id in "$pub_id" "$own_id"; do
  pid1="$(docker exec "$id" cat /proc/1/cmdline | tr -s '\000' ' ')"
  case "$pid1" in node\ *dist-server/index.mjs*) ;; *) fail "PID 1 is: $pid1" ;; esac
  [ "$(docker exec "$id" awk '/^Uid:/{print $2}' /proc/1/status)" = "10001" ] || fail "node not uid 10001"
  [ "$(docker inspect -f '{{.HostConfig.ReadonlyRootfs}}' "$id")" = "true" ] || fail "ReadonlyRootfs not set"
  if docker exec "$id" sh -c 'echo x > /app/smoke' 2>/dev/null; then fail "write to /app succeeded"; fi
  docker exec "$id" sh -c 'echo x > /tmp/smoke' || fail "write to /tmp failed"
done
if docker exec "$own_id" sh -c 'echo x > /index/smoke' 2>/dev/null; then fail "write to /index succeeded"; fi
ok "both: node PID 1 as 10001, read-only rootfs, /tmp writable; /index read-only"

echo "memory: $(docker stats --no-stream --format '{{.Name}} {{.MemUsage}}' "$pub_id" "$own_id" | tr '\n' ';')"

# 10. SIGTERM: clean exit (0) inside stop_grace_period, both roles.
"${COMPOSE[@]}" stop -t 10 public owner
for id in "$pub_id" "$own_id"; do
  code="$(docker inspect -f '{{.State.ExitCode}}' "$id")"
  [ "$code" = "0" ] || fail "exit code after SIGTERM: $code"
done
ok "clean exit on SIGTERM, both roles"

echo "SMOKE PASS"
