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

## Rules everywhere

- No secrets in files, commits or logs. Credentials come from environment variables.
- Values that could change (URLs, names, limits, copy, theme) come from config, not code.
- Lint and tests pass before a PR is opened.

## Ask before changing

- [Things this repo must not change without asking]
