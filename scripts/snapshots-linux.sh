#!/usr/bin/env bash
# Regenerate the v2 visual baselines on Linux, matching CI.
#
# Playwright names a snapshot after the platform it was taken on, because a
# screenshot from Windows and one from Linux differ in font rasterisation and
# scrollbar width — they are genuinely different images of the same page. CI
# runs on Linux, so Linux is the only platform whose baselines gate anything,
# and it is the only set this repo keeps.
#
# Run this from the repo root after changing anything a snapshot covers:
#
#   bash scripts/snapshots-linux.sh
#
# or only some visual specs (the rest of the baselines are left as they are; CI's
# visual job still compares every one of them):
#
#   bash scripts/snapshots-linux.sh e2e/v2/home.spec.ts e2e/v2/binders.spec.ts
#
# It needs Docker: any engine the docker CLI reaches, local (Docker Desktop) or
# remote (DOCKER_HOST=ssh://docker-host, the server-pc VM the innovation loop
# uses since Docker Desktop was retired there, 2026-12-02). The image is the
# official Playwright one, pinned to the version in package-lock -- a mismatched
# browser build produces diffs that look like real regressions and are not.
#
# Nothing is bind-mounted, so a remote engine works: the repo is streamed into
# a created container with `docker cp` (without node_modules, so the host's
# Windows-built node_modules is never touched by a Linux `npm ci`), and only the
# generated PNGs are copied back out the same way.

set -euo pipefail

# MUST match the `container.image` of the `visual` job in
# .github/workflows/ci.yml. That job is what these baselines are compared
# against; a different image has different fonts, and the diff then looks like
# a regression that is really just a different machine.
IMAGE="mcr.microsoft.com/playwright:v1.61.1-noble"
# Every `*-snapshots` directory under e2e/v2, not just the foundation's own.
# Each screen stream keeps its baselines beside its spec — `home.spec.ts` has
# `home.spec.ts-snapshots` — and an earlier version of this script copied out of
# one hardcoded directory, so it generated every stream's Linux baselines inside
# the container and then threw all but one set away.
OUT="e2e/v2"

# Optional spec filter: only e2e/v2/<name>.spec.ts files that exist (they are passed
# into the container as arguments, never through a shell string).
for spec in "$@"; do
  if [[ ! "$spec" =~ ^e2e/v2/[A-Za-z0-9._-]+\.spec\.ts$ ]] || [[ ! -f "$spec" ]]; then
    echo "not a visual spec file: $spec (expected e2e/v2/<name>.spec.ts)" >&2
    exit 2
  fi
done

INSTALLED="$(node -p "require('./node_modules/@playwright/test/package.json').version")"
if [[ "$IMAGE" != *"v${INSTALLED}-"* ]]; then
  echo "WARNING: image is $IMAGE but @playwright/test is $INSTALLED." >&2
  echo "         Update the tag here AND in .github/workflows/ci.yml." >&2
fi

# Git Bash on Windows rewrites "<container>:/path" arguments into Windows paths
# (CLAUDE.md, the MSYS trap): off for this script.
export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'

# Runner mode (the innovation loop on server-pc, since 2026-12-12): SNAPSHOT_RUNNER=<user>@<host> names a
# forced-command SSH key on the docker-host VM (homelab hosts/server-pc/snapshot-runner/cardlens-snapshots)
# that can only run this same Playwright container. The loop's reduced token can no longer read Ve's
# docker-host key (root on the VM), so it does not get a Docker engine; it gets this one fixed job.
# Same input (the repo without node_modules/dist/.git) and same output (the -linux.png baselines).
if [[ -n "${SNAPSHOT_RUNNER:-}" ]]; then
  : "${SNAPSHOT_RUNNER_KEY:?SNAPSHOT_RUNNER_KEY (private key path) is required}"
  : "${SNAPSHOT_RUNNER_KNOWN_HOSTS:?SNAPSHOT_RUNNER_KNOWN_HOSTS is required}"
  SSH_BIN="${SNAPSHOT_RUNNER_SSH:-ssh}"
  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' EXIT
  echo "==> image: $IMAGE (runner: $SNAPSHOT_RUNNER)"
  tar --exclude=./node_modules --exclude=./dist --exclude=./.git --exclude=./.claude/worktrees \
    --transform 's,^\.,build,' -cf - . \
    | "$SSH_BIN" -F none -i "$SNAPSHOT_RUNNER_KEY" -o IdentitiesOnly=yes \
        -o "UserKnownHostsFile=$SNAPSHOT_RUNNER_KNOWN_HOSTS" -o StrictHostKeyChecking=yes -o BatchMode=yes \
        -o ConnectTimeout=10 -o ServerAliveInterval=30 -o LogLevel=ERROR \
        "$SNAPSHOT_RUNNER" run "${IMAGE#*:}" "$@" > "$tmp/out.tar"
  mkdir -p "$OUT"
  # Only <name>-snapshots/<file>-linux.png comes back; anything else in the archive is ignored.
  tar -xf "$tmp/out.tar" -C "$OUT" --strip-components=1 --wildcards --no-wildcards-match-slash 'out/*-snapshots/*-linux.png'
  echo "==> done. Linux baselines:"
  ls -1 "$OUT"/*-snapshots/*-linux.png | sed 's/^/    /'
  exit 0
fi

echo "==> image: $IMAGE (engine: ${DOCKER_HOST:-docker context $(docker context show 2>/dev/null || echo default)})"
docker pull -q "$IMAGE"

mkdir -p "$OUT"

# Capped so a run on the shared docker-host VM leaves room for the services
# that live there.
cid="$(docker create --cpus "${SNAPSHOT_CPUS:-2}" --memory "${SNAPSHOT_MEMORY:-3g}" -w /build "$IMAGE" \
  bash -eu -c '
    echo "==> installing"
    npm ci --no-audit --no-fund --silent

    echo "==> generating snapshots"
    # Same selection the CI job runs, so there is one definition of "the visual
    # specs" rather than two that drift.
    npm run snapshots --silent -- "$@"

    echo "==> collecting linux baselines"
    mkdir -p /out
    found=0
    for dir in /build/e2e/v2/*-snapshots; do
      [ -d "$dir" ] || continue
      name=$(basename "$dir")
      ls "$dir"/*-linux.png >/dev/null 2>&1 || continue
      mkdir -p "/out/$name"
      cp -v "$dir"/*-linux.png "/out/$name/"
      found=1
    done
    [ "$found" = 1 ] || { echo "no -linux.png produced -- did the specs run?" >&2; exit 1; }
  ' bash "$@")"
trap 'docker rm -f "$cid" >/dev/null 2>&1 || true' EXIT

# Without .claude/worktrees too: those are whole checkouts of this repo,
# node_modules and all, and copying them in turns a 30MB copy into gigabytes of
# somebody else's branch. The archive's "." becomes /build in the container.
echo "==> copying repo (without node_modules) into the container"
tar --exclude=./node_modules --exclude=./dist --exclude=./.git --exclude=./.claude/worktrees \
  --transform 's,^\.,build,' -cf - . | docker cp - "$cid:/"

docker start -a "$cid"

echo "==> exporting linux baselines"
docker cp "$cid:/out/." "$OUT/"
echo "==> done. Linux baselines:"
ls -1 "$OUT"/*-snapshots/*-linux.png | sed 's/^/    /'
