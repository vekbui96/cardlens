<#
.SYNOPSIS
  Ve's loop controls from the Ops Loops view (D:\hub\state\loop-controls.json): an on/off switch and an automatic
  daily cap per loop. Dot-sourced by run-loop.ps1, whose precheck calls Get-LoopControlsDecision BEFORE the run
  writes its run log and before any claude session. Generic (from the innovation-loop kit, 1.2.0).

.DESCRIPTION
  The file (written only by the ops hub's action server, one change per click):
    { "schema": 1, "loops": { "<name>": { "enabled": true|false, "capPerDay": 0-24|null, "changedAt": "...", "changedBy": "..." } } }
  <name> is the loop's name in the hub's registry\queue.yaml (portfolio = solid-website, cardlens, commons).

  - Missing file, or no entry for this loop: defaults (on, no Ops cap), nothing logged as a problem.
  - Unreadable / invalid file, or a bad value in this loop's entry: defaults for what is bad plus a Warning (the run
    logs it; the hub raises its own Needs-you item and queue.controls.invalid event).
  - Off: an AUTOMATIC start (the approval watcher, the loop's daily schedule, the hub's dispatcher) is refused.
  - capPerDay N: an automatic start is refused once today's automatic starts reached N (0 = no automatic start).
  - A manual start (Ve, an agent, anything else) always goes ahead; while off or capped it carries a warning.
  - Selftests and dry runs are never refused and never counted.
  The loop's own daily run cap (gate-rules.ps1 RunCapPerDay, where it has one) is separate and still applies.

  Who started a run and which of today's runs count is the SAME rule as the ops hub's (scripts\queue-lib.ps1
  Get-RunAttribution / Get-AutomaticStartCount / Test-RunLogSelftest, C1 of 2026-12-06), copied here because a loop
  must not load hub code: a run is the dispatcher's when a dispatch line in the hub's shadow log for this loop is at
  most 1 min after / 3 min before it, the watcher's when a "started" line for this loop in the watcher log is, the
  schedule's when it started within 3 min of the daily time, else manual. Keep the two in step.

  Refused starts write no run-<id>.log (they are not runs: the hub and the loop's own run cap do not count them);
  they are logged to logs\run-paused-<yyyyMM>.log and state\loop-controls-skip.json and print
  "LOOP-RESULT PAUSED <reason>".
#>

$script:LoopControlsCapMax = 24
$script:LoopControlsDefaultFile = 'D:\hub\state\loop-controls.json'
$script:LoopControlsWatcherLogDir = 'C:\ProgramData\innovation-loop-watch\logs'
$script:LoopControlsShadowLog = 'D:\hub\state\queue\shadow.jsonl'

function Get-LoopControlsProp {
    param($Obj, [string]$Name, $Default = $null)
    if ($null -eq $Obj) { return $Default }
    if ($Obj -is [hashtable]) { if ($Obj.ContainsKey($Name)) { return $Obj[$Name] }; return $Default }
    if ($Obj.PSObject.Properties.Name -contains $Name) { return $Obj.$Name }
    return $Default
}

# This loop's entry. $Text given = parse it (tests); else read $Path. Never throws.
# Returns Ok, Warning, Exists, Enabled, CapPerDay ($null = no Ops cap), ChangedAt, ChangedBy.
function Read-LoopControls {
    param([string]$Path = $script:LoopControlsDefaultFile, [Parameter(Mandatory)][string]$LoopName, $Text = $null)
    $out = [pscustomobject]@{ Ok = $true; Warning = ''; Exists = $false; Enabled = $true; CapPerDay = $null; ChangedAt = ''; ChangedBy = '' }
    if ($null -eq $Text) {
        if (-not $Path -or -not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $out }
        try { $Text = [IO.File]::ReadAllText($Path) } catch { $out.Ok = $false; $out.Warning = "loop-controls.json cannot be read ($($_.Exception.Message)): defaults in use (on, no Ops cap)"; return $out }
    }
    $out.Exists = $true
    $j = $null
    try { $j = "$Text".TrimStart([char]0xFEFF) | ConvertFrom-Json -ErrorAction Stop } catch { $out.Ok = $false; $out.Warning = 'loop-controls.json is not valid JSON: defaults in use (on, no Ops cap)'; return $out }
    $loops = Get-LoopControlsProp $j 'loops' $null
    if ($null -eq $j -or "$(Get-LoopControlsProp $j 'schema' '')" -ne '1' -or $null -eq $loops -or $loops -is [array] -or $loops -is [string] -or $loops -is [ValueType]) {
        $out.Ok = $false; $out.Warning = 'loop-controls.json has no schema 1 / loops: defaults in use (on, no Ops cap)'; return $out
    }
    $v = Get-LoopControlsProp $loops $LoopName $null
    if ($null -eq $v) { return $out }
    $bad = @()
    $ev = Get-LoopControlsProp $v 'enabled' $true
    if ($ev -is [bool]) { $out.Enabled = $ev } else { $bad += "$LoopName.enabled is not true/false (kept on)" }
    $cv = Get-LoopControlsProp $v 'capPerDay' $null
    if ($null -ne $cv) {
        $ci = 0
        if (($cv -is [int] -or $cv -is [long] -or $cv -is [double]) -and [int]::TryParse("$cv", [ref]$ci) -and $ci -ge 0 -and $ci -le $script:LoopControlsCapMax) { $out.CapPerDay = $ci }
        else { $bad += "$LoopName.capPerDay '$cv' is not a whole number 0-$($script:LoopControlsCapMax) (no Ops cap used)" }
    }
    $out.ChangedAt = "$(Get-LoopControlsProp $v 'changedAt' '')"; $out.ChangedBy = "$(Get-LoopControlsProp $v 'changedBy' '')"
    if ($bad.Count) { $out.Ok = $false; $out.Warning = "loop-controls.json: $($bad -join '; ')" }
    return $out
}

# ---- who started a run (mirror of the hub's queue-lib.ps1) ------------------------------------------------------

function ConvertFrom-LoopRunId([string]$RunId) {
    $d = [datetime]::MinValue
    if ([datetime]::TryParseExact("$RunId", 'yyyyMMdd-HHmmss', [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::None, [ref]$d)) { return $d }
    return $null
}

# "2026-12-06 04:08:53 cardlens: started innovation-loop-cardlens to refill ..." -> At, Loop, Task, Kind, Text
function ConvertFrom-LoopWatcherLine([string]$Line) {
    if ($Line -notmatch '^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d) (\S+): started (\S+) (.*)$') { return $null }
    $at = [datetime]::ParseExact($Matches[1], 'yyyy-MM-dd HH:mm:ss', [Globalization.CultureInfo]::InvariantCulture)
    $loopName = $Matches[2] -replace ':$', ''; $task = $Matches[3]; $rest = $Matches[4]; $kind = 'approval'
    if ($rest -match '@released:') { $kind = 'release' } elseif ($rest -match '^to drain') { $kind = 'drain' } elseif ($rest -match '^to refill') { $kind = 'refill' } elseif ($rest -match '#req:' -and $rest -notmatch '@') { $kind = 'request' }
    elseif ($rest -match '^to ') { $kind = 'other' }
    return [pscustomobject]@{ At = $at; Loop = $loopName; Task = $task; Kind = $kind; Text = $rest }
}

# By: dispatcher | watcher:<kind> | schedule | manual | unknown (the hub's Get-RunAttribution).
function Get-LoopStartAttribution {
    param([string]$RunId, [string]$LoopName, [object[]]$WatcherStarts = @(), [string]$DailyAt = '', [object[]]$DispatcherStarts = @())
    $s = ConvertFrom-LoopRunId $RunId
    if (-not $s) { return [pscustomobject]@{ By = 'unknown'; Detail = '' } }
    $d = @($DispatcherStarts | Where-Object { $_ -and $_.Loop -eq $LoopName -and ($s - $_.At).TotalMinutes -ge -1 -and ($s - $_.At).TotalMinutes -le 3 }) | Select-Object -Last 1
    if ($d) { return [pscustomobject]@{ By = 'dispatcher'; Detail = "$($d.Text)" } }
    $w = @($WatcherStarts | Where-Object { $_ -and $_.Loop -eq $LoopName -and ($s - $_.At).TotalMinutes -ge -1 -and ($s - $_.At).TotalMinutes -le 3 }) | Select-Object -Last 1
    if ($w) { return [pscustomobject]@{ By = "watcher:$($w.Kind)"; Detail = "$($w.Text)" } }
    if ($DailyAt -match '^(\d{1,2}):(\d{2})$') {
        $t = $s.Date.AddHours([int]$Matches[1]).AddMinutes([int]$Matches[2])
        if ([math]::Abs(($s - $t).TotalMinutes) -le 3) { return [pscustomobject]@{ By = 'schedule'; Detail = "daily $DailyAt" } }
    }
    return [pscustomobject]@{ By = 'manual'; Detail = 'not the watcher, not the daily time' }
}

function Test-LoopAttributionAutomatic($Attribution) { return ("$($Attribution.By)" -notin @('manual', 'unknown', '')) }

# A run log that is a selftest or a dry run (its first lines say so): never an automatic start (the hub's rule).
function Test-LoopRunLogSelftest([string]$Path) {
    try { $h = @(Get-Content -LiteralPath $Path -TotalCount 3 -ErrorAction Stop) -join ' ' } catch { return $false }
    return ($h -match '(?i)\bselftest\b|dryRun=True')
}

# How many of $RunIds were automatic starts (selftests / dry runs and manual runs never count).
function Get-LoopAutoStartCount {
    param([string[]]$RunIds = @(), [string]$LoopName = '', [object[]]$WatcherStarts = @(), [string]$DailyAt = '', [object[]]$DispatcherStarts = @(), [string[]]$SelftestIds = @())
    $n = 0
    foreach ($id in @($RunIds | Where-Object { $_ })) {
        if (@($SelftestIds) -contains $id) { continue }
        if (Test-LoopAttributionAutomatic (Get-LoopStartAttribution -RunId $id -LoopName $LoopName -WatcherStarts $WatcherStarts -DailyAt $DailyAt -DispatcherStarts $DispatcherStarts)) { $n++ }
    }
    return $n
}

# ---- the decision (pure) ----------------------------------------------------------------------------------------

# $Exempt: selftest / dry run (never refused, no warning). $Automatic: this start's attribution is automatic.
# $AutomaticOnlyForSwitch: a start that the switch stops but the cap never counts (cardlens' weekly product review).
# Returns Refuse, Warn (a line for the log and summary of a manual run that goes ahead), Reason, Line (the log line).
function Get-LoopControlsDecision {
    param($Controls, [bool]$Automatic, [int]$AutoStartsToday = 0, [switch]$Exempt, [string]$ExemptWhy = '', [string]$StartedBy = '', [switch]$AutomaticOnlyForSwitch)
    $mk = { param([bool]$R, [string]$W, [string]$Why) [pscustomobject]@{ Refuse = $R; Warn = $W; Reason = $Why; Line = "loop controls: $Why" } }
    $by = $(if ($StartedBy) { " (started by $StartedBy)" } else { '' })
    $at = $(if ($Controls -and "$($Controls.ChangedAt)") { " on $($Controls.ChangedAt)" } else { '' })
    if ($null -eq $Controls) { return (& $mk $false '' 'no controls read: defaults (on, no Ops cap)') }
    $off = -not $Controls.Enabled
    $cap = $Controls.CapPerDay
    $capped = ($null -ne $cap -and $AutoStartsToday -ge [int]$cap)
    if ($Exempt) { return (& $mk $false '' "not applied ($ExemptWhy)$(if ($off) { '; the loop is paused by Ve in Ops' } elseif ($capped) { "; daily cap $cap reached (set in Ops)" })") }
    if ($off) {
        $why = "paused by Ve in Ops$at"
        if ($Automatic -or $AutomaticOnlyForSwitch) { return (& $mk $true '' "$why${by}: automatic start refused, no claude session") }
        return (& $mk $false "manual run while the loop is paused by Ve in Ops${at}: going ahead (only automatic starts are stopped)" "$why; manual start$by goes ahead")
    }
    if ($capped -and -not $AutomaticOnlyForSwitch) {
        $why = "daily cap $cap reached (set in Ops): $AutoStartsToday automatic start(s) today"
        if ($Automatic) { return (& $mk $true '' "$why${by}: automatic start refused, no claude session") }
        return (& $mk $false "manual run after the daily cap $cap (set in Ops) was reached ($AutoStartsToday automatic starts today): going ahead (manual runs do not count)" "$why; manual start$by goes ahead")
    }
    $capTxt = $(if ($null -ne $cap) { "cap $cap (set in Ops), $AutoStartsToday automatic start(s) before this one today" } else { 'no Ops cap' })
    return (& $mk $false '' "on, $capTxt; this start: $(if ($Automatic) { 'automatic' } else { 'manual' })$by")
}

# ---- the inputs (I/O; every failure degrades to "unknown", never throws) ----------------------------------------

# HH:mm of the loop task's daily trigger, '' when it has none (the hub reads the same time from queue.yaml daily_at).
function Get-LoopDailyAt([string]$TaskName) {
    try {
        $t = Get-ScheduledTask -TaskName $TaskName -ErrorAction Stop
        foreach ($tr in @($t.Triggers)) {
            if ("$($tr.CimClass.CimClassName)" -ne 'MSFT_TaskDailyTrigger' -or -not "$($tr.StartBoundary)") { continue }
            if ("$($tr.StartBoundary)" -match 'T(\d\d):(\d\d)') { return "$($Matches[1]):$($Matches[2])" }
        }
    } catch { }
    return ''
}

# Everything the decision needs for run $RunId (not yet logged) of loop $LoopName.
function Get-LoopControlsContext {
    param([Parameter(Mandatory)][string]$LoopName, [Parameter(Mandatory)][string]$RunId, [Parameter(Mandatory)][string]$LogsDir,
        [string]$TaskName = '', [string]$DailyAt = $null, [string]$ControlsFile = $script:LoopControlsDefaultFile,
        [string]$WatcherLogDir = $script:LoopControlsWatcherLogDir, [string]$ShadowLog = $script:LoopControlsShadowLog)
    $start = ConvertFrom-LoopRunId $RunId
    if (-not $start) { $start = Get-Date }
    if ($null -eq $DailyAt -or ($DailyAt -eq '' -and $TaskName)) { $DailyAt = $(if ($TaskName) { Get-LoopDailyAt $TaskName } else { '' }) }
    $wl = @()
    foreach ($m in @($start.AddMonths(-1), $start)) {
        $f = Join-Path $WatcherLogDir ('watch-{0}.log' -f $m.ToString('yyyyMM'))
        if ($WatcherLogDir -and (Test-Path -LiteralPath $f)) { $wl += @(Get-Content -LiteralPath $f -Tail 400 -ErrorAction SilentlyContinue | ForEach-Object { ConvertFrom-LoopWatcherLine $_ } | Where-Object { $_ }) }
    }
    $ds = @()
    if ($ShadowLog -and (Test-Path -LiteralPath $ShadowLog)) {
        $ds = @(Get-Content -LiteralPath $ShadowLog -Tail 300 -ErrorAction SilentlyContinue | ForEach-Object { try { $_ | ConvertFrom-Json } catch { } } |
                Where-Object { $_ -and "$($_.type)" -eq 'dispatch' } | ForEach-Object { $a = $null; try { $a = [datetime]::Parse("$($_.at)").ToLocalTime() } catch { }; if ($a) { [pscustomobject]@{ At = $a; Loop = "$($_.loop)"; Text = "$($_.reason)" } } })
    }
    $today = @(Get-ChildItem -LiteralPath $LogsDir -Filter ('run-{0}-*.log' -f $start.ToString('yyyyMMdd')) -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '^run-\d{8}-\d{6}\.log$' -and $_.BaseName -ne "run-$RunId" })
    $selfIds = @($today | Where-Object { Test-LoopRunLogSelftest $_.FullName } | ForEach-Object { $_.BaseName -replace '^run-', '' })
    $ids = @($today | ForEach-Object { $_.BaseName -replace '^run-', '' })
    $auto = Get-LoopAutoStartCount -RunIds $ids -LoopName $LoopName -WatcherStarts $wl -DailyAt $DailyAt -DispatcherStarts $ds -SelftestIds $selfIds
    $att = Get-LoopStartAttribution -RunId $RunId -LoopName $LoopName -WatcherStarts $wl -DailyAt $DailyAt -DispatcherStarts $ds
    return [pscustomobject]@{
        Controls = (Read-LoopControls -Path $ControlsFile -LoopName $LoopName); Attribution = $att; Automatic = (Test-LoopAttributionAutomatic $att)
        AutoStartsToday = $auto; RunsToday = $ids.Count; DailyAt = $DailyAt
    }
}

# A refused start: no run log. One line in logs\run-paused-<yyyyMM>.log, the last skip in state\loop-controls-skip.json.
function Write-LoopControlsSkip {
    param([Parameter(Mandatory)][string]$LoopHome, [Parameter(Mandatory)][string]$RunId, [Parameter(Mandatory)]$Decision, $Context = $null)
    $now = Get-Date
    $utf8 = New-Object Text.UTF8Encoding $false
    $line = '{0} [WARN] start {1} refused: {2}' -f $now.ToString('yyyy-MM-dd HH:mm:ss'), $RunId, $Decision.Reason
    try { [IO.File]::AppendAllText((Join-Path $LoopHome ('logs\run-paused-{0}.log' -f $now.ToString('yyyyMM'))), $line + "`r`n", $utf8) } catch { }
    $rec = [ordered]@{ schema = 1; at = $now.ToString('o'); runId = $RunId; result = 'PAUSED'; reason = $Decision.Reason
        startedBy = $(if ($Context) { "$($Context.Attribution.By)" } else { '' }); autoStartsToday = $(if ($Context) { [int]$Context.AutoStartsToday } else { 0 })
        enabled = $(if ($Context -and $Context.Controls) { [bool]$Context.Controls.Enabled } else { $true }); capPerDay = $(if ($Context -and $Context.Controls) { $Context.Controls.CapPerDay } else { $null }) }
    try { [IO.File]::WriteAllText((Join-Path $LoopHome 'state\loop-controls-skip.json'), ($rec | ConvertTo-Json -Depth 3), $utf8) } catch { }
    return $line
}
