<#
.SYNOPSIS
  Unit tests for checkpoints.ps1 (resume rule, step limits) and the run-result fixes of 2026-12-03 (runner outcome
  over a missing end marker, prreview sessions, step-timeout class, Goal line). Posts nothing, needs no network.

  powershell -ExecutionPolicy Bypass -File innovation\test-checkpoints.ps1
#>
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\lib.ps1"
. "$PSScriptRoot\gate-rules.ps1"
. "$PSScriptRoot\reporting.ps1"
$script:pass = 0; $script:fail = 0
function Check { param([bool]$Cond, [string]$What) if ($Cond) { $script:pass++ } else { $script:fail++; Write-Host "FAIL: $What" } }

$t0 = [datetime]::new(2026, 12, 3, 10, 0, 0, [DateTimeKind]::Utc)
function Iso([datetime]$D) { return $D.ToUniversalTime().ToString('o') }
# a progress state like reporting.ps1 New-/Update-ProgressState
function Prog {
    param([string]$Current, [hashtable]$Status = @{}, [string]$Outcome = '', [datetime]$Start = $t0)
    $st = [ordered]@{}
    foreach ($k in @('approval', 'plan', 'branch', 'test', 'pr', 'ci', 'preview', 'merge', 'deploy', 'verify', 'done')) {
        $s = 'pending'; if ($Status.ContainsKey($k)) { $s = $Status[$k] }
        $st[$k] = [ordered]@{ status = $s; start = $(if ($s -ne 'pending') { Iso $Start } else { $null }); end = $(if ($s -in @('ok', 'skipped')) { Iso $Start.AddMinutes(1) } else { $null }); detail = '' }
    }
    return [ordered]@{ repo = 'vekbui96/cardlens'; issue = 385; current = $Current; outcome = $Outcome; stages = $st }
}

# ---- Update-CheckpointFromProgress -------------------------------------------------------------------------
$cp = Update-CheckpointFromProgress -Checkpoint $null -Progress (Prog 'plan' @{ approval = 'ok'; plan = 'running' }) -RunId 'r1' -Now $t0
Check ($cp.issue -eq 385 -and $cp.runId -eq 'r1' -and $cp.schema -eq 1) 'a new checkpoint takes the issue and run id'
Check ((@($cp.done | ForEach-Object { $_.step }) -join ',') -eq 'approval') "done = approval (got $(@($cp.done | ForEach-Object { $_.step }) -join ','))"
Check ($cp.current.step -eq 'plan' -and $cp.current.status -eq 'running' -and $cp.current.since -eq (Iso $t0)) 'current = plan, running, since now'
$cp = Update-CheckpointFromProgress -Checkpoint $cp -Progress (Prog 'plan' @{ approval = 'ok'; plan = 'running' }) -RunId 'r1' -Now $t0.AddMinutes(5)
Check ($cp.current.since -eq (Iso $t0)) 'a heartbeat on the same step keeps its clock'
$cp = Update-CheckpointFromProgress -Checkpoint $cp -Progress (Prog 'test' @{ approval = 'ok'; plan = 'ok'; branch = 'skipped'; test = 'running' }) -RunId 'r1' -Now $t0.AddMinutes(8)
Check ((@($cp.done | ForEach-Object { $_.step }) -join ',') -eq 'approval,plan,branch') 'ok and skipped stages join done, in step order, once'
Check ($cp.current.step -eq 'test' -and $cp.current.since -eq (Iso $t0.AddMinutes(8))) 'a step clock starts when it becomes current'
# a stage called again later in the run (test during a CI fix round) counts from then, not from its first start
$cp2 = Update-CheckpointFromProgress -Checkpoint $cp -Progress (Prog 'ci' @{ approval = 'ok'; plan = 'ok'; branch = 'ok'; test = 'ok'; pr = 'ok'; ci = 'running' }) -RunId 'r1' -Now $t0.AddMinutes(30)
$cp2 = Update-CheckpointFromProgress -Checkpoint $cp2 -Progress (Prog 'test' @{ approval = 'ok'; plan = 'ok'; branch = 'ok'; test = 'running'; pr = 'ok'; ci = 'ok' }) -RunId 'r1' -Now $t0.AddMinutes(90)
Check ($cp2.current.step -eq 'test' -and $cp2.current.since -eq (Iso $t0.AddMinutes(90))) 'test called again after ci: its clock restarts'
Check ($null -eq (Get-StepOverrun -Checkpoint $cp2 -Limits (Get-StepLimits $null) -Now $t0.AddMinutes(100))) 'so it is not killed at once for its first start'
$cpd = Update-CheckpointFromProgress -Checkpoint $cp -Progress (Prog 'done' @{ approval = 'ok'; plan = 'ok'; done = 'ok' } -Outcome 'failed') -RunId 'r1' -Now $t0.AddMinutes(9)
Check ($cpd.ended -and $cpd.ended.outcome -eq 'failed' -and $cpd.ended.by -eq 'runner') 'progress done ends the checkpoint with its outcome'
$cpr = Update-CheckpointFromProgress -Checkpoint $cpd -Progress (Prog 'approval' @{ approval = 'running' }) -RunId 'r2' -Now $t0.AddHours(5)
Check ($null -eq $cpr.ended -and $cpr.runId -eq 'r2') 'a later run working on the issue again reopens it'
Check ($cpr.current.since -eq (Iso $t0.AddHours(5))) 'a new run starts the step clock afresh'

# Save / Read round trip
$tmp = Join-Path ([IO.Path]::GetTempPath()) "cl-cp-test-$PID"
$path = Get-CheckpointPath -LoopHome $tmp -Issue 385
Check ($path -like '*\state\checkpoints\385.json') 'checkpoint path is <LOOP_HOME>\state\checkpoints\<issue>.json'
$cp = Set-CheckpointPr -Checkpoint $cp -Pr 404 -Sha '1b2b2f7aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' -Branch 'loop/385-share-server-error'
Check (Save-Checkpoint $path $cp) 'save writes'
$rd = Read-Checkpoint $path
Check ($rd.pr -eq 404 -and $rd.headSha -like '1b2b2f7*' -and $rd.current.step -eq $cp.current.step -and @($rd.done).Count -eq @($cp.done).Count -and @($rd.done).Count -ge 3) 'read returns what was saved (the checkpoint functions update in place)'
Check (-not (Test-Path "$path.$PID.tmp")) 'no temp file left behind'
[IO.File]::WriteAllText($path, '{ not json')
Check ($null -eq (Read-Checkpoint $path)) 'a corrupt checkpoint reads as none'
Check ($null -eq (Read-Checkpoint (Join-Path $tmp 'missing.json'))) 'a missing checkpoint reads as none'
Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue

# ---- Get-ResumePoint ---------------------------------------------------------------------------------------
$sha = '1b2b2f7aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
function TCp {
    param([string[]]$Done, [string]$Cur = '', [string]$CurStatus = 'running', [int]$Pr = 404, [string]$Head = $sha, $Ended = $null)
    $c = New-Checkpoint -Repo 'vekbui96/cardlens' -Issue 385 -RunId 'r1' -Now $t0
    $c.pr = $Pr; $c.headSha = $Head; $c.branch = 'loop/385-x'
    $c.done = @($Done | ForEach-Object { [ordered]@{ step = $_; at = (Iso $t0); runId = 'r1' } })
    if ($Cur) { $c.current = [ordered]@{ step = $Cur; status = $CurStatus; since = (Iso $t0) } }
    if ($Ended) { $c.ended = [ordered]@{ outcome = $Ended; at = (Iso $t0); by = 'runner'; step = $Cur } }
    return $c
}
$r = Get-ResumePoint -Checkpoint $null
Check (-not $r.Resume -and $r.Line -like '- RESUME: none (no checkpoint*') 'no checkpoint -> none'
$r = Get-ResumePoint -Checkpoint (TCp @('approval', 'plan', 'branch', 'test', 'pr') 'ci' 'failed' -Ended 'failed') -PrState 'open' -PrHead $sha
Check ($r.Resume -and $r.Next -eq 'ci') "failed at ci, PR open on the same head -> resume at ci (got $($r.Next): $($r.Why))"
Check ($r.Line -like "- RESUME: steps done: approval, plan, branch, test, pr (run r1); resume at 'ci'; PR #404 head 1b2b2f7 on loop/385-x. Re-check the approval first*") "the RESUME line (got $($r.Line))"
$r = Get-ResumePoint -Checkpoint (TCp @('approval', 'plan', 'branch', 'test', 'pr', 'ci') 'ci' 'ok') -PrState 'open' -PrHead 'ffffffffffffffffffffffffffffffffffffffff'
Check (-not $r.Resume -and $r.Why -like 'PR #404 moved from 1b2b2f7 to fffffff*') "head moved -> none (got $($r.Why))"
$r = Get-ResumePoint -Checkpoint (TCp @('approval', 'plan', 'branch', 'test', 'pr')) -PrState 'closed' -PrHead $sha
Check (-not $r.Resume -and $r.Why -eq 'PR #404 is closed') 'PR closed -> none'
$r = Get-ResumePoint -Checkpoint (TCp @('approval', 'plan', 'branch', 'test', 'pr')) -PrState 'merged' -PrHead $sha
Check (-not $r.Resume -and $r.Why -eq 'PR #404 is merged') 'PR merged -> none'
$r = Get-ResumePoint -Checkpoint (TCp @('approval', 'plan', 'branch', 'test', 'pr')) -PrState '' -PrHead ''
Check (-not $r.Resume -and $r.Why -eq 'PR #404 is unreadable') 'PR state unreadable -> none (fail safe)'
$r = Get-ResumePoint -Checkpoint (TCp @('approval', 'plan', 'branch', 'test') 'pr' -Pr 0 -Head '')
Check (-not $r.Resume -and $r.Why -like 'steps past the branch*') 'no PR yet with steps past the branch -> none'
$r = Get-ResumePoint -Checkpoint (TCp @('approval', 'plan', 'branch') 'test' -Pr 0 -Head '')
Check ($r.Resume -and $r.Next -eq 'test' -and $r.Line -notlike '*PR #*') "no PR, stopped in test after branch -> resume at test (got $($r.Next): $($r.Why))"
$r = Get-ResumePoint -Checkpoint (TCp @('approval') 'plan' -Pr 0 -Head '')
Check (-not $r.Resume -and $r.Why -like 'no step after the approval*') 'only the approval done -> none'
$r = Get-ResumePoint -Checkpoint (TCp @('approval', 'plan', 'branch', 'test', 'pr', 'ci', 'preview')) -PrState 'open' -PrHead $sha
Check ($r.Resume -and $r.Next -eq 'merge') 'preview done -> resume AT the merge (merge-pr.ps1 re-checks everything)'
foreach ($st in @('merge', 'deploy', 'verify')) {
    $r = Get-ResumePoint -Checkpoint (TCp @('approval', 'plan', 'branch', 'test', 'pr', 'ci', 'preview') $st) -PrState 'open' -PrHead $sha
    Check (-not $r.Resume -and $r.Blocked -and $r.Why -like "the last build stopped at '$st'*") "stopped while at $st -> never resumed (blocked)"
}
$r = Get-ResumePoint -Checkpoint (TCp @('approval', 'plan', 'branch', 'test', 'pr', 'ci', 'preview', 'merge') 'deploy' 'failed') -PrState 'open' -PrHead $sha
Check (-not $r.Resume -and $r.Blocked) 'merge done -> never resumed'
$r = Get-ResumePoint -Checkpoint (TCp @('approval', 'plan', 'branch', 'test', 'pr', 'ci', 'preview') 'merge' 'pending') -PrState 'open' -PrHead $sha
Check ($r.Resume -and $r.Next -eq 'merge') 'merge pending (not started) is not a started merge'
$r = Get-ResumePoint -Checkpoint (TCp @('approval', 'plan', 'branch', 'test', 'pr', 'ci') -Ended 'deployed') -PrState 'open' -PrHead $sha
Check (-not $r.Resume -and $r.Why -eq 'the last build ended deployed') 'ended deployed -> none'
$r = Get-ResumePoint -Checkpoint (TCp @('approval', 'plan', 'branch', 'test', 'pr', 'ci') -Ended 'rolled-back') -PrState 'open' -PrHead $sha
Check (-not $r.Resume) 'ended rolled-back -> none'
$r = Get-ResumePoint -Checkpoint (TCp @('approval', 'plan', 'branch', 'test', 'pr', 'ci', 'preview') -Ended 'parked') -PrState 'open' -PrHead $sha
Check (-not $r.Resume -and $r.Why -like 'parked*') 'parked -> the look-window path continues it, not a resume'

# ---- step limits -------------------------------------------------------------------------------------------
$lim = Get-StepLimits $null
Check (($lim.Keys -join ',') -eq 'approval,plan,branch,test,pr,ci,preview' -and $lim.test -eq 45 -and $lim.ci -eq 60 -and $lim.preview -eq 40) 'defaults: the pre-merge steps only'
$lim = Get-StepLimits ([pscustomobject]@{ stepMinutes = [pscustomobject]@{ test = 30; ci = 0; deploy = 5; merge = 1 } })
Check ($lim.test -eq 30 -and $lim.ci -eq 0 -and -not $lim.Contains('deploy') -and -not $lim.Contains('merge') -and $lim.plan -eq 20) 'options override; merge/deploy keys ignored; others keep defaults'
$lim2 = Get-StepLimits (@{ stepMinutes = @{ plan = 'x'; pr = 7 } })
Check ($lim2.plan -eq 20 -and $lim2.pr -eq 7) 'hashtable options; a non-number keeps the default'
$sj = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'sessions.json') | ConvertFrom-Json
$ls = Get-StepLimits $sj.options
Check ($ls.approval -eq 10 -and $ls.plan -eq 20 -and $ls.branch -eq 10 -and $ls.test -eq 45 -and $ls.pr -eq 10 -and $ls.ci -eq 60 -and $ls.preview -eq 40) 'sessions.json options.stepMinutes = the contract values'
$lim = Get-StepLimits $null
$c = TCp @('approval', 'plan', 'branch') 'test'
Check ($null -eq (Get-StepOverrun -Checkpoint $c -Limits $lim -Now $t0.AddMinutes(45))) 'at the limit: not over'
$o = Get-StepOverrun -Checkpoint $c -Limits $lim -Now $t0.AddMinutes(46)
Check ($o -and $o.Step -eq 'test' -and $o.Limit -eq 45 -and $o.Minutes -eq 46) 'over the limit: step, minutes, limit'
Check ($null -eq (Get-StepOverrun -Checkpoint $c -Limits $lim -Now $t0.AddMinutes(46) -Since $t0.AddMinutes(10))) 'a current step from before this session never counts'
Check ($null -ne (Get-StepOverrun -Checkpoint $c -Limits $lim -Now $t0.AddMinutes(46) -Since $t0.AddSeconds(30))) 'a step started right at the session start counts'
Check ($null -eq (Get-StepOverrun -Checkpoint (TCp @('approval') 'test' 'ok') -Limits $lim -Now $t0.AddHours(3))) 'a finished (ok) current step has no clock'
Check ($null -eq (Get-StepOverrun -Checkpoint (TCp @('approval') 'test' -Ended 'failed') -Limits $lim -Now $t0.AddHours(3))) 'an ended checkpoint has no clock'
foreach ($st in @('merge', 'deploy', 'verify')) { Check ($null -eq (Get-StepOverrun -Checkpoint (TCp @('approval') $st) -Limits $lim -Now $t0.AddHours(9))) "$st is never killed" }
$lim0 = Get-StepLimits (@{ stepMinutes = @{ ci = 0 } })
Check ($null -eq (Get-StepOverrun -Checkpoint (TCp @('approval') 'ci') -Limits $lim0 -Now $t0.AddHours(9))) 'a limit of 0 switches the step limit off'
Check ($null -eq (Get-StepOverrun -Checkpoint $null -Limits $lim)) 'no checkpoint: no overrun'

# ---- run data: the runner's outcome over a missing end marker ------------------------------------------------
$data = [pscustomobject]@{ Parts = @(
        [pscustomobject]@{ Issue = 384; Outcome = 'unknown (no end marker)'; Ended = $false },
        [pscustomobject]@{ Issue = 385; Outcome = 'unknown (no end marker)'; Ended = $false },
        [pscustomobject]@{ Issue = 386; Outcome = 'deployed'; Ended = $true },
        [pscustomobject]@{ Issue = 387; Outcome = 'unknown (no end marker)'; Ended = $false }) }
$ch = @(Set-RunDataRunnerOutcomes -Data $data -Outcomes @{ 384 = 'parked'; 385 = 'failed'; 386 = 'failed' })
Check ($data.Parts[0].Outcome -eq 'parked' -and $data.Parts[0].Ended) 'parked build: run data says parked'
Check ($data.Parts[1].Outcome -eq 'failed') 'failed build without its end marker: failed'
Check ($data.Parts[2].Outcome -eq 'deployed') 'a transcript end marker is kept'
Check ($data.Parts[3].Outcome -eq 'unknown (no end marker)') 'no runner outcome: unknown stays'
Check (($ch -join ' ') -eq '#384:parked #385:failed') "the changed list (got $($ch -join ' '))"
Check (@(Set-RunDataRunnerOutcomes -Data $data -Outcomes @{}).Count -eq 0) 'no outcomes: nothing changes'

# ---- run result: prreview sessions ------------------------------------------------------------------------
$rr = Get-RunResult -Sessions @([pscustomobject]@{ Kind = 'build'; Issue = 12; Status = 'OK'; Ok = $true }, [pscustomobject]@{ Kind = 'prreview'; Issue = 12; Status = ''; Ok = $true })
Check ($rr.Status -eq 'OK') "a clean prreview session without LOOP-RESULT does not fail the run (got $($rr.Line))"
$rr = Get-RunResult -Sessions @([pscustomobject]@{ Kind = 'build'; Issue = 12; Status = 'OK'; Ok = $true }, [pscustomobject]@{ Kind = 'prreview'; Issue = 12; Status = ''; Ok = $false })
Check ($rr.Status -eq 'FAILED' -and $rr.Line -like '*prreview #12: claude exited with an error*') 'a prreview session that exits with an error fails the run'
$rr = Get-RunResult -Sessions @([pscustomobject]@{ Kind = 'build'; Issue = 12; Status = ''; Ok = $true })
Check ($rr.Status -eq 'FAILED') 'a build session without LOOP-RESULT still fails the run'

# ---- step-timeout class -------------------------------------------------------------------------------------
$f = Get-UnfinishedFailure -EndClass 'step-timeout' -StepWhy "step 'ci' ran 61 min, limit 60"
Check ($f.Class -eq 'step-timeout' -and $script:RetryableFailures.Contains('step-timeout')) 'step-timeout is its own class and retryable'
Check ($f.Synopsis -like "*hard time limit (step 'ci' ran 61 min, limit 60)*retries it once automatically*") "step-timeout synopsis (got $($f.Synopsis))"
$f = Get-UnfinishedFailure -EndClass 'step-timeout' -MergeSha 'abc1234'
Check ($f.Class -eq 'session-ended') 'merged in this run: never retried, as before'
$f = Get-UnfinishedFailure -EndClass 'timeout' -TimeoutMinutes 90
Check ($f.Class -eq 'timeout' -and $f.Synopsis -like '*90-minute limit*') 'timeout unchanged'

# ---- Goal line ------------------------------------------------------------------------------------------------
$g = Test-ProposalGoal -Body "<!-- innovation-loop -->`n**Goal:** G3 a feature Ve actually uses and loves`n## What`nx"
Check ($g.Ok -and $g.Goal -eq 'G3') 'Goal line found'
$g = Test-ProposalGoal -Body "<!-- innovation-loop -->`r`nPart of #70`r`n**Goal:**  g1 friends`r`n## What"
Check ($g.Ok -and $g.Goal -eq 'G1') 'CRLF, a Part of line first, lower case'
$g = Test-ProposalGoal -Body "<!-- innovation-loop -->`n**Goal:** G5 something`n## What"
Check (-not $g.Ok -and $g.Why -like '*names no G1-G4*') 'G5 is not a goal'
$g = Test-ProposalGoal -Body "<!-- innovation-loop -->`n## What`nGoal: G2 inline text"
Check (-not $g.Ok -and $g.Why -eq 'no **Goal:** G1-G4 line') 'no Goal line'

# ---- the runner wiring (static: run-loop.ps1 cannot be run here) ----------------------------------------------
$rl = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'run-loop.ps1'))
Check ($rl -match "Start-ReducedAndWatch -File") 'build sessions wait with the step-limit watcher'
Check ($rl -match "EndClass = 'step-timeout'") 'a step kill sets EndClass step-timeout'
Check ($rl -match 'killed at step \$\(') 'the step-kill log line'
Check ($rl -match 'build #\$n ended: outcome=parked') 'parked builds log an outcome line'
Check ($rl -match '-RunnerOutcomes \$runnerOut') 'run data gets the runner outcomes'
Check ($rl -match 'Get-BuildResume -Issue \$n') 'the build prompt gets a RESUME line'
Check ($rl -match '\$pvReviewRecheck = \$true') 'the look-window merge with no review runs one recheck'
Check ($rl -match "Test-OpenedProposalGoals -Session \`$pbS") 'proposal sessions get the Goal check'
$lp = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'LOOP.md'))
Check ($lp -match '\*\*Goal:\*\* G<1-4> <goal name>' -and $lp -match 'one of the \*\*3\*\* slots') 'LOOP.md: Goal line in the template, cap 3'

if ($script:fail -gt 0) { Write-Host "TEST-CHECKPOINTS FAIL ($script:fail failed, $script:pass passed)"; exit 1 }
Write-Host "TEST-CHECKPOINTS PASS ($script:pass checks)"
exit 0
