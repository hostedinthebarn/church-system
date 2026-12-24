#!/usr/bin/env bash
# Bring staging up to the newest commit on main. Run by church-system-staging-update.timer as the staging user, never
# as root. This script and its helpers run from LIB, a root-owned copy made by hand (deploy/README.md, Staging).
# A commit gets MAX_TRIES tries, counted before each one, so a build that hangs or is killed can't repeat forever.
# To try again after that: delete STATE_DIR/tries.
set -euo pipefail
LIB=${LIB:-/usr/local/lib/church-system}
MAX_TRIES=${MAX_TRIES:-3}
conf=$LIB/staging.conf
# shellcheck source=/dev/null
. "$conf"
repo=$STATE_DIR/repo.git
[ -d "$repo" ] || git clone -q --bare --single-branch --branch "$BRANCH" "$REPO_URL" "$repo"
git -C "$repo" fetch -q "$REPO_URL" "+refs/heads/$BRANCH:refs/heads/$BRANCH"
sha=$(git -C "$repo" rev-parse --short=12 "refs/heads/$BRANCH")
[ "$sha" != "$(cat "$STATE_DIR/good" 2>/dev/null || true)" ] || exit 0
read -r tried n 2>/dev/null <"$STATE_DIR/tries" || true
[ "${tried:-}" = "$sha" ] || n=0
[ "${n:-0}" -lt "$MAX_TRIES" ] || { echo "staging: gave up on $sha after $MAX_TRIES tries"; exit 0; }
n=$((${n:-0} + 1)); echo "$sha $n" >"$STATE_DIR/tries"
echo "staging: installing $sha (try $n of $MAX_TRIES)"
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
bash "$LIB/pack.sh" "$repo" "$sha" "$work/app.tar"
bash "$LIB/install-release.sh" "$conf" "$sha" "$work/app.tar"
echo "$sha" >"$STATE_DIR/good"
