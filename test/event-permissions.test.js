const test = require('node:test');
const assert = require('node:assert/strict');
const p = require('../lib/event-permissions.js');

const editor = p.actorFrom({ eventEditor: true });
const leader = p.actorFrom({ led: [ 'a' ] });
const leader2 = p.actorFrom({ led: [ 'a', 'b' ] });
const plain = p.actorFrom();

test('the office may do anything, a plain member nothing', () => {
  assert.equal(p.refusal(p.OFFICE, { regularService: true }, { regularService: true }), null);
  assert.ok(p.refusal(plain, null, { forGroup: '' }));
  assert.equal(p.canUseEditor(plain), false);
});

test('a member-editor: any event but a regular service; no group, delete or notice', () => {
  assert.equal(p.refusal(editor, null, { forGroup: '' }), null);
  assert.equal(p.refusal(editor, { forGroup: 'z' }, {
    forGroup: 'z',
    title: 'x'
  }), null);
  assert.ok(p.refusal(editor, { regularService: true }, { regularService: true }));
  assert.ok(p.refusal(editor, null, { regularService: true }));
  assert.ok(p.refusal(editor, null, { forGroup: 'a' }), 'not a leader');
  assert.ok(p.refusal(editor, { forGroup: 'z' }, { forGroup: 'a' }));
  assert.equal(p.canDeleteEvent(editor), false);
  assert.equal(p.canNotify(editor, { forGroup: 'a' }), false);
});

test('a leader: own group only, fixed, with a choice among several', () => {
  assert.equal(p.refusal(leader, null, { forGroup: 'a' }), null);
  assert.ok(p.refusal(leader, null, { forGroup: 'b' }));
  assert.ok(p.refusal(leader, null, { forGroup: '' }));
  assert.match(p.refusal(leader2, null, { forGroup: '' }), /Pick one/);
  assert.ok(p.refusal(leader, { forGroup: 'b' }, { forGroup: 'b' }));
  assert.ok(p.refusal(leader, { forGroup: 'a' }, { forGroup: 'b' }));
  assert.ok(p.refusal(leader, { forGroup: '' }, { forGroup: '' }), 'church-wide event');
  assert.equal(p.canNotify(leader, { forGroup: 'a' }), true);
  assert.equal(p.canNotify(leader, { forGroup: 'b' }), false);
});

test('neither role sets the Facebook post or archives', () => {
  for (const actor of [ editor, leader ]) {
    assert.ok(p.refusal(actor, {
      forGroup: 'a',
      notifyFacebook: true
    }, {
      forGroup: 'a',
      notifyFacebook: false
    }));
    assert.ok(p.refusal(actor, { forGroup: 'a' }, {
      forGroup: 'a',
      archived: true
    }));
    assert.equal(p.refusal(actor, { forGroup: 'a' }, {
      forGroup: 'a',
      publicEvent: true
    }), null);
  }
});

test('the group choices are the leader\'s own', () => {
  const groups = [ { id: 'a' }, { id: 'b' }, { id: 'c' } ];
  assert.deepEqual(p.groupChoices(leader2, groups).groups.map(g => g.id), [ 'a', 'b' ]);
  assert.equal(p.groupChoices(leader2, groups).none, false);
  assert.equal(p.groupChoices(p.OFFICE, groups).none, true);
});
