// The same rules on another church's clock (LGC-103): New York keeps DST on
// Chicago's dates an hour ahead; Honolulu has no DST at all.
import './clock.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { localToInstant, instantToLocal, offsetMinutes } from '../src/dates.js';
import { setTimeZone, timeZone } from '../src/zone.js';

const iso = ms => new Date(ms).toISOString();

test('an explicit zone wins over the configured one', () => {
  assert.equal(timeZone(), 'America/Chicago');
  assert.equal(iso(localToInstant('2026-07-05', '10:00', 'America/New_York')), '2026-07-05T14:00:00.000Z');
  assert.equal(iso(localToInstant('2026-07-05', '10:00')), '2026-07-05T15:00:00.000Z');
  assert.deepEqual(instantToLocal('2026-07-05T14:00:00Z', 'Pacific/Honolulu'), { date: '2026-07-05', time: '04:00' });
  assert.equal(offsetMinutes(Date.parse('2026-01-05T12:00:00Z'), 'Pacific/Honolulu'), -600);
});

test('New York: DST edges an hour ahead of Chicago', () => {
  setTimeZone('America/New_York');
  try {
    assert.equal(iso(localToInstant('2026-03-07', '10:00')), '2026-03-07T15:00:00.000Z');
    assert.equal(iso(localToInstant('2026-03-08', '10:00')), '2026-03-08T14:00:00.000Z');
    // The spring-forward gap lands an hour later; the autumn repeat takes the first.
    assert.equal(iso(localToInstant('2026-03-08', '02:30')), '2026-03-08T07:30:00.000Z');
    assert.equal(iso(localToInstant('2026-11-01', '01:30')), '2026-11-01T05:30:00.000Z');
    assert.deepEqual(instantToLocal('2026-11-01T06:30:00Z'), { date: '2026-11-01', time: '01:30' });
    assert.deepEqual(instantToLocal('2026-11-02T04:59:00Z'), { date: '2026-11-01', time: '23:59' });
  } finally {
    setTimeZone('America/Chicago');
  }
});

test('Honolulu: no DST, the same offset all year', () => {
  setTimeZone('Pacific/Honolulu');
  try {
    for (const date of [ '2026-01-15', '2026-03-08', '2026-07-04', '2026-11-01' ]) {
      assert.equal(iso(localToInstant(date, '10:00')), `${date}T20:00:00.000Z`, date);
    }
    assert.deepEqual(instantToLocal('2026-12-25T09:59:00Z'), { date: '2026-12-24', time: '23:59' });
  } finally {
    setTimeZone('America/Chicago');
  }
});
