const test = require('node:test');
const assert = require('node:assert/strict');
const { summarize } = require('../lib/role-change.js');

test('one email for a series: the changes once, the count of records', () => {
  const change = [ {
    field: 'place',
    old: 'Hall',
    new: 'Chapel'
  }, {
    field: 'slug',
    old: 'a',
    new: 'b'
  } ];
  const out = summarize([
    {
      action: 'update',
      title: 'Class',
      startDate: '2031-01-01',
      changes: change
    },
    {
      action: 'update',
      title: 'Class',
      startDate: '2031-01-08',
      changes: change
    }
  ]);
  assert.equal(out.count, 2);
  assert.deepEqual(out.lines, [ 'Place: Hall → Chapel' ]);
  assert.equal(out.action, 'update');
});

test('a cancel is called a cancel, and group ids show as names', () => {
  const out = summarize([ {
    action: 'cancel',
    title: 'T',
    startDate: 'd',
    changes: [ {
      field: 'forGroup',
      old: '',
      new: 'g1'
    } ]
  } ], new Map([ [ 'g1', 'Men' ] ]));
  assert.equal(out.action, 'cancel');
  assert.deepEqual(out.lines, [ 'For group: (empty) → Men' ]);
});
