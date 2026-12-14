# ELEVATED side, dot-sourced after lib.ps1 by deploy-server.ps1 / rollback-server.ps1 (and by test-server-vm.ps1).
# The cardlens server in the docker-host VM (D:\vms\docker-host\state.json cardlens = vm; lib.ps1 Get-CardlensHome).
#
# Deploy and restore go through `cutover-cardlens.ps1 -Redeploy -Commit <sha>` (plans repo, phase3): it pulls a fresh
# copy of the VM's database into D:\services\data\vm, builds (or pulls) the image for the commit in the VM, writes the
# stack files, recreates owner then public, verifies (roles, public 404 on an owner path, authenticated collection,
# owner outbound, Funnel), and on failure puts the previous TAG/compose files back itself.
#
# That script, its two helpers and the homelab lib it dot-sources live in user-writable checkouts, so this file never
# runs them in place: Install-VmDeployScripts reads each ONCE, checks its SHA-256 against the pin below and writes those
# same bytes into <ElevHome>\vendor\cardlens (admin-only), and only that copy runs (-Repo = the live checkout, which the
# elevated side fetches; TEMP and gh's config in ElevHome; loop health off). A pin mismatch refuses the deploy
# (precondition, nothing changed): update the pins by PR, then refresh the elevated copy (install-task.ps1 -FilesOnly).
#
# Output mapping (the script's markers; its exit codes alone do not separate "refused" from "rolled back"):
#   CARDLENS REDEPLOY PASS (<new12>; previous <prev12>)                -> pass; then Test-Server -Vm as usual
#   "blocker(s); nothing changed" / "cannot read the current stack"    -> refused        (deploy-server exit 1)
#   ROLLED BACK + "FAILED during pull|image|stack"                     -> build-failed   (containers never touched; exit 4)
#   ROLLED BACK + "FAILED during recreate|verify"                      -> rolled-back    (the script restored; re-verify, exit 2)
#   ROLLED BACK + "not UP" / "restore of the previous stack failed" / "still failing:" -> restore-failed (redeploy the
#                                                                        previous sha; if that fails too: exit 3)
# In the VM the live checkout D:\services\cardlens is NOT moved: it stays the code the Disabled NSSM services would run
# after `cutover-cardlens.ps1 -Rollback` (with its own node_modules). The loop reads what runs from state.json
# cardlensImage (lib.ps1 Get-LiveHead).

# Pinned: SHA-256 of the file text with CRLF normalized to LF (UTF-8). Change = PR here + refresh the elevated copy.
$script:VmDeploySources = [ordered]@{
    'cutover-cardlens.ps1' = @{ Path = 'D:\projects\plans\2026-12-02-server-architecture\phase3\cutover-cardlens.ps1'; Sha256 = 'edaab76e1c5ee632b79e5886615cfe64d4840dd5b1f0a4241358c11f77c3e6b3' }
    'cardlens-vm-pull.ps1' = @{ Path = 'D:\projects\plans\2026-12-02-server-architecture\phase3\cardlens-vm-pull.ps1'; Sha256 = 'e5f645e308c647d395f131cd070a92e567af85d76b081d5345f12a33b4eceb9b' }
    'cardlens-db.mjs'      = @{ Path = 'D:\projects\plans\2026-12-02-server-architecture\phase3\cardlens-db.mjs'; Sha256 = '490194642ddd58b8fe6f77727ea0b4ea5097beef20e2d8e1f094661d608c2282' }
    'common.ps1'           = @{ Path = 'D:\projects\homelab\hosts\server-pc\lib\common.ps1'; Sha256 = 'bd2b37f641094df620aa39c60a03bc36e69847d9b1ec74a89393db524d6af805' }
}

function Get-TextSha256 {
    param([string]$Text)
    $sha = [Security.Cryptography.SHA256]::Create()
    try { return (($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($Text)) | ForEach-Object { $_.ToString('x2') }) -join '') } finally { $sha.Dispose() }
}

# Read each pinned source ONCE, check it, and write those same bytes into the admin-only vendor dir (no window between
# the check and what runs). The script finds cardlens-vm-pull.ps1 and cardlens-db.mjs next to itself ($PSScriptRoot).
# Returns name -> vendored path. Throws on any mismatch.
function Install-VmDeployScripts {
    param([string]$Dir = (Join-Path $script:ElevHome 'vendor\cardlens'), $Sources = $script:VmDeploySources)
    if (-not (Test-Path -LiteralPath $Dir)) { New-Item -ItemType Directory -Path $Dir -Force | Out-Null }
    $out = @{}
    foreach ($name in @($Sources.Keys)) {
        $src = $Sources[$name]
        if (-not (Test-Path -LiteralPath $src.Path)) { throw "$($src.Path) is missing" }
        $item = Get-Item -LiteralPath $src.Path -Force
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "$($src.Path) is a link; refusing" }
        $bytes = [IO.File]::ReadAllBytes($src.Path)
        $hash = Get-TextSha256 (([Text.Encoding]::UTF8.GetString($bytes)) -replace "`r`n", "`n")
        if ($hash -ne $src.Sha256) { throw "$($src.Path) does not match its pin (sha256 $hash, pinned $($src.Sha256))" }
        $dest = Join-Path $Dir $name
        [IO.File]::WriteAllBytes($dest, $bytes)
        $out[$name] = $dest
    }
    return $out
}

# Classify cutover-cardlens.ps1 -Redeploy output. Pure (tested by test-server-vm.ps1).
# Outcome: pass | refused | build-failed | rolled-back | restore-failed | error. Previous: the 12-char prefix of the
# commit the VM ran before (the script read its stack TAG before changing anything; '' if not printed).
function ConvertFrom-RedeployOutput {
    param([string[]]$Lines, [int]$ExitCode)
    $text = (@($Lines) -join "`n")
    $prev = ''
    if ($text -match 'CARDLENS REDEPLOY PASS \([0-9a-f]{12}; previous ([0-9a-f]{12})') { $prev = $Matches[1] }
    elseif ($text -match '== redeploy ([0-9a-f]{12}) -> [0-9a-f]{12}') { $prev = $Matches[1] }
    $blockers = @(@($Lines) | Where-Object { "$_" -match '^BLOCKER: ' } | ForEach-Object { ("$_" -replace '^BLOCKER: ', '').Trim() })
    $outcome = 'error'
    if ($ExitCode -eq 0 -and $text -match 'CARDLENS REDEPLOY PASS \(') { $outcome = 'pass' }
    elseif ($text -match 'blocker\(s\); nothing changed' -or $text -match 'cannot read the current stack .*; nothing changed') { $outcome = 'refused' }
    elseif ($text -match 'CARDLENS REDEPLOY ROLLED BACK') {
        if ($text -match 'previous image restored but not UP|restore of the previous stack failed|still failing:') { $outcome = 'restore-failed' }
        elseif ($text -match 'FAILED during (pull|image|stack):') { $outcome = 'build-failed' }
        else { $outcome = 'rolled-back' }
    }
    $first = @(@($Lines) | Where-Object { "$_" -match 'FAILED during |BLOCKER: |CARDLENS |nothing changed' } | Select-Object -First 3) -join ' | '
    return [pscustomobject]@{ Outcome = $outcome; ExitCode = $ExitCode; Previous = $prev; Blockers = $blockers; Summary = $first }
}

# Run the vendored cutover-cardlens.ps1 -Redeploy for one commit (fetched into the live checkout). Returns the
# ConvertFrom-RedeployOutput object; every output line goes into this run's log.
function Invoke-CardlensRedeploy {
    param([string]$Sha)
    if ($Sha -cnotmatch '^[0-9a-f]{40}$') { throw "redeploy sha must be 40 lowercase hex ($Sha)" }
    $files = Install-VmDeployScripts
    $tmp = Join-Path $script:ElevHome 'tmp'
    $ghDir = Join-Path $script:ElevHome 'config\gh-empty'
    foreach ($d in $tmp, $ghDir) { if (-not (Test-Path -LiteralPath $d)) { New-Item -ItemType Directory -Path $d -Force | Out-Null } }
    $names = @('TEMP', 'TMP', 'GH_CONFIG_DIR', 'GH_TOKEN', 'GITHUB_TOKEN', 'GH_HOST', 'CURL_HOME')
    $saved = @{}; foreach ($n in $names) { $saved[$n] = [Environment]::GetEnvironmentVariable($n, 'Process') }
    $lines = @(); $code = -1
    try {
        # TEMP: the script stages the source tar and pull files there (the user's TEMP is writable by the loop).
        # gh: an empty admin-only config dir, so nothing user-writable configures it (its CI lookup then only warns;
        # the loop already gated the merge on CI). curl reads no rc file (-q in the script; CURL_HOME as well).
        foreach ($n in 'TEMP', 'TMP') { [Environment]::SetEnvironmentVariable($n, $tmp, 'Process') }
        [Environment]::SetEnvironmentVariable('GH_CONFIG_DIR', $ghDir, 'Process')
        [Environment]::SetEnvironmentVariable('CURL_HOME', $ghDir, 'Process')
        foreach ($n in 'GH_TOKEN', 'GITHUB_TOKEN', 'GH_HOST') { [Environment]::SetEnvironmentVariable($n, $null, 'Process') }
        $argList = @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', $files['cutover-cardlens.ps1'],
            '-Redeploy', '-Commit', $Sha, '-Repo', $script:LiveDir, '-HomelabLib', $files['common.ps1'],
            '-BackupDir', (Join-Path $script:ElevHome 'backups\cardlens'), '-SkipLoopHealth')
        Write-Log "cardlens in the docker-host VM: pinned cutover-cardlens.ps1 -Redeploy -Commit $Sha"
        $prevEap = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
        $lines = @(& "$PSHOME\powershell.exe" @argList 2>&1 | ForEach-Object { "$_" })
        $code = $LASTEXITCODE
        $ErrorActionPreference = $prevEap
    } finally {
        foreach ($n in $names) { [Environment]::SetEnvironmentVariable($n, $saved[$n], 'Process') }
    }
    foreach ($l in $lines) { Write-Log "  vm| $l" 'OUT' }
    $r = ConvertFrom-RedeployOutput -Lines $lines -ExitCode $code
    Write-Log "redeploy of ${Sha}: $($r.Outcome) (exit $code) $($r.Summary)" $(if ($r.Outcome -eq 'pass') { 'INFO' } else { 'ERROR' })
    return $r
}

# A 7..40-char prefix from the script's output -> full sha in the live checkout ('' if unknown/ambiguous).
function Resolve-ClonePrefix {
    param([string]$Prefix)
    if ($Prefix -cnotmatch '^[0-9a-f]{7,40}$') { return '' }
    $r = Invoke-Git -Repo $script:LiveDir -Arguments @('rev-parse', '--verify', '--quiet', "$Prefix^{commit}") -AllowFail -Quiet
    if ($r.Code -ne 0) { return '' }
    $v = "$(@($r.Output | Where-Object { $_ }) | Select-Object -Last 1)".Trim()
    if ($v -cmatch '^[0-9a-f]{40}$') { return $v }
    return ''
}

# Preconditions for a VM deploy of $Target from $VmSha (state.json cardlensImage). Returns $null or the reason.
#   pinned scripts match; the NSSM services are not running (else node, not the portproxy, may answer 8787/8789);
#   the target carries the VM files; the VM's commit is known and an ancestor of the target (never sideways/backwards).
function Test-VmDeployPreconditions {
    param([string]$Target, [string]$VmSha)
    try { $null = Install-VmDeployScripts } catch { return "cardlens = vm, but the pinned VM deploy scripts do not match: $($_.Exception.Message). Update the pins in innovation\server-vm.ps1 by PR, then refresh the elevated copy (install-task.ps1 -FilesOnly)" }
    foreach ($n in $script:ServiceName, $script:PublicServiceName) {
        $svc = Get-Service -Name $n -ErrorAction SilentlyContinue
        if ($svc -and "$($svc.Status)" -eq 'Running') { return "cardlens = vm but the NSSM service $n is Running: the cutover is half done (cutover-cardlens.ps1 -Rollback, or finish it)" }
        if ($svc -and "$($svc.StartType)" -ne 'Disabled') { Write-Log "NSSM service $n is $($svc.StartType), expected Disabled after the cutover" 'WARN' }
    }
    foreach ($p in 'deploy/compose.yaml', 'deploy/compose.vm.yaml', 'Dockerfile') {
        $e = Invoke-Git -Repo $script:LiveDir -Arguments @('cat-file', '-e', "${Target}:$p") -AllowFail -Quiet
        if ($e.Code -ne 0) { return "target $Target has no ${p}: it cannot run in the docker-host VM" }
    }
    if ($VmSha -cnotmatch '^[0-9a-f]{40}$') { return 'state.json says cardlens = vm but has no cardlensImage: cannot prove the deploy moves forward (run cutover-cardlens.ps1 -Redeploy by hand once)' }
    $k = Invoke-Git -Repo $script:LiveDir -Arguments @('cat-file', '-e', "$VmSha^{commit}") -AllowFail -Quiet
    if ($k.Code -ne 0) { return "the VM runs $VmSha (state.json), which the live checkout does not know" }
    $anc = Invoke-Git -Repo $script:LiveDir -Arguments @('merge-base', '--is-ancestor', $VmSha, $Target) -AllowFail -Quiet
    if ($anc.Code -ne 0) { return "the VM runs $VmSha, which is not an ancestor of ${Target}: refusing to move it sideways/backwards" }
    return $null
}

# Keep the database copy the redeploy pulled just before it changed anything (D:\services\data\vm\cardlens.db) as
# predeploy-<stamp>-vm.db next to the NSSM-era snapshots. Best effort: the hourly pull task may replace that file later.
function Save-VmPredeployCopy {
    param([string]$Stamp, [datetime]$Since)
    $src = Join-Path $script:DataDir 'vm\cardlens.db'
    if (-not (Test-Path -LiteralPath $src)) { Write-Log "no $src to keep (the redeploy's pull did not run?)" 'WARN'; return $null }
    $f = Get-Item -LiteralPath $src
    if ($f.LastWriteTime -lt $Since) { Write-Log "$src is older than this deploy ($($f.LastWriteTime)): not the redeploy's pull; not kept" 'WARN'; return $null }
    if (-not (Test-Path -LiteralPath $script:BackupDir)) { New-Item -ItemType Directory -Path $script:BackupDir | Out-Null }
    $dest = Join-Path $script:BackupDir "predeploy-$Stamp-vm.db"
    Copy-Item -LiteralPath $src -Destination $dest -Force
    Write-Log "pre-deploy database (the redeploy's pull): $dest ($([int]($f.Length / 1KB)) KB)"
    return $dest
}
