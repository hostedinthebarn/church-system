#!/usr/bin/env bash
# Nightly backup of a church-system server (LGC-189): the database and the
# uploads folder, together, in one encrypted restic snapshot, so they always
# come back as a matching pair. Run by church-system-backup.timer as root.
#
# Everything comes from the environment: the app's file (default /etc/lgc/env, or
# BACKUP_ENV_FILE) and, for what the app must not read, a root-only file the
# service loads. Nothing about a church, a bucket or a path is written here:
#   APOS_MONGODB_URI      the app's database (already there for the app)
#   CHURCH_DATA_DIR       the uploads and data folder, e.g. /var/lib/lgc
#   BACKUP_KEEP_WITHIN    how long snapshots are kept, in restic's form (35d)
#   RESTIC_REPOSITORY     where the snapshots go (a bucket the church owns)
#   restic's own key and storage settings, which restic reads itself
#   BACKUP_STAMP_FILE     optional: gets the time (Unix seconds) after each good
#                         backup, for a monitor to read
#   BACKUP_PING_URL       optional: a dead-man's-switch URL, pinged on success
#                         with /fail appended on failure
# Exit status is non-zero on any failure, so OnFailure= in the unit can alert.
set -euo pipefail

env_file=${BACKUP_ENV_FILE:-/etc/lgc/env}
if [ -r "$env_file" ]; then
  # shellcheck source=/dev/null
  set -a; . "$env_file"; set +a
fi

ping() {
  [ -n "${BACKUP_PING_URL:-}" ] || return 0
  curl -fsS -m 10 --retry 3 -o /dev/null "$BACKUP_PING_URL$1" || true
}
fail() {
  echo "backup: $*" >&2
  ping /fail
  exit 1
}
trap 'fail "stopped at line $LINENO"' ERR

for name in APOS_MONGODB_URI CHURCH_DATA_DIR BACKUP_KEEP_WITHIN RESTIC_REPOSITORY; do
  [ -n "${!name:-}" ] || fail "$name is not set in $env_file"
done
[ -d "$CHURCH_DATA_DIR" ] || fail "CHURCH_DATA_DIR ($CHURCH_DATA_DIR) is not a folder"
command -v mongodump >/dev/null || fail "mongodump is not installed (mongodb-database-tools)"
command -v restic >/dev/null || fail "restic is not installed"
restic cat config >/dev/null 2>&1 || fail "restic can't open RESTIC_REPOSITORY: check it and its key in $env_file"

# The database name in a MongoDB URI: the path after the host, before any "?".
db_name() { local rest=${1#*://}; rest=${rest#*/}; [ "$rest" != "${1#*://}" ] || rest=""; echo "${rest%%\?*}"; }

source_db=$(db_name "$APOS_MONGODB_URI")
[ -n "$source_db" ] || fail "APOS_MONGODB_URI names no database"

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
chmod 700 "$work"

# The database as one compressed archive. The URI goes in a mode-600 file,
# never on the command line, where `ps` would show its credentials.
printf 'uri: %s\n' "$APOS_MONGODB_URI" >"$work/mongo.yaml"
chmod 600 "$work/mongo.yaml"
mongodump --quiet --config="$work/mongo.yaml" --archive="$work/database.archive.gz" --gzip
[ -s "$work/database.archive.gz" ] || fail "mongodump wrote nothing"
rm -f "$work/mongo.yaml"
# The source database's name, so a restore can put it under another name.
echo "$source_db" >"$work/database.name"

# One snapshot holds both, so a restore can't mix a database from one night
# with uploads from another. The archive is stored as database.archive.gz.
# data/temp is Apostrophe's build cache: it grows by about 200 MB a release, and
# the app makes it again when it's missing.
(cd "$work" && restic backup --quiet --tag church-system --host church-system \
  --exclude "$CHURCH_DATA_DIR/data/temp" \
  database.archive.gz database.name "$CHURCH_DATA_DIR")

# Older snapshots age out, so deleted data is gone after BACKUP_KEEP_WITHIN.
restic forget --quiet --tag church-system --keep-within "$BACKUP_KEEP_WITHIN" --prune

# A light integrity check every night; a full read is part of the restore drill.
restic check --quiet

[ -z "${BACKUP_STAMP_FILE:-}" ] || date +%s >"$BACKUP_STAMP_FILE"
ping ""
echo "backup: done $(date -u +%FT%TZ)"
