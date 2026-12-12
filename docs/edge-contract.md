# Edge contract: api.common-v.com and cards.common-v.com

Status: **draft, contract first** (2026-12-12). Nothing here is live yet. Identical copies live in
`homelab/docs/edge-contract.md` (source), `solid-website-api/docs/edge-contract.md` and
`cardlens/docs/edge-contract.md`. Change all three together.

The public edge (`homelab/stacks/edge`: Cloudflare Tunnel `server-pc-edge` → cloudflared →
Caddy in the docker-host VM) already serves `tags.common-v.com`. This adds two host names for
apps that still run on the Windows host. Tailscale Funnel (`:443` contact API, `:8443` CardLens)
keeps working unchanged beside it until at least 2026-12-26; it is the rollback.

## Path from visitor to app

```
visitor --HTTPS--> Cloudflare --tunnel--> cloudflared 172.30.0.11 --> Caddy 172.30.0.10:8080
   --> 192.168.250.1:<bridge port>  (host side of the VM's internal switch)
   --> netsh portproxy --> 127.0.0.1:<app port>
```

| Host name | Caddy routes | Bridge port on 192.168.250.1 | App |
| --- | --- | --- | --- |
| `api.common-v.com` | `/api/*` only | 18080 | `solid-website-api` 127.0.0.1:8080 |
| `cards.common-v.com` | the eight owner prefixes (below), path kept | 18787 | `cardlens` (owner) 127.0.0.1:8787 |
| `cards.common-v.com` | everything else | 18789 | `cardlens-public` 127.0.0.1:8789 |

Owner prefixes (CardLens `server/roles.ts` `OWNER_PATH_PREFIXES`, same list as the Funnel
mounts): `/api/collection`, `/api/value-history`, `/api/metrics`, `/api/binders`, `/api/share`,
`/api/recognize`, `/api/cards`, `/api/target`. Each prefix matches the path itself and
`prefix/…` only (Caddy `path /api/x /api/x/*`, never a bare `/api/x*`, which would also catch
`/api/cardsfoo`), the same as CardLens `edgeTarget()`. Changing that list means changing the
Caddyfile, the Funnel mounts and this file together.

## What the apps can rely on

- **Client IP.** The app sees the connection from `127.0.0.1` (portproxy), exactly as with Funnel,
  so its existing proxy handling still applies. `X-Forwarded-For` holds exactly one
  entry: the visitor's address from `Cf-Connecting-Ip`, set by Caddy. A visitor's own
  `X-Forwarded-For` never gets through. CardLens's `trust proxy` = loopback keys on the real
  visitor. **The contact API has no proxy-trust check:** it takes the last `X-Forwarded-For`
  entry from any caller, so only its loopback bind (`SERVER_ADDRESS=127.0.0.1`) and the bridge
  firewall stop callers forging it. Today 8080 still listens on `::`, so the bind fix must be
  applied before EDGE PASS for `api.` (the cutover script checks this and refuses `api.` without
  it). No other app change needed.
- **Who can reach the bridge.** The portproxy listens only on `192.168.250.1` (the host's address
  on the VM's internal switch, not on the LAN or tailnet). A Windows firewall rule allows the three
  bridge ports only from `192.168.250.10` (the VM). Inside the VM, a `DOCKER-USER` iptables rule
  lets only Caddy (`172.30.0.10`) reach `192.168.250.1:18080,18787,18789`, so other containers
  can't forge `X-Forwarded-For`.
- **Headers stripped by Caddy before the app:** `Cf-Connecting-Ip`, `Cf-Ipcountry`, `Cf-Ray`,
  `Cf-Visitor`, `Cdn-Loop`. `Host` stays the public host name.
- **Headers added by Caddy to responses:** `Strict-Transport-Security: max-age=31536000`,
  `X-Content-Type-Options: nosniff`; `Server` removed. The app's own headers pass through.
- **CORS stays the app's job**, unchanged. The browser origins don't move: the portfolio stays at
  `https://vekbui96.github.io` and CardLens at `https://vekbui96.github.io` (`/cardlens/`).
  Neither app's allowlist changes.
- **Caching.** Cloudflare caches nothing on either host (Cache Rule: Bypass for both host names).
  This matches Funnel today. Revisit for CardLens public images later, as its own change.
- **Body size.** Caddy refuses larger bodies with 413 before the app sees them:
  `api.` 64 KB; `cards.` 17 MB on `/api/recognize`, `/api/recognize/*` and `/api/cards/identify`
  (raw image bodies; the app's `MAX_RECOGNITION_BYTES` is 16 MiB), 5 MB elsewhere (the app's JSON
  limit is 4 MB). Caddy's caps sit just above the app's, so the app's own 413 answers first.
- **Timeouts.** Caddy: dial 3 s, response header 60 s on `cards.` (recognition can be slow), 15 s
  on `api.`. Cloudflare's own limit is 100 s. When `RESEND_API_KEY` is set, the contact API must
  time out its outbound email call in under 15 s (about 10 s), or a slow send turns into the
  edge's 502 after the message was already logged and counted.
- **Errors from the edge** (not the app): Caddy answers `502` JSON `{"ok":false,"error":"upstream_unavailable"}`
  when the bridge or app is down; Cloudflare answers its own HTML `502/530/1033` when the tunnel is
  down. Front ends must treat a non-JSON response as "server unavailable", not crash. The edge
  never answers `503` or `403` on `cards.` (CardLens reads a 503 as "sync switched off" and a 403
  as a rejected token): no WAF challenge or Bot Fight Mode on `cards.`, and Caddy uses 502 only.
  Edge-made responses carry no CORS headers, so browsers see them as a network failure, which the
  clients already treat as offline.
- **Health URLs** through the edge: `https://api.common-v.com/api/health` (contact API's existing
  health route) and `https://cards.common-v.com/api/health` (public role, `"role":"public"`).
- **Logs.** No per-request access log at Caddy. Error logs drop client IPs, forwarded headers,
  the URI and `Authorization`.

## Front-end switch (after `EDGE PASS` for each host)

| Front end | Build variable | Old value (rollback) | New value |
| --- | --- | --- | --- |
| solid-website | `VITE_API_URL` (default in `src/lib/api.ts`) | `https://server-pc.tail0e4194.ts.net` | `https://api.common-v.com` |
| cardlens | repo var `COMPANION_API_BASE_URL` | `https://server-pc.tail0e4194.ts.net:8443/api` | `https://cards.common-v.com/api` |
| cardlens | repo var `CATALOG_API_BASE_URL` | `https://server-pc.tail0e4194.ts.net:8443/api/catalog` | `https://cards.common-v.com/api/catalog` |

Rollback for a front end = set the variable back and rerun its Pages deploy. Rollback for the edge
= `homelab hosts\server-pc\edge-rollback.ps1` (the host names then fail; Funnel still works, so
switch the front ends back first).

## Out of scope here

- Moving the apps themselves into the VM (Phase 3 cutovers). When that happens, Caddy points at the
  container instead of the bridge and the bridge port is removed; the public contract above does not
  change.
- Turning Funnel off (after 2026-12-26 and a real NFC tag test; its own script).
