# CardLens containers: runbook

Status: **container-ready, not cut over.** Production is the NSSM service `cardlens` on
server-pc, running `tsx server/index.ts` in role `all` (both halves in one process). Nothing here
changes it. The cutover waits for D1 (a Docker host that starts at boot), the SQLite cutover
(done 2026-12-02) and Ve's exposure decision (design doc
`plans/2026-12-02-server-architecture/phase3/cardlens-split.md`, §6).

## Trust zones and networks

One image (`ghcr.io/vekbui96/cardlens:<sha>`), two services, the role set by `CARDLENS_ROLE`:

| Service  | Role     | Zone        | Networks                                                | Ports                                                                   |
| -------- | -------- | ----------- | ------------------------------------------------------- | ----------------------------------------------------------------------- |
| `public` | `public` | public BFF  | `edge` (alias `cardlens-public`), `internal`            | none; Caddy reaches `cardlens-public:8787`                              |
| `owner`  | `owner`  | private BFF | `internal`, `recognition_internal` (external), `egress` | `${CARDLENS_OWNER_BIND:-127.0.0.1}:${CARDLENS_OWNER_PORT:-8789}` → 8787 |

- The public service serves health, the catalog proxy, set information, printings, sealed, the
  companion relay, share pages, binder art by id and the metrics summary. It opens `cardlens.db`
  read-only with an authorizer that refuses every write, and its env file holds no owner token.
- The owner service serves the token routes and is the only writer of `cardlens.db`.
- `recognition` (vekbui96/recognition) runs in its own stack on `recognition_internal`
  (`internal: true`, no ports). Bring that stack up first: the owner joins its network by name.
- An image run with no role is `all`, the NSSM shape, for a one-container fallback.

## Volumes and the current Windows paths

| Volume                        | Mounted at                  | Holds                                                                                       | Windows today                                                     |
| ----------------------------- | --------------------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `cardlens-data`               | `/data` (both)              | `cardlens.db` (+ `-wal`, `-shm`), `binder-images/` **(irreplaceable)**                      | `D:\services\data\cardlens.db`, `D:\services\data\binder-images\` |
| `cardlens-cache`              | `/cache` (both)             | `printings/`, `sealed/`, `catalog-prices/`, `catalog-sets/`, `catalog-names/` (rebuildable) | `D:\services\data\printings\` and siblings                        |
| bind `${CARD_INDEX_HOST_DIR}` | `/index` (owner, read-only) | the card index (`latest.json` + cards)                                                      | `D:\services\cardlens\public\card-index\`                         |

The old JSON files (`collection.json`, `binders.json`, `shares.json`, `metrics.json`,
`value-history.json`) are the pre-SQLite snapshot and do not move.

### Shared database

Both services open the same `cardlens.db` in WAL mode. That is safe only on a local filesystem
with working shared memory, so `cardlens-data` must be a named volume on the Docker host's own
disk. Never a bind mount from Windows (Docker Desktop's file sharing), never NFS/SMB. The public
mount is read-write at the filesystem level on purpose: a WAL reader needs the `-shm` file. SQLite
refuses its writes (read-only open plus authorizer).

Start order: the owner first. It runs any new migration, and the public role refuses a schema
older than its code rather than migrating it. `depends_on` isn't used, because health would block
a public restart on an owner outage; restart the public service after a migration instead.

## Secrets and config (names only; values in `/srv/secrets/*.env`, mode 600)

- `cardlens-public.env`: `POKEMONTCG_API_KEY`, `ALLOWED_ORIGINS`, `TRUSTED_PROXIES` (Caddy's edge
  address), `COMPANION_SESSION_TTL_SECONDS`.
- `cardlens-owner.env`: `COLLECTION_TOKEN`, `TARGET_TOKEN`, `TARGET_BOT_TOKEN`, `TARGET_BOT_URL`,
  `MAULT_URL`, `MAULT_EMAIL`, `MAULT_PASSWORD`, `MAULT_ORG_ID`, `MAULT_COLLECTION_GUID`,
  `POKEMONTCG_API_KEY`, `ALLOWED_ORIGINS`, `TRUSTED_PROXIES`.

The layout (paths, `HOST`, `PORT`, `CARDLENS_STORE=sqlite`, `CARDLENS_ROLE`) is fixed in
`compose.yaml` `environment:`, which wins over the files. NSSM 2.24 drops every variable after an
empty one; compose doesn't, but still leave a variable out rather than writing `NAME=`.

## Cutover (when the Docker host exists and Ve has chosen the exposure)

1. Bring up the recognition stack (its own runbook).
2. Render both env files from the NSSM values (`scripts/service-acl.ps1` reads them elevated;
   never print them).
3. Stop the NSSM service: the database must be copied quiet. Take a `VACUUM INTO` snapshot:
   `npm.cmd run store -- backup --db D:\services\data\cardlens.db --out <tmp>\cardlens.db`.
4. Copy the snapshot, `binder-images\` and the caches into the volumes as uid 10001 (e.g.
   `docker run --rm -u 0 -v cardlens-data:/data -v <src>:/src alpine sh -c 'cp -a /src/. /data && chown -R 10001:10001 /data'`).
   Copy the card index to `CARD_INDEX_HOST_DIR`.
5. Verify the copy:
   `docker run --rm -v cardlens-data:/data --entrypoint node ghcr.io/vekbui96/cardlens:<sha> dist-server/tools/store-cli.mjs backup --db /data/cardlens.db --out /tmp/check.db`
   must print `RESULT {"ok":true…`.
6. `TAG=<sha> docker compose -f deploy/compose.yaml up -d --wait`. Both healthchecks must be
   healthy. Owner health shows `"role":"owner"`, public `"role":"public"`.
7. Switch the routes as the chosen exposure option says. Option C: the eight owner prefixes
   (`server/roles.ts` `OWNER_PATH_PREFIXES`) to the owner port, everything else to
   `cardlens-public:8787`. Option B: tailscale serve to the owner port, Funnel/Caddy to public.
8. Verify: health through the public route, a sync smoke with the token (full pull, `since`,
   empty merge), a share page, and that an owner path through the public route is a 404.
9. Keep the NSSM service **disabled, not deleted**, for two weeks.

## Rollback

1. Switch the routes back to `http://127.0.0.1:8787`.
2. `docker compose -f deploy/compose.yaml stop`.
3. If the containers wrote anything, copy `cardlens.db` back first: take a `VACUUM INTO` snapshot
   from the volume and put it at `D:\services\data\cardlens.db`, with the service stopped.
4. Enable and start the NSSM service, then check health.

## Differences from the NSSM run

- It runs bundled JS (`dist-server/index.mjs`, built by esbuild), not `tsx` on the sources. The
  same code, and no dev dependencies at runtime. The store tool is
  `node dist-server/tools/store-cli.mjs` (in place of `npm run store --`).
- Node 24 in the image. The box runs Node 24 too.
- Two processes instead of one: see the design doc §4 for per-process state (rate limiters, the
  companion relay, caches).
- `SIGTERM` closes the listener and exits 0 within 3 s. Windows never sends it, so the NSSM run is
  unchanged.
- `TRUSTED_PROXIES` must name Caddy behind the edge. Otherwise every client shares Caddy's
  rate-limit bucket.

## CI

`.github/workflows/ci.yml`, job `image`, builds the image and runs `deploy/ci-smoke.sh` through
this compose file with empty volumes. It checks:

- both roles come up healthy;
- the public role 404s every owner route even with the token;
- owner writes (merge, share, metrics, revoke) are served by the public container on the next
  request;
- uid 10001, node as PID 1, a read-only rootfs, and a clean SIGTERM.

On `main` it pushes `:<sha>` and `:latest`. **The repo is public, so the GHCR package comes out
public.** The image holds no secret, but set the package private if wanted (GitHub → the package →
Package settings → Change visibility).

## docker-host VM (cutover script)

The move into Ve's docker-host VM is scripted in the plans repo:
`plans/2026-12-02-server-architecture/phase3/cutover-cardlens.ps1` (dry run by default; `-Apply`,
`-Rollback`, `-VerifyOnly`, `-Redeploy`). The shape while the front doors still end on Windows:

- Stack `/srv/stacks/cardlens` = `compose.yaml` + `compose.vm.yaml` (this folder) + `stack.env`
  (`TAG`, `CARDLENS_OWNER_BIND=192.168.250.10`, `CARDLENS_OWNER_PORT=8787`,
  `CARDLENS_PUBLIC_BIND=192.168.250.10`, `CARDLENS_PUBLIC_PORT=8789`,
  `CARD_INDEX_HOST_DIR=/srv/data/recognition/index`, the copy recognition already serves).
- The host keeps `127.0.0.1:8787` (owner) and `127.0.0.1:8789` (public) as `netsh portproxy`
  listeners to the VM, so Funnel :8443 and the `cards.common-v.com` bridge (18787/18789 ->
  127.0.0.1) change nothing. Both env files set `TRUSTED_PROXIES=loopback,192.168.250.1`.
- The owner reaches recognition as `http://recognition:8200` on `recognition_internal`, Mault at
  `http://192.168.250.10:3001`, and the Target bot (stays on Windows, 127.0.0.1:8788) through a
  host bridge `TARGET_BOT_URL=http://192.168.250.1:18788` (portproxy + a firewall rule from
  192.168.250.10 only).
- Server deploys after the move go through the script's `-Redeploy` (image built in the VM from
  `git archive <sha>`, owner first, then public), not `Restart-Service`: the NSSM services stay
  stopped and Disabled for the two-week rollback window.
- Later (after the window): Caddy routes `cards.` straight to the containers (public is already on
  `edge` as `cardlens-public`; the owner joins `edge` as `cardlens-owner`), both add Caddy
  (`172.30.0.10`) to `TRUSTED_PROXIES`, and the bridges 18787/18789 go. That is a homelab change.
