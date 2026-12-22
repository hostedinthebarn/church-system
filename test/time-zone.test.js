// LGC-103: the church's clock comes from the site config, and lib/ follows
// it. A second zone (New York: DST on the same dates, an hour ahead;
// Honolulu: no DST) gives that zone's feed header, offsets and Sunday.
const test = require('node:test');
const assert = require('node:assert/strict');
const { setTimeZone, timeZone } = require('../lib/time-zone.js');
const { buildFeed } = require('../lib/ical.js');
const { localIso } = require('../lib/jsonld.js');
const { bulletinSunday } = require('../lib/rules.js');
const { formatDate } = require('../lib/dates.js');
const site = require('../sites/la-grange/config.js');

function inZone(zone, fn) {
  const was = timeZone();
  setTimeZone(zone);
  try {
    return fn();
  } finally {
    setTimeZone(was);
  }
}

test('the unit tests run on the site config\'s zone', () => {
  assert.equal(timeZone(), site.timeZone);
});

test('an unknown zone is refused and the old one kept', () => {
  const was = timeZone();
  assert.throws(() => setTimeZone('Not/A_Zone'), /Not a time zone/);
  assert.equal(timeZone(), was);
});

test('the iCal feed names the configured zone', () => {
  const feed = zone => inZone(zone, () => buildFeed({ name: 'C', host: 'example.org', events: [], now: new Date('2026-12-01T00:00:00Z') }));
  assert.match(feed('America/New_York'), /X-WR-TIMEZONE:America\/New_York\r\n/);
  assert.match(feed('Pacific/Honolulu'), /X-WR-TIMEZONE:Pacific\/Honolulu\r\n/);
});

test('JSON-LD times carry the configured zone\'s offset, across DST', () => {
  inZone('America/New_York', () => {
    assert.equal(localIso('2026-03-07T17:00:00Z'), '2026-03-07T12:00:00-05:00');
    assert.equal(localIso('2026-03-08T16:00:00Z'), '2026-03-08T12:00:00-04:00');
    assert.equal(localIso('2026-11-01T17:00:00Z'), '2026-11-01T12:00:00-05:00');
  });
  inZone('Pacific/Honolulu', () => {
    assert.equal(localIso('2026-03-08T22:00:00Z'), '2026-03-08T12:00:00-10:00');
    assert.equal(localIso('2026-07-04T22:00:00Z'), '2026-07-04T12:00:00-10:00');
  });
});

test('the bulletin Sunday and dates follow the configured zone', () => {
  // Sunday 2026-12-06 04:30 UTC: still Saturday night in Honolulu, Sunday in New York.
  const now = new Date('2026-12-06T04:30:00Z');
  assert.equal(inZone('America/New_York', () => bulletinSunday(now)), '2026-12-06');
  assert.equal(inZone('Pacific/Honolulu', () => bulletinSunday(now)), '2026-12-06');
  const lateSunday = new Date('2026-12-07T06:00:00Z');
  assert.equal(inZone('America/New_York', () => bulletinSunday(lateSunday)), '2026-12-13', 'Monday in New York');
  assert.equal(inZone('Pacific/Honolulu', () => bulletinSunday(lateSunday)), '2026-12-06', 'still Sunday in Honolulu');
  assert.equal(inZone('Pacific/Honolulu', () => formatDate('2026-12-07T04:30:00Z', 'medium', 'en')), 'Sun, Dec 6, 2026');
});
