#!/usr/bin/env bash
# Deploy a commit of church-system to the live site. Run from a clean checkout:
#   deploy/deploy.sh <ssh-host> [git-ref]        (ref defaults to origin/main; name the commit that was looked at)
# Staging updates itself on every merge (staging-update.sh); this is the step that promotes a commit.
# Rules (Hosted in the Barn deploy rules):
#   - Allowlist, never denylist, and scan what ships: pack.sh.
#   - The built public/ folder may hold only web asset types: install-release.sh.
#   - Check afterwards: the app answers on the server, and sensitive paths don't: install-release.sh.
set -euo pipefail
host=${1:?usage: deploy/deploy.sh <ssh-host> [git-ref]}
ref=${2:-origin/main}
here=$(cd "$(dirname "$0")" && pwd)
git fetch -q origin
sha=$(git rev-parse --short=12 "$ref^{commit}")
# An old checkout holds old copies of these scripts, with old checks. The release tools must be main's own.
if [ -n "$(git -C "$here" status --porcelain --untracked-files=all -- .)" ] || ! git -C "$here" diff --quiet origin/main -- .; then
  echo "ABORT: deploy/ here isn't the same as on main. Run: git switch main && git merge --ff-only origin/main" >&2
  exit 1
fi
# Staging first: only the commit staging is running now, which is the one that was looked at, may go live.
if [ "${ALLOW_UNSTAGED:-}" = 1 ]; then
  echo "WARNING: ALLOW_UNSTAGED=1, so $sha goes live without a check that staging ran it"
else
  # Both must be this commit: the release in use, and the last one that finished. Mid-update they differ.
  # shellcheck source=/dev/null
  paths=$(. "$here/instances/staging.conf"; echo "'$STATE_DIR/good' '$APP_ROOT/current'")
  # shellcheck disable=SC2029  # the paths are meant to expand here
  staged=$(ssh "$host" "set -- $paths; cat \"\$1\" && basename \"\$(readlink \"\$2\")\"") \
    || { echo "ABORT: couldn't read which commit staging is running" >&2; exit 1; }
  [ "$staged" = "$sha"$'\n'"$sha" ] \
    || { echo "ABORT: staging is running ${staged//$'\n'/ and }, not $sha. Staging comes first: see CLAUDE.md" >&2; exit 1; }
fi
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
bash "$here/pack.sh" "$(git rev-parse --show-toplevel)" "$sha" "$work/app.tar"
dir=$(ssh "$host" mktemp -d /tmp/church-deploy.XXXXXX)
trap 'rm -rf "$work"; ssh "$host" rm -rf "$dir" || true' EXIT
scp -q "$work/app.tar" "$here/install-release.sh" "$here/instances/live.conf" "$host:$dir/"
ssh "$host" "bash $dir/install-release.sh $dir/live.conf $sha $dir/app.tar"
