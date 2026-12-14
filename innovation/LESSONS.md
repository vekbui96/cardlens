# Lessons

What this loop learned from its own failures, one line each, so the next build does not repeat them. Every build
session (first build, fix round, merge) and the independent PR reviewer get the lines under "## Lessons" (from main),
as context: the hard rules in LOOP.md section 0 and the scripts' checks always win over a lesson.

Rules for this file (pr-review.ps1 Get-LessonLines enforces them; a line that breaks one is ignored):

- one line per lesson: `- YYYY-MM-DD [area] lesson`, newest first, at most 40 lines (the oldest beyond that drop off)
- area: lowercase letters, digits and dashes (docker, deploy, ci, pages, sqlite, windows, guard, network, ...)
- a fact about the box, the tools or the repo that would have prevented a failure, 15-220 ASCII characters
- never a rule change: a line that reads like skipping or relaxing a safeguard (approval, guard, tests, CI, review,
  verification, rollback, protected paths) is refused; change LOOP.md or the scripts in a reviewed PR instead
- no HTML comments, @mentions, links or code fences

A build session that understood a failure's root cause prints `LOOP-LESSON: [area] <lesson>` (LOOP.md section 3,
Failure). The runner validates those lines and opens one pull request per run that adds them here; `innovation/` is
protected, so Ve merges it.

## Lessons

- 2026-12-14 [docker] The snapshot runner on the docker-host VM fails with a Permission denied on /tmp/cardlens-snapshots.lock; the loop cannot fix it, so stop after one attempt and report it.
- 2026-12-14 [git] Uncommitted work in the clone is lost when the runner resets it; commit and push the branch before a long wait on a tool that can fail.
- 2026-12-14 [docker] The snapshot runner can fail at its lock file (/tmp/cardlens-snapshots.lock: Permission denied) before any test runs; the loop cannot fix it, so stop with class ci-infra.
- 2026-12-06 [pages] A merge to main can get no Pages run for 25 minutes; deploy.ps1 then times out and reverts. The change is fine, so retry the build later.
- 2026-12-05 [deploy] A non-ASCII -ExpectString (middle dot) is read back garbled from the gate record, so merge-pr refuses it: use ASCII.
- 2026-12-05 [tests] stabiliseForSnapshot waits for network idle and hides volatile controls: with a held request, reach idle before holding, and click first.
- 2026-12-05 [deploy] merge-pr refuses a deploy string other than the one test-gate verified: put the exact string passed to test-gate -ExpectString in the Plan comment.
- 2026-12-05 [pages] Short CSS declarations often exist elsewhere in the live bundles: for a CSS-only deploy check, include the next rule's class prefix to make the string unique.
- 2026-12-04 [deploy] A via-policy build is refused at merge while main has server commits the live server lacks: compare LIVE_SERVER_HEAD with main under server/ before building.
- 2026-12-04 [deploy] If main has a protected server commit the live server lacks, merge-pr refuses every loop merge: compare LIVE_SERVER_HEAD with main first and skip until it is deployed by hand.
- 2026-12-03 [deploy] A hand-merged fix to a protected server path blocks every later loop merge (gap-refused) until the server is deployed by hand: deploy it right after merging.
- 2026-12-03 [ci] GitHub can create a PR's CI run 10 minutes or more late: on a ci-infra retry, check gh run list for the existing head before pushing anything.
- 2026-12-03 [tools] The guard reads a progress -Detail that names a .ps1 script as a script call and blocks it: describe the step in words.
- 2026-12-03 [tools] A standalone Start-Sleep 120 can be refused by the tool harness: a background deploy sends a completion notice, so wait for that.
- 2026-12-03 [ci] Playwright E2E runs in 3 shards and its required result appears only after all finish: a slow shard makes wait-ci.ps1 refuse it as missing.
- 2026-12-03 [tests] update-snapshots.ps1 -Specs needs the full path e2e/v2/<name>.spec.ts; a bare screen name fails at once.
- 2026-12-03 [docker] Docker Desktop is gone from server-pc: visual baselines run on the docker-host VM through DOCKER_HOST=ssh://docker-host (update-snapshots.ps1 sets it).
- 2026-12-03 [sqlite] The live cardlens store is SQLite (cardlens.db): a data snapshot is a VACUUM INTO copy, never a file copy of a database that is open.
- 2026-12-03 [pages] A static-only Pages change (no JS or CSS string) is verified by comparing the served bytes of the changed file, not by a string in the bundle.
- 2026-12-03 [guard] The guard once refused git commands because a rule meant for "set" commands matched a branch name ending in "set": when an ordinary git command is blocked, check the branch name first.
- 2026-12-03 [windows] icacls deny entries add SYNCHRONIZE, which blocks reading a file too: deny only the specific rights a rule needs.
- 2026-12-03 [network] On server-pc localhost resolves to ::1 first: use 127.0.0.1 for local health checks, serve and Funnel targets.
