const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseAuditQuery, auditCriteria, dayStart, escapeRegExp, PAGE_SIZE
} = require('../lib/audit-filter.js');

test('the query is cleaned: bad dates and pages are dropped', () => {
  assert.deepEqual(parseAuditQuery({}), {
    who: '', by: '', from: '', to: '', page: 1
  });
  const parsed = parseAuditQuery({
    who: '  Smith ', from: '2026-02-30', to: '2026-12-01', page: '3', by: ['x']
  });
  assert.equal(parsed.who, 'Smith');
  assert.equal(parsed.from, '');
  assert.equal(parsed.to, '2026-12-01');
  assert.equal(parsed.page, 3);
  assert.equal(parsed.by, '');
  assert.equal(parseAuditQuery({ page: '-4' }).page, 1);
  assert.equal(parseAuditQuery({ page: 'abc' }).page, 1);
  assert.ok(PAGE_SIZE > 0);
});

test('a day begins at local midnight, across winter and summer time', () => {
  assert.equal(dayStart('2026-12-01', 'America/Chicago').toISOString(), '2026-12-01T06:00:00.000Z');
  assert.equal(dayStart('2026-07-01', 'America/Chicago').toISOString(), '2026-07-01T05:00:00.000Z');
  // The day the clocks went forward (2026-03-08): midnight was still winter time.
  assert.equal(dayStart('2026-03-08', 'America/Chicago').toISOString(), '2026-03-08T06:00:00.000Z');
  assert.equal(dayStart('2026-03-09', 'America/Chicago').toISOString(), '2026-03-09T05:00:00.000Z');
  assert.equal(dayStart('2026-12-01', 'UTC').toISOString(), '2026-12-01T00:00:00.000Z');
});

test('criteria: who, by and a date range that includes the whole last day', () => {
  assert.deepEqual(auditCriteria(parseAuditQuery({}), { timeZone: 'UTC' }), {});
  const criteria = auditCriteria(
    parseAuditQuery({
      who: 'a.b', by: 'u1', from: '2026-12-01', to: '2026-12-02'
    }),
    { timeZone: 'America/Chicago', matchedIds: [ 'p1' ] }
  );
  assert.equal(criteria['by._id'], 'u1');
  assert.equal(criteria.at.$gte.toISOString(), '2026-12-01T06:00:00.000Z');
  assert.equal(criteria.at.$lt.toISOString(), '2026-12-03T06:00:00.000Z');
  assert.deepEqual(criteria.$or[0], { recordId: { $in: [ 'p1' ] } });
  assert.equal(criteria.$or[2].recordTitle.$regex, 'a\\.b');
  assert.equal(escapeRegExp('(x)'), '\\(x\\)');
});
