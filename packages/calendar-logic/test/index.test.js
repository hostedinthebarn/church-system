import './clock.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as api from '../src/index.js';

test('public API', () => {
  for (const name of ['expandRule', 'nthWeekdayOfMonth', 'occurrencesToChange', 'topUp',
    'announceFrom', 'bulletinEvents', 'facebookAction', 'localToInstant', 'instantToLocal',
    'offsetMinutes', 'toMs', 'setTimeZone', 'timeZone']) {
    assert.equal(typeof api[name], 'function', name);
  }
  assert.equal('TZ' in api, false, 'no zone constant: it comes from the site config');
  assert.equal(api.timeZone(), 'America/Chicago', 'the test clock');
});
