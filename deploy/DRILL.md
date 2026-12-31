# The restore drill against Atlas (LGC-152)

Proves the production shape end to end before the demo: a backup of the demo, restored onto a scratch Linode, loaded into a scratch Atlas Free (M0) database, used for a day of the click-through, then deleted. It is also the test of the app against Atlas. `deploy/atlas-drill.sh` times the steps and takes the measurements; everything else is the existing `deploy/backup.sh` and `deploy/restore.sh` (see `deploy/RESTORE.md`).

Nothing church-specific is in this file. Names, the bucket and the keys come from the server's env file and the shared secrets store. Log timings to `drill-timings.txt` (`DRILL_LOG`) and paste that file into the task.

## Before you start (needs the owner of each account)

- The backup repository (`RESTIC_REPOSITORY`, in the HITB storage account for now) and its key.
- An Atlas project with a free cluster. Make a database user for the drill only, limit the network access list to the scratch Linode's IP, and note the cluster's region. Copy the connection string Atlas gives you into `/etc/lgc/drill-env` (mode 600) as `ATLAS_URI`, with the drill user's sign-in, the scratch database's name after the host, and `?authSource=admin` on the end. `authSource=admin` is needed: Atlas users live in `admin`.
- A scratch Linode of the production size (**2 GB**) in the same region as production will be, built as in `deploy/README.md`.
- `mongosh`, `mongodb-database-tools` and `restic` on the demo server and the scratch Linode.

## Steps (write each time down)

1. **Facts, on the demo server.** `deploy/atlas-drill.sh facts "$APOS_MONGODB_URI" "$CHURCH_DATA_DIR" /root/drill-facts`. Copy `/root/drill-facts` to the scratch Linode (it holds counts and file checksums, no data).
2. **Backup, on the demo server.** Time `systemctl start church-system-backup` (the dump and the uploads in one encrypted snapshot, sent to the storage account). Then `restic snapshots --tag church-system` shows it. Record the snapshot size from `restic stats`.
3. **Restore, on the scratch Linode.** Put the backup settings and the repository key in the env file, deploy the app from `main`, stop it, then `deploy/atlas-drill.sh restore "$ATLAS_URI" /var/lib/lgc`. Record the time (the script logs it). Check Atlas: the data is under 512 MB, or say how far over.
4. **Verify.** `deploy/atlas-drill.sh verify "$ATLAS_URI" /var/lib/lgc /root/drill-facts`: household and event counts, every collection, and every file's checksum must match. It prints a sample of images; open each through the running app. Pass means exit 0 and all samples load.
5. **Run the app on Atlas for a day.** Set `APOS_MONGODB_URI` to the Atlas URI (mail off), start the app, and do the full click-through (every screen, every role) as for a demo. While it runs, `deploy/atlas-drill.sh probe "$ATLAS_URI" 600` a few times: in the morning, during the click-through's busiest stretch (bulletin editor, directory search, event series), and at the end. If `serverStatus` is refused on M0, read the same numbers from the cluster's Metrics tab and say so.
6. **Record against the limits.**
   - operations per second, peak and typical, against 100/s
   - storage against 0.5 GB
   - connections, peak, against 500
   - memory on the 2 GB server: at rest, while a bulletin PDF renders (Chrome's total), and whether any swap is used (`free -m`, before and during). If it comes close to the limit, say so on LGC-147 so the plan can show the 4 GB size
   - latency from the Linode to the cluster (median and p95), and any page that felt slow
7. **Delete the scratch resources**, then confirm: the scratch Linode, its backups, the scratch Atlas database (or cluster, if only the drill used it) and database user, and the restored files. Keep the repository snapshot only if it is the real demo backup.
8. **Write it up** in the LGC-147 plan and the DRP (LGC-186): the steps as run, the timing of each, the measurements, anything that broke and how it was fixed.

## Pass means

All of: restore finished and the app started on the restored data; counts and checksums matched; every sampled image loaded; the click-through had no failure caused by Atlas; operations, storage and connections stayed under the free tier's limits (or the plan says which tier it needs instead); the scratch resources are gone. Any failure is fixed and the drill is run again; it must pass before the 1/20 demo.

## Known limits of the free tier to watch

M0 has no backups of its own, a 100 operations per second cap that throttles rather than fails, 500 connections, 512 MB of storage, and it pauses after a period without use. The nightly dump and the Linode backup are what protect the data, not Atlas.
