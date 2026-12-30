# church-system

Runs in a HITB Claude container (`hitb up`), with the repo at /workspace. Shared standards are in /standards and
the shared skills in ~/.claude/skills. This file and the repo's own docs take precedence over both on any conflict.

## Orientation

- **What this is:** [one paragraph: purpose, users, current state]
- **Stack:** [languages, frameworks, key dependencies]
- **Detail lives in:** [docs/ path, ADR folder, CONTEXT.md if present]

## Run it locally

- **App:** http://app:3000 (on the shared hitb-lgc network; the compose stack must be running).
- **Start the stack:** [command, run on the host]
- **Unit tests:** [command]
- **Browser and AXE tests:** [command], against http://app:3000. The repo's own webServer is not started in the container.

## Git

- Work on a branch. Never push to `main`; open a draft PR with `gh pr create --draft`.
- Commits end with the Co-Authored-By Claude trailer.
- Don't change repo settings, rulesets or workflow files.

## Staging first, then Gary promotes

Two copies of the site run on one server: **staging** and **live**. `main` is the only long-lived branch; there is no
staging branch. This is the company standard for every customer site.

1. **Merging to `main` puts a change on staging, by itself,** within a few minutes. Don't deploy to staging by hand.
2. **Gary looks at staging, behind its login, and says "promote".** Only then does a commit go live. A merge, a passing
   test run, or "deploy it" said about an earlier commit is not a promote. If it isn't clear, ask.
3. **Promote the exact commit Gary looked at:** `deploy/deploy.sh <ssh-host> <commit>`. Always name the commit: with none,
   the script takes the newest `main`, which may hold later work. Take a database backup first (`deploy/RESTORE.md`),
   because going back to an older release doesn't undo a database change.
4. **`deploy.sh` refuses a commit that staging isn't running.** Don't work round that. It usually means staging is stuck:
   find out why (`journalctl -u church-system-staging-update` on the server) and tell Gary.
5. **Changed `deploy/pack.sh`, `deploy/install-release.sh`, `deploy/instances/staging.conf` or a script in
   `deploy/staging/`?** The server runs its own reviewed copies, placed by hand, so staging can stop updating until they
   are copied again (`deploy/README.md`, Staging). Say so in the PR and to Gary.

`ALLOW_UNSTAGED=1` skips the check in 4. It is for a live site that is down and can't wait for staging, and needs Gary's
yes for that one deploy.

## Rules everywhere

- No secrets in files, commits or logs. Credentials come from environment variables.
- Values that could change (URLs, names, limits, copy, theme) come from config, not code.
- Lint and tests pass before a PR is opened.

## Ask before changing

- [Things this repo must not change without asking]
