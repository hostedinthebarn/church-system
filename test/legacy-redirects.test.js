// Old addresses sent on with a 301 (LGC-195): matching, the query string, and
// refusing a bad config at start-up.
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildRedirects, redirectFor } = require('../lib/legacy-redirects.js');
const site = require('../sites/la-grange/config.js');

const map = buildRedirects([ { from: '/old-page', to: '/new/page' } ]);

test('an old path goes to its new one, with or without a slash, in any case, keeping the query', () => {
  assert.equal(redirectFor('/old-page', map), '/new/page');
  assert.equal(redirectFor('/old-page/', map), '/new/page');
  assert.equal(redirectFor('/OLD-Page', map), '/new/page');
  assert.equal(redirectFor('/old-page?a=1&b=2', map), '/new/page?a=1&b=2');
});

test('anything else is left alone', () => {
  for (const url of [ '/', '/old-page/child', '/old-pages', '/x/old-page', '', null ]) {
    assert.equal(redirectFor(url, map), null, String(url));
  }
  assert.equal(redirectFor('/old-page', buildRedirects(undefined)), null);
});

test('the target follows the config: nothing is written into the code', () => {
  const other = buildRedirects([ { from: '/old-page', to: '/somewhere/else' } ]);
  assert.equal(redirectFor('/old-page', other), '/somewhere/else');
});

test('a bad entry stops start-up: off-site, scheme-relative, blank or a loop', () => {
  const bad = [
    { from: '/a', to: 'https://elsewhere.example/' },
    { from: '/a', to: '//elsewhere.example/' },
    { from: 'a', to: '/b' },
    { from: '/a', to: '' },
    { from: '/a b', to: '/b' },
    { from: '/a/', to: '/A' },
    null
  ];
  for (const entry of bad) {
    assert.throws(() => buildRedirects([ entry ]), /legacyRedirects/, JSON.stringify(entry));
  }
});

test('this church retires its old /directory page to the members directory', () => {
  const ours = buildRedirects(site.legacyRedirects);
  assert.equal(redirectFor('/directory', ours), '/members/directory');
});
