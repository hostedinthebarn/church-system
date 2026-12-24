#!/usr/bin/env bash
# Install a packed commit on the server: install-release.sh <instance.conf> <sha> <app.tar>
# The conf says which copy of the site this is (see deploy/instances/): RUN_USER, APP_ROOT, STATE_DIR, ENV_FILE,
# SERVICE and PORT, and optionally PAUSE, units to stop meanwhile. The live site and staging share this script but
# no user, folder, settings or database.
# Live: run by root (deploy.sh). Staging: run by the staging user itself, which may only restart its own service.
# Either way, everything in the site's folders is done as the site's user, never as root: its npm install scripts and
# its code can write there, so root following a link or deleting there could be turned against the server.
set -euo pipefail
conf=${1:?usage: install-release.sh <instance.conf> <sha> <app.tar>}; sha=${2:?sha}; tar=${3:?app.tar}
[[ $sha =~ ^[0-9a-f]{12}$ ]] || { echo "not a 12-character commit: $sha" >&2; exit 1; }
# shellcheck source=/dev/null
. "$conf"
: "${RUN_USER:?}" "${APP_ROOT:?}" "${STATE_DIR:?}" "${ENV_FILE:?}" "${SERVICE:?}" "${PORT:?}"
cd /
if [ "$(id -u)" = 0 ]; then
  as_user() { runuser -u "$RUN_USER" -- env HOME="$APP_ROOT" "$@"; }
  restart() { systemctl restart "$SERVICE.service"; }
else
  [ "$(id -un)" = "$RUN_USER" ] || { echo "run me as root or $RUN_USER" >&2; exit 1; }
  as_user() { env HOME="$APP_ROOT" "$@"; }
  restart() { sudo -n /usr/bin/systemctl restart "$SERVICE.service"; }
fi
as_app() { as_user bash -c "set -a; . $ENV_FILE; set +a; cd $rel; $1"; }
code() { curl -s --max-time 10 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT$1" || true; }
point_at() { as_user ln -sfn "$1" "$APP_ROOT/current.new"; as_user mv -T "$APP_ROOT/current.new" "$APP_ROOT/current"; }

rel=$APP_ROOT/releases/$sha
current() { as_user readlink "$APP_ROOT/current" || true; }
before=$(current)
# Go back to the last release that passed the checks below, not just the one in use: after an install that was cut off
# (a reboot, a kill), the one in use can be the broken one.
good=$(as_user cat "$STATE_DIR/last-good-release" 2>/dev/null || true)
back=$before
if [[ $good =~ ^[0-9a-f]{12}$ ]] && as_user test -d "$APP_ROOT/releases/$good"; then back=$APP_ROOT/releases/$good; fi
done=no; paused=()
finish() {
  # Nothing may cut the way back short: not a failed step, a dropped ssh connection or systemd's timeout.
  set +e; trap '' PIPE TERM INT HUP
  if [ "$done" = no ]; then
    if [ "$(current)" = "$rel" ] && [ -n "$back" ] && [ "$back" != "$rel" ]; then
      echo "going back to $back"; point_at "$back"; restart
    fi
    # Keep the folder if it's the one in use.
    [ "$(current)" = "$rel" ] || as_user rm -rf "$rel"
  fi
  [ ${#paused[@]} = 0 ] || systemctl start --no-block "${paused[@]}" || true
}
trap finish EXIT
# Two builds at once don't fit in this server's memory, so a live deploy stops staging until it's finished.
for unit in ${PAUSE:-}; do
  # A running build is "activating", which is-active -q counts as not active.
  if [[ $(systemctl is-active "$unit") =~ ^(active|activating|reloading)$ ]]; then paused+=("$unit"); systemctl stop "$unit"; fi
done

if [ "$before" = "$rel" ]; then echo "$sha is already installed; checking it"; else
  as_user rm -rf "$rel"; as_user mkdir -p "$rel"
  as_user tar -xf - -C "$rel" <"$tar"
  as_user bash -c 'echo "$1" >"$2/release-id"' _ "$sha" "$rel"   # Apostrophe needs one in production; there is no git here
  as_app "npm ci --omit=dev --no-audit --no-fund --loglevel=error"
  as_user mkdir -p "$rel/public"
  as_user ln -sfn "$STATE_DIR/uploads" "$rel/public/uploads"
  as_user ln -sfn "$STATE_DIR/data" "$rel/data"
  as_app "APOS_RELEASE_ID=$sha node app @apostrophecms/asset:build" >/dev/null
  # The web root may hold only web asset types (uploads are checked by type at upload time).
  bad=$(as_user find -L "$rel/public" -path "$rel/public/uploads" -prune -o -type f -print \
    | grep -viE '\.(html|css|js|map|mjs|json|svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|txt|xml|pdf)$' || true)
  [ -z "$bad" ] || { echo "ABORT: non-web files in public/:"; echo "$bad" | sed "s|$rel/||" | head; exit 1; }
  point_at "$rel"
fi
restart
deadline=$((SECONDS + ${START_SECONDS:-120}))
until [ "$(code /)" = 200 ] || [ $SECONDS -ge $deadline ]; do sleep 2; done
echo "on the server: / $(code /)  /calendar $(code /calendar)  /sign-in $(code /sign-in)"
[ "$(code /)" = 200 ] || { echo "ABORT CHECK: / did not answer 200; see journalctl -u $SERVICE"; exit 1; }
for p in /package.json /package-lock.json /app.js /release-id /.env /.git/config /data/ /data/temp /lib/mail.js /modules/church-signin/index.js /sites/la-grange/config.js /node_modules/apostrophe/package.json /dev/outbox /deploy/backup.sh; do
  # Follow redirects: Apostrophe sends /x/ to /x, and what counts is the final answer.
  c=$(curl -sL --max-time 10 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT$p" || true)
  case $c in 404|403) ;; *) echo "ABORT CHECK: $p answered $c"; exit 1 ;; esac
done
echo "sensitive paths: 404/403"
as_user bash -c 'echo "$1" >"$2/last-good-release"' _ "$sha" "$STATE_DIR"
done=yes
# Keep the three newest releases. As the site's user, and only names that are commits.
as_user bash -c 'cd "$1/releases" && ls -1t | grep -xE "[0-9a-f]{12}" | tail -n +4 | xargs -r rm -rf --' _ "$APP_ROOT"
echo "installed: $(as_user readlink "$APP_ROOT/current")"
