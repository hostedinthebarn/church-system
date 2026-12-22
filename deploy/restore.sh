#!/usr/bin/env bash
# Restore a church-system backup (LGC-189) into a TARGET database and folder.
# See deploy/RESTORE.md. Usage:
#   deploy/restore.sh <target-mongodb-uri> <target-folder> [snapshot-id]
# The snapshot defaults to the latest. The repository and its key come from the
# environment (RESTIC_REPOSITORY and restic's own settings), as for backup.sh.
#
# It refuses to restore over the live database named in the env file unless
# RESTORE_OVER_LIVE=yes is set: restoring is replacing, and the normal use is a
# drill or a new server.
set -euo pipefail
target_uri=${1:?usage: restore.sh <target-mongodb-uri> <target-folder> [snapshot-id]}
target_dir=${2:?usage: restore.sh <target-mongodb-uri> <target-folder> [snapshot-id]}
snapshot=${3:-latest}

env_file=${BACKUP_ENV_FILE:-/etc/lgc/env}
if [ -r "$env_file" ]; then
  # shellcheck source=/dev/null
  set -a; . "$env_file"; set +a
fi
if [ -n "${APOS_MONGODB_URI:-}" ] && [ "$target_uri" = "$APOS_MONGODB_URI" ] && [ "${RESTORE_OVER_LIVE:-}" != yes ]; then
  echo "restore: the target is the live database in $env_file. Set RESTORE_OVER_LIVE=yes to replace it." >&2
  exit 2
fi
[ -n "${RESTIC_REPOSITORY:-}" ] || { echo "restore: RESTIC_REPOSITORY is not set" >&2; exit 2; }

# The database name in a MongoDB URI: the path after the host, before any "?".
db_name() { local rest=${1#*://}; rest=${rest#*/}; [ "$rest" != "${1#*://}" ] || rest=""; echo "${rest%%\?*}"; }

target_db=$(db_name "$target_uri")
[ -n "$target_db" ] || { echo "restore: the target URI names no database" >&2; exit 2; }

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
chmod 700 "$work"

restic restore --quiet "$snapshot" --tag church-system --target "$work/snap"
archive=$(find "$work/snap" -name database.archive.gz -print -quit)
[ -n "$archive" ] || { echo "restore: no database.archive.gz in the snapshot" >&2; exit 1; }

source_db=$(cat "$(dirname "$archive")/database.name")
# --drop replaces each collection; the source database's collections go into
# the target's name; the URI stays off the command line.
# A database named in the URI acts as --db and overrides the mapping, so
# connect without it. A user defined in that database still signs in there:
# authSource names it unless the URI already does.
proto=${target_uri%%://*}
rest=${target_uri#*://}
hosts=${rest%%/*}
query=""
case "$rest" in *\?*) query=${rest#*\?} ;; esac
if [[ "$hosts" == *@* && "$query" != *authSource=* ]]; then
  query="${query:+$query&}authSource=$target_db"
fi
connect="$proto://$hosts/${query:+?$query}"
printf 'uri: %s\n' "$connect" >"$work/mongo.yaml"
chmod 600 "$work/mongo.yaml"
mongorestore --quiet --config="$work/mongo.yaml" --archive="$archive" --gzip --drop \
  --nsFrom="$source_db.*" --nsTo="$target_db.*"

# The uploads folder: restic keeps its server path, so find the folder that
# holds uploads/ wherever that was.
uploads=$(find "$work/snap" -type d -name uploads -print -quit)
if [ -z "$uploads" ]; then
  echo "restore: no uploads folder found in the snapshot" >&2
  exit 1
fi
data=$(dirname "$uploads")
mkdir -p "$target_dir"
cp -a "$data/." "$target_dir/"
echo "restore: snapshot $snapshot restored to the target database and $target_dir"
