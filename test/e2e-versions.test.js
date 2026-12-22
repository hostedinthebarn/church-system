const test = require('node:test');
const assert = require('node:assert/strict');
const { wantedNodeMajor, nodeMismatch } = require('../e2e/versions');

test('reads the major version from .nvmrc forms', () => {
  assert.equal(wantedNodeMajor('22\n'), 22);
  assert.equal(wantedNodeMajor('v22.12.0'), 22);
  assert.throws(() => wantedNodeMajor('lts/*'));
});

test('a matching Node major passes, another fails', () => {
  assert.equal(nodeMismatch('22\n', 'v22.20.0'), null);
  assert.match(nodeMismatch('22\n', 'v20.11.1'), /wants 22\.x/);
  assert.match(nodeMismatch('22\n', 'v24.0.0'), /nvm use/);
});
