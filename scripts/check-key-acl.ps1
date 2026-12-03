<#
.SYNOPSIS
  After-check for the cardlens service's private Parameters key. No elevation needed.

.DESCRIPTION
  Passes only when all of these hold:
    - a non-admin token (this user with Administrators disabled, as any unelevated
      process) gets ACCESS_DENIED opening HKLM\...\Services\cardlens\Parameters;
    - the service is Running;
    - GET /api/health answers 200 with ok: true.
  When run elevated it also checks the DACL itself (only SYSTEM and Administrators may
  read, plus -ReaderAccounts, which must be able to). Never reads or prints a value.
  Exit 0 = pass, 1 = fail.

  cardlens-public (option C) runs as NT SERVICE\cardlens-public, which NSSM needs to read
  its own key, so pass that account as a reader (example below).

  The checks are Invoke-KeyAclCheck in the shared ServiceOps module (vendor/ps-service-ops).

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File D:\projects\cardlens\scripts\check-key-acl.ps1
.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File D:\projects\cardlens\scripts\check-key-acl.ps1 -Service cardlens-public -HealthUrl http://127.0.0.1:8789/api/health -ReaderAccounts "NT SERVICE\cardlens-public"
#>
param(
  [string]$Service = 'cardlens',
  [string]$HealthUrl = 'http://127.0.0.1:8787/api/health',
  [string[]]$ReaderAccounts = @()
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'service-acl.ps1')
$ok = Invoke-KeyAclCheck -Service $Service -HealthUrl $HealthUrl -ReaderAccounts $ReaderAccounts
if ($ok) { exit 0 }
exit 1
