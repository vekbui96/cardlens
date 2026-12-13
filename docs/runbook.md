# Runbook — deploying CardLens, and what to do when it breaks

For the moment something looks wrong. `CLAUDE.md` explains _why_ things are the
way they are; this is the paste-able version.

Every number and symptom here came from an actual incident, and the date is
given so it can be re-checked rather than trusted.

---

## "The site is down" — triage in order

Work down this list. It is ordered by how often each has actually been the
cause, not by how likely it feels.

### 1. Load the page. Do not check the status code.

**A blank single-page app returns HTTP 200.** This is the single most important
line in this file. On 2026-08-08 every endpoint reported healthy while the site
had been serving a blank page for two days.

```bash
curl -s "https://vekbui96.github.io/cardlens/?cb=$RANDOM" | grep -o 'src="[^"]*index-[^"]*\.js"'
```

Expected: `src="/cardlens/assets/index-XXXX.js"`

If the path is anything else — especially `/Program Files/Git/...` — the bundle
was built wrong. See [Git Bash will silently break the build](#git-bash-will-silently-break-the-build).

Then actually open it in a browser and look at it.

### 2. Is a stuck workflow blocking every deploy?

```bash
gh api "repos/vekbui96/cardlens/actions/runs?per_page=30" \
  --jq '.workflow_runs[] | select(.status!="completed") | {id,name,status,created_at}'
```

`deploy-pages.yml` declares `concurrency: group: pages, cancel-in-progress:
false`. **One run stuck in `waiting` blocks every later Pages run forever.**

On 2026-08-06 a run entered `waiting` and sat there for two days. CI kept
passing the whole time, so it looked exactly like a GitHub outage. Cancelling
that one run drained the queue and the next deploy finished in 26 seconds.

```bash
gh run cancel <id> --repo vekbui96/cardlens
```

### 3. Is the server up?

```bash
curl -s -m 15 https://server-pc.tail0e4194.ts.net:8443/api/health     # cardlens
curl -s -m 15 -o /dev/null -w "%{http_code}\n" https://server-pc.tail0e4194.ts.net/api/health   # personal site
```

`https://server-pc.tail0e4194.ts.net/` returning **404 is normal** — that is a
Spring API with no root mapping, not an outage.

```bash
ssh server-pc "powershell -NoProfile -Command \"Get-Service cardlens,solid-website-api,recognition | Format-Table Name,Status\""
```

### 3b. Health says `"ok": false` with `unavailable`?

```json
{ "ok": false, "sessions": 0, "unavailable": ["collection"] }
```

A store file was corrupt at boot (`server/storeFile.ts`). The server refused
it rather than starting empty and overwriting it; its routes answer 503. The
reason is in `D:\services\logs\cardlens.err.log` (`!!! collection store
REFUSED`). **Do not delete the file** (that strands device rows; see "Touching
collection data" in the ship skill). Elevated:

```powershell
# 1. keep the bad file for inspection
Copy-Item D:\services\data\collection.json D:\services\backups\collection.corrupt-$(Get-Date -Format yyyyMMdd-HHmmss).json
# 2. newest good copy: the nightly backup, or the loop's pre-deploy snapshot
Get-ChildItem D:\services\backups -File | Sort-Object LastWriteTime -Descending | Select-Object -First 10 Name,LastWriteTime
# 3. put a good copy back (check it parses first), then restart
Get-Content -Raw <good-copy> | ConvertFrom-Json | Out-Null
Copy-Item <good-copy> D:\services\data\collection.json
Restart-Service cardlens; Get-Service cardlens-public -ErrorAction SilentlyContinue | Where-Object StartType -ne Disabled | Restart-Service
```

Devices re-push only rows stamped after their watermark, so rows written
between the backup and the corruption come back only from a device that still
has them unsynced.

### 3c. Health fails with "cut over to SQLite", or the log says `stores: sqlite`?

The irreplaceable stores can live in JSON files (default) or in
`D:\services\data\cardlens.db` (`CARDLENS_STORE=sqlite` in the service env). Design and
cutover: `D:\projects\plans\2026-12-02-server-architecture\phase3\cardlens-sqlite.md`.

- **json with a `cardlens.db` beside the data**: collection, binders and shares refuse
  (503) on purpose. Once cut over, the JSON files are a stale snapshot. Do not delete the
  database. Go back to JSON only with `cardlens-sqlite-cutover.ps1 -Rollback` (elevated),
  which exports SQLite over the JSON first.
- **sqlite and `unusable database` / `missing database file` in the err log**: the server
  refuses rather than starting empty. Restore the newest `D:\services\backups\cardlens-*.db`
  snapshot (check it with `npm run store -- export --db <copy> --out <tmp>`), or roll back.
- `npm run store -- verify --data <dir>` compares the JSON files and the database record by
  record and exits 1 on any difference.

### 4. Is it just this laptop?

NordVPN breaks Tailscale, so `ts.net` names resolve to an unreachable tailnet
IP. There is a hosts-file pin to the funnel's public address `199.38.181.54`.

**Measured 2026-08-06: that pin is what KEEPS the server reachable, not what
blocks it.** `tailscale status` reported every node offline. Re-measure before
deleting it. Backup at `hosts.bak-cardlens`.

Phones and other devices are unaffected — if it works on your phone and not
here, stop looking at the server.

---

## Deploying

Two independent targets. **The frontend alone is often not enough.**

### Frontend — GitHub Pages

Pushing to `main` deploys it. Nothing else is needed.

```bash
gh workflow run "deploy-pages.yml" --repo vekbui96/cardlens   # to force one
```

Then verify by **loading the page**, per triage step 1.

### Server — only when `server/` or shared `src/` changed

"Shared" means the files listed in `tsconfig.node.json` — currently
`storage/printings.ts`, `storage/binders.ts`, `models/binderLayout.ts`,
`models/cards.ts`, `models/finishes.ts`, `models/games.ts`, `models/sealed.ts`
and the integrations. Changing one of those is a server change even though it
lives under `src/`.

**First check where the server runs.** `D:\vms\docker-host\state.json` key `cardlens`
says it (no key = `windows`):

```bash
ssh server-pc "powershell -NoProfile -Command \"(Get-Content D:\vms\docker-host\state.json -Raw | ConvertFrom-Json) | Select-Object cardlens, cardlensImage\""
```

**`cardlens = vm`** (the docker-host VM, since the phase 3 cutover): the containers
serve behind the same `127.0.0.1:8787` / `8789` through `netsh portproxy`, and the
NSSM services `cardlens` and `cardlens-public` are **Disabled** (kept for the 2-week
rollback). `Restart-Service` and `git reset` in `D:\services\cardlens` deploy
nothing now. A server deploy is:

```bash
ssh server-pc "powershell -NoProfile -ExecutionPolicy Bypass -File D:\projects\plans\2026-12-02-server-architecture\phase3\cutover-cardlens.ps1 -Redeploy"
```

That deploys `origin/main` (or `-Commit <sha>`). It pulls a fresh copy of the VM's
database into `D:\services\data\vm`, builds the image in the VM, recreates owner then
public and verifies them. It ends with `CARDLENS REDEPLOY PASS (<new>; previous <old>)`.
If anything fails it puts the previous image back and ends with `CARDLENS REDEPLOY ROLLED BACK`.
Read-only check: `cutover-cardlens.ps1 -VerifyOnly`. Back to NSSM (elevated):
`cutover-cardlens.ps1 -Rollback`. Deploying `deploy/**`, `Dockerfile` or
`.dockerignore` changes is a server change too. In the VM, what runs is
`state.json cardlensImage`. `D:\services\cardlens` stays at the code the NSSM services
would run after a rollback, and the innovation loop's elevated deploy does not move it.

**`cardlens = windows` (or no key)**: the NSSM services. This is also the path back
after `cutover-cardlens.ps1 -Rollback`:

```bash
ssh server-pc "powershell -NoProfile -Command \"git -C D:\services\cardlens pull --ff-only origin main; Restart-Service cardlens; Get-Service cardlens-public -ErrorAction SilentlyContinue | Where-Object StartType -ne Disabled | Restart-Service\""
```

The server has been silently stale before — running validation that rejected
finishes the client could produce, so rows were dropped on sync and it looked
like nothing happened. Confirm what it is actually on (NSSM: the live checkout;
VM: `state.json cardlensImage`, above):

```bash
ssh server-pc "powershell -NoProfile -Command \"git -C D:\services\cardlens log --oneline -1\""
```

---

## Git Bash will silently break the build

**Never build or deploy from Git Bash.** MSYS rewrites any argument or
environment value that looks like a Unix absolute path into a Windows one,
without warning:

```bash
VITE_BASE=/cardlens/ npm run build      # becomes C:/Program Files/Git/cardlens/
```

Every asset in `index.html` then points at `/Program Files/Git/cardlens/assets/…`,
the page loads nothing, and it returns HTTP 200 while doing it. **This took the
site down for two days in August 2026.**

The workflow sets `VITE_BASE` in YAML with no shell involved, so it was never
affected. If you must build by hand, use PowerShell:

```powershell
$env:VITE_BASE = '/cardlens/'
$env:VITE_ENABLE_DEV_PANEL = 'false'
$env:VITE_COMPANION_API_BASE_URL = 'https://server-pc.tail0e4194.ts.net:8443/api'
$env:VITE_API_BASE_URL = 'https://server-pc.tail0e4194.ts.net:8443/api/catalog'
npm run build
Copy-Item dist\index.html dist\404.html
Select-String -Path dist\index.html -Pattern 'src="[^"]*"' | Select -First 1
```

That last line is not optional. Check the path before publishing.

The same conversion silently mangles `curl` paths and `ssh` command strings, so
if output contains `C:/Program Files/Git/` where a URL path belongs, this is
why.

---

## What runs on SERVER-PC

|                     | port | how                | notes                                          |
| ------------------- | ---- | ------------------ | ---------------------------------------------- |
| `solid-website-api` | 8080 | NSSM service       | funnel `:443`                                  |
| `cardlens`          | 8787 | NSSM service       | funnel `:8443` (owner prefixes, see below)     |
| `cardlens-public`   | 8789 | NSSM service       | funnel `:8443` `/` (once option C is applied)  |
| `recognition`       | 8200 | NSSM service       | **loopback only**, fronted at `/api/recognize` |
| target stock bot    | 8788 | **scheduled task** | loopback; needs the interactive desktop        |

### Two processes behind one origin (option C)

Once `D:\projects\plans\2026-12-02-server-architecture\phase3\cardlens-option-c.ps1 -Apply`
has run (design: `cardlens-split.md` in the same folder), the server is two NSSM services
on the same checkout:

- `cardlens`: `CARDLENS_ROLE=owner`, 8787, every token, the only writer of `cardlens.db`.
- `cardlens-public`: `CARDLENS_ROLE=public`, 8789, no tokens, `cardlens.db` read-only, runs as
  `NT SERVICE\cardlens-public`. Logs in `D:\services\cardlens-public\logs`.
- Funnel `:8443` sends the eight `OWNER_PATH_PREFIXES` (`server/roles.ts`) to
  `http://127.0.0.1:8787<prefix>` (the target repeats the prefix, because `--set-path` strips it),
  and everything else (`/`) to 8789. Changing that list in code needs the Funnel mounts changed too.
- Cloudflare edge `https://cards.common-v.com` (draft, same split, Funnel stays as rollback): `docs/edge-contract.md`.

Rules that follow:

- **Restart the owner first, then public.** Only the owner migrates; public refuses a schema older
  than its code. The deploy commands here do both, in order, and skip public when it is absent or
  Disabled.
- `/api/health` through Funnel is public's (`"role":"public"`); an owner path through Funnel
  without a token is 401, and the same path on 8789 is 404 even with the token.
- Catalog, printings, sealed and the relay live on 8789 only; 8787 answers 404 for them.
- Back to one process: `cardlens-option-c.ps1 -Rollback` (role `all`, Funnel single mount,
  `cardlens-public` stopped and Disabled). Key after-check for the public service:
  `scripts\check-key-acl.ps1 -Service cardlens-public -HealthUrl http://127.0.0.1:8789/api/health -ReaderAccounts "NT SERVICE\cardlens-public"`.

**Tailscale Funnel only permits 443, 8443 and 10000**, and two are spent.
Anything new is a loopback service that `cardlens` fronts — the pattern
`/api/target/*` and `/api/recognize` both use.

**NSSM bakes environment variables in at INSTALL.** `Restart-Service` does NOT
pick up `.env` changes; re-run `04-install-services.ps1` (or
`06-install-recognition.ps1`). A restart alone once left every Target route
returning 503 with the code correctly deployed.

### The service's secrets live in a registry key that must stay private

NSSM keeps `AppEnvironmentExtra` (every value from `.env`: `COLLECTION_TOKEN`,
`TARGET_TOKEN`, `TARGET_BOT_TOKEN`, `POKEMONTCG_API_KEY`, `MAULT_*`) in
`HKLM\SYSTEM\CurrentControlSet\Services\cardlens\Parameters`. By default that key
inherits Read for `BUILTIN\Users`, so any unelevated process on the box (Claude
sessions, the innovation loop, `NT SERVICE\ollama`) could read them. Found and
fixed 2026-12-02, after the same fix in commons-api.

The fix gives that key a protected ACL: SYSTEM and Administrators only, subkeys
included (the shared ServiceOps module from `vekbui96/homelab`, vendored in
`vendor/ps-service-ops/` and loaded by `scripts/service-acl.ps1`; tested in
`server/serviceAcl.test.ts`, drift-checked in `server/psServiceOps.test.ts`). `nssm
set` keeps it; `nssm install` (a reinstall after `nssm remove`) recreates the key
with the broad ACL, so `04-install-services.ps1` re-applies it for cardlens on
every run and fails loudly if the key is still readable. All elevated:

```powershell
# make it private: backs up the old ACL as SDDL, restricts, restarts, checks health,
# and puts the old ACL back by itself if health fails. Safe to re-run.
powershell -NoProfile -ExecutionPolicy Bypass -File D:\projects\cardlens\scripts\secure-service-key.ps1
# undo (the backup path is printed by the command above)
powershell -NoProfile -ExecutionPolicy Bypass -File D:\projects\cardlens\scripts\secure-service-key.ps1 -RestoreKeyAcl D:\backups\cardlens\cardlens-params-acl-<time>.sddl
```

After-check, **no elevation needed** (non-admin read denied, service Running,
`/api/health` ok; exit 0 = pass):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File D:\projects\cardlens\scripts\check-key-acl.ps1
```

- **Changing a secret:** edit `D:\services\cardlens\.env` from an elevated editor
  (the file is SYSTEM + Administrators only), then re-run `04-install-services.ps1`.
  It writes the new value with `nssm set` and re-asserts the private ACL. Never
  `Set-ItemProperty` the key by hand from a script that is not elevated, and never
  pass a secret on a command line (it lands in PSReadLine history).
- **Never `reg export` that key** as a backup: the export holds every secret in
  plain text. The backups in `D:\backups\cardlens\` are ACLs (SDDL) only.
- Side effect: unelevated `nssm get cardlens …` and `Get-ItemProperty` on that key
  now fail with access denied. The ops hub's architecture map reads three NSSM
  settings that way and shows cardlens without its Runs/Directory details unless it
  runs elevated.

**The target bot is not a service** and does not survive an unattended reboot.
It drives a headed Chromium because PerimeterX captchas headless, so it needs
the console session. SSH lands in session 0, which has no desktop:

```bash
ssh server-pc "powershell -NoProfile -Command \"Start-ScheduledTask -TaskName target-stock-checker\""
```

Other server facts worth not rediscovering: **ICMP is blocked**, so ping is
useless as a liveness check. **NSSM holds log files open**, so `Get-Content`
and `ReadAllBytes` both fail — open with `FileShare::ReadWrite`.

**Never reach the box by IP — every `ssh` above says `server-pc` on purpose.**
The DHCP lease has moved three times (`.41` → `.42` → `.54`, measured 2026-08-19).
These commands all used to read `ssh vebui@192.168.86.41`; after the lease moved
they timed out against a perfectly healthy server, which looks exactly like the
outage you are here to diagnose. If SSH by IP fails, re-resolve `server-pc.lan`
before concluding anything — and do not write the new number down, fix it with a
DHCP reservation on the router instead.

`server-pc.lan` itself resolves through the router and **occasionally misses**,
giving `ssh: Could not resolve hostname server-pc.lan`. Measured 2026-08-21: two
misses in roughly a dozen attempts, both fixed by retrying immediately, with 6/6
clean straight afterwards. **Retry once before treating it as an outage.** It is
still much the safer default — a stale IP is wrong every single time once the
lease moves, whereas the name is right on a retry.

---

## Before you commit

```bash
npm run verify        # format:check + typecheck + lint + test — same as CI
npx playwright test   # e2e
```

`format:check` was once missing from `verify`, so script-applied edits passed
locally and failed the deploy. **Prettier does not read `.gitignore`** — a
git-ignored scratch directory still fails until it is in `.prettierignore`.
