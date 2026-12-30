# Deploying church-system

How the proof-of-concept server is built. It is written for any church running this system: nothing here is specific to one congregation, and no address, account ID or secret belongs in this file.

## Shape

- **One small Linux server** (the POC uses a 4 GB shared Linode, Ubuntu 26.04).
- **Nothing listens to the internet.** The host firewall and the provider's firewall drop all inbound traffic except SSH from the maintainer's own address. The site is reached only through a **Cloudflare Tunnel**, which the server dials out to.
- **Apostrophe** runs as an unprivileged system user on `127.0.0.1:3000`.
- **MongoDB** runs on `127.0.0.1:27017` with authorization on, and a database user that owns only the app's database.

## Build steps

1. **SSH: keys only.** Put a file in `/etc/ssh/sshd_config.d/` named so it sorts before `50-cloud-init.conf` (for example `00-keys-only.conf`), with `PasswordAuthentication no`, `KbdInteractiveAuthentication no` and `PermitRootLogin prohibit-password`. Cloud images turn passwords on in that later file.
2. **Firewalls.** At the provider: inbound DROP, allow TCP 22 from the maintainer's address only. On the host: `ufw default deny incoming`, `ufw allow OpenSSH`, `ufw enable`.
3. **Patches.** `unattended-upgrades` with automatic reboot at a quiet hour (`Unattended-Upgrade::Automatic-Reboot "true"` and `Automatic-Reboot-Time`), so security fixes and new kernels actually take effect.
4. **Node.** Apostrophe needs Node `>=22.12.0` (see `package.json`). Ubuntu 26.04's own `nodejs` package (22.22) meets it and is patched with the OS.
5. **MongoDB 8.0.** MongoDB publishes server packages for Ubuntu 24.04 (`noble`) but, as of November 2026, none for 26.04: the `resolute` repository holds only the tools. The `noble` package installs and runs on 26.04, but MongoDB does not support that combination. For anything beyond a demo, use Ubuntu 24.04 or wait for a 26.04 build.
   - Bind to `127.0.0.1` (the package default) and add `security: authorization: enabled` to `/etc/mongod.conf`.
   - Create an admin user and an app user with `dbOwner` on the app's database only. Generate the passwords on the server and keep them in root-only files; never type them into a shell history or a chat.
   - If unattended-upgrades should patch MongoDB, match the repository by suite (`origin=mongodb,suite=noble/mongodb-org/8.0`): its Release file has no Codename, so a codename match never fires.
6. **App user and environment.** A system user with no login shell owns the app. Settings live in an environment file readable only by root and that user (for example `/etc/<site>/env`, mode 640): `APOS_MONGODB_URI`, `APOS_BASE_URL`, and the mail settings in the main README.
7. **Cloudflare Tunnel.** Create the tunnel from a machine already signed in to Cloudflare (`cloudflared tunnel create <name>`), copy only its credentials JSON to the server (mode 600), and point the config's ingress at `http://127.0.0.1:3000`, with `http_status:404` as the catch-all. Install `cloudflared` from Cloudflare's apt repository and run it as a systemd service with `--no-autoupdate`. Add the DNS route only when the site is ready to be public.

## Deploying the app

`deploy/deploy.sh <ssh-host> [git-ref]` (the ref defaults to `origin/main`). It refuses a commit that staging isn't running at that moment; `ALLOW_UNSTAGED=1` skips that check, for a live site that is down. Then it:

1. **Takes only the app's files from git** (`app.js`, `package.json`, the lockfile, `lib/`, `modules/`, `packages/`, `sites/` and the licence files), never the working tree. Tests, notes and spikes don't leave the machine.
2. **Scans exactly what ships** for secret-shaped text. Each reviewed false positive is a row in the script (a file and the exact phrase), and any other hit stops the deploy without printing the match.
3. On the server: unpacks into `/opt/lgc/releases/<sha>`, writes `release-id` (Apostrophe needs one in production and there's no git there), runs `npm ci --omit=dev`, links `public/uploads` and `data` to `/var/lib/lgc`, and builds the assets.
4. **Checks the web root** holds only web asset types, then switches `/opt/lgc/current` and restarts `church-system.service`.
5. **Checks the result on the server:** `/`, `/calendar` and `/sign-in` answer 200, and source and config paths (`/package.json`, `/app.js`, `/release-id`, `/.env`, `/.git/config`, `/data/`, `/lib/…`, `/modules/…`, `/sites/…`, `/node_modules/…`, `/dev/outbox`) answer 404 or 403 after redirects. It keeps the three newest releases, so a rollback is pointing `current` at the previous one and restarting. If the new version doesn't pass, the script does that itself, going back to the last release that passed (`last-good-release` in the state folder), even after an install that was cut off. A rollback doesn't undo changes a new version made to the database when it started.

The steps are shared with staging: `pack.sh` does 1 and 2, `install-release.sh` does 3 to 5, and `instances/live.conf` holds this copy's user, folders, service and port. Everything inside a release folder is done as the site's own user, not root.

Once the site is public, check the same paths again from the internet.

### Staging

Every merge to `main` goes to staging first; `deploy.sh` then promotes a commit to the live site when it's been looked at. Staging is a second copy on the same server with its own user, folders, settings, database and port (`instances/staging.conf`).

- **How it updates:** `church-system-staging-update.timer` runs `staging-update.sh`, which fetches `main` from the public repo and installs it if it's new. Nothing outside the server needs a key to it. A commit gets three tries; after that, the next merge, or deleting `/var/lib/lgc-staging/tries`, starts again. If the new version doesn't answer, the previous one goes back.
- **It never runs as root.** The updater is the staging user, and `/etc/sudoers.d/church-system-staging` lets that user do one thing: restart the staging service. The scripts it runs are a root-owned copy in `/usr/local/lib/church-system/` (`pack.sh`, `install-release.sh`, `staging-update.sh`, `staging-status.sh`, `staging.conf`), placed by hand. Copy them again after reviewing a change to them: an old copy can stop staging from updating. The units go to `/etc/systemd/system/`; after changing one, copy it there and run `systemctl daemon-reload`.
- **How it's doing:** after every run, `staging-status.sh` writes `/run/church-staging/status`: the newest commit on `main`, the one staging is running, whether it gave up, and which of the hand-placed copies differ from the repo. It holds no settings, so a monitoring account can be allowed to read that one file.
- **What still is shared:** the server's memory, and the local ports. Staging can open the live database's port, so the separation there is the database logins. A live deploy stops staging until it's finished, because two builds don't fit in memory. If a live deploy is killed outright, staging stays stopped until you run `systemctl start church-system-staging church-system-staging-update.timer` or the server restarts.
- **Settings** in `/etc/lgc-staging/env`: the same names as the live site, with its own database user and session secret, `PORT=3001` and `CHURCH_DEMO_MODE=1`. Leave out every mail setting, so mail goes to the fake outbox and none is sent. Fill the database with `node app church-demo:seed` (made-up people).
- **Keep it behind a login** (Cloudflare Access) before adding its DNS route.

Units: `church-system.service` (the app, as the `lgc` user, with `EnvironmentFile=/etc/lgc/env`), `church-system-topup.timer` (keeps repeating events filled 12 months ahead, nightly) and `church-system-backup.timer` (the nightly encrypted backup of the database and uploads; see `deploy/RESTORE.md`). The bulletin PDF needs Google Chrome on the server (`google-chrome-stable` from Google's apt repository).

Settings in `/etc/lgc/env`: `APOS_MONGODB_URI`, `NODE_ENV=production`, `PORT`, `CHURCH_ADDRESS=127.0.0.1`, `CHURCH_TRUST_PROXY=1`, `APOS_BASE_URL`, `CHURCH_SESSION_SECRET`, `CHURCH_DEMO_MODE=1` (demo only) and the mail settings.
