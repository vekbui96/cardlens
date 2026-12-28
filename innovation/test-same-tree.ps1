<#
.SYNOPSIS
  Tests for same-tree.ps1: a green CI run on files that already failed CI is refused, unless only known-flaky specs had
  failed. GitHub is stubbed; the #435 cases use the real run, commit and tree ids. No network, no git.
  powershell -ExecutionPolicy Bypass -File innovation\test-same-tree.ps1
#>
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\lib.ps1"
. "$PSScriptRoot\gate-rules.ps1"
. "$PSScriptRoot\same-tree.ps1"
$script:fail = 0; $script:pass = 0
function Check { param([bool]$Cond, [string]$What) if ($Cond) { $script:pass++ } else { $script:fail++; Write-Host "FAIL: $What" } }
function J { param([string]$Name, [string]$Conclusion = 'success') [pscustomobject]@{ name = $Name; conclusion = $Conclusion } }
$verify = 'Typecheck ' + [char]0x00B7 + ' Lint ' + [char]0x00B7 + ' Unit ' + [char]0x00B7 + ' Build'
$T = '1431224a5c74ff380feac72d8e907c7eaae042ba'; $T2 = 'a' * 40
$binder = '[v2-phone] > e2e/v2/binder.spec.ts:222:3 > filling a pocket'; $bulk = '[chromium] > e2e/bulk-mark.spec.ts:42:3 > bulk mark'
function FailedRun { param($Tree = $T, [string[]]$Failed = @('Playwright E2E'), [string]$Log = "$binder`n$bulk", $Id = 52219060700)
    [pscustomobject]@{ id = $Id; sha = 'df8c7fc4c2b9c8eac3ff7ec96f352f53cc4a16c5'; tree = $Tree; failedJobs = $Failed; log = $Log } }

# ---- the decision ------------------------------------------------------------------------------------
$d = Get-SameTreeDecision -HeadTree $T -Runs @(FailedRun)
Check (-not $d.Ok -and $d.Why -match '^SAME-TREE:' -and $d.Why -match 'df8c7fc' -and $d.Why -match '52219060700' -and $d.Why -match 'binder\.spec\.ts') "#435: same tree, binder.spec failed -> refused, naming commit, run and spec ($($d.Why))"
Check ((Get-SameTreeDecision -HeadTree $T -Runs @(FailedRun -Log $bulk)).Ok) 'same tree, only a known-flaky spec failed -> accepted'
Check ((Get-SameTreeDecision -HeadTree $T2 -Runs @(FailedRun)).Ok) 'the tree changed (a real fix, or a merge from main that brought something in) -> accepted'
Check ((Get-SameTreeDecision -HeadTree $T -Runs @()).Ok) 'no earlier run (first push) -> accepted'
Check ((Get-SameTreeDecision -HeadTree $T -Runs @(FailedRun -Failed @() -Log '')).Ok) 'same tree, earlier run cancelled with no failed job -> accepted'
Check (-not (Get-SameTreeDecision -HeadTree $T -Runs @((FailedRun -Log $bulk -Id 1), (FailedRun -Id 2))).Ok) 'one flaky-only failure does not excuse another real one'
Check (-not (Get-SameTreeDecision -HeadTree $T -Runs @(FailedRun -Failed @($verify) -Log 'x')).Ok) 'unit/lint failure on the same tree -> refused'
Check (-not (Get-SameTreeDecision -HeadTree $T -Runs @(FailedRun -Failed @('Playwright E2E', 'v2 Visual Regression') -Log $bulk)).Ok) 'visual failure next to a flaky spec -> refused'
Check (-not (Get-SameTreeDecision -HeadTree $T -Runs @(FailedRun -Log '')).Ok) 'unreadable failed log -> refused (fail closed)'
Check (-not (Get-SameTreeDecision -HeadTree '' -Runs @()).Ok) 'unreadable head tree -> refused (fail closed)'

# ---- which jobs count as failed ----------------------------------------------------------------------
$f = Get-FailedCiJobs @((J $verify), (J 'Playwright E2E shard 1/3' 'failure'), (J 'Playwright E2E' 'failure'), (J 'v2 Visual Regression'))
Check (($f -join ',') -eq 'Playwright E2E shard 1/3,Playwright E2E') 'a failed shard and the combined job'
Check (@(Get-FailedCiJobs @((J 'Playwright E2E shard 1/3' 'cancelled'), (J 'Playwright E2E' 'failure'))).Count -eq 0) 'shards only cancelled -> the combined failure is not a test failure'
Check (@(Get-FailedCiJobs @((J 'Playwright E2E shard 1/3' 'failure'), (J 'Playwright E2E shard 2/3' 'cancelled'))).Count -eq 1) 'cancelled after a shard had failed (a push over a red run) -> still a failure'
Check (@(Get-FailedCiJobs @((J 'Image build x' 'failure'), (J $verify))).Count -eq 0) 'a job that is not required does not count'

# ---- reading GitHub (stubbed) ------------------------------------------------------------------------
$script:gh = @{}; $script:asked = @()
function Get-GhJson { param([string[]]$GhArgs) $u = $GhArgs[1]; $script:asked += $u
    foreach ($k in $script:gh.Keys) { if ($u -like $k) { if ("$($script:gh[$k])" -eq 'THROW') { throw 'gh failed' }; return $script:gh[$k] } }
    return $null }
function FakeGh { $global:LASTEXITCODE = 0; $script:fakeLog }
$script:GhExe = 'FakeGh'; $script:fakeLog = $binder
$run = [pscustomobject]@{ id = 52219060700; name = 'CI'; head_sha = 'df8c7fc4'; conclusion = 'failure'; tree = $T }
$new = [pscustomobject]@{ id = 52219950261; name = 'CI'; head_sha = '46730e31'; conclusion = 'success'; tree = $T }
$jobs = [pscustomobject]@{ jobs = @((J $verify), (J 'Playwright E2E shard 2/3' 'failure'), (J 'Playwright E2E' 'failure')) }
$script:gh = @{ '*git/commits/*' = [pscustomobject]@{ tree = [pscustomobject]@{ sha = $T } }; '*branch=loop/435-x*' = @($new, $run); '*runs/52219060700/jobs*' = $jobs }
Check (-not (Test-SameTree -Repo 'o/r' -HeadSha '46730e31' -Branch 'loop/435-x').Ok) 'end to end: the #435 empty commit -> refused'
$script:fakeLog = $bulk
Check ((Test-SameTree -Repo 'o/r' -HeadSha '46730e31' -Branch 'loop/435-x').Ok) 'end to end: flaky only -> accepted'
$script:fakeLog = $binder
$script:gh.Remove('*branch=loop/435-x*'); $script:gh['*status=failure*'] = @($run)
Check (-not (Test-SameTree -Repo 'o/r' -HeadSha '46730e31' -Branch 'loop/435-x-v2').Ok) 'the same files pushed on a new branch -> refused'
$run.conclusion = 'success'
Check ((Test-SameTree -Repo 'o/r' -HeadSha '46730e31' -Branch 'loop/435-x').Ok) 'the failed run itself was re-run and passed -> accepted'
$script:gh['*status=failure*'] = 'THROW'; $threw = $false
try { $null = Test-SameTree -Repo 'o/r' -HeadSha '46730e31' -Branch 'loop/435-x' } catch { $threw = $true }
Check $threw 'GitHub unreadable -> throws (both callers refuse)'

# ---- wired in where it decides -----------------------------------------------------------------------
$mp = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'merge-pr.ps1')); $wc = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'wait-ci.ps1'))
$iTree = $mp.IndexOf('Test-SameTree -Repo'); $iMerge = $mp.IndexOf("'pr', 'merge'")
Check ($iTree -gt 0 -and $iTree -lt $iMerge -and $mp -match 'if \(-not \$st\.Ok\) \{ Refuse \$st\.Why \}') 'merge-pr refuses before it merges'
Check ($wc.IndexOf('Test-SameTree -Repo') -gt 0 -and $wc.IndexOf('Test-SameTree -Repo') -lt $wc.IndexOf('$line = Format-WaitCiLine')) 'wait-ci checks before it can print PASS'

if ($script:fail -gt 0) { Write-Host "TEST-SAME-TREE FAIL ($script:fail failed, $script:pass passed)"; exit 1 }
Write-Host "TEST-SAME-TREE PASS ($script:pass checks)"
exit 0
