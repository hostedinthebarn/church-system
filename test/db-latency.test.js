const test = require('node:test');
const assert = require('node:assert/strict');
const { percentile, summarize } = require('../scripts/db-latency.js');

test('percentile picks the nearest-rank value', () => {
  const sorted = [ 1, 2, 3, 4, 5, 6, 7, 8, 9, 10 ];
  assert.equal(percentile(sorted, 50), 5);
  assert.equal(percentile(sorted, 95), 10);
  assert.equal(percentile([ 7 ], 95), 7);
  assert.ok(Number.isNaN(percentile([], 50)));
});

test('summarize sorts first and reports min, median, p95, max', () => {
  const result = summarize([ 5, 1, 3, 2, 4 ]);
  assert.deepEqual(result, {
    count: 5,
    min: 1,
    median: 3,
    p95: 5,
    max: 5
  });
});
