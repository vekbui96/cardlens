<#
  Tests for the elevated server side's layout and snapshot rules (lib.ps1, used by deploy-server.ps1 and
  rollback-server.ps1), 2026-12-02:
   - layout: single (cardlens, role all) vs the option C split (cardlens = owner 8787 + cardlens-public 8789),
     restart order (owner first), what each layout verifies, health role checks;
   - the pre-deploy snapshot with the SQLite store held open: the database files are kept out of the zip and the
     database gets a VACUUM INTO copy from the store tool (run for real against a scratch database held open
     the way the service holds it, when the dev checkout has node_modules);
   - deploy-server.ps1 / rollback-server.ps1 call the layout-aware helpers (no single-service call left).
  Touches no service, no live data, no network.
    powershell -ExecutionPolicy Bypass -File innovation\test-server-layout.ps1
#>
$ErrorActionPreference = 'Stop'
$tmpRoot = Join-Path ([IO.Path]::GetTempPath()) ("cl-layout-" + [Guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $tmpRoot | Out-Null
$env:INNOVATION_LOOP_CARDLENS_HOME = Join-Path $tmpRoot 'home'
$env:INNOVATION_LOOP_CARDLENS_ELEVHOME = Join-Path $tmpRoot 'elev'
$devCheckout = Split-Path -Parent $PSScriptRoot
# a worktree has no node_modules: borrow the main dev checkout's store tool (read-only use, scratch database only)
if (-not (Test-Path -LiteralPath (Join-Path $devCheckout 'node_modules\tsx\dist\cli.mjs')) -and (Test-Path -LiteralPath 'D:\projects\cardlens\node_modules\tsx\dist\cli.mjs')) { $devCheckout = 'D:\projects\cardlens' }
$env:INNOVATION_LOOP_CARDLENS_LIVEDIR = $devCheckout   # the store tool comes from here (read-only use)
. "$PSScriptRoot\lib.ps1"
$ErrorActionPreference = 'Stop'
$script:fail = 0; $script:pass = 0
function Check { param([bool]$Cond, [string]$What) if ($Cond) { $script:pass++ } else { $script:fail++; Write-Host "FAIL: $What" } }

try {
    # ---- layout rule ----
    Check ((Resolve-ServerLayout -PublicStartType $null) -eq 'single') 'no cardlens-public service -> single'
    Check ((Resolve-ServerLayout -PublicStartType '') -eq 'single') 'empty start type -> single'
    Check ((Resolve-ServerLayout -PublicStartType 'Disabled') -eq 'single') 'cardlens-public Disabled -> single (switch rolled back)'
    Check ((Resolve-ServerLayout -PublicStartType 'Automatic') -eq 'split') 'cardlens-public Automatic -> split'
    Check ((Resolve-ServerLayout -PublicStartType 'Manual') -eq 'split') 'cardlens-public Manual (enabled, maybe stopped) -> split: deploy starts and verifies it'
    $live = Get-ServerLayout
    Check ($live -in @('single', 'split')) "Get-ServerLayout reads this box: $live"

    # ---- services and order ----
    $s1 = @(Get-ServerServices -Layout single)
    Check ($s1.Count -eq 1 -and $s1[0] -eq 'cardlens') 'single: only cardlens'
    $s2 = @(Get-ServerServices -Layout split)
    Check ($s2.Count -eq 2 -and $s2[0] -eq 'cardlens' -and $s2[1] -eq 'cardlens-public') 'split: owner (cardlens) first, then cardlens-public'

    # ---- checks per layout ----
    $c1 = Get-ServerChecks -Layout single
    Check (@($c1.Health).Count -eq 1 -and $c1.Health[0].Url -eq 'http://127.0.0.1:8787' -and -not $c1.Health[0].Role -and $c1.Catalog -eq 'http://127.0.0.1:8787') 'single: health and catalog on 127.0.0.1:8787, no role expected'
    $c2 = Get-ServerChecks -Layout split
    Check (@($c2.Health).Count -eq 2) 'split: two health checks'
    Check ($c2.Health[0].Service -eq 'cardlens' -and $c2.Health[0].Url -eq 'http://127.0.0.1:8787' -and $c2.Health[0].Role -eq 'owner') 'split: owner on 127.0.0.1:8787 must say role owner'
    Check ($c2.Health[1].Service -eq 'cardlens-public' -and $c2.Health[1].Url -eq 'http://127.0.0.1:8789' -and $c2.Health[1].Role -eq 'public') 'split: public on 127.0.0.1:8789 must say role public'
    Check ($c2.Catalog -eq 'http://127.0.0.1:8789') 'split: the catalog/printings smoke goes to public (the owner role does not serve /api/catalog)'
    foreach ($h in @($c1.Health) + @($c2.Health)) { Check ($h.Url -notmatch 'localhost') "no localhost in $($h.Url) (resolves to ::1 first)" }

    # ---- health body ----
    Check (Test-HealthBody -Body '{"ok":true,"sessions":0}') 'role all body (no role) passes in single'
    Check (-not (Test-HealthBody -Body '{"ok":false}')) 'ok:false fails'
    Check (Test-HealthBody -Body '{"ok":true,"sessions":0,"role":"owner"}' -Role owner) 'owner body passes as owner'
    Check (-not (Test-HealthBody -Body '{"ok":true,"sessions":0,"role":"public"}' -Role owner)) 'public answering on the owner port fails'
    Check (-not (Test-HealthBody -Body '{"ok":true,"sessions":0}' -Role public)) 'role all answering where public is expected fails (env split missing)'

    # ---- snapshot plan ----
    $d = 'D:\services\data'
    $files = @("$d\cardlens.db", "$d\cardlens.db-wal", "$d\cardlens.db-shm", "$d\collection.json", "$d\printings\sv1.json", "$d\sub\cardlens.db", "$d\cardlens.db.bak")
    $p = Get-DataSnapshotPlan -DataDir $d -Files $files
    Check ($p.HasDb -and $p.DbPath -eq "$d\cardlens.db") 'plan: the store database is found'
    Check (@($p.DbFiles).Count -eq 3) "plan: db, -wal, -shm stay out of the zip ($($p.DbFiles -join ', '))"
    Check ((@($p.ZipFiles) -contains "$d\collection.json") -and (@($p.ZipFiles) -contains "$d\printings\sv1.json")) 'plan: other files are zipped'
    Check ((@($p.ZipFiles) -contains "$d\sub\cardlens.db") -and (@($p.ZipFiles) -contains "$d\cardlens.db.bak")) 'plan: only the top-level live database is special'
    $p2 = Get-DataSnapshotPlan -DataDir "$d\" -Files @("$d\collection.json")
    Check (-not $p2.HasDb -and @($p2.DbFiles).Count -eq 0 -and @($p2.ZipFiles).Count -eq 1) 'plan: JSON-only data dir (before the cutover) zips everything'

    # ---- snapshot for real: JSON only ----
    $data1 = Join-Path $tmpRoot 'data1'; $bk = Join-Path $tmpRoot 'backups'
    New-Item -ItemType Directory -Path (Join-Path $data1 'printings'), $bk -Force | Out-Null
    Set-Content -LiteralPath (Join-Path $data1 'collection.json') -Value '{"rows":[]}'
    Set-Content -LiteralPath (Join-Path $data1 'printings\sv1.json') -Value '{}'
    $r = New-DataSnapshot -DataDir $data1 -BackupDir $bk -Stamp 't1'
    Check ($r.Entries -eq 2 -and -not $r.Db -and (Test-Path -LiteralPath $r.Zip)) "json-only snapshot: zip with 2 files, no db ($($r.Entries))"

    # ---- snapshot for real: a SQLite database held open like the service holds it ----
    $tsx = Join-Path $devCheckout 'node_modules\tsx\dist\cli.mjs'
    if ((Test-Path -LiteralPath $tsx) -and (Test-Path -LiteralPath (Join-Path $devCheckout 'server\tools\store-cli.ts'))) {
        $data2 = Join-Path $tmpRoot 'data2'
        New-Item -ItemType Directory -Path $data2 | Out-Null
        $db = Join-Path $data2 'cardlens.db'
        # a migrated, empty store made by the store tool itself (the backup refuses an unmigrated file)
        & $script:NodeExe $tsx (Join-Path $devCheckout 'server\tools\store-cli.ts') import --data $data2 *> $null
        Set-Content -LiteralPath (Join-Path $data2 'metrics.json') -Value '{}'
        Check (Test-Path -LiteralPath $db) 'scratch store database created'
        # PS 5.1 mangles embedded quotes in native arguments: the probe is a file
        $probe = Join-Path $tmpRoot 'tables.js'
        [IO.File]::WriteAllText($probe, "const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(process.argv[2],{readOnly:true});console.log(d.prepare(`"SELECT count(*) c FROM sqlite_master WHERE type='table'`").get().c)")
        $tables0 = & $script:NodeExe $probe $db 2>$null
        # the service's view: open for writing, sharing read+write (a zip's share-read open then fails)
        $hold = [IO.File]::Open($db, 'Open', 'ReadWrite', 'ReadWrite')
        try {
            $zipFailed = $false
            try { $x = [IO.File]::Open($db, 'Open', 'Read', 'Read'); $x.Dispose() } catch { $zipFailed = $true }
            Check $zipFailed 'a share-read open of the held database fails (the old CreateFromDirectory snapshot would)'
            $r2 = $null; $err = ''
            try { $r2 = New-DataSnapshot -DataDir $data2 -BackupDir $bk -Stamp 't2' } catch { $err = "$_" }
            Check ($null -ne $r2) "snapshot with the database held open succeeds ($err)"
            if ($r2) {
                Check ($r2.Db -and (Test-Path -LiteralPath $r2.Db) -and (Get-Item -LiteralPath $r2.Db).Length -gt 0) 'VACUUM INTO copy written beside the zip'
                Add-Type -AssemblyName System.IO.Compression.FileSystem
                $z = [IO.Compression.ZipFile]::OpenRead($r2.Zip)
                try { $names = @($z.Entries | ForEach-Object { $_.FullName }) } finally { $z.Dispose() }
                Check (($names -contains 'metrics.json') -and -not ($names | Where-Object { $_ -match '^cardlens\.db' })) "zip has the other files and no database file ($($names -join ', '))"
                $cnt = & $script:NodeExe $probe $r2.Db 2>$null
                Check ([int]"$cnt".Trim() -gt 0 -and "$cnt".Trim() -eq "$tables0".Trim()) "the copy has the same tables ($cnt of $tables0)"
            }
        } finally { $hold.Dispose() }
        # a -wal without its database is refused, never guessed
        $data3 = Join-Path $tmpRoot 'data3'; New-Item -ItemType Directory -Path $data3 | Out-Null
        Set-Content -LiteralPath (Join-Path $data3 'cardlens.db-wal') -Value 'x'
        $e3 = ''; try { New-DataSnapshot -DataDir $data3 -BackupDir $bk -Stamp 't3' | Out-Null } catch { $e3 = "$_" }
        Check ($e3 -match 'refusing to guess') "orphan -wal refused ($e3)"
    } else {
        Write-Host 'SKIP: VACUUM INTO test (no node_modules\tsx in the dev checkout)'
    }

    # ---- the elevated scripts use the layout-aware helpers ----
    $dep = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'deploy-server.ps1'))
    $rb = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'rollback-server.ps1'))
    foreach ($pair in @(@('deploy-server.ps1', $dep), @('rollback-server.ps1', $rb))) {
        $n = $pair[0]; $src = $pair[1]
        Check ($src -notmatch '(Restart|Stop|Start)-Service\s+-Name\s+\$script:ServiceName') "${n}: no single-service restart left"
        Check ($src -match 'Get-ServerServices') "${n}: services come from the layout"
        Check ($src -match 'Test-Server -Layout \$layout') "${n}: verifies the same layout it restarted"
    }
    Check ($dep -match 'New-DataSnapshot' -and $dep -notmatch 'CreateFromDirectory') 'deploy-server.ps1: SQLite-safe snapshot, no whole-folder zip'
    Check ($dep -match 'layout = \$layout' -and $rb -match '\$st\.layout') 'the deploy records its layout and the rollback reads it'
} finally {
    Remove-Item -LiteralPath $tmpRoot -Recurse -Force -ErrorAction SilentlyContinue
}

if ($script:fail -gt 0) { Write-Host "TEST-SERVER-LAYOUT FAIL ($script:fail failed, $script:pass passed)"; exit 1 }
Write-Host "TEST-SERVER-LAYOUT PASS ($script:pass checks)"
