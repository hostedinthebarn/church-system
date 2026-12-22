// Social, podcast and Give links (LGC-194): each comes from the site settings,
// else the site config, and a missing one is left out. The URLs themselves are
// never typed here: they are read from the site config or made up from parts.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const site = require('../sites/la-grange/config.js');
const mod = require('../modules/church-site/index.js');

const info = (settings, siteOption = site) => mod.methods({ options: { site: siteOption } }).info(settings);
const bare = {
  name: 'Test church',
  contact: {}
};
const keys = i => i.social.map(item => item.key);

test('with no settings every link comes from the site config', () => {
  const i = info({});
  assert.deepEqual(keys(i), [ 'facebook', 'instagram', 'youtube', 'podcast' ]);
  assert.equal(i.giveUrl, site.giveUrl);
  assert.equal(i.podcastUrl, site.podcastUrl);
});

test('the office settings override the config, podcast included', () => {
  const set = {
    facebookUrl: 'https://example.test/fb',
    instagramUrl: 'https://example.test/ig',
    youtubeUrl: 'https://example.test/yt',
    podcastUrl: 'https://example.test/pod',
    giveUrl: 'https://example.test/give'
  };
  const i = info(set);
  assert.deepEqual(i.social.map(item => item.url), [ set.facebookUrl, set.instagramUrl, set.youtubeUrl, set.podcastUrl ]);
  assert.equal(i.podcastUrl, set.podcastUrl);
  assert.equal(i.giveUrl, set.giveUrl);
});

test('a link set nowhere is left out', () => {
  const i = info({}, bare);
  assert.deepEqual(i.social, []);
  assert.equal(i.giveUrl, '');
  assert.equal(i.podcastUrl, '');
  const some = info({ podcastUrl: 'https://example.test/pod' }, bare);
  assert.deepEqual(keys(some), [ 'podcast' ]);
});

test('the settings form offers every link, and the templates hide empty ones', () => {
  const root = path.join(__dirname, '..');
  const global = fs.readFileSync(path.join(root, 'modules/@apostrophecms/global/index.js'), 'utf8');
  for (const f of [ 'giveUrl', 'facebookUrl', 'instagramUrl', 'youtubeUrl', 'podcastUrl' ]) {
    assert.match(global, new RegExp(`\\b${f}: \\{`), `${f} is a setting`);
    assert.match(global, new RegExp(`'${f}'`), `${f} is in the details group`);
  }
  const layout = fs.readFileSync(path.join(root, 'modules/@apostrophecms/template/views/outerLayout.html'), 'utf8');
  assert.match(layout, /\{% if info\.giveUrl %\}<li class="nav-give">/);
  const footer = fs.readFileSync(path.join(root, 'modules/church-site/views/_site-footer.html'), 'utf8');
  assert.match(footer, /\{% if info\.giveUrl %\}/);
  assert.match(footer, /\{% if info\.social\.length %\}/);
});
