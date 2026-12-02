<#
.SYNOPSIS
  Makes the cardlens service's Parameters registry key private, restarts the service
  and checks health; restores the old ACL by itself if health fails. Run elevated.

.DESCRIPTION
  The key holds NSSM's AppEnvironmentExtra, i.e. every cardlens secret
  (scripts/service-acl.ps1 explains why it was readable by any local account).

  Default mode:
    1. back up the key's current ACL as SDDL to -BackupDir (never the values; never
       `reg export` this key, the export holds the secrets in plain text);
    2. give the key a protected DACL: SYSTEM and Administrators Full, subkeys included;
    3. re-read it and fail if any non-admin principal can still read it, then probe it
       with a non-admin token (must be ACCESS_DENIED);
    4. restart cardlens and wait for GET /api/health {ok:true};
    5. health fails -> put the backed-up ACL back, restart again, exit 1.
  Running it again is safe: an already-private key is not backed up or changed, and
  only the restart and health check repeat.

  -RestoreKeyAcl <file>: put a backed-up SDDL back (the rollback), restart, health check.

  Never reads, prints or stores a value.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File D:\projects\cardlens\scripts\secure-service-key.ps1
.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File D:\projects\cardlens\scripts\secure-service-key.ps1 -RestoreKeyAcl D:\backups\cardlens\cardlens-params-acl-<time>.sddl
#>
param(
  [string]$RestoreKeyAcl,
  [string]$Service = 'cardlens',
  [string]$HealthUrl = 'http://127.0.0.1:8787/api/health',
  [string]$BackupDir = 'D:\backups\cardlens',
  [int]$HealthTimeoutSec = 60
)

$ErrorActionPreference = 'Stop'
# The shared ServiceOps module (vendor/ps-service-ops): key ACL, non-admin probe, health probe,
# elevation check, restart/verify/rollback.
. (Join-Path $PSScriptRoot 'service-acl.ps1')

function Say([string]$msg) { Write-Host "== $msg" -ForegroundColor Cyan }
function Fail([string]$msg) { Write-Host "FAILED: $msg" -ForegroundColor Red; exit 1 }

if (-not (Test-IsElevated)) { Fail 'run this from an elevated shell (it changes a service registry key and restarts the service)' }
if (-not (Get-Service $Service -ErrorAction SilentlyContinue)) { Fail "service $Service is not installed" }

$port = ([Uri]$HealthUrl).Port

function Test-Healthy {
  # {ok:true} (byte[] body decoded), 3 answers in a row from the same listener PID.
  $h = Wait-HttpHealthy -Url $HealthUrl -TimeoutSec $HealthTimeoutSec -IntervalSec 2 -StableChecks 3 -Port $port
  if ($h) { Say "$HealthUrl is healthy"; return $true }
  Write-Host "$HealthUrl did not answer ok within ${HealthTimeoutSec}s; see D:\services\logs\$Service.err.log" -ForegroundColor Yellow
  return $false
}

function Restart-Cardlens([string]$why) {
  Say "restarting $Service ($why)"
  Restart-Service -Name $Service -Force
}

$path = Get-ServiceParamsPath $Service

if ($RestoreKeyAcl) {
  if (-not (Test-Path -LiteralPath $RestoreKeyAcl)) { Fail "no such backup: $RestoreKeyAcl" }
  Restore-ServiceParamsKey $Service $RestoreKeyAcl
  Write-Host "WARNING: HKLM\$path has the ACL from $RestoreKeyAcl again; if that is the old inherited one, any local account can read the cardlens secrets" -ForegroundColor Yellow
  Restart-Cardlens 'key ACL restored'
  if (-not (Test-Healthy)) { Fail 'service is not healthy after the restore' }
  exit 0
}

# Backup, restrict, re-read, non-admin probe (the module puts the old ACL back if the probe fails).
try { $backup = Protect-ServiceParamsKey -Service $Service -BackupDir $BackupDir }
catch { Fail "Parameters key: $($_.Exception.Message)" }
if ($backup) { Say "HKLM\$path made private; old ACL saved to $backup" }
else { Say "HKLM\$path was already private (SYSTEM, Administrators); nothing changed" }
Say 'non-admin read: access denied'

$rollback = $null
if ($backup) { $rollback = { Write-Host 'restoring the old key ACL' -ForegroundColor Yellow; Restore-ServiceParamsKey $Service $backup } }
$r = Invoke-RestartVerifyRollback -Label 'private Parameters key' -Restart { Restart-Cardlens 'private Parameters key' } -Verify { Test-Healthy } -Rollback $rollback
if ($r.Ok) {
  if ($backup) { Say "done. Undo: secure-service-key.ps1 -RestoreKeyAcl `"$backup`"" }
  exit 0
}
if ($r.RolledBack) { Fail "rolled back to the old ACL ($backup); $Service was not healthy with the private key (healthy after the restore: $($r.RollbackHealthy))" }
Fail "$Service is not healthy (the key was already private, so the ACL is not the cause)"
