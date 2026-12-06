<#
.SYNOPSIS
  Unit tests for loop-controls.ps1 (Ve's Ops loop controls: on/off and the automatic daily cap). No network, no git;
  temp files only. Each loop's test suite runs it (test-queue-rules.ps1) and verify-loop.ps1 runs it.
  Generic (from the innovation-loop kit, 1.2.0). Last line: TEST-LOOP-CONTROLS PASS (<n> checks) | ... FAIL
  powershell -ExecutionPolicy Bypass -File innovation\test-loop-controls.ps1
#>
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot; if (-not $here) { $here = Split-Path -Parent $MyInvocation.MyCommand.Path }
. (Join-Path $here 'loop-controls.ps1')
$script:fail = 0; $script:pass = 0
function Check { param([bool]$Cond, [string]$What) if ($Cond) { $script:pass++ } else { $script:fail++; Write-Host "FAIL: $What" } }

# ---- reading the file ---------------------------------------------------------------------------------------
$c = Read-LoopControls -Path 'Z:\nope\loop-controls.json' -LoopName 'cardlens'
Check ($c.Ok -and -not $c.Exists -and $c.Enabled -and $null -eq $c.CapPerDay -and -not $c.Warning) 'missing file = defaults, no warning'
$c = Read-LoopControls -LoopName 'cardlens' -Text '{ not json'
Check (-not $c.Ok -and $c.Enabled -and $null -eq $c.CapPerDay -and $c.Warning -match 'not valid JSON') 'corrupt file = defaults + warning'
$c = Read-LoopControls -LoopName 'cardlens' -Text '{"schema":2,"loops":{}}'
Check (-not $c.Ok -and $c.Enabled -and $c.Warning -match 'schema 1') 'wrong schema = defaults + warning'
$c = Read-LoopControls -LoopName 'cardlens' -Text '{"schema":1,"loops":[]}'
Check (-not $c.Ok -and $c.Enabled) 'loops not an object = defaults + warning'
$c = Read-LoopControls -LoopName 'cardlens' -Text '{"schema":1,"loops":{"commons":{"enabled":false,"capPerDay":0}}}'
Check ($c.Ok -and $c.Exists -and $c.Enabled -and $null -eq $c.CapPerDay) 'no entry for this loop = defaults, no warning (other loops are not ours)'
$c = Read-LoopControls -LoopName 'cardlens' -Text ([char]0xFEFF + '{"schema":1,"loops":{"cardlens":{"enabled":false,"capPerDay":3,"changedAt":"2026-12-06T12:00:00Z","changedBy":"vekbui96"}}}')
Check ($c.Ok -and -not $c.Enabled -and $c.CapPerDay -eq 3 -and $c.ChangedAt -eq '2026-12-06T12:00:00Z' -and $c.ChangedBy -eq 'vekbui96') 'entry read (BOM tolerated): off, cap 3, who and when'
$c = Read-LoopControls -LoopName 'cardlens' -Text '{"schema":1,"loops":{"cardlens":{"enabled":true,"capPerDay":null}}}'
Check ($c.Ok -and $c.Enabled -and $null -eq $c.CapPerDay) 'capPerDay null = no Ops cap'
$c = Read-LoopControls -LoopName 'cardlens' -Text '{"schema":1,"loops":{"cardlens":{"enabled":true,"capPerDay":0}}}'
Check ($c.Ok -and $c.CapPerDay -eq 0) 'capPerDay 0 is a cap (no automatic start), not "unset"'
$c = Read-LoopControls -LoopName 'cardlens' -Text '{"schema":1,"loops":{"cardlens":{"enabled":"no","capPerDay":25}}}'
Check (-not $c.Ok -and $c.Enabled -and $null -eq $c.CapPerDay -and $c.Warning -match 'enabled' -and $c.Warning -match 'capPerDay') 'bad values = defaults for them + warning'
$c = Read-LoopControls -LoopName 'cardlens' -Text '{"schema":1,"loops":{"cardlens":{"enabled":false,"capPerDay":"4"}}}'
Check (-not $c.Ok -and -not $c.Enabled -and $null -eq $c.CapPerDay) 'a string cap is refused, a good switch next to it is kept'
$c = Read-LoopControls -LoopName 'cardlens' -Text '{"schema":1,"loops":{"cardlens":{"enabled":true,"capPerDay":2.5}}}'
Check (-not $c.Ok -and $null -eq $c.CapPerDay) 'a fractional cap is refused'
$tmp = Join-Path ([IO.Path]::GetTempPath()) ('loop-controls-test-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path (Join-Path $tmp 'logs') -Force | Out-Null; New-Item -ItemType Directory -Path (Join-Path $tmp 'state') -Force | Out-Null
$cf = Join-Path $tmp 'loop-controls.json'
[IO.File]::WriteAllText($cf, '{"schema":1,"loops":{"solid-website":{"enabled":false,"capPerDay":null}}}')
$c = Read-LoopControls -Path $cf -LoopName 'solid-website'
Check ($c.Ok -and $c.Exists -and -not $c.Enabled) 'read from a file'

# ---- attribution (the hub's rule) -----------------------------------------------------------------------------
$w = ConvertFrom-LoopWatcherLine '2026-12-06 04:08:53 cardlens: started innovation-loop-cardlens to refill proposals (0 awaiting review, cap 3)'
Check ($w.Loop -eq 'cardlens' -and $w.Kind -eq 'refill' -and $w.Task -eq 'innovation-loop-cardlens') 'watcher line parsed (refill)'
Check ((ConvertFrom-LoopWatcherLine '2026-12-06 02:43:52 cardlens: started innovation-loop-cardlens to drain the queue (x)').Kind -eq 'drain') 'watcher line parsed (drain)'
Check ((ConvertFrom-LoopWatcherLine '2026-12-06 02:43:52 commons: started innovation-loop-commons for #12 approved').Kind -eq 'approval') 'watcher line parsed (approval)'
Check ($null -eq (ConvertFrom-LoopWatcherLine '2026-12-06 02:43:52 cardlens: no drain run: x')) 'other watcher lines ignored'
$ws = @($w)
Check ((Get-LoopStartAttribution -RunId '20261206-040910' -LoopName 'cardlens' -WatcherStarts $ws).By -eq 'watcher:refill') 'a run 17 s after a watcher start is the watcher''s'
Check ((Get-LoopStartAttribution -RunId '20261206-041300' -LoopName 'cardlens' -WatcherStarts $ws).By -eq 'manual') 'a run 4 min after it is not'
Check ((Get-LoopStartAttribution -RunId '20261206-040910' -LoopName 'solid-website' -WatcherStarts $ws).By -eq 'manual') 'another loop''s watcher line does not count'
Check ((Get-LoopStartAttribution -RunId '20261206-142400' -LoopName 'cardlens' -DailyAt '14:23').By -eq 'schedule') 'a run within 3 min of the daily time is the schedule''s'
Check ((Get-LoopStartAttribution -RunId '20261206-143000' -LoopName 'cardlens' -DailyAt '14:23').By -eq 'manual') 'a run 7 min after it is manual'
Check ((Get-LoopStartAttribution -RunId '20261206-142400' -LoopName 'commons' -DailyAt '').By -eq 'manual') 'no daily time (schedule none): never the schedule''s'
$dp = @([pscustomobject]@{ At = [datetime]'2026-12-06 10:00:00'; Loop = 'cardlens'; Text = 'start' })
Check ((Get-LoopStartAttribution -RunId '20261206-100030' -LoopName 'cardlens' -WatcherStarts $ws -DispatcherStarts $dp).By -eq 'dispatcher') 'a run right after a dispatch line is the dispatcher''s'
Check ((Get-LoopStartAttribution -RunId 'bad' -LoopName 'cardlens').By -eq 'unknown') 'a bad run id is unknown (not automatic)'
Check (-not (Test-LoopAttributionAutomatic ([pscustomobject]@{ By = 'manual' })) -and (Test-LoopAttributionAutomatic ([pscustomobject]@{ By = 'watcher:drain' }))) 'manual is not automatic, the watcher is'
$n = Get-LoopAutoStartCount -RunIds @('20261206-040910', '20261206-041300', '20261206-142400', '20261206-142430') -LoopName 'cardlens' -WatcherStarts $ws -DailyAt '14:23' -SelftestIds @('20261206-142430')
Check ($n -eq 2) "automatic starts: watcher + schedule count, manual and selftest do not (got $n)"

# ---- the decision -------------------------------------------------------------------------------------------
$on = [pscustomobject]@{ Ok = $true; Enabled = $true; CapPerDay = $null; ChangedAt = '' }
$off = [pscustomobject]@{ Ok = $true; Enabled = $false; CapPerDay = $null; ChangedAt = '2026-12-06T12:00:00Z' }
$cap2 = [pscustomobject]@{ Ok = $true; Enabled = $true; CapPerDay = 2; ChangedAt = '' }
$cap0 = [pscustomobject]@{ Ok = $true; Enabled = $true; CapPerDay = 0; ChangedAt = '' }
$d = Get-LoopControlsDecision -Controls $on -Automatic $true -AutoStartsToday 30
Check (-not $d.Refuse -and -not $d.Warn) 'defaults: never refused, whatever the count (the loop''s own cap is separate)'
$d = Get-LoopControlsDecision -Controls $null -Automatic $true
Check (-not $d.Refuse -and -not $d.Warn) 'no controls object: defaults'
$d = Get-LoopControlsDecision -Controls $off -Automatic $true -StartedBy 'watcher:refill'
Check ($d.Refuse -and $d.Reason -match 'paused by Ve in Ops' -and $d.Line -match '^loop controls: paused by Ve in Ops' -and $d.Reason -match 'watcher:refill') 'off + automatic: refused, "paused by Ve in Ops"'
$d = Get-LoopControlsDecision -Controls $off -Automatic $false -StartedBy 'manual'
Check (-not $d.Refuse -and $d.Warn -match 'paused by Ve in Ops' -and $d.Warn -match 'going ahead') 'off + manual: goes ahead with a warning'
$d = Get-LoopControlsDecision -Controls $off -Automatic $true -Exempt -ExemptWhy 'selftest'
Check (-not $d.Refuse -and -not $d.Warn -and $d.Reason -match 'not applied \(selftest\)') 'off + selftest: not applied'
$d = Get-LoopControlsDecision -Controls $cap2 -Automatic $true -AutoStartsToday 1
Check (-not $d.Refuse -and -not $d.Warn -and $d.Reason -match 'cap 2') 'cap 2 with 1 automatic start: goes ahead'
$d = Get-LoopControlsDecision -Controls $cap2 -Automatic $true -AutoStartsToday 2
Check ($d.Refuse -and $d.Reason -match '^daily cap 2 reached \(set in Ops\)') 'cap 2 with 2 automatic starts: refused, "daily cap 2 reached (set in Ops)"'
$d = Get-LoopControlsDecision -Controls $cap2 -Automatic $false -AutoStartsToday 5
Check (-not $d.Refuse -and $d.Warn -match 'daily cap 2') 'cap reached + manual: goes ahead with a warning'
$d = Get-LoopControlsDecision -Controls $cap0 -Automatic $true -AutoStartsToday 0
Check ($d.Refuse -and $d.Reason -match 'daily cap 0') 'cap 0: no automatic start at all'
$d = Get-LoopControlsDecision -Controls $cap0 -Automatic $false -AutomaticOnlyForSwitch
Check (-not $d.Refuse) 'a switch-only start (product review) is not stopped by a cap'
$d = Get-LoopControlsDecision -Controls $off -Automatic $false -AutomaticOnlyForSwitch
Check ($d.Refuse) 'a switch-only start (product review) is stopped by the switch'

# ---- context from files + the skip record --------------------------------------------------------------------
$logs = Join-Path $tmp 'logs'; $wdir = Join-Path $tmp 'watch'; New-Item -ItemType Directory -Path $wdir | Out-Null
[IO.File]::WriteAllText((Join-Path $wdir 'watch-202612.log'), "2026-12-06 04:08:53 solid-website: started InnovationLoop to refill proposals (0 awaiting review, cap 3)`r`n2026-12-06 09:00:01 solid-website: started InnovationLoop to drain the queue (x)`r`n")
[IO.File]::WriteAllText((Join-Path $logs 'run-20261206-040900.log'), "a`r`nb`r`nc`r`n")          # watcher
[IO.File]::WriteAllText((Join-Path $logs 'run-20261206-131800.log'), "a`r`nb`r`nc`r`n")          # schedule (13:17)
[IO.File]::WriteAllText((Join-Path $logs 'run-20261206-110000.log'), "a`r`nb`r`nc`r`n")          # manual
[IO.File]::WriteAllText((Join-Path $logs 'run-20261206-131900.log'), "x selftest y`r`n")           # selftest near the daily time
[IO.File]::WriteAllText((Join-Path $logs 'run-20261205-131700.log'), "a`r`n")                     # yesterday
[IO.File]::WriteAllText((Join-Path $logs 'run-cap-202612.log'), "a`r`n")                          # not a run
$shadow = Join-Path $tmp 'shadow.jsonl'
[IO.File]::WriteAllText($shadow, '{"type":"dispatch","at":"' + ([datetime]'2026-12-06 15:00:00').ToUniversalTime().ToString('o') + '","loop":"solid-website","reason":"start"}' + "`n" + 'not json' + "`n")
$cx = Get-LoopControlsContext -LoopName 'solid-website' -RunId '20261206-150020' -LogsDir $logs -DailyAt '13:17' -ControlsFile $cf -WatcherLogDir $wdir -ShadowLog $shadow
Check ($cx.AutoStartsToday -eq 2 -and $cx.RunsToday -eq 4) "context: 2 automatic starts of 4 runs today (got $($cx.AutoStartsToday) of $($cx.RunsToday))"
Check ($cx.Attribution.By -eq 'dispatcher' -and $cx.Automatic -and -not $cx.Controls.Enabled) 'context: this run is the dispatcher''s, the loop is off'
$cx2 = Get-LoopControlsContext -LoopName 'solid-website' -RunId '20261206-090020' -LogsDir $logs -DailyAt '13:17' -ControlsFile (Join-Path $tmp 'missing.json') -WatcherLogDir $wdir -ShadowLog (Join-Path $tmp 'none.jsonl')
Check ($cx2.Attribution.By -eq 'watcher:drain' -and $cx2.Controls.Enabled -and $cx2.Controls.Ok) 'context: a watcher drain start, missing controls file = on'
$cx3 = Get-LoopControlsContext -LoopName 'solid-website' -RunId '20261206-200000' -LogsDir $logs -DailyAt '13:17' -ControlsFile $cf -WatcherLogDir (Join-Path $tmp 'nowatch') -ShadowLog ''
Check (-not $cx3.Automatic -and $cx3.Attribution.By -eq 'manual') 'context: no watcher log, not the daily time = manual'
$dec = Get-LoopControlsDecision -Controls $cx.Controls -Automatic $cx.Automatic -AutoStartsToday $cx.AutoStartsToday -StartedBy $cx.Attribution.By
$line = Write-LoopControlsSkip -LoopHome $tmp -RunId '20261206-150020' -Decision $dec -Context $cx
$pl = @(Get-ChildItem -LiteralPath $logs -Filter 'run-paused-*.log')
$sk = [IO.File]::ReadAllText((Join-Path $tmp 'state\loop-controls-skip.json')) | ConvertFrom-Json
Check ($dec.Refuse -and $pl.Count -eq 1 -and $line -match 'refused: paused by Ve in Ops' -and $sk.result -eq 'PAUSED' -and $sk.startedBy -eq 'dispatcher' -and $sk.enabled -eq $false) 'a refused start: run-paused log line + loop-controls-skip.json'
Check (@(Get-ChildItem -LiteralPath $logs -Filter 'run-20261206-150020*').Count -eq 0 -and $pl[0].Name -notmatch '^run-\d{8}-\d{6}\.log$') 'a refused start writes no run log (the hub and the run cap do not count it)'
Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue

if ($script:fail -gt 0) { Write-Host "TEST-LOOP-CONTROLS FAIL ($script:fail failed, $script:pass passed)"; exit 1 }
Write-Host "TEST-LOOP-CONTROLS PASS ($script:pass checks)"
exit 0
