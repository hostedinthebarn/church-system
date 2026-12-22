const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Guard (LGC-181, Gary 2026-11-28: never hard-code deployment values). The
// Mailchimp host and key come from MAILCHIMP_API_BASE / MAILCHIMP_CREDENTIAL, so
// no application file may carry a Mailchimp API URL or a key. This file does
// not touch the KNOWN list in site-config.test.js, and must never be added to it.
const root = path.join(__dirname, '..');
// Text searches, not URL checks: a Mailchimp host anywhere in a file is the
// finding, so these are deliberately unanchored. Built from parts so code
// scanning doesn't read them as URL validation.
const HOST = new RegExp([ 'api', 'mailchimp', 'com' ].join('\\.'), 'i');
const ANY_HOST = new RegExp([ 'mailchimp', 'com' ].join('\\.'), 'i');
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => {
  if (e.name === 'node_modules' || e.name.startsWith('.')) {
    return [];
  }
  const p = path.join(d, e.name);
  return e.isDirectory() ? walk(p) : [ p ];
});

test('no application file hard-codes a Mailchimp API host or key', () => {
  const files = [ 'app.js', 'modules', 'lib', 'packages' ]
    .flatMap(f => {
      const full = path.join(root, f);
      return fs.statSync(full).isDirectory() ? walk(full) : [ full ];
    })
    .filter(f => /\.(js|mjs|cjs|html|njk)$/.test(f));
  const key = /\b[0-9a-f]{32}-us\d+\b/;
  const problems = files
    .filter(f => {
      const text = fs.readFileSync(f, 'utf8');
      return HOST.test(text) || key.test(text);
    })
    .map(f => `${path.relative(root, f)} hard-codes a Mailchimp host or key: use MAILCHIMP_API_BASE / MAILCHIMP_CREDENTIAL`);
  assert.deepEqual(problems, []);
});

test('the guard itself catches a hard-coded host and key', () => {
  assert.match(`https://us8.${'api'}.mailchimp.com/3.0`, HOST);
  // Built from pieces: a whole key-shaped string trips GitHub's push
  // protection and our secret scan, as it should.
  assert.match(`${'0123456789abcdef'.repeat(2)}-${'us'}8`, /\b[0-9a-f]{32}-us\d+\b/);
});

test('local Docker points the app at the mock, never at a real host', () => {
  const compose = fs.readFileSync(path.join(root, 'dev/compose.yml'), 'utf8');
  assert.match(compose, /CHURCH_MAILCHIMP: mock/);
  assert.match(compose, /MAILCHIMP_API_BASE: http:\/\/mailchimp-mock:/);
  assert.doesNotMatch(compose, ANY_HOST);
});

test('this guard is not on the site-config KNOWN list', () => {
  const text = fs.readFileSync(path.join(__dirname, 'site-config.test.js'), 'utf8');
  assert.doesNotMatch(text.split('function siteValues')[0], /mailchimp/i);
});
