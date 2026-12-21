# Running the e2e suite the same way everywhere

The suite should mean the same on the Mac, in CI and in the Worker's container.
CI uses Node 22 (`node-version: 22` in `.github/workflows/ci.yml`), Google Chrome
from the runner image, and `mongo:8.0`. `.nvmrc` and `engines` in `package.json`
say the same about Node. The global setup prints the versions at the start of
every run and stops the run if Node's major version differs from `.nvmrc`:

    e2e versions: node v22.20.0, chrome 157.0.8103.78, mongo 8.0.x, workers config

## On the Mac

1. Node: `nvm install && nvm use` (reads `.nvmrc`), or `fnm use --install-if-missing`.
2. `npm ci`.
3. Mongo 8.0 on localhost, for example `docker run -d --name church-mongo -p 27017:27017 mongo:8.0`.
   Then `export APOS_MONGODB_URI=mongodb://localhost:27017/dev`. The suite uses its own
   `church-system-e2e` database on that server, never the one named in the variable.
4. Chrome: install Google Chrome. The config uses `channel: 'chrome'`, as CI does.
   Without Chrome, `npx playwright install chromium` and `PW_CHANNEL=chromium`
   (the version line will then show Chromium's, which is not CI's).
5. Run with one worker: `npx playwright test --workers=1`. Agents' containers fall over
   with more (GEN-240), and one worker removes load as a variable when chasing flakes.
   To repeat one spec: `npx playwright test e2e/admin-keyboard.spec.js --repeat-each=10 --workers=1 --retries=0 --trace=retain-on-failure`.

Only one run at a time: the app uses port 3100 (`E2E_PORT`) and one database.

## What the check does and doesn't pin

- Node: major version must match `.nvmrc`, else the run fails.
- Chrome and Mongo: printed only. CI's Chrome is whatever the runner image has,
  so it can't be pinned from here; compare the printed line between runs.
