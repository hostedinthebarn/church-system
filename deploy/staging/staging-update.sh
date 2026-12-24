#!/usr/bin/env bash
# Bring staging up to the newest commit on main. Run as root by church-system-staging-update.timer.
# This script and its helpers run from LIB, a copy made by hand (deploy/README.md, Staging), never from the commit
# being installed: merged code runs only as the staging user. Main needs its checks green to merge.
# A commit that fails to install is tried once: the next merge, or deleting the "failed" file, tries again.
set -euo pipefail
LIB=${LIB:-/usr/local/lib/church-system}
conf=$LIB/staging.conf
# shellcheck source=/dev/null
. "$conf"
repo=$STATE_DIR/repo.git
failed=${STATE_DIRECTORY:?run me from the systemd unit}/failed      # root's own folder, not the site's
as_app() { runuser -u "$RUN_USER" -- env HOME="$APP_ROOT" "$@"; }
[ -d "$repo" ] || as_app git clone -q --bare --single-branch --branch "$BRANCH" "$REPO_URL" "$repo"
as_app git -C "$repo" fetch -q "$REPO_URL" "+refs/heads/$BRANCH:refs/heads/$BRANCH"
sha=$(as_app git -C "$repo" rev-parse --short=12 "refs/heads/$BRANCH")
live=$(basename "$(readlink "$APP_ROOT/current" 2>/dev/null || echo none)")
[ "$sha" != "$live" ] || exit 0
[ "$(cat "$failed" 2>/dev/null || true)" != "$sha" ] || exit 0
echo "staging: $live -> $sha"
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
chown "$RUN_USER" "$work"
as_app bash "$LIB/pack.sh" "$repo" "$sha" "$work/app.tar"
# Only a commit that really fails is remembered. One cut short (the nightly updates restart services) runs again.
if ! bash "$LIB/install-release.sh" "$conf" "$sha" "$work/app.tar"; then
  echo "$sha" >"$failed"
  exit 1
fi
rm -f "$failed"
