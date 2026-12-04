<#
.SYNOPSIS
  Unit tests for gate-rules.ps1: the CI verdict merge-pr.ps1 merges on (and wait-ci.ps1 reports), the
  one-rerun rule for known-flaky e2e specs, the live-server gap rule, and whether a build session left the
  deploy state certain, and the plan-budget gate (verdict x session kind x model, stale / missing file,
  -IgnoreBudget, the precheck under it). The queue and session rules are in test-queue-rules.ps1. No network, no git.
  powershell -ExecutionPolicy Bypass -File innovation\test-gate-rules.ps1
#>
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\lib.ps1"          # the gap rule's path classifier is shared with the elevated deploy-server.ps1
. "$PSScriptRoot\gate-rules.ps1"
$script:fail = 0; $script:pass = 0
function Check { param([bool]$Cond, [string]$What) if ($Cond) { $script:pass++ } else { $script:fail++; Write-Host "FAIL: $What" } }
function Job { param([string]$Name, [string]$Status = 'completed', [string]$Conclusion = 'success', [string]$Started = '2026-11-16T22:00:00Z')
    [pscustomobject]@{ name = $Name; status = $Status; conclusion = $Conclusion; started_at = $Started; html_url = "https://github.com/x/runs/$Name" } }
$verify = 'Typecheck ' + [char]0x00B7 + ' Lint ' + [char]0x00B7 + ' Unit ' + [char]0x00B7 + ' Build'   # the real job name has middle dots
function Ci { param([object[]]$Runs, [double]$Min = 1) return (Get-CiVerdict -CheckRuns $Runs -MissingMinutes $Min) }

# ---- CI verdict ------------------------------------------------------------------------------------
$all = @((Job $verify), (Job 'Playwright E2E'), (Job 'v2 Visual Regression'))
Check ((Ci $all).State -eq 'ok') 'all three completed + success -> ok'
Check ((Ci (@($all) + @(Job 'Deploy (Pages)' 'completed' 'skipped'))).State -eq 'ok') 'an unrelated skipped job does not matter'
Check ((Ci @((Job $verify), (Job 'Playwright E2E' 'in_progress' ''), (Job 'v2 Visual Regression'))).State -eq 'pending') 'e2e in progress -> pending'
Check ((Ci @((Job $verify), (Job 'Playwright E2E' 'queued' ''), (Job 'v2 Visual Regression'))).State -eq 'pending') 'e2e queued -> pending'
$v = Ci @((Job $verify), (Job 'Playwright E2E' 'completed' 'failure'), (Job 'v2 Visual Regression'))
Check ($v.State -eq 'failed' -and $v.Failed[0] -match 'Playwright E2E') 'e2e failure -> failed (fix round)'
Check ((Ci @((Job $verify 'completed' 'timed_out'), (Job 'Playwright E2E'), (Job 'v2 Visual Regression'))).State -eq 'failed') 'timed_out -> failed'
foreach ($bad in 'skipped', 'cancelled', 'neutral', 'stale', 'action_required') {
    $v = Ci @((Job $verify), (Job 'Playwright E2E' 'completed' $bad), (Job 'v2 Visual Regression'))
    Check ($v.State -eq 'refuse') "e2e $bad -> refuse"
}
Check ((Ci @((Job $verify), (Job 'Playwright E2E'), (Job 'v2 Visual Regression' 'completed' 'skipped'))).State -eq 'refuse') 'visual skipped -> refuse'
Check ((Ci @((Job $verify 'completed' 'cancelled'), (Job 'Playwright E2E'), (Job 'v2 Visual Regression'))).State -eq 'refuse') 'verify cancelled -> refuse'
# missing jobs: pending within the grace period, refuse after it
Check ((Ci @((Job $verify), (Job 'v2 Visual Regression')) 3).State -eq 'pending') 'e2e missing at 3 min -> pending'
$v = Ci @((Job $verify), (Job 'v2 Visual Regression')) 11
Check ($v.State -eq 'refuse' -and ($v.Refuse -join ' ') -match 'Playwright E2E never appeared') 'e2e missing at 11 min -> refuse'
Check ((Ci @() 11).State -eq 'refuse') 'no checks at all after 11 min -> refuse'
# sharded E2E: the combined job appears only after every shard ends, so an open shard keeps it pending past the grace
$sh = @((Job $verify), (Job 'v2 Visual Regression'), (Job 'Playwright E2E shard 1/3'), (Job 'Playwright E2E shard 2/3'), (Job 'Playwright E2E shard 3/3' 'in_progress' ''))
Check ((Ci $sh 14).State -eq 'pending') 'e2e combined missing but shard 3/3 running at 14 min -> pending'
Check ((Ci @((Job $verify), (Job 'v2 Visual Regression'), (Job 'Playwright E2E shard 1/3' 'queued' '')) 20).State -eq 'pending') 'shard queued -> pending'
$v = Ci @((Job $verify), (Job 'v2 Visual Regression'), (Job 'Playwright E2E shard 1/3'), (Job 'Playwright E2E shard 2/3'), (Job 'Playwright E2E shard 3/3')) 11
Check ($v.State -eq 'refuse' -and ($v.Refuse -join ' ') -match 'Playwright E2E never appeared') 'all shards done, combined never appeared at 11 min -> refuse'
Check ((Ci @((Job $verify), (Job 'v2 Visual Regression'), (Job 'Playwright E2E shard 1/3' 'completed' 'failure'), (Job 'Playwright E2E' 'completed' 'failure'))).State -eq 'failed') 'shard failed + combined failed -> failed'
Check ((Ci @() 0).State -eq 'pending') 'no checks yet -> pending'
# a failure and a refusal together: refuse wins (never merge, never "fix" a skipped job by retrying)
Check ((Ci @((Job $verify 'completed' 'failure'), (Job 'Playwright E2E' 'completed' 'skipped'), (Job 'v2 Visual Regression'))).State -eq 'refuse') 'failure + skipped -> refuse'
# re-run attempt: the newest run of a job decides
$v = Ci @((Job 'Playwright E2E' 'completed' 'failure' '2026-11-16T22:00:00Z'), (Job 'Playwright E2E' 'completed' 'success' '2026-11-16T22:20:00Z'), (Job $verify), (Job 'v2 Visual Regression'))
Check ($v.State -eq 'ok') 'newest attempt of a job decides (rerun passed -> ok)'
# a similarly named job does not satisfy the requirement
Check ((Ci @((Job $verify), (Job 'Playwright E2E (shard 1)'), (Job 'v2 Visual Regression')) 11).State -eq 'refuse') 'exact job name required for e2e'

# ---- one rerun for known-flaky specs -------------------------------------------------------------
$logBulk = "Playwright E2E`tRun E2E`t  1) [chromium] > e2e/bulk-mark.spec.ts:42:3 > bulk mark marks a range`n  1 failed"
$v = Get-FlakyRerunVerdict -FailedLog $logBulk -RunAttempt 1 -FailedJobs @('Playwright E2E')
Check ($v.Allowed) "bulk-mark only, first attempt -> rerun allowed ($($v.Reason))"
$v = Get-FlakyRerunVerdict -FailedLog "  [chromium] > v2/target-sealed.spec.ts:10:1 > sealed" -RunAttempt 1 -FailedJobs @('Playwright E2E')
Check ($v.Allowed) 'Target spec (path without e2e/) -> rerun allowed'
$v = Get-FlakyRerunVerdict -FailedLog $logBulk -RunAttempt 2 -FailedJobs @('Playwright E2E')
Check (-not $v.Allowed -and $v.Reason -match 'already re-run') 'second attempt -> refused'
$v = Get-FlakyRerunVerdict -FailedLog ($logBulk + "`n  2) [chromium] > e2e/binders.spec.ts:7:1 > binder") -RunAttempt 1 -FailedJobs @('Playwright E2E')
Check (-not $v.Allowed -and $v.Reason -match 'binders\.spec\.ts') 'a non-flaky spec also failed -> refused'
$v = Get-FlakyRerunVerdict -FailedLog $logBulk -RunAttempt 1 -FailedJobs @('Playwright E2E', 'v2 Visual Regression')
Check (-not $v.Allowed) 'visual also failed -> refused'
$v = Get-FlakyRerunVerdict -FailedLog $logBulk -RunAttempt 1 -FailedJobs @('Playwright E2E shard 2/3', 'Playwright E2E')
Check ($v.Allowed) 'sharded e2e: a flaky spec in one shard (plus the aggregate job) may be re-run once'
$v = Get-FlakyRerunVerdict -FailedLog $logBulk -RunAttempt 1 -FailedJobs @('Playwright E2E shard 2/3', 'Playwright E2E', 'v2 Visual Regression')
Check (-not $v.Allowed) 'sharded e2e: another failed job still refuses the rerun'
Check ((Ci @((Job $verify), (Job 'Playwright E2E shard 1/3'), (Job 'Playwright E2E shard 2/3'), (Job 'v2 Visual Regression')) 11).State -eq 'refuse') 'shards alone never stand in for the required Playwright E2E job'
Check ((Ci @((Job $verify), (Job 'Playwright E2E shard 1/3' 'completed' 'failure'), (Job 'Playwright E2E' 'completed' 'failure'), (Job 'v2 Visual Regression'))).State -eq 'failed') 'a failed shard fails the required Playwright E2E job -> fix round'
$v = Get-FlakyRerunVerdict -FailedLog 'Error: something else' -RunAttempt 1 -FailedJobs @('Playwright E2E')
Check (-not $v.Allowed -and $v.Reason -match 'no failing spec') 'no spec in the log -> refused'

# ---- gap rule --------------------------------------------------------------------------------------
# the real Get-ServerPaths result for this repo (tsconfig.node.json include + server + package files)
$sp = @('vite.config.ts', 'playwright.config.ts', 'server', 'src/storage/printings.ts', 'src/storage/binders.ts', 'src/models/binderLayout.ts',
    'src/models/binderParse.ts', 'src/models/cards.ts', 'src/integrations/pricing/normalize.ts', 'package.json', 'package-lock.json')
function Gap { param([string[]]$Protected, [string[]]$Own = @('src/web/home/Home.tsx')) return (Get-GapDecision -Protected $Protected -OwnFiles $Own -ServerPaths $sp) }

# inert gap -> allow (listed in Ignored, never refused)
$g = Gap @('innovation/LOOP.md', 'innovation/run-loop.ps1')
Check ($g.Refuse.Count -eq 0 -and $g.Ignored.Count -eq 2) 'gap: innovation/** only (the PRs #10/#13 case behind #11/#15) -> allowed, listed'
$g = Gap @('.github/ISSUE_TEMPLATE/device-feedback.yml', 'innovation/PRODUCT.md')
Check ($g.Refuse.Count -eq 0 -and $g.Ignored.Count -eq 2 -and $g.Block.Count -eq 0) 'gap: .github/ + innovation/ (PR #23, the #22 refusal) -> allowed, listed'
$g = Gap @('.github/workflows/ci.yml', 'playwright.config.ts', 'src/storage/caches.ts', 'scripts/build-card-index.mjs', 'render.yaml', '.claude/settings.json')
Check ($g.Refuse.Count -eq 0 -and $g.Ignored.Count -eq 6) "gap: CI, e2e config, client-only cache versions, scripts, deploy config -> inert, allowed (refused: $($g.Refuse -join '; '))"
$g = Gap @('innovation\README.md')
Check ($g.Ignored.Count -eq 1 -and $g.Ignored[0] -eq 'innovation/README.md') 'gap: backslash path normalised'
$g = Gap @()
Check ($g.Refuse.Count -eq 0 -and $g.Ignored.Count -eq 0) 'nothing protected -> nothing to say'

# protected paths in the gap that change what the live server runs -> refuse (Block), named
$g = Gap @('server/collectionStore.ts', '.github/workflows/ci.yml')
Check ($g.Refuse.Count -eq 1 -and $g.Block -contains 'server/collectionStore.ts' -and $g.Refuse[0] -match 'changes what the live server runs' -and $g.Ignored -contains '.github/workflows/ci.yml') 'gap: protected server file (sync store) -> refuse, .github still only listed'
$g = Gap @('src/storage/printings.ts')
Check ($g.Refuse.Count -eq 1 -and $g.Block -contains 'src/storage/printings.ts') 'gap: shared merge rule (tsconfig.node.json include) -> refuse'
$g = Gap @('public/card-index/latest.json')
Check ($g.Refuse.Count -eq 1) 'gap: card index (recognition reads it from the live checkout) -> refuse'
$g = Gap @('server/targetBot.ts')
Check ($g.Refuse.Count -eq 1) 'gap: Target bot route -> refuse'
# the SQLite store, its tool, the role split and request security are protected (2026-12-02) and change what the server runs
$newProt = @('server/sqlite.ts', 'server/tools/store-cli.ts', 'server/roles.ts', 'server/security.ts', 'server/storeTransfer.ts', 'server/storeStorage.ts', 'server/stores.ts')
Check (@($newProt | Where-Object { Test-ProtectedPath $_ }).Count -eq $newProt.Count) 'protected: SQLite schema/migrations, store tool, role split, request security'
Check (-not (Test-ProtectedPath 'server/index.ts') -and -not (Test-ProtectedPath 'server/sqlite.test.ts')) 'not protected: an ordinary server file, a test beside a protected file'
$g = Gap @($newProt)
Check ($g.Refuse.Count -eq $newProt.Count -and $g.Block.Count -eq $newProt.Count) "gap: those in the live-server gap -> refuse ($($g.Block -join ', '))"
$g = Gap @('.env.production')
Check ($g.Refuse.Count -eq 1) 'gap: .env file -> refuse'
$g = Gap @('src/scan/phash.ts')
Check ($g.Refuse.Count -eq 0 -and $g.Ignored -contains 'src/scan/phash.ts') 'gap: client-only scanner gate (not in tsconfig.node.json) -> inert for the live server'

# the PR's OWN diff stays strict
$g = Gap @('innovation/LOOP.md') -Own @('innovation/LOOP.md')
Check ($g.Refuse.Count -eq 1 -and $g.Refuse[0] -match 'changed by this PR') 'own diff touching innovation/ -> refuse'
$g = Gap @('.github/workflows/ci.yml') -Own @('src/a.ts', '.github/workflows/ci.yml')
Check ($g.Refuse.Count -eq 1 -and $g.Refuse[0] -match 'changed by this PR') 'own diff touching .github/ -> refuse'
$g = Gap @('public/card-index/index.json') -Own @('public/card-index/index.json')
Check ($g.Refuse.Count -eq 1 -and $g.Refuse[0] -match 'changed by this PR') 'own diff touching a protected path -> refuse (once, as its own)'

# the shared classifier (lib.ps1), used by the elevated deploy-server.ps1 on live HEAD..target
Check (Test-LiveAffectingPath 'server/routes/catalog.ts' $sp) 'live-affecting: server/'
Check (Test-LiveAffectingPath 'package-lock.json' $sp) 'live-affecting: lockfile'
Check (Test-LiveAffectingPath 'src/models/cards.ts' $sp) 'live-affecting: shared src'
Check (-not (Test-LiveAffectingPath 'src/web/home/Home.tsx' $sp)) 'not live-affecting: client-only src'
Check (-not (Test-LiveAffectingPath 'vite.config.ts' $sp)) 'not live-affecting: vite config (typecheck-only include)'
Check (-not (Test-LiveAffectingPath 'e2e/v2/home.spec.ts' $sp)) 'not live-affecting: e2e'
Check (-not (Test-LiveAffectingPath 'serverless/x.ts' $sp)) 'not live-affecting: prefix match is per path segment'
$s = Split-ProtectedByLiveImpact -Protected @('innovation/lib.ps1', '.github/workflows/ci.yml', 'server/binderStore.ts') -ServerPaths $sp
Check ($s.Block.Count -eq 1 -and $s.Block[0] -eq 'server/binderStore.ts' -and $s.Inert.Count -eq 2) 'elevated split: only the server-run protected path blocks'

# (proposal slots, specs, failure markers / retry, the precheck and the session planning: test-queue-rules.ps1)

# ---- wait-ci.ps1: one result line, failed job names, the log tail -----------------------------------
$sha = '0123456789abcdef0123456789abcdef01234567'
$ok = Ci $all
Check ((Format-WaitCiLine -Verdict $ok -Sha $sha -WaitedMinutes 6) -match '^WAIT-CI PASS 0123456 after 6 min') 'wait-ci: PASS line'
$v = Ci @((Job $verify), (Job 'Playwright E2E' 'completed' 'failure'), (Job 'v2 Visual Regression' 'completed' 'failure'))
$l = Format-WaitCiLine -Verdict $v -Sha $sha -WaitedMinutes 7
Check ($l -match '^WAIT-CI FAIL 0123456' -and $l -match 'failed jobs: Playwright E2E, v2 Visual Regression') "wait-ci: FAIL line names every failed job ($l)"
$v = Ci @((Job $verify), (Job 'Playwright E2E' 'completed' 'cancelled'), (Job 'v2 Visual Regression'))
Check ((Format-WaitCiLine -Verdict $v -Sha $sha) -match '^WAIT-CI REFUSED .*not a test failure') 'wait-ci: a cancelled job is REFUSED, not FAIL (failure class ci-infra)'
$v = Ci @((Job $verify), (Job 'Playwright E2E' 'in_progress' ''), (Job 'v2 Visual Regression'))
Check ((Format-WaitCiLine -Verdict $v -Sha $sha -WaitedMinutes 9 -TimeoutMinutes 45) -match '^WAIT-CI PENDING .*call wait-ci.ps1 again') 'wait-ci: still running within the cap -> PENDING'
Check ((Format-WaitCiLine -Verdict $v -Sha $sha -WaitedMinutes 46 -TimeoutMinutes 45) -match '^WAIT-CI TIMEOUT') 'wait-ci: past the cap -> TIMEOUT (failure class ci-timeout)'
$log = (@(1..60 | ForEach-Object { "Playwright E2E`tRun E2E`t2026-11-17T10:00:$('{0:00}' -f ($_ % 60)).1234567Z line $_" }) + @("Playwright E2E`tRun E2E`t2026-11-17T10:01:00.0000000Z $([char]27)[31m  1) e2e/binders.spec.ts:12 failed$([char]27)[0m")) -join "`n"
$tail = @(Get-CiLogTail -Log $log -Lines 10)
Check ($tail.Count -eq 11 -and $tail[0] -match 'Playwright E2E \(last 10 of 61' -and $tail[-1] -eq '  1) e2e/binders.spec.ts:12 failed') "log tail: per job, last N lines, timestamps and colour codes stripped ($($tail[-1]))"
Check (@(Get-CiLogTail -Log '').Count -eq 0) 'log tail: empty log -> nothing'

# ---- may the next build start? (a merge whose deploy was not verified stops the run) ------------------
$t0 = [datetime]'2026-11-17T10:00:00Z'
$m = [pscustomobject]@{ mergeSha = $sha; mergedUtc = '2026-11-17T11:00:00Z' }
Check ((Get-DeployCertainty -SessionStart $t0 -MergeRec $null).Certain) 'nothing merged -> certain'
Check ((Get-DeployCertainty -SessionStart $t0 -MergeRec ([pscustomobject]@{ mergeSha = $sha; mergedUtc = '2026-11-16T11:00:00Z' })).State -eq 'none') 'a merge from an earlier session does not count'
$c = Get-DeployCertainty -SessionStart $t0 -MergeRec $m -DeployRec ([pscustomobject]@{ mergeSha = $sha; status = "DEPLOY OK merge=$sha" })
Check ($c.Certain -and $c.State -eq 'deployed') 'DEPLOY OK -> certain (deployed)'
$c = Get-DeployCertainty -SessionStart $t0 -MergeRec $m -DeployRec ([pscustomobject]@{ mergeSha = $sha; status = 'DEPLOY ROLLED-BACK health failed' })
Check ($c.Certain -and $c.State -eq 'rolled-back') 'DEPLOY ROLLED-BACK -> certain (rolled back)'
$c = Get-DeployCertainty -SessionStart $t0 -MergeRec $m -DeployRec ([pscustomobject]@{ mergeSha = $sha; status = 'DEPLOY PRECONDITION x' }) -RollbackRec ([pscustomobject]@{ mergeSha = $sha; status = 'ROLLBACK OK' })
Check ($c.Certain -and $c.State -eq 'rolled-back') 'precondition after the merge, then rollback.ps1 -RevertOnly OK -> certain'
$c = Get-DeployCertainty -SessionStart $t0 -MergeRec $m
Check (-not $c.Certain -and $c.Reason -match 'no deploy record') 'merged, never deployed (session killed) -> UNCERTAIN'
$c = Get-DeployCertainty -SessionStart $t0 -MergeRec $m -DeployRec ([pscustomobject]@{ mergeSha = $sha; status = 'started' })
Check (-not $c.Certain -and $c.Reason -match 'deploy: started') 'deploy killed half way -> UNCERTAIN'
$c = Get-DeployCertainty -SessionStart $t0 -MergeRec $m -DeployRec ([pscustomobject]@{ mergeSha = $sha; status = 'DEPLOY ROLLBACK-FAILED x' })
Check (-not $c.Certain) 'deploy and its rollback failed -> UNCERTAIN'
$c = Get-DeployCertainty -SessionStart $t0 -MergeRec $m -RollbackRec ([pscustomobject]@{ mergeSha = $sha; status = 'ROLLBACK FAILED' })
Check (-not $c.Certain -and $c.Reason -match 'rollback: ROLLBACK FAILED') 'rollback failed -> UNCERTAIN'
$c = Get-DeployCertainty -SessionStart $t0 -MergeRec $m -DeployRec ([pscustomobject]@{ mergeSha = 'ffffffffffffffffffffffffffffffffffffffff'; status = 'DEPLOY OK' })
Check (-not $c.Certain) 'a DEPLOY OK for another merge does not count'

# ---- plan budget (the ops hub's D:\hub\state\plan-budget.json; stale or missing = unknown = no Opus) ------
$now = [datetime]::Parse('2026-11-20T18:00:00Z', [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]'AssumeUniversal,AdjustToUniversal')
function Bj { param([string]$V = 'normal', [string]$Gen = '2026-11-20T17:50:00Z', $Schema = 1, $Stale = 30, [string[]]$Reasons = @('5h 91% >= 85'))
    ([ordered]@{ schema = $Schema; generatedAt = $Gen; verdict = $V; reasons = @($Reasons); fiveHour = [ordered]@{ pct = 91; resetsAt = '2026-11-20T20:00:00Z'; observedAt = $Gen }; weekly = $null; thresholds = @{}; staleAfterMinutes = $Stale } | ConvertTo-Json -Depth 5) }
foreach ($v in 'normal', 'no-opus', 'hold') {
    $b = Get-PlanBudgetVerdict -Text (Bj $v) -NowUtc $now
    Check ($b.Verdict -eq $v -and -not $b.Warn -and $b.Reason -match "plan budget $v" -and $b.Reason -match '5h 91%' -and $b.Reason -match '10 min ago') "fresh $v -> $v ($($b.Reason))"
}
$b = Get-PlanBudgetVerdict -Text (Bj 'NO-OPUS ') -NowUtc $now
Check ($b.Verdict -eq 'no-opus') 'verdict is case/space tolerant'
foreach ($c in @(
        @{ T = $null; W = 'missing' }, @{ T = ''; W = 'missing' }, @{ T = '{not json'; W = 'not valid JSON' },
        @{ T = (Bj 'hold' -Schema 2); W = 'schema' }, @{ T = '{"verdict":"hold","generatedAt":"2026-11-20T17:59:00Z"}'; W = 'schema' },
        @{ T = (Bj 'pause'); W = 'unknown' }, @{ T = (Bj 'hold' -Gen 'yesterday'); W = 'generatedAt' },
        @{ T = (Bj 'hold' -Gen '2026-11-20T17:29:00Z'); W = 'stale' })) {
    $b = Get-PlanBudgetVerdict -Text $c.T -NowUtc $now
    Check ($b.Verdict -eq 'no-opus' -and $b.Unknown -and $b.Warn -and $b.Reason -match $c.W -and $b.Reason -match 'unknown' -and $b.Reason -match 'no Opus') "decision 8: $($c.W) -> unknown = no-opus + WARN ($($b.Reason))"
}
$b = Get-PlanBudgetVerdict -Text (Bj 'hold' -Gen '2026-11-20T17:31:00Z') -NowUtc $now
Check ($b.Verdict -eq 'hold') '29 min old with staleAfterMinutes 30 -> still used'
$b = Get-PlanBudgetVerdict -Text (Bj 'hold' -Gen '2026-11-20T17:00:00Z' -Stale 90) -NowUtc $now
Check ($b.Verdict -eq 'hold') 'staleAfterMinutes from the file is honoured (60 min old, stale after 90)'
$b = Get-PlanBudgetVerdict -Text (Bj 'hold' -Gen '2026-11-20T17:20:00Z' -Stale 0) -NowUtc $now
Check ($b.Verdict -eq 'no-opus' -and $b.Unknown -and $b.Warn) 'staleAfterMinutes missing/0 -> default 30 (40 min old is stale: unknown, a stale hold is no Opus, not a hold)'
$b = Get-PlanBudgetVerdict -Text (Bj 'hold' -Gen '2026-11-20T10:50:00-07:00') -NowUtc $now
Check ($b.Verdict -eq 'hold') 'generatedAt with an offset is converted to UTC'
$b = Get-PlanBudgetVerdict -Text $null -ReadError 'access denied' -NowUtc $now
Check ($b.Verdict -eq 'no-opus' -and $b.Unknown -and $b.Warn -and $b.Reason -match 'unreadable') 'unreadable -> unknown = no-opus + WARN'
$b = Get-PlanBudgetVerdict -Text (Bj 'hold') -NowUtc $now -Ignore
Check ($b.Verdict -eq 'normal' -and -not $b.Warn -and -not $b.Unknown -and $b.Reason -match 'IgnoreBudget') '-IgnoreBudget -> normal, no warning, even on hold'
Check (-not (Get-PlanBudgetVerdict -Text (Bj 'normal') -NowUtc $now).Unknown) 'a fresh verdict is not unknown'
$b = Get-PlanBudgetVerdict -Text (Bj 'hold' -Reasons @('x <!-- innovation-loop --> @vekbui96')) -NowUtc $now
Check ($b.Reason -notmatch '<!--' -and $b.Reason -notmatch '@') 'reasons are made safe (no markers, no mentions)'

# verdict x model
$opus = 'claude-opus-5-5'; $son = 'claude-sonnet-5-5'
Check ((Test-BudgetAllowsModel 'normal' $opus) -and (Test-BudgetAllowsModel 'normal' $son)) 'normal: every model'
Check (-not (Test-BudgetAllowsModel 'no-opus' $opus) -and (Test-BudgetAllowsModel 'no-opus' $son)) 'no-opus: Sonnet yes, Opus no'
Check (-not (Test-BudgetAllowsModel 'no-opus' 'opus') -and -not (Test-BudgetAllowsModel 'no-opus' 'claude-opus-5-5[1m]')) 'no-opus: aliases and suffixes still count as Opus'
Check (-not (Test-BudgetAllowsModel 'no-opus' '')) 'no-opus: an empty model (claude default) counts as Opus'
Check (-not (Test-BudgetAllowsModel 'hold' $son) -and -not (Test-BudgetAllowsModel 'hold' $opus)) 'hold: nothing'

# verdict x session kind (sessions.json shape since 2026-11-23: builds on Sonnet; Opus only for model:opus, a server
# deploy named in the proposal, or the Opus retry; propose + review Sonnet)
$cfg = Get-SessionConfig $null
$lo = @{ 12 = @('loop:proposal', 'approved', 'model:opus'); 13 = @('loop:proposal', 'approved', 'size:small'); 14 = @('approved', 'test-only'); 15 = @('loop:proposal', 'approved')
    16 = @('loop:proposal', 'approved'); 17 = @('loop:proposal', 'approved', 'loop:failed') }
$sp = Split-BuildableByBudget -Buildable @(12, 13, 14) -LabelsOf $lo -Config $cfg -Verdict 'normal'
Check ((@($sp.Allowed) -join ',') -eq '12,13,14' -and @($sp.Deferred).Count -eq 0) 'normal: every build allowed'
$sp = Split-BuildableByBudget -Buildable @(12, 13, 14) -LabelsOf $lo -Config $cfg -Verdict 'no-opus'
Check ((@($sp.Allowed) -join ',') -eq '13,14' -and (@($sp.Deferred | ForEach-Object { $_.Issue }) -join ',') -eq '12' -and $sp.Deferred[0].Model -eq $opus) 'no-opus: the model:opus build is deferred, small/test-only builds run'
$sp = Split-BuildableByBudget -Buildable @(15, 16, 17) -LabelsOf $lo -Config $cfg -Verdict 'no-opus' -ServerDeploy @(16) -OpusRetry @(17)
Check ((@($sp.Allowed) -join ',') -eq '15' -and (@($sp.Deferred | ForEach-Object { $_.Issue }) -join ',') -eq '16,17') "no-opus: a plain build runs on Sonnet; the server build and the Opus retry wait (allowed $(@($sp.Allowed) -join ','))"
$sp = Split-BuildableByBudget -Buildable @(12, 13) -LabelsOf $lo -Config $cfg -Verdict 'no-opus' -Override $son
Check (@($sp.Deferred).Count -eq 0) 'no-opus + run-loop -Model sonnet: every build runs on Sonnet, nothing deferred'
$sp = Split-BuildableByBudget -Buildable @(13) -LabelsOf $lo -Config $cfg -Verdict 'no-opus' -Override $opus
Check (@($sp.Allowed).Count -eq 0) 'no-opus + run-loop -Model opus: even a small build is deferred'
$sp = Split-BuildableByBudget -Buildable @(12, 13) -LabelsOf $lo -Config $cfg -Verdict 'hold'
Check (@($sp.Allowed).Count -eq 0 -and @($sp.Deferred).Count -eq 2) 'hold: no build'
Check ((Test-BudgetAllowsModel 'no-opus' (Get-SessionModel -Kind 'propose' -Config $cfg)) -and (Test-BudgetAllowsModel 'no-opus' (Get-SessionModel -Kind 'review' -Config $cfg))) 'no-opus: proposal and review sessions (Sonnet) may run'

# the precheck under the budget
function Qb { param([int[]]$B, [int]$Free) [pscustomobject]@{ buildable = @($B); retry = @(); slots = [pscustomobject]@{ free = $Free; cap = 5; awaitingReview = @() }; waitingOnVe = @() } }
$hold = [pscustomobject]@{ Verdict = 'hold'; Reason = 'plan budget hold (5h 97%)'; Warn = $false }
$noop = [pscustomobject]@{ Verdict = 'no-opus'; Reason = 'plan budget no-opus (5h 88%)'; Warn = $false }
$p = Get-PrecheckDecision -Queue (Qb @(12) 3) -Mode 'FULL' -Budget $hold
Check (-not $p.Launch -and $p.Hold -and $p.Reason -match 'hold') "hold: no launch even with work queued ($($p.Reason))"
Check (-not (Get-PrecheckDecision -Queue $null -Mode 'FULL' -Budget $hold).Launch) 'hold: no launch even when the queue check failed'
Check (-not (Get-PrecheckDecision -Queue (Qb @() 0) -Mode 'PRODUCT_REVIEW' -Budget $hold).Launch) 'hold: not even the product review'
$p = Get-PrecheckDecision -Queue (Qb @(12) 0) -Mode 'FULL' -Budget $noop -Deferred @(12)
Check (-not $p.Launch -and -not $p.Hold -and $p.Reason -match '0 buildable' -and $p.Reason -match 'deferred by the plan budget \(#12\)') "no-opus, only an Opus build, no slot -> no launch ($($p.Reason))"
Check ((Get-PrecheckDecision -Queue (Qb @(12, 13) 0) -Mode 'FULL' -Budget $noop -Deferred @(12)).Launch) 'no-opus + a small build -> launch'
Check ((Get-PrecheckDecision -Queue (Qb @(12) 2) -Mode 'FULL' -Budget $noop -Deferred @(12)).Launch) 'no-opus + a free slot -> launch for proposals'
Check (-not (Get-PrecheckDecision -Queue (Qb @() 2) -Mode 'FULL' -Budget $noop -PhaseBAllowed $false).Launch) 'no-opus + proposals configured on Opus -> no launch'
Check (-not (Get-PrecheckDecision -Queue (Qb @() 0) -Mode 'PRODUCT_REVIEW' -Budget $noop -PhaseBAllowed $false).Launch) 'no-opus + review on Opus -> no launch'
$p = Get-PrecheckDecision -Queue (Qb @(12) 0) -Mode 'FULL'
Check ($p.Launch -and -not $p.Hold) 'no budget given -> behaves as before'
$fo = Get-PlanBudgetVerdict -Text $null -NowUtc $now
Check ($fo.Verdict -eq 'no-opus') 'missing file -> unknown = no-opus'
Check ((Get-PrecheckDecision -Queue (Qb @(12, 13) 0) -Mode 'FULL' -Budget $fo -Deferred @(12)).Launch) 'missing file + a Sonnet build -> launch (the Opus build waits)'
Check (-not (Get-PrecheckDecision -Queue (Qb @(12) 0) -Mode 'FULL' -Budget $fo -Deferred @(12)).Launch) 'missing file + only an Opus build, no slot -> no launch'
Check (((Split-BuildableByBudget -Buildable @(12, 13) -LabelsOf $lo -Config $cfg -Verdict $fo.Verdict).Allowed -join ',') -eq '13') 'missing file: the model:opus build is deferred, the small one runs'
# ---- daily run cap (Ve 2026-12-04: 12 runs a day; soft drain cap 10) ------------------------------------
Check ($script:RunCapPerDay -eq 12 -and $script:DrainRunCapPerDay -eq 10) 'run caps: 12 runs a day, drains stop at 10'
$day = [datetime]'2026-12-03T15:00:00'
$names = @('run-20261203-000501.log', 'run-20261203-235959.log', 'run-20261203-101010.rundata.json', 'run-20261203-101010.summary.md', 'run-cap-202612.log',
    'run-20261202-235900.log', 'run-20261204-000100.log', 'run-20261203-1010.log', 'watch-202612.log')
Check ((Get-RunCountForDay -Names $names -Day $day) -eq 2) "run count: only today's run-<yyyyMMdd>-<HHmmss>.log files ($(Get-RunCountForDay -Names $names -Day $day))"
Check ((Get-RunCountForDay -Names @() -Day $day) -eq 0) 'run count: no logs -> 0'
$rc = Get-RunCapDecision -RunsToday 11
Check (-not $rc.Refuse -and $rc.Reason -match 'run 12 of 12') "11 runs today -> the 12th may start ($($rc.Reason))"
$rc = Get-RunCapDecision -RunsToday 12
Check ($rc.Refuse -and $rc.Reason -match '12 of 12') "12 runs today -> refused ($($rc.Reason))"
Check ((Get-RunCapDecision -RunsToday 25).Refuse) '25 runs today -> refused'
$rc = Get-RunCapDecision -RunsToday 30 -Exempt -ExemptWhy 'selftest'
Check (-not $rc.Refuse -and $rc.Reason -match 'selftest') 'exempt (selftest, dry run, product review, -IgnoreRunCap) -> never refused'
Check (-not (Get-RunCapDecision -RunsToday 99 -Cap 0).Refuse) 'cap 0 -> no cap'
Check ((Get-DrainRunCapReason -RunsToday 9) -eq '') '9 runs ended today -> drains go on'
$dr = Get-DrainRunCapReason -RunsToday 10
Check ($dr -match 'drains stop at 10') "10 runs today -> buildCapped ($dr)"
# the soft cap in drain.json stops the drain (the watcher's and the queue's Get-DrainDecision) for the rest of the day
$prev = [pscustomobject]@{ schema = 1; runId = '20261203-140000'; endedAt = '2026-12-03T14:30:00'; result = 'OK'; buildable = @(401, 402); head = 401; needsOpus = @(402)
    progress = 1; rolledBack = $false; needsVe = $false; buildCapped = ''; policyDueAt = ''; mergeDueAt = '2026-12-03T16:00:00Z'
    history = @([pscustomobject]@{ runId = '20261203-140000'; endedAt = '2026-12-03T14:30:00'; head = 401; progress = 1; result = 'OK'; rolledBack = $false }) }
$sd = (New-DrainState -RunId '20261203-150000' -EndedAt ([datetime]'2026-12-03T15:30:00') -Buildable @(401) -BuildCapped $dr -Previous $prev | ConvertTo-Json -Depth 5 | ConvertFrom-Json)
$dd = Get-DrainDecision -Drain $sd -Now ([datetime]'2026-12-03T17:00:00') -Repo 'r'
Check (-not $dd.Start -and $dd.Reason -match 'daily run cap') "soft cap: no drain later that day ($($dd.Reason))"
Check ((Get-DrainDecision -Drain $sd -Now ([datetime]'2026-12-04T00:05:00') -Repo 'r').Start) 'soft cap: drains resume the next day'
# a refused start: the previous drain.json under the new run id, capped until midnight
$now2 = [datetime]::SpecifyKind([datetime]'2026-12-03T21:10:00', [DateTimeKind]::Local)
$cd = (New-RunCappedDrainState -Previous $prev -RunId '20261203-211000' -Now $now2 -Reason 'daily run cap: 12 of 12' | ConvertTo-Json -Depth 5 | ConvertFrom-Json)
Check ($cd.schema -eq 1 -and $cd.runId -eq '20261203-211000' -and $cd.runCapped -match '12 of 12' -and $cd.buildCapped -match '12 of 12' -and $cd.result -eq 'RUN-CAPPED') 'capped drain: new run id, runCapped + buildCapped'
Check ((@($cd.buildable) -join ',') -eq '401,402' -and (@($cd.needsOpus) -join ',') -eq '402' -and $cd.head -eq 401 -and @($cd.history).Count -eq 1 -and $cd.mergeDueAt -eq '') 'capped drain: buildable, needsOpus and history kept; look window cleared'
$mid = [datetime]::SpecifyKind([datetime]'2026-12-04T00:00:00', [DateTimeKind]::Local).ToUniversalTime()
$pdue = [datetime]::Parse("$($cd.policyDueAt)", [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::RoundtripKind).ToUniversalTime()
Check ($pdue -eq $mid) "capped drain: policyDueAt = next local midnight ($($cd.policyDueAt))"
Check (-not (Get-DrainDecision -Drain $cd -Now ([datetime]'2026-12-03T23:30:00') -Repo 'r').Start) 'capped drain: no drain before midnight'
$dd = Get-DrainDecision -Drain $cd -Now ([datetime]'2026-12-04T00:01:00') -Repo 'r'
Check ($dd.Start -and $dd.Key -eq 'drain:r:20261203-211000') "capped drain: a drain right after midnight ($($dd.Reason))"
$cd0 = (New-RunCappedDrainState -Previous $null -RunId '20261203-211000' -Now $now2 -Reason 'cap' | ConvertTo-Json -Depth 5 | ConvertFrom-Json)
Check (@($cd0.buildable).Count -eq 0 -and -not (Get-DrainDecision -Drain $cd0 -Now ([datetime]'2026-12-03T23:00:00') -Repo 'r').Start) 'capped drain, nothing buildable: waits'
Check ((Get-DrainDecision -Drain $cd0 -Now ([datetime]'2026-12-04T00:01:00') -Repo 'r').Start) 'capped drain, nothing buildable: re-checks after midnight (an approval refused at the cap is built then)'
$nv = $prev.PSObject.Copy(); $nv.needsVe = $true
Check (-not (Get-DrainDecision -Drain (New-RunCappedDrainState -Previous $nv -RunId 'x1' -Now $now2 -Reason 'cap' | ConvertTo-Json -Depth 5 | ConvertFrom-Json) -Now ([datetime]'2026-12-04T00:01:00') -Repo 'r').Start) 'capped drain keeps needsVe: still no drain'
# the run-loop wiring: the cap is checked before the run log is named, and the soft cap feeds buildCapped
$rl = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'run-loop.ps1'))
$iCap = $rl.IndexOf('$RunCap = Get-RunCapDecision'); $iLog = $rl.IndexOf('$script:LogFile = Join-Path $script:LoopHome "logs\run-$RunId.log"')
Check ($iCap -gt 0 -and $iLog -gt $iCap) 'run-loop: the run cap is decided before the run log exists'
Check ($rl.Contains('Get-DrainRunCapReason -RunsToday') -and $rl.Contains('[switch]$IgnoreRunCap')) 'run-loop: soft cap into drain.json, -IgnoreRunCap exists'
# ---- design skills (options.designSkills) ----------------------------------------------------------
Check (-not (Get-LoopOptions $null).designSkills) 'designSkills defaults to off'
Check ((Get-LoopOptions ('{"options":{"designSkills":true}}' | ConvertFrom-Json)).designSkills) 'designSkills on from sessions.json'
$d = Get-DesignSkillsSetup -Enabled $false
Check (-not $d.Ok -and @($d.Allow).Count -eq 0 -and $d.Env['INNOVATION_LOOP_CARDLENS_DESIGN_SKILLS'] -eq '') 'off -> no rules, guard flag cleared'
$tmp = Join-Path ([IO.Path]::GetTempPath()) ("dsk-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force (Join-Path $tmp 'imp\reference'), (Join-Path $tmp 'py') | Out-Null
foreach ($f in 'engine.exe', 'search.py', 'imp\reference\craft-floor.md', 'py\python.exe') { [IO.File]::WriteAllText((Join-Path $tmp $f), 'x') }
$tp = @{ Engine = (Join-Path $tmp 'engine.exe'); EngineSha256 = 'AB12'; Impeccable = (Join-Path $tmp 'imp'); Search = (Join-Path $tmp 'search.py'); PythonDir = (Join-Path $tmp 'py') }
$d = Get-DesignSkillsSetup -Enabled $true -Paths $tp -EngineHash 'ab12'
$rules = @($d.Allow) -join ' | '
Check ($d.Ok -and $d.Env['INNOVATION_LOOP_CARDLENS_DESIGN_SKILLS'] -eq '1' -and $d.Env['IMPECCABLE_BIN'] -eq $tp.Engine) "on -> guard flag and IMPECCABLE_BIN set ($($d.Reason))"
Check ($d.Env['IMPECCABLE_NO_TELEMETRY'] -eq '1' -and $d.Env['IMPECCABLE_NO_UPDATE_CHECK'] -eq '1' -and $d.Env['IMPECCABLE_HOOK_DISABLED'] -eq '1') 'on -> engine kept off the network, hook disabled'
Check ($rules -match ' context\)' -and $rules -match ' shot \*' -and $rules -match ' detect \*' -and $rules -match 'python .*search\.py \*') "on -> context/shot/detect/search rules ($rules)"
Check ($rules -notmatch 'hooks|pin|live|doctor|foundations|persist|\(python \*\)') 'no rule for hooks/pin/live/doctor/foundations or bare python'
Check (-not (Get-DesignSkillsSetup -Enabled $true -Paths $tp -EngineHash 'ffff').Ok) 'engine hash mismatch -> off'
Check ((Get-DesignSkillsSetup -Enabled $true -Paths $tp -EngineHash 'ffff').Reason -match 'mismatch') 'mismatch is named in the reason'
Check ((Get-DesignSkillsSetup -Enabled $true -Paths $tp -EngineHash 'ab12').PathPrepend -eq $tp.PythonDir) 'on -> python folder goes in front of PATH'
Remove-Item -LiteralPath (Join-Path $tmp 'py\python.exe')
Check (-not (Get-DesignSkillsSetup -Enabled $true -Paths $tp -EngineHash 'ab12').Ok) 'missing python.exe -> off'
Remove-Item -LiteralPath (Join-Path $tmp 'search.py')
Check (-not (Get-DesignSkillsSetup -Enabled $true -Paths $tp -EngineHash 'ab12').Ok) 'missing search.py -> off'
Remove-Item -LiteralPath $tmp -Recurse -Force
Check ((Add-DesignSkillsSection -Sections @(0, 1, 2, 3, 4, 6) -Kind 'build' -On $true) -contains 9) 'build + on -> section 9'
Check ((Add-DesignSkillsSection -Sections @(0, 1, 2, 5, 6) -Kind 'propose' -On $true) -contains 9) 'propose + on -> section 9'
Check (-not ((Add-DesignSkillsSection -Sections @(0, 1, 2, 5, 6, 8) -Kind 'intake' -On $true) -contains 9)) 'intake never gets section 9'
Check (-not ((Add-DesignSkillsSection -Sections @(0, 1, 2, 5, 6) -Kind 'propose' -On $false) -contains 9)) 'off -> no section 9'
$lm = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'LOOP.md'))
Check ((Get-LoopMdSections -Text $lm -Sections @(0, 9) -Kind 'build') -match '## 9\. Design skills') 'LOOP.md has section 9'
Check ((Get-LoopMdSections -Text $lm -Sections @(0, 1, 2, 5, 6) -Kind 'propose') -notmatch 'impeccable') 'a prompt without section 9 never mentions the skills'
$gm = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'guard.mjs'))
foreach ($k in 'Engine', 'Search') {
    $lit = $script:DesignSkillPaths[$k].ToLowerInvariant().Replace('\', '\\')
    Check ($gm.Contains("""$lit""")) "guard.mjs pins the same $k path as gate-rules.ps1"
}
Check ((Get-Content (Join-Path $PSScriptRoot 'LOOP.md') -Raw).Contains($script:DesignSkillPaths.Engine)) 'LOOP.md names the pinned engine path'

# ---- CI red on main (wait-ci.ps1 MAIN-RED, run-loop.ps1 Phase A stop) ----------------------------------------
function WRun { param([string]$Name = 'CI', [string]$Branch = 'main', [string]$Status = 'completed', [string]$Concl = 'success', [string]$At = '2026-11-24T21:58:00Z', [long]$Id = 1)
    [pscustomobject]@{ name = $Name; head_branch = $Branch; status = $Status; conclusion = $Concl; created_at = $At; id = $Id; head_sha = '230ef72aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' } }
$runsM = @((WRun -Concl 'failure' -At '2026-11-24T21:58:00Z' -Id 10), (WRun -Concl 'cancelled' -At '2026-11-25T11:55:00Z' -Id 11), (WRun -Status 'in_progress' -Concl '' -At '2026-11-26T02:18:00Z' -Id 12),
    (WRun -Name 'Deploy to GitHub Pages' -Concl 'success' -At '2026-11-26T02:19:00Z' -Id 13), (WRun -Branch 'loop/1-x' -Concl 'success' -At '2026-11-26T03:00:00Z' -Id 14))
Check ((Select-LatestMainCiRun -Runs $runsM).id -eq 10) 'latest FINISHED main CI run: cancelled, running, other workflows and branches are skipped'
Check ($null -eq (Select-LatestMainCiRun -Runs @((WRun -Concl 'cancelled')))) 'only cancelled runs: no verdict'
Check ((Select-LatestMainCiRun -Runs @((WRun -Concl 'failure' -At '2026-11-24T21:58:00Z' -Id 10), (WRun -Concl 'success' -At '2026-11-25T00:09:00Z' -Id 20))).id -eq 20) 'a newer green run wins'
$jobsRed = @((Job $verify), (Job 'Playwright E2E'), (Job 'v2 Visual Regression' 'completed' 'failure'), (Job 'Upload' 'completed' 'failure'))
Check ((@(Get-RequiredFailedJobs -Jobs $jobsRed) -join ',') -eq 'v2 Visual Regression') 'required failed jobs only'
Check (@(Get-RequiredFailedJobs -Jobs $all).Count -eq 0) 'all green: no failed job'
$sepC = [string][char]0x203A; $rule = [string][char]0x2500 * 6
$logHomePhone = "v2 Visual Regression`tRun visual specs`t2026-11-24T21:59:01.1Z   1) [v2-phone] $sepC e2e/v2/home.spec.ts:568:3 $sepC prices in flight @visual $sepC prices rate limited $rule"
$logHomeDesk = "v2 Visual Regression`tRun visual specs`t2026-11-24T22:01:01.1Z ##[error]  1) [v2-desktop] $sepC e2e/v2/home.spec.ts:570:3 $sepC prices in flight @visual $sepC prices rate limited " +
    "`nv2 Visual Regression`tRun visual specs`t2026-11-24T22:01:01.1Z xxF::error file=e2e/v2/home.spec.ts,title=[v2-desktop] $sepC e2e/v2/home.spec.ts:570:3 $sepC prices in flight @visual $sepC prices rate limited,line=602,col=24::  1) [v2-desktop] $sepC e2e/v2/home.spec.ts:570:3 $sepC prices in flight @visual $sepC prices rate limited $rule%0A    Error: expect(page).toHaveScreenshot(expected) failed%0A"
$logAdd = "x`ty`t2026-11-25T23:16:34.2Z ##[error]  1) [v2-phone] $sepC e2e/v2/addmany.spec.ts:75:3 $sepC add many cards @visual $sepC after adding: the confirmation with Undo "
$idHome = 'e2e/v2/home.spec.ts > prices in flight @visual > prices rate limited'
Check ((@(Get-FailingTestIds -Log $logHomePhone) -join '|') -eq $idHome) "failing test id: project and line dropped, rule stripped ($(@(Get-FailingTestIds -Log $logHomePhone) -join '|'))"
Check ((@(Get-FailingTestIds -Log $logHomeDesk) -join '|') -eq $idHome) 'the GitHub annotation line gives the same id (title cut at ,line= and %0A)'
Check (@(Get-FailingTestIds -Log 'no tests here').Count -eq 0) 'no test lines: no ids'
$vr = @('v2 Visual Regression')
$d = Get-MainRedDecision -PrJobs $vr -MainJobs $vr -PrTests @(Get-FailingTestIds -Log $logHomeDesk) -MainTests @(Get-FailingTestIds -Log $logHomePhone)
Check ($d.State -eq 'main-red') "#303 / #304: the same Home shot red on main (other width) -> main-red ($($d.Why))"
$d = Get-MainRedDecision -PrJobs $vr -MainJobs $vr -PrTests @(Get-FailingTestIds -Log $logAdd) -MainTests @(Get-FailingTestIds -Log $logHomePhone)
Check ($d.State -eq 'own') '#356: its own visual case while main fails another one -> own'
$d = Get-MainRedDecision -PrJobs $vr -MainJobs $vr -PrTests @(Get-FailingTestIds -Log ($logAdd + "`n" + $logHomeDesk)) -MainTests @(Get-FailingTestIds -Log $logHomePhone)
Check ($d.State -eq 'mixed' -and @($d.OnlyHere).Count -eq 1 -and "$($d.OnlyHere[0])" -match 'addmany') 'main''s failure plus one of its own -> mixed, only its own to fix'
$d = Get-MainRedDecision -PrJobs @('Playwright E2E') -MainJobs $vr
Check ($d.State -eq 'own') 'a different job red on main -> own'
$d = Get-MainRedDecision -PrJobs $vr -MainJobs @()
Check ($d.State -eq 'own') 'main green -> own'
$d = Get-MainRedDecision -PrJobs $vr -MainJobs $vr
Check ($d.State -eq 'main-red') 'same job, no test names on either side -> main-red'
$d = Get-MainRedDecision -PrJobs @('Playwright E2E', 'v2 Visual Regression') -MainJobs $vr
Check ($d.State -eq 'mixed') 'an extra failed job of its own -> mixed'
$wc = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'wait-ci.ps1'))
Check ($wc.Contains('Get-MainRedDecision') -and $wc.Contains('MAIN-RED:')) 'wait-ci.ps1 labels a failure that main has too'
$rl = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'run-loop.ps1'))
Check ($rl.Contains('$mainRed = Get-MainCiRed') -and $rl.IndexOf('$mainRed = Get-MainCiRed') -lt $rl.IndexOf("Invoke-Session -Kind 'build'")) 'run-loop.ps1 checks main CI before starting a build session'

# ---- faster local gate (Ve, 2026-12-03): unit tests by directory, npm ci once per build ----------------------
Check ((Get-UnitTestScope -Files @('src/v2/screens/home/Home.tsx', 'e2e/v2/home.spec.ts')).Scope -eq 'full') 'a src/ change runs the full unit suite'
Check ((Get-UnitTestScope -Files @('server/mault.ts', 'server/mault.test.ts', 'docs/x.md')).Scope -eq 'server') 'server-only change: server/ tests only'
Check ((Get-UnitTestScope -Files @('server\mault.ts')).Scope -eq 'server') 'Windows separators are read as repo paths'
Check ((Get-UnitTestScope -Files @('server/index.ts', 'package.json')).Scope -eq 'full') 'a config change next to server/ runs the full suite'
foreach ($cfgF in 'package-lock.json', 'vite.config.ts', 'tsconfig.app.json', 'public/manifest.webmanifest', 'scripts/check-v2-tokens.mjs', 'index.html', 'eslint.config.js', 'src/test/setup.ts') {
    Check ((Get-UnitTestScope -Files @($cfgF)).Scope -eq 'full') "$cfgF -> full suite (unknown or config paths are never narrowed)"
}
Check ((Get-UnitTestScope -Files @('e2e/bulk-mark.spec.ts', 'e2e/v2/home.spec.ts-snapshots/home-v2-phone-linux.png', 'innovation/LOOP.md', 'Dockerfile', 'deploy/compose.yaml')).Scope -eq 'none') 'e2e, baselines, loop and deploy files: no local unit tests'
Check ((Get-UnitTestScope -Files @()).Scope -eq 'none') 'nothing changed: no unit tests'
$st1 = Get-InstallStamp -LockText "{`n  `"a`": 1`n}" -NodeVersion 'v24.18.0'
Check ($st1 -match '^lock=[0-9a-f]{64} node=v24\.18\.0$') "install stamp format ($st1)"
Check ($st1 -eq (Get-InstallStamp -LockText "{`r`n  `"a`": 1`r`n}" -NodeVersion "v24.18.0`n")) 'install stamp ignores CRLF and trailing whitespace'
Check ($st1 -ne (Get-InstallStamp -LockText "{`n  `"a`": 2`n}" -NodeVersion 'v24.18.0') -and $st1 -ne (Get-InstallStamp -LockText "{`n  `"a`": 1`n}" -NodeVersion 'v22.0.0')) 'a lockfile or Node change invalidates the stamp'
$tg = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'test-gate.ps1'))
Check ($tg -match 'Remove-Item -LiteralPath \$stampPath' -and $tg -match 'WriteAllText\(\$stampPath, \$want\)') 'test-gate: the stamp is dropped before npm ci and written only after it succeeded'
$rlg = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'run-loop.ps1'))
Check ($rlg -match "\.loop-install-stamp") 'run-loop: Reset-Clone drops the install stamp, so each build starts with a fresh npm ci'

if ($script:fail -gt 0) { Write-Host "TEST-GATE-RULES FAIL ($script:fail failed, $script:pass passed)"; exit 1 }
Write-Host "TEST-GATE-RULES PASS ($script:pass checks)"
exit 0
