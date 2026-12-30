#!/usr/bin/env bash
# Write how staging is doing to OUT, for a monitor to read. Run by church-system-staging-update.service after every
# run, as the staging user. Commits, counts and file names only: nothing here may print a setting.
set -uo pipefail
LIB=${LIB:-/usr/local/lib/church-system}
MAX_TRIES=${MAX_TRIES:-3}
OUT=${OUT:-/run/church-staging/status}
# shellcheck source=/dev/null
. "$LIB/staging.conf"
repo=$STATE_DIR/repo.git
newest=$(git -C "$repo" rev-parse --short=12 "refs/heads/$BRANCH" 2>/dev/null || true)
# The release in use, not STATE_DIR/good: an update cut short after switching leaves `good` a version behind.
running=$(basename "$(readlink "$APP_ROOT/current" 2>/dev/null || true)")
read -r tried n 2>/dev/null <"$STATE_DIR/tries" || true
[ -n "$newest" ] && [ "${tried:-}" = "$newest" ] || n=0
gave_up=0; [ "$running" = "$newest" ] || [ "${n:-0}" -lt "$MAX_TRIES" ] || gave_up=1
# The copies in LIB are placed by hand, so one can fall behind the repo and stop staging without a word.
stale=()
for f in deploy/pack.sh deploy/install-release.sh deploy/staging/staging-update.sh deploy/staging/staging-status.sh deploy/instances/staging.conf; do
  git -C "$repo" show "$newest:$f" 2>/dev/null | cmp -s - "$LIB/${f##*/}" || stale+=("${f##*/}")
done
tmp=$(mktemp "$OUT.XXXXXX") || exit 1
printf '%s\n' "newest=$newest" "running=$running" "tries=${n:-0}" "gave_up=$gave_up" "stale=${stale[*]:-}" \
  "last_run=${SERVICE_RESULT:-unknown}" "checked=$(date +%s)" >"$tmp"
chmod 644 "$tmp"; mv "$tmp" "$OUT"
