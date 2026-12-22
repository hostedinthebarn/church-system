import test from 'node:test';
import assert from 'node:assert/strict';

// A fresh copy of the module, so "not set yet" can be seen (the test clock
// has set the shared one).
const fresh = () => import(`../src/zone.js?copy=${Math.random()}`);

test('the zone must be set before use, and must be a real IANA name', async () => {
  const { setTimeZone, timeZone } = await fresh();
  assert.throws(() => timeZone(), /not set/);
  assert.throws(() => setTimeZone(''), /IANA name/);
  assert.throws(() => setTimeZone(undefined), /IANA name/);
  assert.throws(() => setTimeZone('Mars/Olympus_Mons'), /Not a time zone/);
  assert.throws(() => timeZone(), /not set/, 'a refused name sets nothing');
  setTimeZone('Pacific/Honolulu');
  assert.equal(timeZone(), 'Pacific/Honolulu');
});
