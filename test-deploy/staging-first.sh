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
g() { git -C "$t/repo" -c user.name=t -c user.email=t@example.com "$@"; }
g add -A; g commit -qm one; old=$(g rev-parse --short=12 HEAD)
echo x >"$t/repo/x"; g add -A; g commit -qm two; new=$(g rev-parse --short=12 HEAD)
g remote add origin "$t/origin.git"; g push -q origin main

mkdir "$t/bin"
printf '#!/usr/bin/env bash\n[ "$2 $3" = "cat /var/lib/lgc-staging/good" ] && [ -f "$STAGED" ] && exec cat "$STAGED"\nexit 1\n' >"$t/bin/ssh"
printf '#!/usr/bin/env bash\nexit 1\n' >"$t/bin/scp"; chmod +x "$t/bin/"*
export STAGED=$t/staged
deploy() { (cd "$t/repo" && PATH="$t/bin:$PATH" bash deploy/deploy.sh host "$@" 2>&1) || true; }
verdict() { case $1 in *PACKED*) echo went-on ;; *"Staging comes first"*) echo refused ;; *"couldn't read"*) echo unreadable ;; *) echo "$1" ;; esac; }

echo "$new" >"$STAGED"
check "the commit on staging goes on" went-on "$(verdict "$(deploy "$new")")"
check "an older commit is refused" refused "$(verdict "$(deploy "$old")")"
echo "$old" >"$STAGED"
check "newest main is refused while staging is behind" refused "$(verdict "$(deploy)")"
check "the override goes on" went-on "$(verdict "$(ALLOW_UNSTAGED=1 deploy "$new")")"
: >"$STAGED"
check "an empty answer is refused" refused "$(verdict "$(deploy "$new")")"
rm "$STAGED"
check "no answer stops the deploy" unreadable "$(verdict "$(deploy "$new")")"

# The status file.
mkdir "$t/lib" "$t/state" "$t/run"; git clone -q --bare "$t/origin.git" "$t/state/repo.git"
for f in pack.sh install-release.sh staging/staging-update.sh staging/staging-status.sh; do cp "$t/repo/deploy/$f" "$t/lib/"; done
printf 'STATE_DIR=%s\nBRANCH=main\n' "$t/state" >"$t/lib/staging.conf"
status() { LIB=$t/lib OUT=$t/run/status bash "$root/deploy/staging/staging-status.sh"; }
field() { sed -n "s/^$1=//p" "$t/run/status"; }
echo "$new" >"$t/state/good"; status
check "running the newest" "$new" "$(field running)"
check "not given up" 0 "$(field gave_up)"
check "only the made-up conf differs" staging.conf "$(field stale)"
echo "$old" >"$t/state/good"; echo "$new 2" >"$t/state/tries"; status
check "two tries is not giving up" 0 "$(field gave_up)"
echo "$new 3" >"$t/state/tries"; echo "# old copy" >>"$t/lib/pack.sh"; status
check "three tries is giving up" 1 "$(field gave_up)"
check "an old hand-placed copy is named" "pack.sh staging.conf" "$(field stale)"
echo "$old 3" >"$t/state/tries"; status
check "tries on an older commit don't count" 0 "$(field gave_up)"
check "readable by the monitor" 644 "$(stat -c %a "$t/run/status" 2>/dev/null || stat -f %Lp "$t/run/status")"

echo "$ok passed, $bad failed"; [ "$bad" = 0 ]
