# church-system

Runs in a HITB Claude container (`hitb up`), with the repo at /workspace. Shared standards are in /standards and
the shared skills in ~/.claude/skills. This file and the repo's own docs take precedence over both on any conflict.

## Orientation

- **What this is:** an open-source church website with a private members area: calendar, directory, serving roster,
  weekly bulletin and office task list. It is written for any church. The first is La Grange Church of Christ. Today it
  is a proof of concept on made-up data, and nothing holds real member information.
- **Who uses it:** visitors, signed-in members, and a small church office. Not technical people, many of them older.
- **Stack:** ApostropheCMS 4 on Node 22 (`.nvmrc`), MongoDB 8.0, Nunjucks templates, SCSS. Tests are Node's own runner
  and Playwright with AXE.
- **Where things are:** `modules/` (features), `lib/` (shared logic), `packages/` (pure logic with its own tests),
  `sites/<church>/` (one church's name, times, links and colors), `deploy/`, `dev/` (the local copy).
- **Detail lives in:** `README.md` (each feature, with its rules and task number), `docs/` (`docs/adr/` for decisions),
  `dev/README.md` (local copy), `deploy/README.md` (servers). Read the README section for a feature before changing it.

## Run it locally

- **App:** http://app:3000 (on the shared hitb-lgc network; the compose stack must be running).
- **Start the stack:** `hitb services up` on the Mac, from the repo root (it runs `npm run dev:up -- -d`). From inside
  the container, use the `hitb-services` skill to check it or start stopped services. The first start takes minutes.
- **Look at a change:** save the file and the app restarts itself. Admin sign-in and the demo members are in
  `dev/README.md`; sign-in links land in `/dev/outbox`, because the local copy sends no email.
- **No database needed:** `npm run lint`, `npm run test:unit`, `npm run test:packages`.
- **For the database and browser tests in the container**, set these first. Always name a test database: the tests
  write and delete, so never point them at `church-system-dev`.
  `export APOS_MONGODB_URI=mongodb://mongo:27017/church-system-test BULLETIN_PDF_CHANNEL=chromium PW_CHANNEL=chromium`
- **Database tests:** `npm run test:db` (about 2 minutes).
- **Browser and AXE tests:** `npm run test:e2e -- e2e/<name>.spec.js` for one file; leave the file off for all of them.
  They start their own copy of the app on port 3100 with their own database, not the one at http://app:3000. That is
  right for this repo, even though the container's general rule says otherwise.
- `npm test` runs everything. CI runs it on every pull request, and that run is the one that counts.
- Tests fail on missing packages? Run `npm ci` in the container.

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
4. **`deploy.sh` refuses a commit that staging isn't running,** or to run from a `deploy/` folder that differs from
   `main`'s (update the checkout first). Don't work round either. The first usually means staging is stuck:
   find out why (`journalctl -u church-system-staging-update` on the server) and tell Gary.
5. **Changed `deploy/pack.sh`, `deploy/install-release.sh`, `deploy/instances/staging.conf` or anything in
   `deploy/staging/`?** The server runs its own reviewed copies, placed by hand, so staging can stop updating until they
   are copied again (`deploy/README.md`, Staging). Say so in the PR and to Gary.

`ALLOW_UNSTAGED=1` skips the check in 4. It is for a live site that is down and can't wait for staging, and needs Gary's
yes for that one deploy.

## Rules everywhere

- No secrets in files, commits or logs. Credentials come from environment variables.
- Values that could change (URLs, names, limits, copy, theme) come from config, not code.
- Lint and tests pass before a PR is opened.

## Ask before changing

- Anything that goes live: see "Staging first" above.
- Who can see what: sign-in, roles, members-only pages, children's details, and the caching headers that keep members'
  pages private.
- The shape of stored records, or anything that changes or deletes existing ones.
- Email and Mailchimp: who can be sent to, and turning on real sending.
- What Claude may do through the site's MCP tools (`docs/mcp-tools.md`). It never signs off, prints or publishes.
- Adding a package, a paid service, or anything that sends data to another company.
- Real names, contact details or photos of church people never go in this repo, its tests or its pull requests. The
  church's logo doesn't either.
