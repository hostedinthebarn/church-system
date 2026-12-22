// Prints the Node, Chrome and Mongo versions an e2e run uses, and fails when
// Node's major version is not the one in .nvmrc (the one CI uses), so a run on
// the Mac, in CI and in the Worker's container means the same thing (LGC-197).
const fs = require('node:fs');
const path = require('node:path');

function wantedNodeMajor(nvmrcText) {
  const match = /^v?(\d+)/.exec(String(nvmrcText).trim());
  if (!match) {
    throw new Error(`.nvmrc must start with a Node major version, got "${String(nvmrcText).trim()}"`);
  }
  return Number(match[1]);
}

// Returns an error message, or null when the running Node matches.
function nodeMismatch(nvmrcText, runningVersion) {
  const wanted = wantedNodeMajor(nvmrcText);
  const running = Number(String(runningVersion).replace(/^v/, '').split('.')[0]);
  return running === wanted
    ? null
    : `Node ${runningVersion} is running, but .nvmrc wants ${wanted}.x (the version CI uses). ` +
      'Run `nvm use` or `fnm use`, then try again. See docs/e2e-versions.md.';
}

async function mongoVersion(uri) {
  const { MongoClient } = require('mongodb');
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  try {
    await client.connect();
    const info = await client.db('admin').command({ buildInfo: 1 });
    return info.version;
  } catch (e) {
    return `unavailable (${e.message})`;
  } finally {
    await client.close().catch(() => {});
  }
}

async function reportVersions({ chromeVersion, mongoUri }) {
  const nvmrc = fs.readFileSync(path.join(__dirname, '..', '.nvmrc'), 'utf8');
  const mismatch = nodeMismatch(nvmrc, process.version);
  console.log(
    `e2e versions: node ${process.version}, chrome ${chromeVersion}, ` +
    `mongo ${await mongoVersion(mongoUri)}, workers ${process.env.PW_WORKERS || 'config'}`
  );
  if (mismatch) {
    throw new Error(mismatch);
  }
}

module.exports = { wantedNodeMajor, nodeMismatch, reportVersions };
