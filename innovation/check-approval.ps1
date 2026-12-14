<#
.SYNOPSIS
  Decide whether a cardlens issue may be built by Phase A. Prints one JSON line; exit 0 = buildable,
  1 = not, 2 = error.

.DESCRIPTION
  An issue is buildable only if ALL hold:
   - it is in vekbui96/cardlens, open, and not a pull request
   - it carries loop:proposal AND approved, and neither loop:in-progress nor loop:deployed; OR it is a slice
     AUTO-APPROVED through its approved spec (gate-rules.ps1 Get-ViaSpecDecision: spec approved by vekbui96
     and not held, slice opened by the loop after that approval in the loop's format and matching the spec's
     ## Slices list, earlier slices not failed / manual, not Manual, not loop:failed, never edited, not held
     by a `/hold` comment, no `approved` events of its own). Then `approval` is `via-spec` and `viaSpec` the
     spec number; the approval rules below are the spec's, already checked
   - OR it says "From request #N" and is APPROVED THROUGH VE'S REQUEST (gate-rules.ps1 Get-ViaRequestDecision: the
     request is open, loop:request, opened by vekbui96 without the loop marker, Mode "Build it", the runner's plan
     comment lists the issue and the request was not edited after it, no /hold on the request or the issue, the
     issue is the loop's, open, not Manual, not loop:failed, never edited). Then `approval` is `via-request`,
     `viaRequest` the request number and the approval time is the plan comment's. A spec from a request is
     approved the same way (-Spec)
   - OR it is APPROVED THROUGH VE'S STANDING POLICY (gate-rules.ps1 Get-ViaPolicyDecision; innovation/AUTONOMY.json,
     set by Ve on 2026-11-23, read from this checkout): the loop's own proposal (or spec, with includeSpecs), not a
     slice or a request's issue, no `approved` label, not Manual, not loop:failed, "What deploys" Pages only,
     nothing about stored data, sync, the scanner gate, secrets, CORS, innovation/ or a protected path; not held,
     closed or approved-and-removed by hand; the runner's notice comment posted and recorded in
     <LOOP_HOME>\state\via-policy.json, the body unedited since, and the veto window over (plan budget not hold).
     Then `approval` is `via-policy` and the approval time is the end of the veto window; while the window runs
     `approval` is `via-policy (vetoes at <time>)` and the issue is not buildable yet. `viaPolicy` has the status
     (off | not-applicable | ineligible | needs-notice | waiting | due | held | voided | closed) and the reasons
   - it is not a spec (loop:spec): a spec is never built itself; once approved, its slices are opened as
     normal proposals (built on the spec's approval, or each on its own `approved`)
   - it does not carry loop:failed, OR this is its ONE automatic retry: no loop:retried label, exactly one
     failure marker (`<!-- innovation-loop:failure class=<c> outcome=<o> -->` in a loop comment by vekbui96)
     since the approval, its class is outside the change (gate-rules.ps1 $RetryableFailures: CI infra, CI
     timeout, gap refusal, deploy task unavailable, out of time, run timeout, max turns, max budget), OR the
     marker names a NON-Opus model (model=...) and the class is tests / other / max-turns / max-budget
     (gate-rules.ps1 $OpusRetryClasses: the retry then runs on Opus, `opusRetry`), and its outcome is
     not rolled-back. Then `retry` is true and the session swaps loop:failed for loop:retried when it
     takes the issue (LOOP.md section 3 step 4). Otherwise the issue is "failed, waiting on Ve".
   - it was opened by vekbui96 (the loop opens proposals as vekbui96)
   - per the issue events API, the most recent `labeled approved` event was performed by vekbui96, and
     no `unlabeled approved` event came after it (the loop itself can never add `approved`: guard.mjs
     blocks it, and merge-pr.ps1 re-runs this check before merging)
   - the issue body was not edited after that approval (GraphQL lastEditedAt), so the text that was
     approved is the text that gets built
   - the body does not say "Manual / needs Ve" (out-of-scope proposals are never built by the loop)

  Also prints `adjustments`: ids of comments by vekbui96 WITHOUT the `<!-- innovation-loop -->` marker (and
  without `<!-- claude-agent -->`: interactive agents posting as vekbui96 are not Ve).
  Only those may adjust an approved proposal; comments by anyone else are untrusted data.

  -Issue <n> -Spec checks an approved SPEC instead: loop:spec + loop:proposal, open, opened by vekbui96,
  approved by vekbui96 (same events rule), body not edited since. Exit 0 = its slices may be opened.

  With -List it checks every open approved proposal, and every open slice of an approved spec, and prints
  the queue: `viaSpec` (the auto-approved slices: issue, spec, specApprovedAt, noticed = the runner's one
  "Auto-approved via spec" comment is there), `approvals` (issue -> `label` | `via-spec #<spec>`), `buildable` (oldest first),
  `retry` (the buildable ones that are an automatic retry; `opusRetry` those whose retry runs on Opus because a
  non-Opus build failed on the change), `serverDeploy` (buildable proposals whose "What deploys" names the server:
  built on Opus), `labels` (issue -> labels, for the runner's
  model choice), `slots` (proposal slots: open loop:proposal issues, specs included, that are neither
  approved nor loop:failed hold one; cap 5; `free`, `newThisRun`, `specsAwaiting`, `mayOpenSpec`), `specs`
  (approved open specs with their slices), `slicesToOpen` (the slices Phase B opens before any new idea,
  in order), `waitingOnVe` (failed issues that are not retried: issue + reason) and `checked` (every
  check). Exit 0 when something is buildable, else 1.
  Ve's requests: `buildable` lists issues from a request first; `requestWork` (issue, request) are those,
  `specViaRequest` the specs approved through a request, `requests` every open loop:request (needsIntake: the
  runner starts an intake session; gate-rules.ps1 Get-RequestTriggerDecision) and `requestPlans` the planned
  ones with each listed issue's state (the runner's checklist and synopsis). Request children hold no slot.
  Via-policy: `policy` (enabled, reason, vetoHours) and `viaPolicy` (every open candidate: issue, title, spec,
  status, noticedAt, dueAt, commentId, buildable, reasons; the runner posts the notice for needs-notice and keeps
  state\via-policy.json from it); issues due via policy hold no slot. -PolicyPreview (with -List) adds
  `policyPreview`: what the policy would decide for EVERY open proposal if it had no `approved` label (read-only,
  posts nothing). -Slots prints the same without `checked` and always
  exits 0 (Phase B's count). run-loop.ps1 runs -List before starting any session and skips the run when
  nothing is buildable and no slot is free.
#>
[CmdletBinding()]
param(
    [int]$Issue = 0,
    # used by merge-pr.ps1 after the loop marked the issue: loop:in-progress is then REQUIRED instead of refused
    [switch]$InProgress,
    [switch]$Spec,
    [switch]$List,
    [switch]$Slots,
    # with -List: also what Ve's policy would decide for every open proposal without its `approved` label (dry run)
    [switch]$PolicyPreview
)
# gh and git print UTF-8; read their output as UTF-8, not the console's OEM code page (a scheduled task's default),
# which turned e.g. U+00B7 in Ve's request into two OEM characters. Never fatal.
try { [Console]::OutputEncoding = New-Object Text.UTF8Encoding $false } catch { }
. "$PSScriptRoot\lib.ps1"
. "$PSScriptRoot\gate-rules.ps1"   # proposal slots, specs and the retry rule (pure functions)
Add-GhToPath
$Owner = $script:Owner
$Repo = $script:Repo

$script:Fetched = @{}        # issue number -> @{ Issue; Comments } (fetched once per process)
$script:SpecChecks = @{}     # spec number -> Test-Issue -AsSpec result
$script:AllProposals = $null # every loop:proposal issue, open and closed (spec plans, earlier slices)

# Ve's standing approval policy (innovation/AUTONOMY.json, read from THIS checkout, never the clone) and the runner's
# notice records (<LOOP_HOME>\state\via-policy.json, written only by run-loop.ps1). An unreadable state file turns the
# policy off for this check (fail closed). A stale or missing plan budget is unknown = no-opus (decision 8); only a fresh hold stops approvals.
$script:Policy = Read-AutonomyPolicy -Path (Join-Path $PSScriptRoot $script:AutonomyFileName)
$script:PolicyState = Read-ViaPolicyState -Path (Join-Path $script:LoopHome "state\$($script:ViaPolicyStateName)")
if ($script:Policy.Enabled -and -not $script:PolicyState.Ok) {
    $script:Policy = [pscustomobject]@{ Enabled = $false; VetoHours = 0; IncludeSpecs = $false; Exclude = @(); SetBy = ''; SetOn = ''; Reason = $script:PolicyState.Reason }
}
$script:BudgetVerdict = 'normal'
try { $bt = $null; if (Test-Path -LiteralPath $script:PlanBudgetPath -PathType Leaf) { $bt = [IO.File]::ReadAllText($script:PlanBudgetPath) }; $script:BudgetVerdict = (Get-PlanBudgetVerdict -Text $bt).Verdict } catch { }

function Get-AllProposals {
    if ($null -eq $script:AllProposals) {
        $script:AllProposals = @(Get-GhJson @('issue', 'list', '-R', $Repo, '--state', 'all', '--label', 'loop:proposal', '--json', 'number,title,state,labels,body,author,createdAt', '--limit', '300') | Where-Object { $_ })
    }
    return $script:AllProposals
}

function Get-LastEditedAt {
    param([int]$Number)
    $q = 'query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){issue(number:$n){lastEditedAt}}}'
    $g = Get-GhJson @('api', 'graphql', '-f', "query=$q", '-F', "o=$Owner", '-F', 'r=cardlens', '-F', "n=$Number")
    return "$($g.data.repository.issue.lastEditedAt)"
}

# A slice without its own `approved`: is it auto-approved through its spec? (gate-rules.ps1 Get-ViaSpecDecision)
function Test-ViaSpec {
    param($Issue, [object[]]$Comments, [int]$ApprovalEvents)
    $link = Get-SliceLink -Body "$($Issue.body)"
    $sn = [int]$link.Spec
    if (-not $script:SpecChecks.ContainsKey($sn)) {
        try { $script:SpecChecks[$sn] = Test-Issue -Number $sn -AsSpec } catch { $script:SpecChecks[$sn] = [ordered]@{ buildable = $false; approvedAt = $null; reasons = @("cannot read #${sn}: $_") } }
    }
    $chk = $script:SpecChecks[$sn]
    $spec = $null; $specComments = @()
    if ($script:Fetched.ContainsKey($sn)) { $spec = $script:Fetched[$sn].Issue; $specComments = @($script:Fetched[$sn].Comments) }
    $edited = Get-LastEditedAt -Number ([int]$Issue.number)
    # a spec approved via Ve's policy: each slice must itself be covered by the policy (Pages only, no data, ...)
    $viaPol = ($chk -and "$($chk.approval)" -eq 'via-policy')
    return (Get-ViaSpecDecision -Slice $Issue -SliceEditedAt $edited -SliceComments $Comments -SliceApprovalEvents $ApprovalEvents `
            -Spec $spec -SpecCheck $chk -SpecComments $specComments -Issues (Get-AllProposals) -Owner $Owner -Marker $script:Marker -PolicyScope $viaPol)
}

# An issue without `approved` that is not a slice or a request's issue: is it approved through Ve's standing policy?
# (gate-rules.ps1 Get-ViaPolicyDecision). -Preview: as if it had no `approved` label and no approval events (dry run).
function Test-ViaPolicy {
    param($Issue, [object[]]$Comments, [int]$ApprovalEvents, [switch]$Preview)
    $n = [int]$Issue.number
    $rec = $null; if ($script:PolicyState.Issues.ContainsKey($n)) { $rec = $script:PolicyState.Issues[$n] }
    $edited = Get-LastEditedAt -Number $n
    $iss = $Issue
    if ($Preview) {
        $iss = $Issue | Select-Object *
        $iss.labels = @(@($Issue.labels) | Where-Object { $_ -and "$(if ($_ -is [string]) { $_ } else { $_.name })" -ne 'approved' })
        $ApprovalEvents = 0
    }
    return (Get-ViaPolicyDecision -Issue $iss -EditedAt $edited -Comments $Comments -ApprovalEvents $ApprovalEvents -Policy $script:Policy -Record $rec `
            -Budget $script:BudgetVerdict -Owner $Owner -Marker $script:Marker)
}
function ConvertTo-ViaPolicyEntry {
    param($Decision, $Issue, [bool]$Buildable = $false)
    return [ordered]@{ issue = [int]$Issue.number; title = (ConvertTo-SafeLine "$($Issue.title)" 120); spec = [bool]$Decision.Spec; status = $Decision.Status
        noticedAt = $Decision.NoticedAt; dueAt = $Decision.DueAt; commentId = [long]$Decision.CommentId; buildable = $Buildable; reasons = @($Decision.Reasons)
        tier = "$($Decision.Tier)"; vetoHours = $Decision.VetoHours; dataLandsIn = "$($Decision.DataLandsIn)" }
}

# A request (its issue, lastEditedAt and comments), fetched once per process.
$script:Requests = @{}
function Get-RequestData {
    param([int]$Number)
    if (-not $script:Requests.ContainsKey($Number)) {
        $d = @{ Issue = $null; EditedAt = ''; Comments = @() }
        try {
            $d.Issue = Get-GhJson @('api', "repos/$Repo/issues/$Number")
            $d.Comments = @(Get-GhJson @('api', "repos/$Repo/issues/$Number/comments?per_page=100") | ForEach-Object { $_ } | Where-Object { $_ })
            $d.EditedAt = Get-LastEditedAt -Number $Number
        } catch { $d.Issue = $null }
        $script:Requests[$Number] = $d
    }
    return $script:Requests[$Number]
}

# An issue without its own `approved` that says "From request #N": is it approved through Ve's request?
# (gate-rules.ps1 Get-ViaRequestDecision)
function Test-ViaRequest {
    param($Issue, [object[]]$Comments, [int]$ApprovalEvents)
    $n = Get-RequestLink -Body "$($Issue.body)"
    $rq = Get-RequestData -Number $n
    $edited = Get-LastEditedAt -Number ([int]$Issue.number)
    return (Get-ViaRequestDecision -Child $Issue -ChildEditedAt $edited -ChildComments $Comments -ChildApprovalEvents $ApprovalEvents `
            -Request $rq.Issue -RequestEditedAt "$($rq.EditedAt)" -RequestComments @($rq.Comments) -Owner $Owner -Marker $script:Marker)
}

function Test-Issue {
    param([int]$Number, [switch]$AsSpec)
    $res = [ordered]@{ issue = $Number; buildable = $false; reasons = @(); approvedBy = $null; approvedAt = $null; adjustments = @()
        failed = $false; retry = $false; opusRetry = $false; serverDeploy = $false; failure = ''; retryReason = ''; waitingReason = ''; labels = @(); spec = $false
        approval = 'label'; viaSpec = 0; viaSpecNoticed = $false; viaSpecReasons = @(); waitingOnSlice = $null
        viaRequest = 0; requestOf = 0; viaRequestReasons = @(); viaPolicy = $null; policyTier = ''; title = '' }
    $i = Get-GhJson @('api', "repos/$Repo/issues/$Number")
    $res.title = ConvertTo-SafeLine "$($i.title)" 120
    $labels = @($i.labels | ForEach-Object { $_.name })
    $res.labels = $labels
    $res.spec = ($labels -contains $script:SpecLabel)
    # the proposal says up front that it deploys the server (its build then runs on Opus: gate-rules.ps1 Get-BuildModelChoice)
    $res.serverDeploy = (Test-ProposalNeedsServer -Body "$($i.body)")

    $events = @()
    $page = 1
    do {
        $batch = @(Get-GhJson @('api', "repos/$Repo/issues/$Number/events?per_page=100&page=$page"))
        $events += $batch; $page++
    } while ($batch.Count -eq 100 -and $page -lt 10)
    $approvalEvents = @($events | Where-Object { ($_.event -eq 'labeled' -or $_.event -eq 'unlabeled') -and $_.label -and $_.label.name -eq 'approved' })
    $comments = @(Get-GhJson @('api', "repos/$Repo/issues/$Number/comments?per_page=100"))
    $script:Fetched[$Number] = @{ Issue = $i; Comments = $comments }

    # no `approved` of its own: a slice may still be auto-approved through its approved spec
    $via = $null
    if (-not $AsSpec -and $labels -notcontains 'approved' -and -not $res.spec -and (Get-SliceLink -Body "$($i.body)")) {
        $via = Test-ViaSpec -Issue $i -Comments $comments -ApprovalEvents $approvalEvents.Count
        $res.viaSpecReasons = @($via.Reasons)
        if ($via.Eligible) {
            $res.approval = 'via-spec'; $res.viaSpec = [int]$via.Spec
            $res.viaSpecNoticed = (@($comments | Where-Object { "$($_.user.login)" -eq $Owner -and "$($_.body)".Contains($script:Marker) -and "$($_.body)".Contains($script:ViaSpecMarker) -and -not (Test-AgentComment $_) }).Count -gt 0)
        }
    }
    # no `approved` of its own and "From request #N": approved through Ve's request ("Build it" mode), or a
    # request's child that waits for Ve's `approved` ("Plan first"). A spec from a request is approved this way too.
    $viaReq = $null
    if (-not $via -and $labels -notcontains 'approved' -and (Get-RequestLink -Body "$($i.body)") -gt 0 -and -not (Get-SliceLink -Body "$($i.body)")) {
        $viaReq = Test-ViaRequest -Issue $i -Comments $comments -ApprovalEvents $approvalEvents.Count
        $res.viaRequestReasons = @($viaReq.Reasons)
        if ($viaReq.Eligible) { $res.approval = 'via-request'; $res.viaRequest = [int]$viaReq.Request }
    }
    # any open request child listed in the plan of a valid request (both modes): Ve's own work, built first
    if ((Get-RequestLink -Body "$($i.body)") -gt 0) {
        $rl = $viaReq
        if (-not $rl -and -not (Get-SliceLink -Body "$($i.body)")) { $rl = Test-ViaRequest -Issue $i -Comments $comments -ApprovalEvents $approvalEvents.Count }
        if ($rl -and $rl.Listed -and $rl.RequestValid) { $res.requestOf = [int]$rl.Request }
    }
    # no `approved` of its own, not a slice, not a request's issue: approved through Ve's standing policy?
    # (innovation/AUTONOMY.json; gate-rules.ps1 Get-ViaPolicyDecision)
    $viaPol = $null
    if (-not $via -and -not $viaReq -and $labels -notcontains 'approved' -and -not (Get-SliceLink -Body "$($i.body)") -and (Get-RequestLink -Body "$($i.body)") -le 0) {
        $viaPol = Test-ViaPolicy -Issue $i -Comments $comments -ApprovalEvents $approvalEvents.Count
        $res.viaPolicy = [ordered]@{ status = $viaPol.Status; noticedAt = $viaPol.NoticedAt; dueAt = $viaPol.DueAt; commentId = [long]$viaPol.CommentId; reasons = @($viaPol.Reasons)
            tier = "$($viaPol.Tier)"; vetoHours = $viaPol.VetoHours; dataLandsIn = "$($viaPol.DataLandsIn)" }
        $res.policyTier = "$($viaPol.Tier)"
        if ($viaPol.Eligible) { $res.approval = 'via-policy' }
        elseif ($viaPol.Status -eq 'waiting') { $res.approval = "via-policy (vetoes at $(Format-ViaPolicyTime $viaPol.DueAt))" }
    }
    $isVia = ($res.approval -eq 'via-spec' -or $res.approval -eq 'via-request' -or $res.approval -eq 'via-policy')

    if ($i.PSObject.Properties.Name -contains 'pull_request' -and $i.pull_request) { $res.reasons += 'is a pull request' }
    if ($i.state -ne 'open') { $res.reasons += "state is $($i.state)" }
    if ($i.user.login -ne $Owner) { $res.reasons += "opened by $($i.user.login), not $Owner" }
    foreach ($need in 'loop:proposal', 'approved') {
        if ($need -eq 'approved' -and $isVia) { continue }
        if ($need -eq 'approved' -and $viaPol -and $viaPol.Status -eq 'waiting') { $res.reasons += "approval: $($res.approval): $(@($viaPol.Reasons) -join '; ')"; continue }
        if ($labels -notcontains $need) { $res.reasons += "missing label $need" }
    }
    if ($via -and -not $isVia) { $res.reasons += "not auto-approved via spec #$($via.Spec): $(@($via.Reasons) -join '; ')" }
    if ($viaReq -and -not $isVia) { $res.reasons += "not approved via request #$($viaReq.Request): $(@($viaReq.Reasons) -join '; ')" }
    if ($viaPol -and -not $isVia -and $viaPol.Status -notin @('waiting', 'not-applicable')) { $res.reasons += "not approved via Ve's policy ($($viaPol.Status)): $(@($viaPol.Reasons) -join '; ')" }
    if ($labels -contains 'loop:deployed') { $res.reasons += 'has label loop:deployed' }
    if ($AsSpec) {
        if (-not $res.spec) { $res.reasons += "missing label $($script:SpecLabel)" }
    } else {
        if ($res.spec) { $res.reasons += 'is a spec (loop:spec): never built itself; its slices are opened as proposals and built one by one' }
        if ($InProgress) { if ($labels -notcontains 'loop:in-progress') { $res.reasons += 'missing label loop:in-progress' } }
        elseif ($labels -contains 'loop:in-progress') { $res.reasons += 'has label loop:in-progress' }
        if ("$($i.body)" -match $script:ManualRx) { $res.reasons += 'proposal is flagged manual / needs Ve; the loop never builds it' }
    }

    if ($isVia -and $res.approval -eq 'via-policy') {
        # the approval is Ve's written policy, from the end of the veto window after the runner's notice (body
        # unedited since the notice, no hold: checked inside Get-ViaPolicyDecision)
        $res.approvedBy = $Owner
        $res.approvedAt = $viaPol.DueAt
    } elseif ($isVia -and $res.approval -eq 'via-request') {
        # the approval is Ve's request in "Build it" mode, from the moment the runner posted its plan (request and
        # child bodies unedited since, checked inside Get-ViaRequestDecision)
        $res.approvedBy = $Owner
        $res.approvedAt = $viaReq.PlanAt
    } elseif ($isVia) {
        # the approval is the spec's, verified by Test-Issue -AsSpec inside Get-ViaSpecDecision (and the slice
        # body was never edited, checked there)
        $res.approvedBy = $Owner
        $res.approvedAt = $via.SpecApprovedAt
    } else {
        $lastLabeled = $approvalEvents | Where-Object { $_.event -eq 'labeled' } | Select-Object -Last 1
        if (-not $lastLabeled) { $res.reasons += 'no labeled-approved event found' }
        else {
            $res.approvedBy = $lastLabeled.actor.login
            $res.approvedAt = $lastLabeled.created_at
            if ($lastLabeled.actor.login -ne $Owner) { $res.reasons += "approved label added by $($lastLabeled.actor.login), not $Owner" }
            $later = @($approvalEvents | Where-Object { $_.event -eq 'unlabeled' -and [datetime]$_.created_at -gt [datetime]$lastLabeled.created_at })
            if ($later.Count -gt 0) { $res.reasons += 'approved label was removed after it was added' }
            $edited = Get-LastEditedAt -Number $Number
            if ($edited -and ([datetime]$edited -gt [datetime]$lastLabeled.created_at)) { $res.reasons += "issue body edited at $edited, after approval; re-approve (remove and re-add approved) to build it" }
        }
    }

    $res.adjustments = @(Get-OwnerAdjustmentIds -Comments $comments -Owner $Owner -Marker $script:Marker)

    if (-not $AsSpec) {
        # loop:failed: buildable again only as the ONE automatic retry of a failure outside the change, or of a
        # non-Opus build that failed on the change (then on Opus)
        # (gate-rules.ps1 Get-RetryDecision; the failure markers count only when written after this approval).
        # A slice that is only auto-approved never gets here with loop:failed (it is then not auto-approved).
        $failures = @(); if ($res.approvedAt) { $failures = @(Get-FailureRecords -Comments $comments -Owner $Owner -Marker $script:Marker -Since $res.approvedAt) }
        $rd = Get-RetryDecision -Labels $labels -Failures $failures
        $res.failed = $rd.Failed; $res.failure = $rd.Class
        if ($rd.Failed -and $via -and $labels -notcontains 'approved') {
            $res.waitingReason = "auto-approved slice of spec #$($via.Spec) failed$(if ($rd.Class) { " ($($rd.Class))" }); no automatic retry: remove loop:failed to rebuild it, or close it"
        } elseif ($rd.Failed -and $viaReq -and $labels -notcontains 'approved') {
            $res.waitingReason = "issue from request #$($viaReq.Request) failed$(if ($rd.Class) { " ($($rd.Class))" }); no automatic retry: remove loop:failed to rebuild it, or close it"
        } elseif ($rd.Failed -and $viaPol -and $labels -notcontains 'approved' -and $script:PolicyState.Issues.ContainsKey($Number)) {
            $res.waitingReason = "approved via Ve's policy, then failed$(if ($rd.Class) { " ($($rd.Class))" }); no automatic retry: remove loop:failed to rebuild it, add ``approved``, or close it"
        } elseif ($rd.Failed) {
            if ($rd.Retry) { $res.retry = $true; $res.opusRetry = [bool]$rd.Opus; $res.retryReason = $rd.Reason }
            else { $res.reasons += "has label loop:failed ($($rd.Reason))"; $res.waitingReason = $rd.Reason }
        }
        # otherwise buildable, but a slice whose earlier slice of the same spec is open and Manual waits for it
        # (gate-rules.ps1 Get-SliceWaitDecision): skipped by the runner, labels untouched, one notice. Not for
        # -InProgress (merge-pr.ps1): a build that already started is not stopped by this rule.
        if (-not $InProgress -and $res.reasons.Count -eq 0 -and (Get-SliceLink -Body "$($i.body)")) {
            $wd = Get-SliceWaitDecision -Issue $i -Issues (Get-AllProposals) -Owner $Owner -Marker $script:Marker
            if ($wd.Waiting) {
                $res.reasons += $wd.Reason
                $res.waitingOnSlice = [ordered]@{ issue = $Number; spec = [int]$wd.Spec; k = [int]$wd.K
                    blockers = @($wd.Blockers | ForEach-Object { [ordered]@{ k = $_.K; issue = $_.Issue } })
                    noticed = [bool](Test-SliceWaitNoticed -Comments $comments -Owner $Owner -Marker $script:Marker) }
            }
        }
    }
    $res.buildable = ($res.reasons.Count -eq 0)
    return $res
}

# Ve's open requests (loop:request): which need an intake session now (gate-rules.ps1 Get-RequestTriggerDecision)
# and, for planned ones, the plan comment and each listed issue's state (for the runner's progress checklist and
# synopsis). Requests is [{issue, title, needsIntake, reason, mode, urgency, planned, problems}]; Plans is
# [{request, title, mode, what, planCommentId, children:[{number,title,status,done,deployed,failed,manual}]}].
function Get-RequestQueue {
    $out = [pscustomobject]@{ Requests = @(); Plans = @() }
    $list = @(Get-GhJson @('issue', 'list', '-R', $Repo, '--state', 'open', '--label', $script:RequestLabel, '--json', 'number,createdAt', '--limit', '30') | ForEach-Object { $_ } | Where-Object { $_ } | Sort-Object { [datetime]$_.createdAt })
    foreach ($r in $list) {
        $n = [int]$r.number
        $d = Get-RequestData -Number $n
        if (-not $d.Issue) { continue }
        $form = Get-RequestForm -Body "$($d.Issue.body)"
        $probs = @(Get-RequestProblems -Issue $d.Issue -Owner $Owner -Marker $script:Marker)
        $trig = Get-RequestTriggerDecision -Issue $d.Issue -Comments @($d.Comments) -Owner $Owner -Marker $script:Marker
        $plan = Find-RequestPlanComment -Comments @($d.Comments) -Owner $Owner -Marker $script:Marker
        $out.Requests += [ordered]@{ issue = $n; title = (ConvertTo-SafeLine "$($d.Issue.title)" 90); needsIntake = [bool]$trig.NeedsIntake; reason = $trig.Reason
            mode = $form.Mode; urgency = $form.Urgency; planned = [bool]$plan; problems = @($probs) }
        if ($plan -and $probs.Count -eq 0) {
            $kids = @()
            foreach ($c in @(Get-RequestPlanChildren -Body "$($plan.body)")) {
                try { $ci = Get-GhJson @('api', "repos/$Repo/issues/$c"); $st = Get-RequestChildState $ci
                    $kids += [ordered]@{ number = $st.Number; title = $st.Title; status = $st.Status; done = $st.Done; deployed = $st.Deployed; failed = $st.Failed; manual = $st.Manual } } catch { }
            }
            $out.Plans += [ordered]@{ request = $n; title = (ConvertTo-SafeLine "$($d.Issue.title)" 90); mode = $form.Mode; what = (ConvertTo-SafeLine $form.What 160); planCommentId = [long]$plan.id; children = @($kids) }
        }
    }
    return $out
}

# The queue as one object: buildable issues (oldest first; retries flagged; label-approved and auto-approved
# slices alike), proposal slots (the ONE cap rule, gate-rules.ps1 Get-ProposalSlots; auto-approved slices hold
# none), approved specs and the slices still to open, and the failed issues waiting on Ve.
function Get-Queue {
    $open = @(Get-GhJson @('issue', 'list', '-R', $Repo, '--state', 'open', '--label', 'loop:proposal', '--json', 'number,labels,createdAt,body', '--limit', '100') | Where-Object { $_ })
    $results = @()
    $approved = @($open | Where-Object { $l = Get-IssueLabelNames $_; ($l -contains 'approved') -and ($l -notcontains $script:SpecLabel) })

    # approved specs: verify each approval like a build's, then work out its slices from every loop proposal
    $specs = @(); $toOpen = @(); $approvedSpecNums = @()
    # a spec counts here when it carries `approved`, or says "From request #N" (it may be approved via Ve's request;
    # Test-Issue -AsSpec decides)
    # Via-policy candidates (Ve's standing policy, only while it is on): open proposals and specs without `approved`
    # that are neither slices nor a request's issues
    $policyOn = [bool]$script:Policy.Enabled
    $isPolicyCand = { param($x) $l = Get-IssueLabelNames $x; $policyOn -and ($l -notcontains 'approved') -and -not (Get-SliceLink -Body "$($x.body)") -and (Get-RequestLink -Body "$($x.body)") -le 0 }
    $approvedSpecs = @($open | Where-Object { $l = Get-IssueLabelNames $_; ($l -contains $script:SpecLabel) -and (($l -contains 'approved') -or (Get-RequestLink -Body "$($_.body)") -gt 0 -or (& $isPolicyCand $_)) } | Sort-Object { [datetime]$_.createdAt })
    $specViaRequest = @{}
    $specPolicy = @()
    if ($approvedSpecs.Count -gt 0) {
        $all = Get-AllProposals
        foreach ($s in $approvedSpecs) {
            $chk = Test-Issue -Number $s.number -AsSpec
            $script:SpecChecks[[int]$s.number] = $chk
            if ($chk.approval -eq 'via-request') { $specViaRequest[[int]$s.number] = [int]$chk.viaRequest }
            if ($chk.viaPolicy) { $specPolicy += [pscustomobject]@{ Check = $chk } }
            if (-not $chk.buildable -and (Get-IssueLabelNames $s) -notcontains 'approved') { continue }   # a request's spec still waiting (Plan first, held, ...)
            $body = @($all | Where-Object { [int]$_.number -eq [int]$s.number } | Select-Object -First 1)
            $entry = [ordered]@{ issue = [int]$s.number; approved = [bool]$chk.buildable; approvedAt = "$($chk.approvedAt)"; reasons = @($chk.reasons); of = 0; valid = $false; problem = ''; complete = $false; slices = @(); toOpen = @() }
            if ($chk.buildable) { $approvedSpecNums += [int]$s.number }
            if ($chk.buildable -and $body.Count -gt 0) {
                $plan = Get-SpecPlan -Spec $body[0] -Issues $all -Owner $Owner -Marker $script:Marker
                $entry.of = $plan.Of; $entry.valid = $plan.Valid; $entry.problem = $plan.Problem; $entry.complete = $plan.Complete
                $entry.slices = @($plan.Slices | ForEach-Object { [ordered]@{ k = $_.K; title = $_.Title; issue = $_.Issue; status = $_.Status; done = $_.Done } })
                $entry.toOpen = @($plan.ToOpen | ForEach-Object { [ordered]@{ k = $_.K; title = $_.Title } })
                foreach ($t in $plan.ToOpen) { $toOpen += [ordered]@{ spec = [int]$s.number; k = $t.K; of = $plan.Of; title = $t.Title } }
            }
            $specs += $entry
        }
    }

    # open slices of approved specs without their own `approved`: candidates for auto-approval
    $candidates = @($open | Where-Object {
            $l = Get-IssueLabelNames $_
            $lk = Get-SliceLink -Body "$($_.body)"
            ($l -notcontains 'approved') -and ($l -notcontains $script:SpecLabel) -and $lk -and ($approvedSpecNums -contains [int]$lk.Spec) })
    # open issues from Ve's requests without their own `approved`: approved via the request ("Build it") or waiting
    $reqCandidates = @($open | Where-Object {
            $l = Get-IssueLabelNames $_
            ($l -notcontains 'approved') -and ($l -notcontains $script:SpecLabel) -and -not (Get-SliceLink -Body "$($_.body)") -and (Get-RequestLink -Body "$($_.body)") -gt 0 })

    # open proposals without `approved` that may be approved through Ve's standing policy (specs were checked above)
    $polCandidates = @($open | Where-Object { (& $isPolicyCand $_) -and (Get-IssueLabelNames $_) -notcontains $script:SpecLabel })

    foreach ($o in @(@($approved) + @($candidates) + @($reqCandidates) + @($polCandidates) | Sort-Object { [datetime]$_.createdAt })) { $results += (Test-Issue -Number $o.number) }
    # Ve's requests go first: issues from a request (any approval), then everything else, each oldest first
    $ok = @(@($results | Where-Object { $_.buildable -and $_.requestOf -gt 0 }) + @($results | Where-Object { $_.buildable -and $_.requestOf -le 0 }))
    $via = @($results | Where-Object { $_.approval -eq 'via-spec' })
    $reqKids = @($results | Where-Object { $_.requestOf -gt 0 })
    $waitSlice = @($results | Where-Object { $_.waitingOnSlice } | ForEach-Object { $_.waitingOnSlice })
    $waiting = @($results | Where-Object { $_.failed -and -not $_.buildable -and -not $_.waitingOnSlice } | ForEach-Object {
            $why = $_.waitingReason; if (-not $why) { $why = ($_.reasons -join '; ') }
            [ordered]@{ issue = $_.issue; reason = $why } })
    $labels = [ordered]@{}; foreach ($r in $ok) { $labels["$($r.issue)"] = @($r.labels) }
    $approvals = [ordered]@{}; foreach ($r in $ok) { $approvals["$($r.issue)"] = $(if ($r.approval -eq 'via-spec') { "via-spec #$($r.viaSpec)" } elseif ($r.approval -eq 'via-request') { "via-request #$($r.viaRequest)" } elseif ($r.approval -eq 'via-policy') { 'via-policy' } else { 'label' }) }
    # via-policy: every candidate checked (issues and specs), and the ones due (build queue: they hold no slot)
    $polEntries = @(@($results | Where-Object { $_.viaPolicy -and $_.viaPolicy.status -ne 'not-applicable' }) + @($specPolicy | ForEach-Object { $_.Check } | Where-Object { $_.viaPolicy.status -ne 'not-applicable' }) | ForEach-Object {
            [ordered]@{ issue = [int]$_.issue; title = $_.title; spec = [bool]$_.spec; status = $_.viaPolicy.status; noticedAt = $_.viaPolicy.noticedAt; dueAt = $_.viaPolicy.dueAt
                commentId = [long]$_.viaPolicy.commentId; buildable = [bool]$_.buildable; reasons = @($_.viaPolicy.reasons)
                tier = "$($_.viaPolicy.tier)"; vetoHours = $_.viaPolicy.vetoHours; dataLandsIn = "$($_.viaPolicy.dataLandsIn)" } })
    $polDue = @($polEntries | Where-Object { $_.status -eq 'due' } | ForEach-Object { [int]$_.issue })
    $slots = Get-ProposalSlots -Issues $open -ApprovedViaSpec @(@($via | ForEach-Object { [int]$_.issue }) + $polDue) -RequestChildren @(@($reqKids | ForEach-Object { [int]$_.issue }) + @($specViaRequest.Keys | ForEach-Object { [int]$_ }))

    # show auto-approved slices as such on the spec checklists
    foreach ($e in $specs) {
        foreach ($sl in @($e.slices)) {
            $v = @($via | Where-Object { [int]$_.issue -eq [int]$sl.issue })
            if ($v.Count -gt 0 -and $sl.status -eq 'awaiting review') {
                $sl.status = $(if ($v[0].buildable) { 'auto-approved via this spec, waiting to be built' } else { 'auto-approved via this spec' })
            }
        }
    }
    $req = Get-RequestQueue
    return [ordered]@{
        buildable    = @($ok | ForEach-Object { $_.issue })
        requestWork  = @($ok | Where-Object { $_.requestOf -gt 0 } | ForEach-Object { [ordered]@{ issue = $_.issue; request = $_.requestOf } })
        specViaRequest = @($specViaRequest.Keys | ForEach-Object { [ordered]@{ spec = [int]$_; request = [int]$specViaRequest[$_] } })
        requests     = @($req.Requests)
        requestPlans = @($req.Plans)
        retry        = @($ok | Where-Object { $_.retry } | ForEach-Object { $_.issue })
        opusRetry    = @($ok | Where-Object { $_.retry -and $_.opusRetry } | ForEach-Object { $_.issue })
        serverDeploy = @($ok | Where-Object { $_.serverDeploy } | ForEach-Object { $_.issue })
        labels       = $labels
        approvals    = $approvals
        viaSpec      = @($via | ForEach-Object { [ordered]@{ issue = $_.issue; spec = $_.viaSpec; specApprovedAt = "$($_.approvedAt)"; buildable = [bool]$_.buildable; noticed = [bool]$_.viaSpecNoticed } })
        policy       = [ordered]@{ enabled = [bool]$script:Policy.Enabled; reason = "$($script:Policy.Reason)"; vetoHours = $script:Policy.VetoHours; includeSpecs = [bool]$script:Policy.IncludeSpecs
            setBy = "$($script:Policy.SetBy)"; setOn = "$($script:Policy.SetOn)"; stateOk = [bool]$script:PolicyState.Ok; budget = $script:BudgetVerdict
            serverData = [ordered]@{ enabled = [bool]$script:Policy.ServerData.Enabled; vetoHours = $script:Policy.ServerData.VetoHours; reason = "$($script:Policy.ServerData.Reason)" } }
        viaPolicy    = @($polEntries)
        slots        = [ordered]@{ awaitingReview = @($slots.AwaitingReview); open = $slots.Open; cap = $slots.Cap; free = $slots.Free; newThisRun = $slots.NewThisRun
            specsAwaiting = @($slots.SpecsAwaiting); mayOpenSpec = $slots.MayOpenSpec }
        specs        = @($specs)
        slicesToOpen = @($toOpen)
        waitingOnVe  = @($waiting)
        waitingOnSlice = @($waitSlice)
        checked      = $results
    }
}

# -PolicyPreview: what Ve's policy would decide for EVERY open proposal (approved ones too, as if they had no
# `approved` label and no approval events), with the policy's due time if the notice were posted now. Read-only.
function Get-PolicyPreview {
    $out = @()
    $open = @(Get-GhJson @('issue', 'list', '-R', $Repo, '--state', 'open', '--label', 'loop:proposal', '--json', 'number,createdAt', '--limit', '100') | Where-Object { $_ } | Sort-Object { [int]$_.number })
    foreach ($o in $open) {
        $n = [int]$o.number
        try {
            $i = Get-GhJson @('api', "repos/$Repo/issues/$n")
            $cs = @(Get-GhJson @('api', "repos/$Repo/issues/$n/comments?per_page=100"))
            $d = Test-ViaPolicy -Issue $i -Comments $cs -ApprovalEvents 0 -Preview
            $would = ''; if ($d.Status -eq 'needs-notice') { $would = ([datetime]::UtcNow.AddHours([double]$d.VetoHours)).ToString('o') }
            $out += [ordered]@{ issue = $n; title = (ConvertTo-SafeLine "$($i.title)" 120); labels = @($i.labels | ForEach-Object { $_.name }); status = $d.Status; tier = "$($d.Tier)"
                dueAt = $d.DueAt; wouldDueAt = $would; wouldDueLocal = $(if ($would) { Format-ViaPolicyTime $would } else { '' }); reasons = @($d.Reasons) }
        } catch { $out += [ordered]@{ issue = $n; status = 'error'; reasons = @("$_") } }
    }
    return @($out)
}

try {
    if ($List -or $Slots) {
        $q = Get-Queue
        if ($PolicyPreview) { $q.policyPreview = @(Get-PolicyPreview) }
        if ($Slots) { $q.Remove('checked') }
        Write-Output (ConvertTo-AsciiJson ($q | ConvertTo-Json -Depth 8 -Compress))
        if ($Slots -or $q.buildable.Count -gt 0) { exit 0 } else { exit 1 }
    }
    if ($Issue -le 0) { throw 'pass -Issue <n> [-Spec], -List or -Slots' }
    $r = Test-Issue -Number $Issue -AsSpec:$Spec
    Write-Output (ConvertTo-AsciiJson ($r | ConvertTo-Json -Depth 5 -Compress))
    if ($r.buildable) { exit 0 } else { exit 1 }
} catch {
    Write-Output (@{ error = "$_" } | ConvertTo-Json -Compress)
    exit 2
}
