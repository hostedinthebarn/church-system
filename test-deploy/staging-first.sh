#!/usr/bin/env bash
# Staging first: deploy.sh refuses a commit staging isn't running, and staging-status.sh says what is wrong. No server:
# ssh and scp are stand-ins, and the packing step is cut short once the check has passed. Needs only bash and git.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
t=$(mktemp -d); trap 'rm -rf "$t"' EXIT
ok=0; bad=0
check() { if [ "$2" = "$3" ]; then ok=$((ok + 1)); else bad=$((bad + 1)); echo "FAIL $1: wanted [$2], got [$3]"; fi; }

# A small repo with the real scripts, and a remote to fetch from.
git init -q --bare "$t/origin.git"; git init -q -b main "$t/repo"
cp -r "$root/deploy" "$t/repo/deploy"
printf '#!/usr/bin/env bash\necho PACKED; exit 9\n' >"$t/repo/deploy/pack.sh"
printf 'STATE_DIR=%s\nAPP_ROOT=%s\nBRANCH=main\n' "$t/state" "$t/app" >"$t/repo/deploy/instances/staging.conf"
g() { git -C "$t/repo" -c user.name=t -c user.email=t@example.com "$@"; }
g add -A; g commit -qm one; old=$(g rev-parse --short=12 HEAD)
echo x >"$t/repo/x"; g add -A; g commit -qm two; new=$(g rev-parse --short=12 HEAD)
g remote add origin "$t/origin.git"; g push -q origin main

# "The server": ssh runs the command here, and staging.conf points at a made-up staging.
mkdir -p "$t/bin" "$t/state" "$t/app/releases"
printf '#!/usr/bin/env bash\nexec bash -c "$2"\n' >"$t/bin/ssh"
printf '#!/usr/bin/env bash\nexit 1\n' >"$t/bin/scp"; chmod +x "$t/bin/"*
staging() { echo "$1" >"$t/state/good"; ln -sfn "$t/app/releases/$2" "$t/app/current"; }   # last finished, in use
deploy() { (cd "$t/repo" && PATH="$t/bin:$PATH" bash deploy/deploy.sh host "$@" 2>&1) || true; }
verdict() { case $1 in *PACKED*) echo went-on ;; *"isn't the same as on main"*) echo old-tools ;; *"Staging comes first"*) echo refused ;; *"couldn't read"*) echo unreadable ;; *) echo "$1" ;; esac; }

staging "$new" "$new"
check "the commit on staging goes on" went-on "$(verdict "$(deploy "$new")")"
check "an older commit is refused" refused "$(verdict "$(deploy "$old")")"
staging "$old" "$new"
check "the old commit is refused while staging moves on" refused "$(verdict "$(deploy "$old")")"
check "the new one is refused until its update finishes" refused "$(verdict "$(deploy "$new")")"
staging "$old" "$old"
check "newest main is refused while staging is behind" refused "$(verdict "$(deploy)")"
check "the override goes on" went-on "$(verdict "$(ALLOW_UNSTAGED=1 deploy "$new")")"
: >"$t/state/good"
check "an empty answer is refused" refused "$(verdict "$(deploy "$old")")"
rm "$t/state/good"
check "no answer stops the deploy" unreadable "$(verdict "$(deploy "$old")")"

# The status file.
mkdir "$t/lib" "$t/run"; git clone -q --bare "$t/origin.git" "$t/state/repo.git"
for f in pack.sh install-release.sh staging/staging-update.sh staging/staging-status.sh; do cp "$t/repo/deploy/$f" "$t/lib/"; done
cp "$t/repo/deploy/instances/staging.conf" "$t/lib/"
status() { LIB=$t/lib OUT=$t/run/status bash "$root/deploy/staging/staging-status.sh"; }
field() { sed -n "s/^$1=//p" "$t/run/status"; }
staging "$new" "$new"; status
check "running the newest" "$new" "$(field running)"
check "not given up" 0 "$(field gave_up)"
check "every copy matches" "" "$(field stale)"
staging "$old" "$old"; echo "$new 2" >"$t/state/tries"; status
check "two tries is not giving up" 0 "$(field gave_up)"
echo "$new 3" >"$t/state/tries"; echo "# old copy" >>"$t/lib/pack.sh"; status
check "three tries is giving up" 1 "$(field gave_up)"
check "an old hand-placed copy is named" pack.sh "$(field stale)"
echo "$old 3" >"$t/state/tries"; status
check "tries on an older commit don't count" 0 "$(field gave_up)"
staging "$old" "$new"; status
check "an update cut short: the release in use is reported" "$new" "$(field running)"
check "readable by the monitor" 644 "$(stat -c %a "$t/run/status" 2>/dev/null || stat -f %Lp "$t/run/status")"

# The release tools themselves must be main's: an old checkout would skip checks added since.
staging "$new" "$new"
echo "# edited" >>"$t/repo/deploy/pack.sh"
check "edited tools are refused" old-tools "$(verdict "$(deploy "$new")")"
g checkout -q -- deploy; echo x >"$t/repo/deploy/stray.conf"
check "a stray file among the tools is refused" old-tools "$(verdict "$(deploy "$new")")"
g config status.showUntrackedFiles no
check "even when git is set to hide stray files" old-tools "$(verdict "$(deploy "$new")")"
g config --unset status.showUntrackedFiles
rm "$t/repo/deploy/stray.conf"
echo "# newer" >>"$t/repo/deploy/pack.sh"; g commit -qam three; g push -q origin main; g reset -q --hard "$new"
check "a checkout behind main is refused" old-tools "$(verdict "$(deploy "$new")")"
check "the staging override doesn't skip it" old-tools "$(verdict "$(ALLOW_UNSTAGED=1 deploy "$new")")"
g merge -q --ff-only origin/main
check "up to date again, the commit on staging goes on" went-on "$(verdict "$(deploy "$new")")"

echo "$ok passed, $bad failed"; [ "$bad" = 0 ]
