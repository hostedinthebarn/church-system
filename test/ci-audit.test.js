const test = require('node:test');
const assert = require('node:assert/strict');
const { check } = require('../scripts/ci/audit.js');

const NOW = Date.parse('2026-12-24T12:00:00Z');
const advisory = (id, name = 'domutils', severity = 'high') => ({
  url: `https://github.com/advisories/${id}`,
  name,
  severity,
  title: 'a problem'
});
const report = (...via) => ({
  vulnerabilities: {
    x: { via },
    dependant: { via: [ 'x' ] }
  },
  metadata: {
    vulnerabilities: {
      high: via.length,
      critical: 0
    }
  }
});
const exception = (extra = {}) => ({
  id: 'GHSA-a',
  package: 'domutils',
  expires: '2027-01-23',
  reason: 'no fix yet',
  ...extra
});

test('an advisory with a live exception passes and is reported', () => {
  const r = check(report(advisory('GHSA-a')), [ exception() ], NOW);
  assert.deepEqual(r.problems, []);
  assert.equal(r.excused.length, 1);
});

test('a new advisory fails, even in a package that has an exception', () => {
  const r = check(report(advisory('GHSA-a'), advisory('GHSA-b')), [ exception() ], NOW);
  assert.equal(r.problems.length, 1);
  assert.match(r.problems[0], /GHSA-b/);
});

test('the same advisory in another package, and a critical one, both fail', () => {
  assert.equal(check(report(advisory('GHSA-a', 'other')), [ exception() ], NOW).problems.length, 1);
  assert.equal(check(report(advisory('GHSA-c', 'domutils', 'critical')), [ exception() ], NOW).problems.length, 1);
});

test('an exception stops working the day after it expires', () => {
  const r = report(advisory('GHSA-a'));
  assert.equal(check(r, [ exception() ], Date.parse('2027-01-23T20:00:00Z')).problems.length, 0);
  assert.equal(check(r, [ exception() ], Date.parse('2027-01-24T00:00:01Z')).problems.length, 1);
});

test('an exception can\'t run past 30 days, or leave out its reason or date', () => {
  const clean = report();
  assert.equal(check(clean, [ exception({ expires: '2027-02-23' }) ], NOW).problems.length, 1);
  assert.equal(check(clean, [ exception({ reason: '' }) ], NOW).problems.length, 1);
  assert.equal(check(clean, [ exception({ expires: undefined }) ], NOW).problems.length, 1);
});

test('moderate advisories don\'t block, and an exception nobody needs is pointed out', () => {
  const moderate = report(advisory('GHSA-m', 'domutils', 'moderate'));
  assert.match(check(moderate, [], NOW).problems[0], /names no advisory/);
  moderate.metadata.vulnerabilities.high = 0;
  assert.deepEqual(check(moderate, [], NOW).problems, []);
  const quiet = check({
    vulnerabilities: {},
    metadata: {
      vulnerabilities: {
        high: 0,
        critical: 0
      }
    }
  }, [ exception() ], NOW);
  assert.deepEqual(quiet.problems, []);
  assert.equal(quiet.unused.length, 1);
});

test('a broken report is an error, not a pass', () => {
  assert.throws(() => check({ error: { code: 'ENOTFOUND' } }, [], NOW));
  assert.throws(() => check(null, [], NOW));
});
