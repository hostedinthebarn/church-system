#!/usr/bin/env bash
# Runs inside the mongo:8.0 image (it has mongodump, mongorestore and mongosh).
set -euo pipefail
apt-get update -qq >/dev/null && apt-get install -y -qq restic curl >/dev/null
for _ in $(seq 1 30); do mongosh --quiet "mongodb://$DB_HOST:27017" --eval 'db.runCommand({ ping: 1 })' >/dev/null 2>&1 && break; sleep 1; done

live="mongodb://$DB_HOST:27017/church-drill"
drill="mongodb://$DB_HOST:27017/church-drill-restored"
data=/var/lib/church-drill
mkdir -p "$data/uploads/attachments" "$data/data"

# Made-up data: a few collections, and files including a binary one.
mongosh --quiet "$live" --eval '
  for (let i = 0; i < 250; i++) db.aposDocs.insertOne({ type: "person", title: "Sample " + i, n: i });
  for (let i = 0; i < 40; i++) db.aposDocs.insertOne({ type: "@apostrophecms/event", title: "Event " + i });
  db.aposAttachments.insertMany([{ name: "a" }, { name: "b" }]);
  db.churchAudit.insertOne({ what: "made up" });
' >/dev/null
head -c 300000 /dev/urandom >"$data/uploads/attachments/photo.jpg"
echo "made-up file" >"$data/uploads/attachments/note.txt"
echo "{}" >"$data/data/settings.json"

# The env file backup.sh reads, as on a server. The key file is restic's own
# setting; restic reads it from the environment.
mkdir -p /etc/drill /srv/restic
head -c 32 /dev/urandom | base64 >/etc/drill/restic-key
chmod 600 /etc/drill/restic-key
cat >/etc/drill/env <<ENV
APOS_MONGODB_URI=$live
CHURCH_DATA_DIR=$data
BACKUP_KEEP_WITHIN=35d
RESTIC_REPOSITORY=/srv/restic
RESTIC_PASSWORD_FILE=/etc/drill/restic-key
ENV
export BACKUP_ENV_FILE=/etc/drill/env
# shellcheck source=/dev/null
set -a; . /etc/drill/env; set +a
restic init --quiet >/dev/null

counts() { mongosh --quiet "$1" --eval 'db.getCollectionNames().sort().map(c => c + "=" + db[c].countDocuments()).join(" ")'; }
sums() { (cd "$1" && find . -type f -print0 | sort -z | xargs -0 sha256sum); }
before_counts=$(counts "$live")
before_sums=$(sums "$data")

bash /deploy/backup.sh
bash /deploy/backup.sh   # a second night: still one repository, two snapshots
[ "$(restic snapshots --json | grep -o '"id"' | wc -l)" -eq 2 ] || { echo "FAIL: expected 2 snapshots"; exit 1; }
restic check --read-data --quiet

# Refuses to restore over the live database.
if bash /deploy/restore.sh "$live" /tmp/x 2>/dev/null; then echo "FAIL: restored over the live database"; exit 1; fi

# Lose everything, then restore into a new database and folder.
mongosh --quiet "$live" --eval 'db.dropDatabase()' >/dev/null
rm -rf "$data"
start=$(date +%s)
bash /deploy/restore.sh "$drill" /srv/restored
took=$(( $(date +%s) - start ))

after_counts=$(counts "$drill")
after_sums=$(sums /srv/restored)
[ "$before_counts" = "$after_counts" ] || { echo "FAIL: counts differ"; echo "$before_counts"; echo "$after_counts"; exit 1; }
[ "$before_sums" = "$after_sums" ] || { echo "FAIL: files differ"; diff <(echo "$before_sums") <(echo "$after_sums"); exit 1; }
echo "drill: PASS. Collections: $after_counts. Files: $(echo "$after_sums" | wc -l), checksums equal. Restore took ${took}s."
