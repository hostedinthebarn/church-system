// No test clock here: this file checks the zone before anything sets it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeZone, timeZone } from '../src/zone.js';

test('the zone must be set before use, and must be a real IANA name', () => {
  assert.throws(() => timeZone(), /not set/);
  assert.throws(() => setTimeZone(''), /IANA name/);
  assert.throws(() => setTimeZone(undefined), /IANA name/);
  assert.throws(() => setTimeZone('Mars/Olympus_Mons'), /Not a time zone/);
  assert.throws(() => timeZone(), /not set/, 'a refused name sets nothing');
  setTimeZone('Pacific/Honolulu');
  assert.equal(timeZone(), 'Pacific/Honolulu');
});
