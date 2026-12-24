#!/usr/bin/env bash
# Install a packed commit on the server, as root: install-release.sh <instance.conf> <sha> <app.tar>
# The conf says which copy of the site this is (see deploy/instances/): RUN_USER, APP_ROOT, STATE_DIR, ENV_FILE,
# SERVICE and PORT. The live site and staging share this script but no user, folder, settings or database.
set -euo pipefail
conf=${1:?usage: install-release.sh <instance.conf> <sha> <app.tar>}; sha=${2:?sha}; tar=${3:?app.tar}
[[ $sha =~ ^[0-9a-f]{12}$ ]] || { echo "not a 12-character commit: $sha" >&2; exit 1; }
# shellcheck source=/dev/null
. "$conf"
: "${RUN_USER:?}" "${APP_ROOT:?}" "${STATE_DIR:?}" "${ENV_FILE:?}" "${SERVICE:?}" "${PORT:?}"
rel=$APP_ROOT/releases/$sha
as_app() { runuser -u "$RUN_USER" -- env HOME="$APP_ROOT" bash -c "set -a; . $ENV_FILE; set +a; cd $rel; $1"; }
# Everything inside the release folder is done as the site's own user, never as root: npm install scripts and the
# site's code can write there.
as_user() { runuser -u "$RUN_USER" -- env HOME="$APP_ROOT" "$@"; }
as_user rm -rf "$rel"; as_user mkdir -p "$rel"
as_user tar -xf - -C "$rel" <"$tar"; rm "$tar"
echo "$sha" | as_user tee "$rel/release-id" >/dev/null   # Apostrophe needs a release id in production; there is no git here
as_app "npm ci --omit=dev --no-audit --no-fund --loglevel=error"
as_user mkdir -p "$rel/public"
as_user ln -sfn "$STATE_DIR/uploads" "$rel/public/uploads"
as_user ln -sfn "$STATE_DIR/data" "$rel/data"
as_app "APOS_RELEASE_ID=$sha node app @apostrophecms/asset:build" >/dev/null
# The web root may hold only web asset types (uploads are checked by type at upload time).
bad=$(find -L "$rel/public" -path "$rel/public/uploads" -prune -o -type f -print \
  | grep -viE '\.(html|css|js|map|mjs|json|svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|txt|xml|pdf)$' || true)
[ -z "$bad" ] || { echo "ABORT: non-web files in public/:"; echo "$bad" | sed "s|$rel/||" | head; exit 1; }
ln -sfn "$rel" "$APP_ROOT/current.new" && mv -T "$APP_ROOT/current.new" "$APP_ROOT/current"
systemctl restart "$SERVICE"
for _ in $(seq 1 60); do curl -fsS -o /dev/null http://127.0.0.1:$PORT/ 2>/dev/null && break; sleep 2; done
code() { curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT$1"; }
echo "on the server: / $(code /)  /calendar $(code /calendar)  /sign-in $(code /sign-in)"
[ "$(code /)" = 200 ] || { echo "ABORT CHECK: / did not answer 200; see journalctl -u $SERVICE"; exit 1; }
for p in /package.json /package-lock.json /app.js /release-id /.env /.git/config /data/ /data/temp /lib/mail.js /modules/church-signin/index.js /sites/la-grange/config.js /node_modules/apostrophe/package.json /dev/outbox /deploy/backup.sh; do
  # Follow redirects: Apostrophe sends /x/ to /x, and what counts is the final answer.
  c=$(curl -sL -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT$p"); case $c in 404|403) ;; *) echo "ABORT CHECK: $p answered $c"; exit 1 ;; esac
done
echo "sensitive paths: 404/403"
ls -1dt "$APP_ROOT"/releases/* | tail -n +4 | xargs -r rm -rf   # keep the three newest releases
echo "live: $(readlink "$APP_ROOT/current")"
