// The site menu (LGC-218): the config seeds it, unsafe links are never
// rendered, and the layout holds no hard-coded links.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const site = require('../sites/la-grange/config.js');
const {
  seedItems, menuItems, isCurrent, isSafeUrl
} = require('../lib/site-menu.js');

test('the seed comes from the site config; a legacy entry opens on the current site', () => {
  const items = seedItems(site);
  assert.equal(items.length, site.menu.length);
  for (const [ i, entry ] of site.menu.entries()) {
    assert.equal(items[i].label, entry.label);
    assert.equal(items[i].url, entry.legacy ? site.currentSiteUrl + entry.url : entry.url);
  }
});

test('a label that is an interface key is translated, plain text is kept', () => {
  const translate = label => label.startsWith('church:') ? `t(${label})` : label;
  const items = seedItems({
    menu: [ {
      label: 'church:home',
      url: '/'
    }, {
      label: 'Plain',
      url: '/p'
    } ]
  }, translate);
  assert.deepEqual(items.map(i => i.label), [ 't(church:home)', 'Plain' ]);
  assert.deepEqual(menuItems({}, {
    menu: [ {
      label: 'church:home',
      url: '/'
    } ]
  }, translate).map(i => i.label), [ 't(church:home)' ]);
});

test('another church supplies its own menu; none means no seed', () => {
  const other = {
    currentSiteUrl: 'https://old.example.test/',
    menu: [ {
      label: 'A',
      url: '/a'
    }, {
      label: 'B',
      url: '/b',
      legacy: true
    } ]
  };
  assert.deepEqual(seedItems(other), [ {
    label: 'A',
    url: '/a'
  }, {
    label: 'B',
    url: 'https://old.example.test/b'
  } ]);
  assert.deepEqual(seedItems({}), []);
  assert.deepEqual(menuItems({}, {}), []);
});

test('a saved menu wins; an empty or missing one falls back to the config', () => {
  const saved = {
    siteMenu: [ {
      label: 'Mine',
      url: '/mine'
    } ]
  };
  assert.deepEqual(menuItems(saved, site), [ {
    label: 'Mine',
    url: '/mine',
    external: false
  } ]);
  assert.equal(menuItems({ siteMenu: [] }, site).length, site.menu.length);
  assert.equal(menuItems(undefined, site).length, site.menu.length);
});

test('only paths, web, mail and phone links are rendered', () => {
  for (const ok of [ '/x', '/', 'https://a.test/x', 'http://a.test', 'mailto:a@b.test', 'tel:+15555550100' ]) {
    assert.ok(isSafeUrl(ok), ok);
  }
  for (const bad of [ 'javascript:alert(1)', '//evil.test', 'data:text/html,x', 'x', '', null, undefined ]) {
    assert.ok(!isSafeUrl(bad), String(bad));
  }
  const items = menuItems({
    siteMenu: [ {
      label: 'Bad',
      url: 'javascript:alert(1)'
    }, { label: 'NoUrl' }, {
      label: 'Ext',
      url: 'https://a.test'
    } ]
  }, site);
  assert.deepEqual(items, [ {
    label: 'Ext',
    url: 'https://a.test',
    external: true
  } ]);
});

test('the current entry: home only on home, others on their own path and below', () => {
  assert.ok(isCurrent('/', '/'));
  assert.ok(!isCurrent('/calendar', '/'));
  assert.ok(isCurrent('/calendar', '/calendar'));
  assert.ok(isCurrent('/calendar/subscribe', '/calendar'));
  assert.ok(!isCurrent('/calendars', '/calendar'));
  assert.ok(isCurrent('/blog/post', '/blog/'));
});

test('the layout lists no menu link itself and renders the meta description', () => {
  const layout = fs.readFileSync(path.join(__dirname, '..', 'modules/@apostrophecms/template/views/outerLayout.html'), 'utf8');
  assert.doesNotMatch(layout, /currentSiteUrl|hands-of-hope|\/sermons|our-mission/);
  assert.match(layout, /church-site'\]\.menu\(/);
  assert.match(layout, /<meta name="robots" content="noindex, nofollow">/);
  assert.match(layout, /<meta name="description" content="\{\{ metaDescription \}\}">/);
});

test('the settings form offers the menu with a safe-address pattern', () => {
  const global = require('../modules/@apostrophecms/global/index.js');
  const field = global.fields.add.siteMenu;
  assert.equal(field.type, 'array');
  assert.ok(field.fields.add.url.pattern);
  assert.ok(global.fields.group.menu.fields.includes('siteMenu'));
});
