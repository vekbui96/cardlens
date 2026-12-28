<#
.SYNOPSIS
  A green CI run does not count when the same code already failed CI: no second try by pushing a new commit with
  nothing new in it. Dot-sourced by wait-ci.ps1 and merge-pr.ps1 (after lib.ps1 and gate-rules.ps1).

.DESCRIPTION
  On 2026-12-27 (#435) ci-rerun.ps1 refused a rerun because a spec outside the known-flaky list had failed. The session
  then pushed `git commit --allow-empty`, got a fresh run on identical code, and merged it when it was green.
  guard.mjs refuses the empty commit itself. This file is the check that decides, because the same can be done without
  the flag (amend, revert of a revert, `merge -s ours`, a new branch): it compares git TREES, not commits.

  The rule: when a CI run on the PR head's exact tree has a failed required job, the head is not accepted, unless that
  failure was only known-flaky specs (gate-rules.ps1 Get-FlakyRerunVerdict, the list ci-rerun.ps1 uses).
  Not affected: a commit that changes any file and a merge from main that brings anything in (both change the tree), and
  a rerun of the failed run itself (ci-rerun.ps1, or Ve in GitHub): once it passes, that run is no longer a failure.
  Fails closed: when the runs, jobs or logs cannot be read the caller refuses (an unreadable log names no flaky spec).
#>

# The required jobs that really failed in one run. The combined "Playwright E2E" job also fails when its shards were only
# cancelled, so it does not count when the run has shards and none of them failed.
function Get-FailedCiJobs {
    param([object[]]$Jobs)
    $bad = @($Jobs | Where-Object { $_ -and "$($_.conclusion)" -in @('failure', 'timed_out') -and "$($_.name)" -match '^(Typecheck|Playwright E2E( shard \d+/\d+)?$|v2 Visual Regression$)' } | ForEach-Object { "$($_.name)" } | Select-Object -Unique)
    $shards = @($Jobs | Where-Object { $_ -and "$($_.name)" -match '^Playwright E2E shard ' })
    if ($shards.Count -gt 0 -and @($bad | Where-Object { $_ -match '^Playwright E2E shard ' }).Count -eq 0) { $bad = @($bad | Where-Object { $_ -ne 'Playwright E2E' }) }
    return @($bad)
}

# Pure. $Runs: earlier CI runs as { id, sha, tree, failedJobs, log }.
function Get-SameTreeDecision {
    param([string]$HeadTree, [object[]]$Runs = @())
    if ("$HeadTree" -notmatch '^[0-9a-f]{40}$') { return [pscustomobject]@{ Ok = $false; Why = 'SAME-TREE: the head commit''s tree could not be read' } }
    $flaky = @()
    foreach ($r in @($Runs | Where-Object { $_ -and "$($_.tree)" -eq $HeadTree })) {
        $failed = @($r.failedJobs | Where-Object { $_ })
        if ($failed.Count -eq 0) { continue }
        # RunAttempt 1: the question here is only WHICH specs failed; "one rerun per run" stays ci-rerun.ps1's rule
        $v = Get-FlakyRerunVerdict -FailedLog "$($r.log)" -RunAttempt 1 -FailedJobs $failed
        if ($v.Allowed) { $flaky += "$($r.id)"; continue }
        $s7 = "$($r.sha)"; if ($s7.Length -gt 7) { $s7 = $s7.Substring(0, 7) }
        return [pscustomobject]@{ Ok = $false; Why = "SAME-TREE: this head has exactly the same files as $s7, which failed CI run $($r.id) ($($v.Reason)). A new commit without a change is not a fix, so its green run does not count. Fix the cause, or merge origin/main if it has new commits; otherwise go to Failure (class tests) and leave the PR open. Ve can also re-run run $($r.id) in GitHub" }
    }
    $why = 'no failed CI run on the same tree'
    if ($flaky.Count -gt 0) { $why = "same tree as run $($flaky -join ', '), which failed only on known-flaky specs" }
    return [pscustomobject]@{ Ok = $true; Why = $why }
}

# Reads GitHub (GET only) and decides. Looks at every CI run of the PR's branch and the latest failed and cancelled runs
# of the repo (the same code on another branch). Throws when GitHub cannot be read: both callers turn that into a refusal.
function Test-SameTree {
    param([string]$Repo, [string]$HeadSha, [string]$Branch)
    $tree = "$((Get-GhJson @('api', "repos/$Repo/git/commits/$HeadSha")).tree.sha)"
    $jq = '[.workflow_runs[]|{id,name,head_sha,conclusion,tree:.head_commit.tree_id}]'   # no double quotes: PS 5.1 drops them
    $runs = @{}
    foreach ($q in "branch=$Branch&per_page=100", 'status=failure&per_page=100', 'status=cancelled&per_page=100') {
        foreach ($r in @(Get-GhJson @('api', "repos/$Repo/actions/runs?$q", '--jq', $jq))) {
            if ($r -and "$($r.name)" -eq 'CI' -and "$($r.tree)" -eq $tree -and "$($r.conclusion)" -ne 'success') { $runs["$($r.id)"] = $r }
        }
    }
    $list = @(foreach ($r in $runs.Values) {
            $failed = @(Get-FailedCiJobs -Jobs @((Get-GhJson @('api', "repos/$Repo/actions/runs/$($r.id)/jobs?per_page=50")).jobs))
            $log = ''
            if ($failed.Count -gt 0) {
                $prev = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
                $log = (& $script:GhExe run view "$($r.id)" --log-failed -R $Repo 2>&1 | ForEach-Object { "$_" }) -join "`n"
                $ErrorActionPreference = $prev
            }
            [pscustomobject]@{ id = $r.id; sha = $r.head_sha; tree = $r.tree; failedJobs = $failed; log = $log }
        })
    return (Get-SameTreeDecision -HeadTree $tree -Runs $list)
}
