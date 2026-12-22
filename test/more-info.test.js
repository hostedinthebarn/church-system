// The "More information" link on events (LGC-135): what's kept, what's refused.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizeMoreInfoUrl, isOwnSite, MAX_LENGTH
} = require('../lib/more-info.js');

test('a full http or https address is kept, trimmed', () => {
  assert.equal(normalizeMoreInfoUrl('  https://example.com/page  '), 'https://example.com/page');
  assert.equal(normalizeMoreInfoUrl('HTTP://Example.com/a?b=1#c'), 'http://example.com/a?b=1#c');
});

test('empty means no link', () => {
  for (const empty of [ undefined, null, '', '   ' ]) {
    assert.equal(normalizeMoreInfoUrl(empty), '');
  }
});

test('anything that isn\'t a full web address is refused, naming the field', () => {
  const bad = [
    'javascript:alert(1)', 'JaVaScRiPt:alert(1)', ' javascript:alert(1)',
    'data:text/html,hi', 'mailto:office@example.com', '//example.com/page',
    'example.com/page', 'ftp://example.com/file', 'https://', 'https://user:pass@example.com/',
    'https://user@example.com/', 'https://a:b@example.com/', 'https://:x@example.com/', 42, {}
  ];
  for (const value of bad) {
    assert.throws(() => normalizeMoreInfoUrl(value), err => err.name === 'invalid' && err.field === 'moreInfoUrl', String(value));
  }
  assert.throws(() => normalizeMoreInfoUrl(`https://example.com/${'a'.repeat(MAX_LENGTH)}`), /too long/);
});

test('own-site links are told apart from links out, by hostname only', () => {
  const origins = [ 'https://church.example', '', 'not a url', 'https://www.old-church.example' ];
  assert.equal(isOwnSite('https://church.example/events/x', origins), true);
  assert.equal(isOwnSite('http://CHURCH.example/x', origins), true);
  assert.equal(isOwnSite('https://www.old-church.example/about', origins), true);
  assert.equal(isOwnSite('https://church.example.evil.test/x', origins), false);
  assert.equal(isOwnSite('https://evil.test/?church.example', origins), false);
  assert.equal(isOwnSite('nonsense', origins), false);
  assert.equal(isOwnSite('https://church.example/', undefined), false);
});
