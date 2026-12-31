# Backups and restoring a church-system server

Written so that someone who isn't the person who built the server can bring the site back. It's generic: the church's own details (where the backups are, who holds the key) live in the church's shared secrets store, never in this repository.

## What is backed up

Every night at 02:30, `deploy/backup.sh` (run by `church-system-backup.timer`) takes:

- **the database**, as one compressed `mongodump` archive, and
- **the uploads and data folder** (`CHURCH_DATA_DIR`, e.g. `/var/lib/lgc`: CMS images and other files),

and stores both in **one encrypted restic snapshot**, so a restore always brings back a database and the files that go with it. Snapshots older than `BACKUP_KEEP_WITHIN` (35 days, from the data agreement) are deleted, so deleted data ages out. A light integrity check runs after each backup.

Directory photos are in the database, so the dump covers them. `data/temp` is left out: it's a build cache the app makes again.

## Where the settings are

The first is in the app's environment file (`/etc/lgc/env`, mode 640). **The rest go in `/etc/lgc/backup.env`, owned by root, mode 600,** so the website can't read the key that opens the backups or the one that could delete them:

| Setting | What it is |
|---|---|
| `APOS_MONGODB_URI` | The app's database (already there for the app). |
| `CHURCH_DATA_DIR` | The uploads and data folder. |
| `BACKUP_KEEP_WITHIN` | How long snapshots are kept, in restic's form, e.g. `35d`. |
| `RESTIC_REPOSITORY` | Where the snapshots go: a storage bucket the church owns. |
| restic's key file setting | The file holding the repository key. See restic's documentation, "Environment Variables". |
| The storage provider's access settings | As restic's documentation gives them for that provider. Use a key that can write to this one bucket only. |
| `BACKUP_PING_URL` | Optional: a dead-man's-switch URL. Pinged after each good backup; a missed or failed night emails the people on it. |

**The repository key must also be in the church's shared secrets store.** A key that exists only on the server is lost with the server, and so is every backup.

## Install on a server

1. Install `restic` and `mongodb-database-tools` (for `mongodump` and `mongorestore`, matching the server's MongoDB version).
2. Create `/etc/lgc/backup.env` with the settings above. Initialise the repository once: `set -a; . /etc/lgc/backup.env; set +a; restic init`.
3. Copy `deploy/backup.sh` to `/usr/local/lib/church-system/`, owned by root, mode 755. **The service runs that copy, not the one in the release,** because the app's user can write to releases and this job runs as root. Copy it again after any change to `backup.sh`.
4. Copy `deploy/church-system-backup.service`, `church-system-backup-failed.service` and `church-system-backup.timer` to `/etc/systemd/system/`, then `systemctl daemon-reload && systemctl enable --now church-system-backup.timer`.
5. Run one backup by hand and read the result: `systemctl start church-system-backup && journalctl -u church-system-backup -n 20`.
6. Do a restore drill (below) before any real church data goes in, and write its date and result in the go-live checklist.

## Restore

`deploy/restore.sh <target-mongodb-uri> <target-folder> [snapshot]` restores the latest snapshot (or the one named) into the target database and folder. It refuses to write over the live database named in the env file unless `RESTORE_OVER_LIVE=yes` is set.

**To a new server** (the old one is gone):

1. Build the server as in `deploy/README.md`, deploy the app, and stop it: `systemctl stop church-system`.
2. Put the backup settings and the repository key (from the shared secrets store) in the env file.
3. `restic snapshots --tag church-system` lists what there is. Pick the newest unless you know the damage is older.
4. `RESTORE_OVER_LIVE=yes deploy/restore.sh "$APOS_MONGODB_URI" /var/lib/lgc` (with both env files loaded). The database's collections are replaced, and the files are copied into the folder.
5. `chown -R lgc:lgc /var/lib/lgc`, then `systemctl start church-system`.
6. **Check:** the home page and calendar load; an office admin can sign in; household and people counts look right; a directory photo and a CMS image load.

**A drill** (nothing live is touched): restore into a scratch database and folder on another machine, start the app against them with mail off, and make the same checks. `test-deploy/backup-drill.sh` does this automatically against made-up data in Docker, and CI runs it on every change: counts per collection and a checksum of every file must match.

The drill against MongoDB Atlas (restore onto a scratch Linode, run the app on Atlas, measure it against the free tier's limits) is in `deploy/DRILL.md`, with `deploy/atlas-drill.sh` to time and measure it.

## Quarterly

Run a drill against the real backups, record the date, how long it took and the checks, and confirm the alert still fires by pausing the timer for a night.
