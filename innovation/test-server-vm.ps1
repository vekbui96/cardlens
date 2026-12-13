<#
  Tests for the docker-host VM route of the elevated server deploy (lib.ps1 + server-vm.ps1), 2026-12-12:
   - where the server runs: state.json cardlens (absent file/key = windows, unreadable/unknown refuses) and the VM's
     commit (cardlensImage);
   - the parser for cutover-cardlens.ps1 -Redeploy output (every result line the script prints, and the exit codes);
   - the pinned, vendored copy: a matching file is copied byte for byte, CRLF/LF do not matter, a changed one refuses;
     and the pins match the plans / homelab checkouts on this box (skipped where they are absent);
   - protected image files (deploy/, Dockerfile, .dockerignore): protected always, live-affecting only once cardlens = vm;
   - deploy-server.ps1 / rollback-server.ps1 / install-task.ps1 wiring (the route is read, the file lists agree).
  Touches no service, no VM, no live data, no network.
    powershell -ExecutionPolicy Bypass -File innovation\test-server-vm.ps1
#>
$ErrorActionPreference = 'Stop'
$tmpRoot = Join-Path ([IO.Path]::GetTempPath()) ("cl-vm-" + [Guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $tmpRoot | Out-Null
$env:INNOVATION_LOOP_CARDLENS_HOME = Join-Path $tmpRoot 'home'
$env:INNOVATION_LOOP_CARDLENS_ELEVHOME = Join-Path $tmpRoot 'elev'
. "$PSScriptRoot\lib.ps1"
. "$PSScriptRoot\server-vm.ps1"
$ErrorActionPreference = 'Stop'
$script:fail = 0; $script:pass = 0
function Check { param([bool]$Cond, [string]$What) if ($Cond) { $script:pass++ } else { $script:fail++; Write-Host "FAIL: $What" } }
function Throws { param([scriptblock]$Block) try { $null = & $Block; return $false } catch { return $true } }
$sha = '0123456789abcdef0123456789abcdef01234567'; $sha2 = 'fedcba9876543210fedcba9876543210fedcba98'
$utf8 = New-Object Text.UTF8Encoding $false

try {
    # ---- where the server runs ----
    $sf = Join-Path $tmpRoot 'state.json'
    $script:VmStateFile = $sf
    Check ((Get-CardlensHome) -eq 'windows') 'no state file -> windows'
    [IO.File]::WriteAllText($sf, '{"vm":"docker-host","contactApi":"vm"}', $utf8)
    Check ((Get-CardlensHome) -eq 'windows') 'no cardlens key -> windows'
    [IO.File]::WriteAllText($sf, '{"cardlens":"vm","cardlensImage":"ghcr.io/vekbui96/cardlens:' + $sha + '"}', $utf8)
    Check ((Get-CardlensHome) -eq 'vm') 'cardlens = vm'
    Check ((Get-VmImageSha) -eq $sha) 'cardlensImage -> the VM commit'
    [IO.File]::WriteAllText($sf, '{"cardlens":"windows"}', $utf8)
    Check ((Get-CardlensHome) -eq 'windows') 'cardlens = windows (after a rollback)'
    Check ((Get-VmImageSha) -eq '') 'no cardlensImage -> empty'
    [IO.File]::WriteAllText($sf, '{"cardlens":"VM"}', $utf8)
    Check (Throws { Get-CardlensHome }) 'a value other than windows / vm (case-sensitive) refuses'
    [IO.File]::WriteAllText($sf, '{"cardlens":', $utf8)
    Check (Throws { Get-CardlensHome }) 'unparsable state refuses'
    [IO.File]::WriteAllText($sf, '', $utf8)
    Check (Throws { Get-CardlensHome }) 'empty state refuses'
    [IO.File]::WriteAllText($sf, '{"cardlens":"vm","cardlensImage":"ghcr.io/vekbui96/solid-website-api:' + $sha + '"}', $utf8)
    Check ((Get-VmImageSha) -eq '') 'another repo''s image is not the cardlens commit'
    [IO.File]::WriteAllText($sf, '{"cardlens":"vm","cardlensImage":"ghcr.io/vekbui96/cardlens:0123456"}', $utf8)
    Check ((Get-VmImageSha) -eq '') 'a short tag is not a commit'

    # ---- protected image files ----
    foreach ($p in 'deploy/compose.yaml', 'deploy/compose.vm.yaml', 'Dockerfile', '.dockerignore') { Check ([bool](Test-ProtectedPath $p)) "$p is protected" }
    Check (-not (Test-ProtectedPath 'src/deploy/notes.ts')) 'src/deploy/ is not the image'
    $sp = @('server', 'package.json', 'package-lock.json')
    [IO.File]::WriteAllText($sf, '{"cardlens":"windows"}', $utf8)
    Check (-not (Test-LiveAffectingPath 'Dockerfile' $sp)) 'Dockerfile is inert while NSSM serves'
    Check (-not (Test-LiveAffectingPath 'deploy/compose.vm.yaml' $sp)) 'deploy/ is inert while NSSM serves'
    [IO.File]::WriteAllText($sf, '{"cardlens":"vm"}', $utf8)
    Check (Test-LiveAffectingPath 'Dockerfile' $sp) 'Dockerfile is live once cardlens = vm'
    Check (Test-LiveAffectingPath 'deploy/compose.vm.yaml' $sp) 'deploy/ is live once cardlens = vm'
    $gap = Split-ProtectedByLiveImpact -Protected @('deploy/compose.vm.yaml', '.github/workflows/ci.yml') -ServerPaths $sp
    Check ($gap.Block -contains 'deploy/compose.vm.yaml' -and $gap.Inert -contains '.github/workflows/ci.yml') 'vm: an image file in the gap blocks, CI config stays inert'
    [IO.File]::WriteAllText($sf, '{"cardlens":', $utf8)
    Check (Test-LiveAffectingPath 'Dockerfile' $sp) 'unreadable state: image files count as live (refuse)'
    Check (-not (Test-LiveAffectingPath 'docs/runbook.md' $sp)) 'unreadable state does not change other paths'

    # ---- redeploy output ----
    $passLines = @('== cardlens -> docker-host VM: REDEPLOY', '== redeploy 111111111111 -> 222222222222', 'ok: redeploy: containers healthy', 'CARDLENS REDEPLOY PASS (222222222222; previous 111111111111)')
    $r = ConvertFrom-RedeployOutput -Lines $passLines -ExitCode 0
    Check ($r.Outcome -eq 'pass' -and $r.Previous -eq '111111111111') 'PASS with its previous commit'
    $r = ConvertFrom-RedeployOutput -Lines @('ok: the VM already runs 222222222222; nothing to do', 'CARDLENS REDEPLOY PASS (222222222222; previous 222222222222; already running)') -ExitCode 0
    Check ($r.Outcome -eq 'pass' -and $r.Previous -eq '222222222222') 'already running is a pass'
    $r = ConvertFrom-RedeployOutput -Lines $passLines -ExitCode 1
    Check ($r.Outcome -ne 'pass') 'a PASS line with a non-zero exit is not a pass'
    $r = ConvertFrom-RedeployOutput -Lines @('BLOCKER: VM not reachable', 'BLOCKER: CI for 2222222 is still in_progress', '', '2 blocker(s); nothing changed.') -ExitCode 1
    Check ($r.Outcome -eq 'refused' -and $r.Blockers.Count -eq 2 -and $r.Blockers[0] -eq 'VM not reachable') 'blockers -> refused, listed'
    $r = ConvertFrom-RedeployOutput -Lines @("cannot read the current stack (TAG '' / compose files); nothing changed") -ExitCode 1
    Check ($r.Outcome -eq 'refused') 'unreadable stack -> refused'
    foreach ($ph in 'pull', 'image', 'stack') {
        $r = ConvertFrom-RedeployOutput -Lines @('== redeploy 111111111111 -> 222222222222', "FAILED during ${ph}: boom", 'ok: the containers were never touched: the previous image is still serving', 'CARDLENS REDEPLOY ROLLED BACK') -ExitCode 1
        Check ($r.Outcome -eq 'build-failed' -and $r.Previous -eq '111111111111') "FAILED during $ph -> build-failed (containers untouched)"
    }
    foreach ($ph in 'recreate', 'verify') {
        $r = ConvertFrom-RedeployOutput -Lines @('== redeploy 111111111111 -> 222222222222', "FAILED during ${ph}: owner not healthy", '  putting the previous image 111111111111 back', 'ok: previous image 111111111111 serving again (owner + public healthy)', 'CARDLENS REDEPLOY ROLLED BACK') -ExitCode 1
        Check ($r.Outcome -eq 'rolled-back') "FAILED during $ph, restore healthy -> rolled-back"
    }
    foreach ($bad in 'WARNING: previous image restored but not UP (owner ok=False, public ok=True); consider -Rollback to NSSM', 'WARNING: restore of the previous stack failed: x; -Rollback brings NSSM back', '  still failing: Funnel :8443 (x): health 502') {
        $r = ConvertFrom-RedeployOutput -Lines @('FAILED during verify: x', $bad, 'CARDLENS REDEPLOY ROLLED BACK') -ExitCode 1
        Check ($r.Outcome -eq 'restore-failed') "restore marker -> restore-failed: $($bad.Substring(0, 30))"
    }
    $r = ConvertFrom-RedeployOutput -Lines @('pass one of -Apply, -Rollback, -VerifyOnly, -Redeploy') -ExitCode 2
    Check ($r.Outcome -eq 'error') 'usage error -> error (unknown state, the rollback redeploys the previous commit)'
    $r = ConvertFrom-RedeployOutput -Lines @() -ExitCode -1
    Check ($r.Outcome -eq 'error') 'no output -> error'

    # ---- pinned vendored copy ----
    $srcDir = Join-Path $tmpRoot 'src'; New-Item -ItemType Directory -Path $srcDir | Out-Null
    $a = Join-Path $srcDir 'a.ps1'; [IO.File]::WriteAllText($a, "line1`r`nline2`r`n", $utf8)
    $pin = Get-TextSha256 "line1`nline2`n"
    $src = [ordered]@{ 'a.ps1' = @{ Path = $a; Sha256 = $pin } }
    $out = Install-VmDeployScripts -Dir (Join-Path $tmpRoot 'vendor') -Sources $src
    Check ((Get-FileHash -LiteralPath $out['a.ps1']).Hash -eq (Get-FileHash -LiteralPath $a).Hash) 'a matching file is vendored byte for byte'
    [IO.File]::WriteAllText($a, "line1`nline2`n", $utf8)
    Check (-not (Throws { Install-VmDeployScripts -Dir (Join-Path $tmpRoot 'vendor') -Sources $src })) 'LF and CRLF give the same pin'
    [IO.File]::WriteAllText($a, "line1`nline2 changed`n", $utf8)
    Check (Throws { Install-VmDeployScripts -Dir (Join-Path $tmpRoot 'vendor') -Sources $src }) 'a changed file refuses'
    $src2 = [ordered]@{ 'gone.ps1' = @{ Path = (Join-Path $srcDir 'gone.ps1'); Sha256 = $pin } }
    Check (Throws { Install-VmDeployScripts -Dir (Join-Path $tmpRoot 'vendor') -Sources $src2 }) 'a missing file refuses'
    $names = @($script:VmDeploySources.Keys)
    Check (($names -join ',') -eq 'cutover-cardlens.ps1,cardlens-vm-pull.ps1,cardlens-db.mjs,common.ps1') 'the script and the two helpers it finds next to itself, plus the homelab lib'
    foreach ($n in $names) {
        $s = $script:VmDeploySources[$n]
        if (-not (Test-Path -LiteralPath $s.Path)) { Write-Host "skip: $($s.Path) not on this machine"; continue }
        $h = Get-TextSha256 (([Text.Encoding]::UTF8.GetString([IO.File]::ReadAllBytes($s.Path))) -replace "`r`n", "`n")
        Check ($h -eq $s.Sha256) "pin for $n matches $($s.Path) (got $h)"
    }

    # ---- wiring ----
    $ds = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'deploy-server.ps1') -Raw
    $rs = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'rollback-server.ps1') -Raw
    $it = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'install-task.ps1') -Raw
    foreach ($x in @(@('deploy-server.ps1', $ds), @('rollback-server.ps1', $rs))) {
        Check ($x[1] -match '\. "\$PSScriptRoot\\server-vm\.ps1"') "$($x[0]) dot-sources server-vm.ps1"
        Check ($x[1] -match 'Get-CardlensHome') "$($x[0]) reads where the server runs"
        Check ($x[1] -match 'Test-Server -Vm') "$($x[0]) verifies the VM route without NSSM pids"
    }
    Check ($ds -match 'Test-VmDeployPreconditions') 'deploy-server.ps1 checks pins, NSSM stopped, VM files and ancestry first'
    Check ($ds -match "Disabled \(moved to the docker-host VM") 'deploy-server.ps1 refuses the NSSM path when the service is Disabled'
    Check ($rs -match 'now says cardlens = vm: not starting NSSM services') 'rollback-server.ps1 refuses NSSM after the move'
    Check ($it -match [regex]::Escape("'lib.ps1', 'elevated-task.ps1', 'deploy-server.ps1', 'rollback-server.ps1', 'server-vm.ps1'")) 'install-task.ps1 copies server-vm.ps1'
    Check ((@($script:ElevatedFiles) -join ',') -eq 'lib.ps1,elevated-task.ps1,deploy-server.ps1,rollback-server.ps1,server-vm.ps1') 'lib.ps1 ElevatedFiles (self-test stale check) lists server-vm.ps1'
    Check ($it -match '\[switch\]\$FilesOnly') 'install-task.ps1 has the password-free -FilesOnly refresh'
} finally {
    Remove-Item -LiteralPath $tmpRoot -Recurse -Force -ErrorAction SilentlyContinue
}
Write-Host "test-server-vm: $($script:pass) passed, $($script:fail) failed"
if ($script:fail) { exit 1 }
exit 0
