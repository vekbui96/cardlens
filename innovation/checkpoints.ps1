<#
  Build checkpoints (Ve, 2026-12-03, loop improvement 1 "runs survive being cut off"; contract:
  D:\projects\plans\2026-12-02-server-architecture\loop-resilience-autoapprove.md sections A and B).

  One file per issue, across runs: <LOOP_HOME>\state\checkpoints\<issue>.json
    { schema, repo, issue, runId, pr, branch, headSha, current { step, status, since }, done [ { step, at, runId } ],
      updatedAt, ended (null | { outcome, at, by, step }) }
  Written by the progress update (reporting.ps1 Invoke-LoopProgress, inside a build session) at every stage change,
  and by the runner (PR ready, build end, parked). Read by the runner (resume point for the next build of the issue,
  per-step time limits while a session runs) and by the ops hub's watchdog ("killed at step X").

  Pure functions except Read-/Save-Checkpoint. No GitHub, no git. Never throws from the Save path the session uses.
#>

$script:CheckpointSteps = @('approval', 'plan', 'branch', 'test', 'pr', 'ci', 'preview', 'merge', 'deploy', 'verify', 'done')
# A build is never resumed at or after the merge: the deploy-certainty check (gate-rules.ps1 Get-DeployCertainty) and
# the needs-Ve flag decide what happens to a merge or deploy that was cut off. A deploy is never re-run blindly.
$script:CheckpointNoResume = @('merge', 'deploy', 'verify', 'done')
# Steps a resume may continue after (the PR, when there is one, must still be open at the recorded head).
$script:CheckpointResumable = @('plan', 'branch', 'test', 'pr', 'ci', 'preview')
# Hard per-step limits in minutes (sessions.json options.stepMinutes overrides). merge / deploy / verify have none:
# their scripts own their timeouts and a deploy is never killed midway (the session's own timeout still applies).
$script:DefaultStepMinutes = [ordered]@{ approval = 10; plan = 20; branch = 10; test = 45; pr = 10; ci = 60; preview = 40 }

function Get-CheckpointPath([string]$LoopHome, [int]$Issue) { return (Join-Path $LoopHome "state\checkpoints\$Issue.json") }

function ConvertTo-CheckpointUtc($V) {
    if ($null -eq $V -or "$V" -eq '') { return $null }
    if ($V -is [datetime]) { return $V.ToUniversalTime() }
    $d = [datetime]::MinValue
    if ([datetime]::TryParse("$V", [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::RoundtripKind, [ref]$d)) { return $d.ToUniversalTime() }
    return $null
}

function New-Checkpoint {
    param([string]$Repo, [int]$Issue, [string]$RunId, [datetime]$Now = [datetime]::UtcNow)
    return [ordered]@{ schema = 1; repo = $Repo; issue = $Issue; runId = $RunId; pr = 0; branch = ''; headSha = ''
        current = $null; done = @(); updatedAt = $Now.ToUniversalTime().ToString('o'); ended = $null }
}

# File -> ordered hashtable (or $null when missing or unreadable).
function Read-Checkpoint([string]$Path) {
    try {
        if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $null }
        $o = [IO.File]::ReadAllText($Path).TrimStart([char]0xFEFF) | ConvertFrom-Json
        if ($null -eq $o -or "$($o.schema)" -ne '1') { return $null }
        $cur = $null
        if ($o.current) { $cur = [ordered]@{ step = "$($o.current.step)"; status = "$($o.current.status)"; since = "$($o.current.since)" } }
        $done = @(@($o.done) | Where-Object { $_ } | ForEach-Object { [ordered]@{ step = "$($_.step)"; at = "$($_.at)"; runId = "$($_.runId)" } })
        $end = $null
        if ($o.ended) { $end = [ordered]@{ outcome = "$($o.ended.outcome)"; at = "$($o.ended.at)"; by = "$($o.ended.by)"; step = "$($o.ended.step)" } }
        return [ordered]@{ schema = 1; repo = "$($o.repo)"; issue = [int]$o.issue; runId = "$($o.runId)"; pr = [int]$o.pr; branch = "$($o.branch)"; headSha = "$($o.headSha)"
            current = $cur; done = @($done); updatedAt = "$($o.updatedAt)"; ended = $end }
    } catch { return $null }
}

# Atomic write (temp file + move). Returns $true when written.
function Save-Checkpoint([string]$Path, $Checkpoint) {
    try {
        $dir = Split-Path -Parent $Path
        if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
        $tmp = "$Path.$PID.tmp"
        [IO.File]::WriteAllText($tmp, ($Checkpoint | ConvertTo-Json -Depth 6), (New-Object Text.UTF8Encoding $false))
        Move-Item -LiteralPath $tmp -Destination $Path -Force
        return $true
    } catch { try { Remove-Item -LiteralPath "$Path.$PID.tmp" -Force -ErrorAction SilentlyContinue } catch { }; return $false }
}

# Pure: fold one progress state (reporting.ps1 New-/Update-ProgressState: stages with status ok | running | failed |
# skipped | pending | stopped | warn) into the checkpoint. Completed steps (ok / skipped) join `done` once, in step
# order; `current` is the progress state's current stage. A progress `done` stage ends the checkpoint.
function Update-CheckpointFromProgress {
    param($Checkpoint, $Progress, [string]$RunId = '', [datetime]$Now = [datetime]::UtcNow)
    $cp = $Checkpoint
    if (-not $cp) { $cp = New-Checkpoint -Repo "$($Progress.repo)" -Issue ([int]$Progress.issue) -RunId $RunId -Now $Now }
    $prevCur = $cp.current; $prevRun = "$($cp.runId)"
    # a later run working on the issue again (a retry, a parked build picked up after its look window) reopens it
    if ($cp.ended -and $RunId -and "$($cp.runId)" -ne $RunId -and "$($Progress.current)" -ne 'done') { $cp.ended = $null }
    if ($RunId) { $cp.runId = $RunId }
    $have = @{}; foreach ($d in @($cp.done)) { if ($d) { $have["$($d.step)"] = $true } }
    $done = New-Object System.Collections.ArrayList
    foreach ($d in @($cp.done)) { if ($d) { [void]$done.Add($d) } }
    $stages = $Progress.stages
    foreach ($k in $script:CheckpointSteps) {
        if (-not $stages -or -not $stages.Contains($k)) { continue }
        $e = $stages[$k]
        if ("$($e.status)" -in @('ok', 'skipped') -and $k -ne 'done' -and -not $have.ContainsKey($k)) {
            $at = "$($e.end)"; if (-not $at) { $at = $Now.ToUniversalTime().ToString('o') }
            [void]$done.Add([ordered]@{ step = $k; at = $at; runId = $cp.runId }); $have[$k] = $true
        }
    }
    # keep `done` in step order
    $cp.done = @($script:CheckpointSteps | ForEach-Object { $s = $_; @($done | Where-Object { "$($_.step)" -eq $s }) | Select-Object -First 1 } | Where-Object { $_ })
    $cur = "$($Progress.current)"
    if ($cur -and $stages -and $stages.Contains($cur)) {
        $e = $stages[$cur]
        # the step's clock starts when it BECOMES current in this run (a progress stage's start is set once per run, so a
        # stage called again later, e.g. `test` during a CI fix round, would otherwise count from its first start)
        $since = $Now.ToUniversalTime().ToString('o')
        if ($prevCur -and "$($prevCur.step)" -eq $cur -and "$($prevCur.since)" -and (-not $RunId -or $prevRun -eq $RunId)) { $since = "$($prevCur.since)" }
        $cp.current = [ordered]@{ step = $cur; status = "$($e.status)"; since = $since }
    }
    if ($cur -eq 'done') {
        $cp.ended = [ordered]@{ outcome = "$($Progress.outcome)"; at = $Now.ToUniversalTime().ToString('o'); by = 'runner'; step = 'done' }
    }
    $cp.updatedAt = $Now.ToUniversalTime().ToString('o')
    return $cp
}

# Pure: the PR the build is on (LOOP-PR-READY, a parked record). A new head moves headSha.
function Set-CheckpointPr {
    param($Checkpoint, [int]$Pr, [string]$Sha = '', [string]$Branch = '', [datetime]$Now = [datetime]::UtcNow)
    if ($Pr -gt 0) { $Checkpoint.pr = $Pr }
    if ($Sha) { $Checkpoint.headSha = $Sha }
    if ($Branch) { $Checkpoint.branch = $Branch }
    $Checkpoint.updatedAt = $Now.ToUniversalTime().ToString('o')
    return $Checkpoint
}

# Pure: the build's end (runner) or a kill (hub watchdog). Outcome: deployed | failed | rolled-back | skipped | parked | killed.
function Set-CheckpointEnded {
    param($Checkpoint, [string]$Outcome, [string]$By = 'runner', [string]$Step = '', [datetime]$Now = [datetime]::UtcNow)
    if (-not $Step) { if ($Checkpoint.current) { $Step = "$($Checkpoint.current.step)" } else { $Step = '' } }
    $Checkpoint.ended = [ordered]@{ outcome = $Outcome; at = $Now.ToUniversalTime().ToString('o'); by = $By; step = $Step }
    $Checkpoint.updatedAt = $Now.ToUniversalTime().ToString('o')
    return $Checkpoint
}

# Pure: where a new build of the issue may pick up. -PrState: open | closed | merged | '' (no PR read); -PrHead: the
# PR's head sha now. Returns Resume (bool), Next (step), Done (steps), Blocked (bool: stopped at or after the merge),
# Why and Line (the build prompt's RESUME line).
function Get-ResumePoint {
    param($Checkpoint, [string]$PrState = '', [string]$PrHead = '')
    $mk = { param([bool]$R, [string]$Next, [string[]]$Done, [bool]$Blocked, [string]$Why, [string]$Line)
        [pscustomobject]@{ Resume = $R; Next = $Next; Done = @($Done); Blocked = $Blocked; Why = $Why; Line = $Line } }
    $none = { param([string]$Why, [bool]$Blocked = $false) & $mk $false '' @() $Blocked $Why "- RESUME: none ($Why). Build from step 1 as section 3 says." }
    $cp = $Checkpoint
    if (-not $cp) { return (& $none 'no checkpoint for this issue') }
    $done = @(@($cp.done) | Where-Object { $_ } | ForEach-Object { "$($_.step)" })
    $last = ''; if ($done.Count) { $last = $done[-1] }
    $curStep = ''; $curStatus = ''
    if ($cp.current) { $curStep = "$($cp.current.step)"; $curStatus = "$($cp.current.status)" }
    if ($cp.ended -and "$($cp.ended.outcome)" -in @('deployed', 'rolled-back', 'rolled back')) { return (& $none "the last build ended $($cp.ended.outcome)") }
    if ($cp.ended -and "$($cp.ended.outcome)" -eq 'parked') { return (& $none 'parked for its look window: the look-window path continues it') }
    if ($script:CheckpointNoResume -contains $last -or ($script:CheckpointNoResume -contains $curStep -and $curStatus -ne 'pending')) {
        $at = $curStep; if ($script:CheckpointNoResume -notcontains $at) { $at = $last }
        return (& $none "the last build stopped at '$at': a build is never resumed at or after the merge; check first whether its PR is already merged (deploy certainty decides, never a blind redeploy)" $true)
    }
    $resumable = @($done | Where-Object { $script:CheckpointResumable -contains $_ })
    if (-not $resumable.Count) { return (& $none 'no step after the approval was completed') }
    $hasPr = ([int]$cp.pr -gt 0)
    if ($hasPr) {
        if ($PrState -ne 'open') { return (& $none "PR #$($cp.pr) is $(if ($PrState) { $PrState } else { 'unreadable' })") }
        if (-not $cp.headSha -or -not $PrHead -or $PrHead -ne "$($cp.headSha)") { return (& $none "PR #$($cp.pr) moved from $("$($cp.headSha)".Substring(0, [math]::Min(7, "$($cp.headSha)".Length))) to $("$PrHead".Substring(0, [math]::Min(7, "$PrHead".Length)))") }
    } elseif (@($done | Where-Object { $_ -in @('test', 'pr', 'ci', 'preview') }).Count) {
        return (& $none 'steps past the branch were done but no PR was recorded')
    }
    $idx = [array]::IndexOf($script:CheckpointSteps, $last)
    $next = ''
    for ($i = $idx + 1; $i -lt $script:CheckpointSteps.Count; $i++) { $s = $script:CheckpointSteps[$i]; if ($done -notcontains $s) { $next = $s; break } }
    # resuming AT the merge (preview done, merge not started) is allowed: merge-pr.ps1 re-checks everything first
    if ((-not $next) -or ($next -ne 'merge' -and $script:CheckpointNoResume -contains $next)) { return (& $none "nothing left before the merge (last step $last)") }
    $sha7 = ''; if ($cp.headSha) { $sha7 = "$($cp.headSha)".Substring(0, [math]::Min(7, "$($cp.headSha)".Length)) }
    $line = "- RESUME: steps done: $($done -join ', ') (run $($cp.runId)); resume at '$next'$(if ($hasPr) { "; PR #$($cp.pr) head $sha7$(if ($cp.branch) { " on $($cp.branch)" })" }). Re-check the approval first (always: step 1); do not redo the done steps unless the head moved (then build as section 3 step 6 Retry says)."
    return (& $mk $true $next $done $false "resume at $next after $last" $line)
}

# sessions.json options.stepMinutes (partial or missing) -> the full limit map. A value <= 0 switches that step's limit off.
function Get-StepLimits($Options) {
    $out = [ordered]@{}
    foreach ($k in $script:DefaultStepMinutes.Keys) { $out[$k] = [int]$script:DefaultStepMinutes[$k] }
    $sm = $null
    if ($Options -is [hashtable] -or $Options -is [Collections.Specialized.OrderedDictionary]) { if ($Options.Contains('stepMinutes')) { $sm = $Options['stepMinutes'] } }
    elseif ($Options -and $Options.PSObject.Properties.Name -contains 'stepMinutes') { $sm = $Options.stepMinutes }
    if ($sm) {
        $props = @(); if ($sm -is [hashtable] -or $sm -is [Collections.Specialized.OrderedDictionary]) { $props = @($sm.Keys | ForEach-Object { [pscustomobject]@{ Name = $_; Value = $sm[$_] } }) } else { $props = @($sm.PSObject.Properties) }
        foreach ($p in $props) {
            # only the pre-merge steps can have a limit
            if ($script:CheckpointNoResume -contains "$($p.Name)") { continue }
            $v = 0; if ([int]::TryParse("$($p.Value)", [ref]$v)) { $out["$($p.Name)"] = $v }
        }
    }
    return $out
}

# Pure: is the checkpoint's running step over its limit? $null when not; else Step, Minutes (running for), Limit.
# Only a step of THIS session counts (-Since: the session start; an older `current` is a previous session's).
function Get-StepOverrun {
    param($Checkpoint, $Limits, [datetime]$Now = [datetime]::UtcNow, $Since = $null)
    if (-not $Checkpoint -or -not $Checkpoint.current) { return $null }
    if ($Checkpoint.ended) { return $null }
    $step = "$($Checkpoint.current.step)"
    if ("$($Checkpoint.current.status)" -ne 'running') { return $null }
    if (-not $Limits.Contains($step)) { return $null }
    $lim = [int]$Limits[$step]
    if ($lim -le 0) { return $null }
    $st = ConvertTo-CheckpointUtc $Checkpoint.current.since
    if (-not $st) { return $null }
    $su = ConvertTo-CheckpointUtc $Since
    if ($su -and $st -lt $su.AddMinutes(-1)) { return $null }
    $mins = ($Now.ToUniversalTime() - $st).TotalMinutes
    if ($mins -le $lim) { return $null }
    return [pscustomobject]@{ Step = $step; Minutes = [int][math]::Floor($mins); Limit = $lim }
}
