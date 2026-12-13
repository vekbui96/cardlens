<#
.SYNOPSIS
  Regenerate the v2 visual baselines (Linux, in the pinned Playwright container) in the loop's clone.
  Last output line: SNAPSHOTS PASS|FAIL ...

.DESCRIPTION
  CI's `visual` job compares against Linux baselines taken in mcr.microsoft.com/playwright:v1.61.1-noble.
  A UI change therefore needs them regenerated with the repo's own `scripts/snapshots-linux.sh` (Docker).
  This runs exactly that script with Git's bash, in the loop's clone only, and lists the PNGs it changed so
  the loop can look at them (Read the images) before committing them with explicit paths.

  bash is used ONLY for this script, and with MSYS path conversion switched off (MSYS_NO_PATHCONV=1,
  MSYS2_ARG_CONV_EXCL=*): the Git Bash path-mangling trap (CLAUDE.md) otherwise rewrites the container
  paths it hands to docker (`-w /build` became `C:/Program Files/Git/build`). Takes 3-10 minutes for every
  baseline: start it in the background.

  -Specs (2026-12-03, faster gate): only these visual specs (`e2e/v2/<name>.spec.ts`, comma or space separated,
  each must exist in the clone) are regenerated: about 1-2 minutes instead of 4-5. The other baselines stay as
  they are, and CI's v2 Visual Regression job still compares EVERY baseline on the PR, so an unintended change
  on another screen still fails CI. Without -Specs every baseline is regenerated (shared UI: tokens, shell,
  components used on many screens).

  Where it runs (2026-12-12): the docker-host VM's snapshot runner, a forced-command SSH key
  ($script:SnapshotRunnerKey -> $script:SnapshotRunner, homelab hosts/server-pc/setup-snapshot-runner.ps1) that can
  only run the pinned Playwright container (capped at 2 CPUs / 3 GB, one run at a time) on the repo streamed in on
  stdin, and sends back only the -linux.png baselines. Until 2026-12-12 this used DOCKER_HOST=ssh://docker-host with
  Ve's docker-host key, i.e. root on the VM from the reduced-token session; that key is now unreadable below High
  integrity (homelab protect-docker-host-key.ps1), so the loop has no Docker engine, only this one job.
#>
[CmdletBinding()]
param([string]$Issue = 'adhoc', [string]$RepoPath = '', [string]$Specs = '')
. "$PSScriptRoot\lib.ps1"
. "$PSScriptRoot\resource-rules.ps1"   # Set-LowPriority
Start-ScriptLog "snapshots-$Issue"
if (-not $RepoPath) { $RepoPath = $script:Clone }
$null = Clear-SecretEnv
try {
    $full = (Resolve-Path -LiteralPath $RepoPath).Path.TrimEnd('\')
    $loopRoot = (Join-Path $script:LoopHome 'clones').TrimEnd('\')
    if (-not $full.StartsWith($loopRoot + '\', [StringComparison]::OrdinalIgnoreCase)) { throw "refusing to run outside $loopRoot" }
    if (-not (Test-Path -LiteralPath (Join-Path $full 'node_modules\@playwright\test'))) { throw 'run test-gate.ps1 -Step install first (the script reads the installed @playwright/test version)' }
    $specList = @("$Specs" -split '[,\s]+' | Where-Object { $_ } | ForEach-Object { $_ -replace '\\', '/' } | Select-Object -Unique)
    foreach ($sp in $specList) {
        if ($sp -notmatch '^e2e/v2/[A-Za-z0-9._-]+\.spec\.ts$') { throw "-Specs: '$sp' is not e2e/v2/<name>.spec.ts" }
        if (-not (Test-Path -LiteralPath (Join-Path $full $sp))) { throw "-Specs: $sp does not exist in the clone" }
    }
    if ($specList.Count -gt 0) { Write-Log "regenerating only: $($specList -join ', ') (CI's visual job still compares every baseline)" } else { Write-Log 'regenerating every baseline' }
    $bash = 'C:\Program Files\Git\bin\bash.exe'
    if (-not (Test-Path -LiteralPath $bash)) { throw "no $bash" }
    if (-not (Test-Path -LiteralPath $script:SnapshotRunnerKey)) { throw "no snapshot runner key $($script:SnapshotRunnerKey) (homelab hosts/server-pc/setup-snapshot-runner.ps1 -Apply)" }
    $d = Invoke-Native -File $script:SnapshotSshExe -Arguments @('-F', 'none', '-i', $script:SnapshotRunnerKey, '-o', 'IdentitiesOnly=yes', '-o', "UserKnownHostsFile=$($script:SnapshotKnownHosts)", '-o', 'StrictHostKeyChecking=yes', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'LogLevel=ERROR', $script:SnapshotRunner, 'probe') -AllowFail -Quiet
    if ($d.Code -ne 0 -or "$(@($d.Output) | Select-Object -Last 1)" -notmatch 'RUNNER OK') { throw "snapshot runner $($script:SnapshotRunner) is not reachable (docker-host VM up? runner installed?): $(@($d.Output) | Select-Object -Last 1)" }
    Write-Log "snapshot runner: $($script:SnapshotRunner) ($(@($d.Output) | Select-Object -Last 1))"
    $savedRunner = @{ SNAPSHOT_RUNNER = $env:SNAPSHOT_RUNNER; SNAPSHOT_RUNNER_KEY = $env:SNAPSHOT_RUNNER_KEY; SNAPSHOT_RUNNER_KNOWN_HOSTS = $env:SNAPSHOT_RUNNER_KNOWN_HOSTS; SNAPSHOT_RUNNER_SSH = $env:SNAPSHOT_RUNNER_SSH }
    $env:SNAPSHOT_RUNNER = $script:SnapshotRunner
    $env:SNAPSHOT_RUNNER_KEY = $script:SnapshotRunnerKey.Replace('\', '/')
    $env:SNAPSHOT_RUNNER_KNOWN_HOSTS = $script:SnapshotKnownHosts.Replace('\', '/')
    $env:SNAPSHOT_RUNNER_SSH = $script:SnapshotSshExe.Replace('\', '/')
    # MSYS path conversion OFF for this call (bash and the docker.exe it starts inherit it). Without it Git's
    # bash rewrote `-w /build` into `C:/Program Files/Git/build` and the `-v <pwd>/e2e/v2:/out` mount into a
    # `...;C` path list, so docker refused before running anything (#12, #22). Docker Desktop takes the
    # unconverted `/c/Users/...` host paths that `$(pwd)` gives as they are.
    $savedConv = @{ MSYS_NO_PATHCONV = $env:MSYS_NO_PATHCONV; MSYS2_ARG_CONV_EXCL = $env:MSYS2_ARG_CONV_EXCL }
    $env:MSYS_NO_PATHCONV = '1'; $env:MSYS2_ARG_CONV_EXCL = '*'
    try {
        # one test browser at a time across the loops (browser-lock.mjs): the baselines run Playwright in the
        # container, so they take the shared slot (wait up to 10 min). They are needed for the build, so a busy slot
        # only delays them: after the wait they run anyway, logged. BelowNormal for this process tree (the docker
        # client; the container itself runs in Docker's VM, whose priority Windows does not take from here).
        Set-LowPriority
        $lk = Invoke-Native -File $script:NodeExe -Arguments @("$PSScriptRoot\browser-lock.mjs", 'acquire', '--what', "docker baselines #$Issue", '--owner-pid', "$PID", '--hold-min', '20', '--wait-sec', '600', '--no-memory') -AllowFail -Quiet
        if ($lk.Code -ne 0) { Write-Log "browser slot busy after 10 min, running the baselines anyway: $(@($lk.Output) | Select-Object -Last 1)" 'WARN' }
        try { $r = Invoke-Native -File $bash -Arguments (@('scripts/snapshots-linux.sh') + $specList) -WorkDir $full -AllowFail -Quiet }
        finally { if ($lk.Code -eq 0) { $null = Invoke-Native -File $script:NodeExe -Arguments @("$PSScriptRoot\browser-lock.mjs", 'release', '--owner-pid', "$PID") -AllowFail -Quiet } }
    } finally {
        foreach ($k in @($savedRunner.Keys)) { if ($null -eq $savedRunner[$k]) { Remove-Item -LiteralPath "env:$k" -ErrorAction SilentlyContinue } else { Set-Item -LiteralPath "env:$k" -Value $savedRunner[$k] } }
        foreach ($k in @($savedConv.Keys)) { if ($null -eq $savedConv[$k]) { Remove-Item -LiteralPath "env:$k" -ErrorAction SilentlyContinue } else { Set-Item -LiteralPath "env:$k" -Value $savedConv[$k] } }
    }
    foreach ($l in @($r.Output | Select-Object -Last 30)) { Write-Log "  $l" }
    if ($r.Code -ne 0) { throw "snapshots-linux.sh exited $($r.Code)" }
    $changed = @((Invoke-Git -Repo $full -Arguments @('status', '--porcelain', '--', 'e2e/v2') -Quiet).Output | Where-Object { $_.Trim() })
    Write-Output ("changed baselines:`n" + (($changed | ForEach-Object { "  $_" }) -join "`n"))
    $scopeNote = ''; if ($specList.Count -gt 0) { $scopeNote = "; regenerated only $($specList -join ', ')" }
    Write-Output "SNAPSHOTS PASS ($($changed.Count) baseline file(s) changed$scopeNote)"
    exit 0
} catch {
    Write-Log "$_" 'ERROR'
    Write-Output "SNAPSHOTS FAIL: $_"
    exit 1
}
