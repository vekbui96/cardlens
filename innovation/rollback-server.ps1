<#
.SYNOPSIS
  ELEVATED. Put the live cardlens checkout back to the PREV commit recorded by the last deploy-server.ps1
  run, restore node_modules.prev if that deploy replaced node_modules, restart, re-verify.

.DESCRIPTION
  Takes no target from its caller: PREV comes only from C:\ProgramData\innovation-loop-cardlens\state\
  server-last-deploy.json, which only the elevated side can write. Refuses if the live HEAD is neither the
  recorded target nor PREV (someone else moved it). Idempotent: if the live HEAD is already PREV it only
  makes sure the right node_modules is in place, restarts if needed and verifies.
  Data is never restored automatically: the pre-deploy snapshot (zip + VACUUM INTO .db) is named in the log for Ve.
  Layout: restarts and verifies the services the deploy recorded (single: cardlens; split: cardlens = owner, then
  cardlens-public); a record from before the split support has none, so the layout live now is used. Stops public
  then owner, starts owner then public. Older code refuses a schema newer than itself: a deploy that migrated the
  database cannot be rolled back by code alone (exit 3, Ve restores the .db snapshot); the loop never deploys a
  schema change (server/sqlite.ts is a protected path).
  The git revert on main is done by the non-elevated side (deploy.ps1 / rollback.ps1).

  The record's route decides (deploy-server.ps1 "TWO HOMES"), and state.json must still agree, else human needed:
    record cardlens = vm   nothing to restore when the redeploy was refused or failed before the containers were
                           touched (installFailed) or already put the previous image back itself (vmSelfRestored);
                           otherwise the pinned cutover-cardlens.ps1 -Redeploy -Commit <vmPrevSha> (from the record
                           only). Then Test-Server -Vm. The live checkout is not moved.
    record without it      the NSSM path below; refused if state.json now says cardlens = vm (or is unreadable).

.EXIT CODES
  0 rolled back and verified | 1 precondition failed | 3 rollback or verification failed (human needed)
#>
[CmdletBinding()]
param([switch]$DryRun)
. "$PSScriptRoot\lib.ps1"
. "$PSScriptRoot\server-vm.ps1"
Start-ScriptLog 'rollback-server' -Dir (Join-Path $script:ElevHome 'logs')
$stateFile = Join-Path $script:ElevHome 'state\server-last-deploy.json'
$live = $script:LiveDir

try {
    if (-not (Test-IsElevated) -and -not $DryRun) { throw 'must run elevated' }
    $st = Read-JsonFile -Path $stateFile
    if (-not $st) { throw "no $stateFile" }
    if ("$($st.prevSha)" -notmatch '^[0-9a-f]{40}$' -or "$($st.targetSha)" -notmatch '^[0-9a-f]{40}$') { throw 'state file has no valid prevSha/targetSha' }
    if ($st.status -eq 'rolled-back') { Write-Log 'state says this deploy was already rolled back; re-verifying only' }
    $now = ''
    try { $now = Get-CardlensHome } catch { throw "cannot tell where the cardlens server runs: $($_.Exception.Message)" }
    $recVm = ("$($st.PSObject.Properties['cardlens'] | ForEach-Object { $_.Value })" -eq 'vm')
    if ($recVm -and $now -ne 'vm') { throw "the deploy went to the docker-host VM but state.json now says cardlens = ${now}: not redeploying anywhere (human needed)" }
    if (-not $recVm -and $now -eq 'vm') { throw 'the deploy went to the NSSM services but state.json now says cardlens = vm: not starting NSSM services (human needed)' }
    if ($recVm) {
        $prevVm = "$($st.vmPrevSha)"
        $skip = [bool]($st.PSObject.Properties['installFailed'] -and $st.installFailed) -or [bool]($st.PSObject.Properties['vmSelfRestored'] -and $st.vmSelfRestored)
        if (-not $skip -and $prevVm -cnotmatch '^[0-9a-f]{40}$') { throw 'no previous VM image recorded: restore by hand (cutover-cardlens.ps1 -Redeploy -Commit <sha>, or -Rollback to NSSM)' }
        Write-Log "rollback (docker-host VM): target=$($st.targetSha) -> previous image $prevVm (issue $($st.issue), redeploy result $($st.vmRedeploy), database copy $($st.dbSnapshot))"
    }
} catch {
    Write-Log "precondition failed: $_" 'ERROR'
    Write-Output "ROLLBACK-SERVER PRECONDITION $_"
    exit $script:EXIT_PRECONDITION
}

if ($recVm) {
    if ($DryRun) { Write-Output 'ROLLBACK-SERVER DRYRUN OK'; exit $script:EXIT_OK }
    try {
        if ($st.PSObject.Properties['installFailed'] -and $st.installFailed) { Write-Log 'the VM redeploy changed nothing: no restore needed, verifying' }
        elseif ($st.PSObject.Properties['vmSelfRestored'] -and $st.vmSelfRestored) { Write-Log 'the VM redeploy already put the previous image back: verifying only' }
        else {
            Write-Log "restoring the VM to $prevVm"
            $r = Invoke-CardlensRedeploy -Sha $prevVm
            if ($r.Outcome -ne 'pass') { throw "redeploy of the previous image $prevVm ended '$($r.Outcome)': $($r.Summary)" }
        }
        Start-Sleep -Seconds 5
        if (-not (Test-Server -Vm)) { throw 'restored server failed verification' }
    } catch {
        Write-Log "ROLLBACK FAILED: $_ (database copy: $($st.dbSnapshot); by hand: cutover-cardlens.ps1 -VerifyOnly / -Redeploy -Commit <sha> / -Rollback)" 'ERROR'
        $st | Add-Member -NotePropertyName status -NotePropertyValue 'rollback-failed' -Force
        Save-JsonFile -Path $stateFile -Object $st
        Write-Output "ROLLBACK-SERVER FAILED $_"
        exit $script:EXIT_ROLLBACK_FAILED
    }
    $st | Add-Member -NotePropertyName status -NotePropertyValue 'rolled-back' -Force
    $st | Add-Member -NotePropertyName rolledBackUtc -NotePropertyValue ([DateTime]::UtcNow.ToString('o')) -Force
    Save-JsonFile -Path $stateFile -Object $st
    Write-Log "ROLLBACK complete: the docker-host VM serves $(if ($prevVm) { $prevVm } else { 'the previous image' })"
    Write-Output "ROLLBACK-SERVER OK $prevVm"
    exit $script:EXIT_OK
}

try {
    $head = Get-GitValue -Repo $live -Arguments @('rev-parse', 'HEAD')
    if ($head -ne $st.targetSha -and $head -ne $st.prevSha) { throw "live HEAD $head is neither the recorded target $($st.targetSha) nor prev $($st.prevSha); refusing" }
    $layout = "$($st.layout)"
    if ($layout -notin @('single', 'split')) { $layout = Get-ServerLayout; Write-Log "no layout in the deploy record; using the live layout: $layout" }
    $services = @(Get-ServerServices -Layout $layout)
    foreach ($s in $services) { $null = Get-Service -Name $s }
    Write-Log "rollback: live=$head -> prev=$($st.prevSha) (issue $($st.issue), lockChanged=$($st.lockChanged), layout=$layout, snapshot=$($st.snapshot) $($st.dbSnapshot))"
} catch {
    Write-Log "precondition failed: $_" 'ERROR'
    Write-Output "ROLLBACK-SERVER PRECONDITION $_"
    exit $script:EXIT_PRECONDITION
}
if ($DryRun) { Write-Output 'ROLLBACK-SERVER DRYRUN OK'; exit $script:EXIT_OK }

$nm = Join-Path $live 'node_modules'
$nmPrev = Join-Path $live 'node_modules.prev'
try {
    $restoreModules = ($st.lockChanged -and (Test-Path -LiteralPath $nmPrev))
    if ($restoreModules -or $head -ne $st.prevSha) {
        Stop-ServerServices -Services $services
        Start-Sleep -Seconds 2
        Invoke-Git -Repo $live -Arguments @('reset', '--hard', $st.prevSha) | Out-Null
        if ($restoreModules) {
            $failed = Join-Path $live ("node_modules.failed-" + (Get-Date -Format 'yyyyMMdd-HHmmss'))
            if (Test-Path -LiteralPath $nm) { Rename-Item -LiteralPath $nm -NewName (Split-Path $failed -Leaf) }
            Rename-Item -LiteralPath $nmPrev -NewName 'node_modules'
            Write-Log "restored node_modules.prev (the failed install is at $failed)"
        }
        Start-ServerServices -Services $services
    } else {
        $down = @($services | Where-Object { (Get-Service -Name $_).Status -ne 'Running' })
        if ($down.Count -gt 0) { Start-ServerServices -Services $services }
    }
    Start-Sleep -Seconds 5
    if (-not (Test-Server -Layout $layout)) { throw 'restored server failed verification' }
    foreach ($d in @(Get-ChildItem -LiteralPath $live -Directory -Filter 'node_modules.failed-*' -ErrorAction SilentlyContinue)) {
        Remove-Item -LiteralPath $d.FullName -Recurse -Force -ErrorAction SilentlyContinue
    }
} catch {
    Write-Log "ROLLBACK FAILED: $_ (data snapshot: $($st.snapshot) $($st.dbSnapshot))" 'ERROR'
    $st | Add-Member -NotePropertyName status -NotePropertyValue 'rollback-failed' -Force
    Save-JsonFile -Path $stateFile -Object $st
    Write-Output "ROLLBACK-SERVER FAILED $_"
    exit $script:EXIT_ROLLBACK_FAILED
}
$st | Add-Member -NotePropertyName status -NotePropertyValue 'rolled-back' -Force
$st | Add-Member -NotePropertyName rolledBackUtc -NotePropertyValue ([DateTime]::UtcNow.ToString('o')) -Force
Save-JsonFile -Path $stateFile -Object $st
Write-Log "ROLLBACK complete: live at $($st.prevSha)"
Write-Output "ROLLBACK-SERVER OK $($st.prevSha)"
exit $script:EXIT_OK
