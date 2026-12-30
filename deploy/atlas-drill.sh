#!/usr/bin/env bash
# The restore drill against MongoDB Atlas (LGC-152): the helper that times each
# step and takes the measurements, so the drill's numbers are recorded, not
# remembered. The steps and what to write down are in deploy/DRILL.md.
#
#   atlas-drill.sh facts   <mongodb-uri> <data-folder> <out-dir>
#       On the demo server, before the backup: document counts and a checksum
#       of every file, written to <out-dir>.
#   atlas-drill.sh restore <atlas-uri> <target-folder>
#       On the scratch Linode: deploy/restore.sh into the scratch Atlas
#       database and folder, timed.
#   atlas-drill.sh verify  <atlas-uri> <target-folder> <facts-dir>
#       Counts and every file's checksum must match the facts; prints a sample
#       of image paths to open in the browser. Exit status 1 on any difference.
#   atlas-drill.sh probe   <atlas-uri> [seconds]
#       Round-trip latency to the cluster, connections, storage against the
#       free tier's limit, and operations per second over the interval.
#
# mongosh gets the URI through the environment, not its command line. This script
# (and restore.sh) do take it as an argument, so `ps` shows it to other users of the
# machine while they run: use a drill-only database user, and delete it afterwards.
# An Atlas user lives in the "admin" database, so give the URI ?authSource=admin
# (restore.sh otherwise signs in against the target database).
# Limits are Atlas Free (M0)'s published ones, overridable for another tier:
#   ATLAS_OPS_LIMIT (100 per second), ATLAS_STORAGE_LIMIT_MB (512),
#   ATLAS_CONNECTION_LIMIT (500), DRILL_SAMPLE (images to open, default 10),
#   DRILL_LOG (default ./drill-timings.txt: one line per timed step).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
ops_limit=${ATLAS_OPS_LIMIT:-100}
storage_limit_mb=${ATLAS_STORAGE_LIMIT_MB:-512}
connection_limit=${ATLAS_CONNECTION_LIMIT:-500}
sample=${DRILL_SAMPLE:-10}
log=${DRILL_LOG:-./drill-timings.txt}

die() { echo "atlas-drill: $*" >&2; exit 2; }
command -v mongosh >/dev/null || die "mongosh is not installed"

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
chmod 700 "$work"

# Runs a mongosh script file against the URI in DRILL_URI.
mongo() { DRILL_URI=$1 mongosh --nodb --quiet --file "$2"; }

# Times a step and appends "<step> <seconds>s" to the log.
timed() {
  local name=$1; shift
  local start; start=$(date +%s)
  "$@"
  local took=$(( $(date +%s) - start ))
  echo "$name ${took}s ($(date -u +%FT%TZ))" | tee -a "$log"
}

# One line per collection, then one per document type in aposDocs (households,
# events, people), sorted so two runs can be compared with diff.
counts() {
  cat >"$work/counts.js" <<'JS'
const db = connect(process.env.DRILL_URI);
const out = [];
for (const c of db.getCollectionNames().sort()) out.push(`collection ${c} ${db[c].countDocuments()}`);
if (db.getCollectionNames().includes('aposDocs')) {
  for (const t of db.aposDocs.aggregate([{ $group: { _id: '$type', n: { $sum: 1 } } }]).toArray()) {
    out.push(`type ${t._id} ${t.n}`);
  }
}
console.log(out.sort().join('\n'));
JS
  mongo "$1" "$work/counts.js" | LC_ALL=C sort
}

sums() { (cd "$1" && find . -type f -print0 | LC_ALL=C sort -z | xargs -0 -r sha256sum); }

cmd=${1:-}
case "$cmd" in
  facts)
    uri=${2:?uri}; folder=${3:?data folder}; out=${4:?out dir}
    mkdir -p "$out"
    counts "$uri" >"$out/counts.txt"
    sums "$folder" >"$out/files.sha256"
    echo "facts: $(wc -l <"$out/counts.txt") count lines, $(wc -l <"$out/files.sha256") files, in $out"
    ;;
  restore)
    uri=${2:?atlas uri}; folder=${3:?target folder}
    timed "restore into Atlas and $folder" "$here/restore.sh" "$uri" "$folder"
    ;;
  verify)
    uri=${2:?atlas uri}; folder=${3:?target folder}; facts=${4:?facts dir}
    status=0
    counts "$uri" >"$work/after-counts.txt"
    if diff <(cat "$facts/counts.txt") "$work/after-counts.txt"; then
      echo "verify: counts match ($(wc -l <"$work/after-counts.txt") lines)"
    else
      echo "verify: FAIL: counts differ (above: < before, > after)"; status=1
    fi
    sums "$folder" >"$work/after.sha256"
    if diff <(cat "$facts/files.sha256") "$work/after.sha256" >/dev/null; then
      echo "verify: every file matches ($(wc -l <"$work/after.sha256") files)"
    else
      echo "verify: FAIL: files differ"
      diff "$facts/files.sha256" "$work/after.sha256" | head -20 || true; status=1
    fi
    echo "verify: open these through the app and check they load:"
    find "$folder" -type f \( -iname '*.jpg' -o -iname '*.jpeg' -o -iname '*.png' -o -iname '*.webp' \) |
      shuf -n "$sample" || true
    exit "$status"
    ;;
  probe)
    uri=${2:?atlas uri}; seconds=${3:-60}
    cat >"$work/probe.js" <<'JS'
const db = connect(process.env.DRILL_URI);
const seconds = Number(process.env.PROBE_SECONDS);
// Round trips of a no-op command: the region's latency from this machine.
const rtt = [];
for (let i = 0; i < 20; i++) {
  const t = Date.now();
  db.adminCommand({ ping: 1 });
  rtt.push(Date.now() - t);
}
rtt.sort((a, b) => a - b);
const a = db.adminCommand({ serverStatus: 1 });
const t0 = Date.now();
sleep(seconds * 1000);
const b = db.adminCommand({ serverStatus: 1 });
const secs = (Date.now() - t0) / 1000;
const total = (s) => Object.values(s.opcounters).reduce((x, y) => x + Number(y), 0);
const st = db.stats();
const mb = (n) => (n / 1048576).toFixed(1);
console.log(JSON.stringify({
  latency_ms: { min: rtt[0], median: rtt[10], p95: rtt[18], max: rtt[19] },
  connections: { current: b.connections.current, available: b.connections.available },
  ops_per_second_over_interval: Number(((total(b) - total(a)) / secs).toFixed(2)),
  interval_seconds: Number(secs.toFixed(1)),
  storage_mb: { data: mb(st.dataSize), on_disk: mb(st.storageSize), indexes: mb(st.indexSize) },
}));
JS
    result=$(PROBE_SECONDS=$seconds mongo "$uri" "$work/probe.js") || die "the probe could not read the cluster; take the numbers from the Atlas metrics tab instead (see deploy/DRILL.md)"
    echo "$result"
    echo "limits: ${ops_limit} ops/s, ${storage_limit_mb} MB storage, ${connection_limit} connections"
    echo "$result" | tee -a "$log" >/dev/null
    ;;
  *)
    sed -n '2,/^set -euo/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'
    exit 2
    ;;
esac
