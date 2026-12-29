const test = require('node:test');
const assert = require('node:assert/strict');
const {
  unguardedTypes, setupProblems, PUBLIC_TYPES
} = require('../lib/mcp-guard.js');

const guarded = { options: { viewRole: 'admin' } };
const open = { options: { viewRole: false } };

const good = {
  managers: {
    person: guarded,
    household: guarded,
    'content-page': open,
    '@apostrophecms/image': open
  },
  production: true,
  contributorCap: true,
  keyCount: 0,
  canPublish: false
};

test('a church type that is not admin-only to view is named', () => {
  assert.deepEqual(unguardedTypes({
    person: guarded,
    note: open,
    other: { options: {} }
  }), [ 'note', 'other' ]);
});

test('Apostrophe\'s own types and the public list are left alone', () => {
  assert.deepEqual(unguardedTypes({
    '@apostrophecms/image': open,
    '@apostrophecms/event': open,
    'content-page': open
  }), []);
  assert.deepEqual(PUBLIC_TYPES, [ 'content-page', 'blog-page', 'blog-post' ]);
  assert.deepEqual(unguardedTypes({ gallery: open }, [ 'gallery' ]), []);
});

test('nothing is wrong with the church\'s setup as it should be', () => {
  assert.deepEqual(setupProblems(good), []);
});

test('a type without viewRole stops the server in every environment', () => {
  for (const production of [ true, false ]) {
    const problems = setupProblems({
      ...good,
      production,
      managers: {
        ...good.managers,
        leaky: open
      }
    });
    assert.equal(problems.length, 1);
    assert.match(problems[0], /leaky/);
  }
});

test('in production the cap, no API keys and no publishing are required', () => {
  assert.match(setupProblems({
    ...good,
    contributorCap: false
  }).join(' '), /cap is off/);
  assert.match(setupProblems({
    ...good,
    keyCount: 1
  }).join(' '), /access keys/);
  assert.match(setupProblems({
    ...good,
    canPublish: true
  }).join(' '), /publishMcp: false/);
  assert.equal(setupProblems({
    ...good,
    contributorCap: false,
    keyCount: 2,
    canPublish: true
  }).length, 3);
});

test('outside production, tests and local work may use keys and switch the cap off', () => {
  assert.deepEqual(setupProblems({
    ...good,
    production: false,
    contributorCap: false,
    keyCount: 2,
    canPublish: true
  }), []);
});
