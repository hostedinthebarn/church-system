// The Events block's pure helpers (LGC-141). No database needed.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  todayIn, windowEnd, whenText, blockCriteria
} = require('../lib/events-block.js');
const site = require('../sites/la-grange/config.js');

test('today is read in the site time zone, across the UTC-midnight edge', () => {
  // 7pm local on 2026-12-10 is already 2026-12-11 in UTC.
  const evening = new Date('2026-12-11T01:00:00Z');
  assert.equal(todayIn(site.timeZone, evening), '2026-12-10');
  assert.equal(todayIn('UTC', evening), '2026-12-11');
});

test('the window ends daysAhead after today', () => {
  assert.equal(windowEnd('2026-12-10', 30), '2027-01-09');
});

test('times move with the time zone from the config', () => {
  const piece = {
    start: new Date('2026-12-13T16:00:00Z'),
    end: new Date('2026-12-13T17:00:00Z')
  };
  const here = whenText(piece, 'en', site.timeZone);
  const elsewhere = whenText(piece, 'en', 'Asia/Tokyo');
  assert.notEqual(here, elsewhere);
  assert.match(elsewhere, /Monday, December 14, 2026/);
});

test('the criteria always keep members-only events out', () => {
  const criteria = blockCriteria({
    today: '2026-12-10',
    daysAhead: 30,
    group: '',
    includeRegular: true,
    includeCancelled: true
  });
  assert.deepEqual(criteria.$and[0], { publicEvent: { $ne: false } });
});

test('a group filter and regular-service rule are in the criteria', () => {
  const criteria = blockCriteria({
    today: '2026-12-10',
    daysAhead: 30,
    group: 'youth',
    includeRegular: false,
    includeCancelled: true
  });
  assert.ok(criteria.$and.some(c => c.forGroup === 'youth'));
  assert.ok(criteria.$and.some(c => c.$or && c.$or.some(o => o.regularService && o.regularService.$ne)));
});
