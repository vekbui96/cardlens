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
. (Join-Path $PSScriptRoot 'service-acl.ps1')

function Say([string]$msg) { Write-Host "== $msg" -ForegroundColor Cyan }
function Fail([string]$msg) { Write-Host "FAILED: $msg" -ForegroundColor Red; exit 1 }

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
  [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { Fail 'run this from an elevated shell (it changes a service registry key and restarts the service)' }
if (-not (Get-Service $Service -ErrorAction SilentlyContinue)) { Fail "service $Service is not installed" }

function Test-Healthy {
  $deadline = (Get-Date).AddSeconds($HealthTimeoutSec)
  while ((Get-Date) -lt $deadline) {
    try {
      $r = Invoke-WebRequest -UseBasicParsing -Uri $HealthUrl -TimeoutSec 5
      if ($r.StatusCode -eq 200 -and (($r.Content | ConvertFrom-Json).ok -eq $true)) { return $true }
    } catch { }
    Start-Sleep -Seconds 2
  }
  return $false
}

function Restart-Cardlens([string]$why) {
  Say "restarting $Service ($why)"
  Restart-Service -Name $Service -Force
  if (Test-Healthy) { Say "$HealthUrl is healthy"; return $true }
  Write-Host "$HealthUrl did not answer ok within ${HealthTimeoutSec}s; see D:\services\logs\$Service.err.log" -ForegroundColor Yellow
  return $false
}

$path = Get-ServiceParamsPath $Service

if ($RestoreKeyAcl) {
  if (-not (Test-Path -LiteralPath $RestoreKeyAcl)) { Fail "no such backup: $RestoreKeyAcl" }
  Restore-ServiceParamsKey $Service $RestoreKeyAcl
  Write-Host "WARNING: HKLM\$path has the ACL from $RestoreKeyAcl again; if that is the old inherited one, any local account can read the cardlens secrets" -ForegroundColor Yellow
  if (-not (Restart-Cardlens 'key ACL restored')) { Fail 'service is not healthy after the restore' }
  exit 0
}

try { $backup = Protect-ServiceParamsKey -Service $Service -BackupDir $BackupDir }
catch { Fail "Parameters key: $($_.Exception.Message)" }
if ($backup) { Say "HKLM\$path made private; old ACL saved to $backup" }
else { Say "HKLM\$path was already private (SYSTEM, Administrators); nothing changed" }

$rc = Test-NonAdminRegistryOpen $path
if ($rc -ne 5) {
  if ($backup) { Restore-ServiceParamsKey $Service $backup; Write-Host 'old ACL restored' -ForegroundColor Yellow }
  Fail "a non-admin token still opens the key (RegOpenKeyEx = $rc, expected 5 ACCESS_DENIED)"
}
Say 'non-admin read: access denied'

if (Restart-Cardlens 'private Parameters key') {
  if ($backup) { Say "done. Undo: secure-service-key.ps1 -RestoreKeyAcl `"$backup`"" }
  exit 0
}

if ($backup) {
  Write-Host 'health did not come up; restoring the old key ACL' -ForegroundColor Yellow
  Restore-ServiceParamsKey $Service $backup
  Restart-Cardlens 'key ACL restored' | Out-Null
  Fail "rolled back to the old ACL ($backup); $Service was not healthy with the private key"
}
Fail "$Service is not healthy (the key was already private, so the ACL is not the cause)"
