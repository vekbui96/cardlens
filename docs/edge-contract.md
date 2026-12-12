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
`/api/recognize`, `/api/cards`, `/api/target`. Changing that list means changing the Caddyfile,
the Funnel mounts and this file together.

## What the apps can rely on

- **Client IP.** The app sees the connection from `127.0.0.1` (portproxy), exactly as with Funnel,
  so its existing loopback-only proxy trust still applies. `X-Forwarded-For` holds exactly one
  entry: the visitor's address from `Cf-Connecting-Ip`, set by Caddy. A visitor's own
  `X-Forwarded-For` never gets through. The contact API's "last entry" rule and CardLens's
  `trust proxy` = loopback both key on the real visitor. **No app change needed.**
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
  `api.` 64 KB; `cards.` 12 MB on `/api/recognize*`, 5 MB elsewhere (the app's own limits are
  4 MB JSON and `MAX_RECOGNITION_BYTES`; Caddy's are just above them).
- **Timeouts.** Caddy: dial 3 s, response header 60 s on `cards.` (recognition can be slow), 15 s
  on `api.`. Cloudflare's own limit is 100 s.
- **Errors from the edge** (not the app): Caddy answers `502` JSON `{"ok":false,"error":"upstream_unavailable"}`
  when the bridge or app is down; Cloudflare answers its own HTML `502/530/1033` when the tunnel is
  down. Front ends must treat a non-JSON response as "server unavailable", not crash.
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
