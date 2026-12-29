// The blog, the meta description and the editable site menu (LGC-218), against
// a real database and the real templates.
const test = require('node:test');
const assert = require('node:assert/strict');
const site = require('../sites/la-grange/config.js');
const { start, destroy } = require('./helpers.js');

let apos;
let req;
let blogPage;

const t = label => apos.modules['church-site'].translator('en')(label);
const DESCRIPTION = 'A made-up sentence for search engines.';

test.before(async () => {
  apos = await start({
    '@apostrophecms/page': {
      options: {
        types: [ {
          name: '@apostrophecms/home-page',
          label: 'Home'
        }, {
          name: 'content-page',
          label: 'Content page'
        }, {
          name: 'blog-page',
          label: 'Blog'
        } ]
      }
    }
  });
  req = apos.task.getReq();
  const home = await apos.page.find(req, { slug: '/' }).toObject();
  blogPage = await apos.page.insert(req, home._id, 'lastChild', {
    ...apos.modules['blog-page'].newInstance(),
    title: 'Blog index',
    slug: '/blog',
    visibility: 'public',
    metaDescription: 'The index description.'
  });
  await apos.page.insert(req, home._id, 'lastChild', {
    ...apos.modules['content-page'].newInstance(),
    title: 'Plain page',
    slug: '/plain',
    visibility: 'public'
  });
});
test.after(() => destroy(apos));

async function post(title, publishedAt, extra = {}) {
  return apos.modules.blog.insert(req, {
    ...apos.modules.blog.newInstance(),
    title,
    publishedAt,
    visibility: 'public',
    ...extra
  });
}

test('the types and fields exist, with a meta description on page and post', () => {
  assert.ok(apos.modules.blog);
  assert.ok(apos.modules['blog-page']);
  for (const mod of [ 'content-page', 'blog', 'blog-page' ]) {
    const field = apos.modules[mod].schema.find(f => f.name === 'metaDescription');
    assert.ok(field, mod);
  }
  const names = apos.modules.blog.schema.map(f => f.name);
  for (const n of [ 'title', 'slug', 'publishedAt', '_image', 'main', 'metaDescription' ]) {
    assert.ok(names.includes(n), n);
  }
});

test('the index lists posts newest first and each post opens with its description', async () => {
  await post('Older post', '2026-01-05');
  const newer = await post('Newer post', '2026-03-09', { metaDescription: DESCRIPTION });
  const list = await apos.http.get('/blog', { parse: false });
  assert.ok(list.indexOf('Newer post') > -1 && list.indexOf('Older post') > -1);
  assert.ok(list.indexOf('Newer post') < list.indexOf('Older post'), 'newest first');
  assert.match(list, /<meta name="description" content="The index description\.">/);
  assert.match(list, /<meta name="robots" content="noindex, nofollow">/);
  const html = await apos.http.get(`/blog/${newer.slug}`, { parse: false });
  assert.match(html, /<h1[^>]*>Newer post<\/h1>/);
  assert.ok(html.includes(`<meta name="description" content="${DESCRIPTION}">`));
  assert.match(html, /<meta name="robots" content="noindex, nofollow">/);
});

test('a post with no description, and a page with none, print no description tag', async () => {
  const bare = await post('Bare post', '2026-02-01');
  const html = await apos.http.get(`/blog/${bare.slug}`, { parse: false });
  assert.doesNotMatch(html, /<meta name="description"/);
  const plain = await apos.http.get('/plain', { parse: false });
  assert.doesNotMatch(plain, /<meta name="description"/);
});

test('the description is escaped', async () => {
  const evil = await post('Evil post', '2026-02-02', { metaDescription: '"><script>alert(1)</script>' });
  const html = await apos.http.get(`/blog/${evil.slug}`, { parse: false });
  assert.doesNotMatch(html, /<script>alert\(1\)/);
});

test('a fresh start seeds the menu on its own', async () => {
  const global = await apos.global.findGlobal(req);
  assert.deepEqual((global.siteMenu || []).map(i => i.label), site.menu.map(i => t(i.label)));
});

test('the menu is seeded from the site config on the existing global settings', async () => {
  // The global document was made before any menu existed: wipe the menu, seed.
  await apos.doc.db.updateMany({ type: '@apostrophecms/global' }, { $unset: { siteMenu: 1 } });
  const changed = await apos.modules['church-site'].seedSiteMenu();
  assert.ok(changed >= 1);
  const global = await apos.global.findGlobal(req);
  assert.deepEqual(global.siteMenu.map(i => i.label), site.menu.map(i => t(i.label)));
  assert.ok(global.siteMenu.every(i => i._id));
  assert.equal(global.siteMenu[0].label, 'Home', 'the English settings get English text, not a key');
  // A second run leaves a menu with entries alone.
  assert.equal(await apos.modules['church-site'].seedSiteMenu(), 0);
});

test('the header shows the saved menu, and an edit replaces the old links', async () => {
  let html = await apos.http.get('/plain', { parse: false });
  const nav = h => h.match(/<nav id="main-nav"[\s\S]*?<\/nav>/)[0];
  for (const entry of site.menu) {
    assert.ok(nav(html).includes(`>${t(entry.label)}`), entry.label);
  }
  assert.match(nav(html), new RegExp(`href="${site.currentSiteUrl}/hands-of-hope" rel="noopener"`));
  const global = await apos.global.findGlobal(req);
  await apos.global.update(req, {
    ...global,
    siteMenu: [
      {
        _id: apos.util.generateId(),
        metaType: 'arrayItem',
        scopedArrayName: 'siteMenu',
        label: 'My blog',
        url: '/blog'
      },
      {
        _id: apos.util.generateId(),
        metaType: 'arrayItem',
        scopedArrayName: 'siteMenu',
        label: 'Elsewhere',
        url: 'https://example.test/x'
      }
    ]
  });
  html = await apos.http.get('/blog', { parse: false });
  const menu = nav(html);
  assert.match(menu, /<a href="\/blog" aria-current="page">My blog<\/a>/);
  assert.match(menu, /href="https:\/\/example\.test\/x" rel="noopener">Elsewhere/);
  assert.doesNotMatch(menu, />Calendar</);
  assert.ok(blogPage._id);
});
