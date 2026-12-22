#!/usr/bin/env bash
# The backup and restore drill (LGC-189), run in Docker against made-up data:
#   test-deploy/backup-drill.sh
# It starts a throwaway MongoDB, fills a database and an uploads folder, runs
# deploy/backup.sh into a local restic repository, wipes both, runs
# deploy/restore.sh into a fresh database and folder, and compares: every
# collection's document count and every file's checksum must match. It also
# checks that restore.sh refuses to overwrite the live database.
# Needs only Docker. Nothing leaves the machine.
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
net=backup-drill-$$
db=backup-drill-mongo-$$
cleanup() { docker rm -f "$db" >/dev/null 2>&1 || true; docker network rm "$net" >/dev/null 2>&1 || true; }
trap cleanup EXIT
docker network create "$net" >/dev/null
docker run -d --rm --name "$db" --network "$net" mongo:8.0 >/dev/null
docker run --rm --network "$net" -e DB_HOST="$db" -v "$here/deploy:/deploy:ro" -v "$here/test-deploy:/drill:ro" \
  mongo:8.0 bash /drill/drill-inside.sh
