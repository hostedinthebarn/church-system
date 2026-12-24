// Runs `npm audit` and fails on any high or critical advisory, except those listed in audit-exceptions.json.
// An exception names one advisory and one package, says why, and expires: after its date the check fails again.
// It can't be more than MAX_DAYS ahead, so nobody can park an advisory for good. Anything unexpected fails.
// Usage: node scripts/ci/audit.js   (from the repo root; reads the lockfile, no npm ci)
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const MAX_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;
const BLOCKING = [ 'high', 'critical' ];
const FILE = path.join(__dirname, 'audit-exceptions.json');

// The advisories in an npm audit report, one entry each: { id, package, severity, title }.
function advisories(report) {
  if (!report || typeof report.vulnerabilities !== 'object' || report.vulnerabilities === null || !report.metadata) {
    throw new Error('npm audit gave no usable report');
  }
  const found = new Map();
  for (const entry of Object.values(report.vulnerabilities)) {
    for (const via of entry.via) {
      if (typeof via === 'object') {
        const id = String(via.url || '').split('/').pop() || String(via.source);
        found.set(`${id} ${via.name}`, {
          id,
          package: via.name,
          severity: via.severity,
          title: via.title
        });
      }
    }
  }
  return [ ...found.values() ];
}

function check(report, exceptions, now = Date.now()) {
  const problems = [];
  const excused = [];
  const live = exceptions.filter((e) => {
    const until = /^\d{4}-\d{2}-\d{2}$/.test(e.expires || '') ? Date.parse(`${e.expires}T23:59:59Z`) : NaN;
    if (!e.id || !e.package || !e.reason || Number.isNaN(until)) {
      problems.push(`An exception needs id, package, reason and expires (YYYY-MM-DD): ${JSON.stringify(e)}`);
      return false;
    }
    if (until - now > (MAX_DAYS + 1) * DAY) {
      problems.push(`The exception for ${e.id} expires more than ${MAX_DAYS} days from now (${e.expires})`);
      return false;
    }
    return until >= now;
  });
  const all = advisories(report);
  const blocking = all.filter((a) => BLOCKING.includes(a.severity));
  const { high = 0, critical = 0 } = report.metadata.vulnerabilities || {};
  if (high + critical > 0 && !blocking.length) {
    problems.push('npm audit counts high or critical packages but names no advisory for them');
  }
  for (const a of blocking) {
    const match = live.find((e) => e.id === a.id && e.package === a.package);
    if (match) {
      excused.push(`${a.id} ${a.package} until ${match.expires}: ${match.reason}`);
    } else {
      problems.push(`${a.severity}: ${a.id} ${a.package}: ${a.title}`);
    }
  }
  const unused = live.filter((e) => !all.some((a) => a.id === e.id && a.package === e.package))
    .map((e) => `${e.id} ${e.package} no longer applies: remove its exception`);
  return {
    problems,
    excused,
    unused
  };
}

function main() {
  const run = spawnSync('npm', [ 'audit', '--json' ], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024
  });
  let result;
  try {
    result = check(JSON.parse(run.stdout), JSON.parse(fs.readFileSync(FILE, 'utf8')));
  } catch (err) {
    console.log(`::error::The dependency audit couldn't run: ${err.message}`);
    process.exit(1);
  }
  result.excused.forEach((line) => console.log(`::warning::Excused for now: ${line}`));
  result.unused.forEach((line) => console.log(`::notice::${line}`));
  result.problems.forEach((line) => console.log(`::error::${line}`));
  if (result.problems.length) {
    process.exit(1);
  }
  console.log(`Dependency audit passed (${result.excused.length} excused).`);
}

if (require.main === module) {
  main();
}

module.exports = {
  advisories,
  check,
  MAX_DAYS
};
