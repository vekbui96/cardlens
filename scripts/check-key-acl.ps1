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
  read). Never reads or prints a value. Exit 0 = pass, 1 = fail.

  The checks are Invoke-KeyAclCheck in the shared ServiceOps module (vendor/ps-service-ops).

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File D:\projects\cardlens\scripts\check-key-acl.ps1
#>
param(
  [string]$Service = 'cardlens',
  [string]$HealthUrl = 'http://127.0.0.1:8787/api/health'
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'service-acl.ps1')
$ok = Invoke-KeyAclCheck -Service $Service -HealthUrl $HealthUrl
if ($ok) { exit 0 }
exit 1
