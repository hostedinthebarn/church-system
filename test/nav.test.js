// The site menu from the settings (LGC-142): what the page may draw.
const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveNav, isCurrent } = require('../lib/nav.js');

test('a page of the site, a typed path and an https address are links; the page wins over a typed address', () => {
  const menu = resolveNav([
    {
      label: 'About',
      _page: { slug: '/about' },
      url: '/ignored'
    },
    {
      label: 'Calendar',
      url: '/calendar'
    },
    {
      label: 'Elsewhere',
      url: 'https://elsewhere.test/x?y=1'
    }
  ]);
  assert.equal(resolveNav([ {
    label: 'Single',
    _page: { slug: '/one' }
  } ])[0].href, '/one');
  assert.deepEqual(resolveNav([ {
    label: 'None',
    _page: []
  } ]), []);
  assert.deepEqual(menu.map(item => [ item.label, item.href, item.external ]), [
    [ 'About', '/about', false ],
    [ 'Calendar', '/calendar', false ],
    [ 'Elsewhere', 'https://elsewhere.test/x?y=1', true ]
  ]);
});

test('anything that cannot be a link is dropped: other schemes, protocol-relative, backslashes, no label, deleted page', () => {
  const menu = resolveNav([
    {
      label: 'a',
      url: 'javascript:alert(1)'
    },
    {
      label: 'b',
      url: '//evil.test/x'
    },
    {
      label: 'c',
      url: '/a\\b'
    },
    {
      label: 'd',
      url: 'data:text/html,x'
    },
    {
      label: 'e',
      url: 'ftp://x.test'
    },
    {
      label: '',
      url: '/ok'
    },
    {
      label: 'f',
      url: ''
    },
    { label: 'g' },
    {
      label: 'h',
      _page: null
    },
    {
      label: 'i',
      _page: [ { slug: 'no-slash' } ]
    },
    {
      label: '  Kept  ',
      url: ' /kept '
    },
    null,
    'text'
  ].filter(item => item && typeof item === 'object'));
  assert.deepEqual(menu.map(item => item.label), [ 'Kept' ]);
  assert.deepEqual(resolveNav(null), []);
  assert.deepEqual(resolveNav('x'), []);
});

test('a heading keeps only its good pages, and goes when it has none', () => {
  const menu = resolveNav([
    {
      label: 'Ministries',
      children: [ {
        label: 'Youth',
        _page: { slug: '/youth' }
      }, {
        label: 'Bad',
        url: 'javascript:1'
      } ]
    },
    {
      label: 'Empty',
      children: [ {
        label: 'Bad',
        url: 'javascript:1'
      } ]
    },
    {
      label: 'Fallback',
      url: '/own',
      children: []
    }
  ]);
  assert.deepEqual(menu.map(item => item.label), [ 'Ministries', 'Fallback' ]);
  assert.deepEqual(menu[0].children.map(item => item.label), [ 'Youth' ]);
  assert.equal(menu[1].href, '/own');
});

test('the item for the current page, and the heading it is under, are marked; the home page only matches itself', () => {
  const items = [
    {
      label: 'Home',
      url: '/'
    },
    {
      label: 'Ministries',
      children: [ {
        label: 'Youth',
        url: '/youth'
      }, {
        label: 'Ext',
        url: 'https://x.test/youth'
      } ]
    }
  ];
  const at = here => resolveNav(items, here);
  assert.equal(at('/')[0].current, true);
  assert.equal(at('/youth')[0].current, false);
  assert.equal(at('/youth')[1].current, true);
  assert.equal(at('/youth')[1].children[0].current, true);
  assert.equal(at('/youth/deeper')[1].children[0].current, true);
  assert.equal(at('/youthful')[1].children[0].current, false);
  assert.equal(at('/youth')[1].children[1].current, false);
  assert.equal(isCurrent('/blog/post', '/blog'), true);
  assert.equal(isCurrent('/blogging', '/blog'), false);
  assert.equal(resolveNav(items)[1].current, false);
});
