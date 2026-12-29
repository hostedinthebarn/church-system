// Putting an import plan into the site (LGC-142), against a real database. The bundle is
// made up; its pictures are generated and written to a temporary folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { placeholderPng } = require('./png.js');
const { start, destroy } = require('./helpers.js');
const { convertBundle } = require('../lib/site-import.js');
const { applyPlan } = require('../lib/site-import-apply.js');
const fixture = require('../test/fixtures/site-bundle.js');

let apos;
let dir;
let plan;
let sizes = 100;

// Give every picture in the bundle a real file and its real checksum
function withFiles(bundle) {
  const seen = new Map();
  const walk = value => {
    if (Array.isArray(value)) {
      value.forEach(walk);
    } else if (value && typeof value === 'object') {
      if (typeof value.file === 'string' && value.file.startsWith('images/')) {
        if (!seen.has(value.file)) {
          sizes += 7;
          const bytes = placeholderPng(sizes, 80);
          fs.mkdirSync(path.join(dir, 'images'), { recursive: true });
          fs.writeFileSync(path.join(dir, value.file), bytes);
          seen.set(value.file, createHash('sha256').update(bytes).digest('hex'));
        }
        value.sha256 = seen.get(value.file);
      }
      Object.values(value).forEach(walk);
    }
  };
  walk(bundle);
  return bundle;
}

const imported = async () => (await apos.doc.db.distinct('aposDocId', {
  type: '@apostrophecms/image',
  slug: /^image-imported-/
}));
const run = (options = {}, thePlan = plan) => applyPlan(apos, thePlan, {
  bundleDir: dir,
  ...options
});

test.before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-import-'));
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
  plan = convertBundle(withFiles(fixture.bundle()), fixture.site);
});
test.after(async () => {
  await destroy(apos);
  fs.rmSync(dir, {
    recursive: true,
    force: true
  });
});

test('by default pages and posts are drafts: nothing shows until a person publishes', async () => {
  const small = {
    ...plan,
    pages: plan.pages.filter(entry => entry.slug === '/leaders').map(entry => ({
      ...entry,
      slug: '/draft-only'
    })),
    posts: [],
    pictures: []
  };
  const result = await run({}, small);
  assert.deepEqual(result.created, [ '/draft-only' ]);
  const draft = await apos.doc.db.findOne({
    slug: '/draft-only',
    aposMode: 'draft'
  });
  assert.equal(draft.type, 'content-page');
  assert.equal(await apos.doc.db.findOne({
    slug: '/draft-only',
    aposMode: 'published'
  }), null);
  await assert.rejects(apos.http.get('/draft-only', { parse: false }), { status: 404 });
});

test('with publish, the pages, the posts and the pictures are in the site and render', async () => {
  const result = await run({ publish: true });
  assert.deepEqual(result.failed, []);
  assert.equal(result.pictures, 7);
  assert.equal(result.created.length, plan.pages.length + plan.posts.length);
  assert.equal((await imported()).length, 7);

  const about = await apos.http.get('/about', { parse: false });
  assert.match(about, /<header class="content-page-hero" style="background-image: url\('[^']+banner[^']*'\)">\s*<h1 class="content-page-title">About us<\/h1>/);
  assert.match(about, /church-image-text church-image-text--left/);
  assert.ok(about.includes('alt="The group at the lake"'));
  assert.ok(about.includes('We meet on <strong>Sundays</strong>'));
  assert.match(about, /church-columns church-columns--three/);
  assert.ok(about.includes('<meta name="description" content="We meet on Sundays.'));

  const photos = await apos.http.get('/photos', { parse: false });
  assert.equal((photos.match(/class="church-picture"/g) || []).length, 3);
  assert.ok(photos.includes('alt="Photos, photo 1 of 3"') && photos.includes('alt="Picnic table"'));

  const leaders = await apos.http.get('/leaders', { parse: false });
  assert.match(leaders, /<h3>Ann Example<\/h3>\s*<p>Elder<\/p>/);

  const find = await apos.http.get('/find-us', { parse: false });
  // The map shows the church this site is for, from its config, not the typed address
  assert.match(find, /<iframe src="https:\/\/www\.openstreetmap\.org\/export\/embed\.html\?bbox=[^"]*marker=29\.908983%2C-96\.856752" title="Map to Example Fellowship"/);
  assert.ok(find.includes('destination=646%20E%20Hwy%2071%20Business'));
  const media = await apos.http.get('/media', { parse: false });
  assert.ok(media.includes('w.soundcloud.com/player/') && media.includes('youtube-nocookie.com/embed/OZ6ARcuD20A'));

  const blog = await apos.http.get('/blog', { parse: false });
  assert.ok(blog.indexOf('Newer: News &amp; Notes') < blog.indexOf('Older post'));
  assert.ok(blog.includes('<time datetime="2023-09-19">'));
  const post = await apos.http.get('/blog/older-post', { parse: false });
  assert.ok(post.includes('The first words of the older post.'));
  assert.ok(post.includes('<meta name="description" content="Earlier.">'));
  assert.equal(post.includes('class="church-picture"'), true);
});

test('a second run adds nothing: what is there, edited or not, is left alone', async () => {
  const about = await apos.doc.db.findOne({
    slug: '/about',
    aposMode: 'draft'
  });
  await apos.page.update(apos.task.getReq({ mode: 'draft' }), {
    ...(await apos.page.find(apos.task.getReq({ mode: 'draft' }), { slug: '/about' }).toObject()),
    title: 'About us, edited'
  });
  const before = await imported();
  const result = await run({ publish: true });
  assert.deepEqual(result.created, []);
  assert.equal(result.kept.length, plan.pages.length + plan.posts.length);
  assert.equal((await imported()).length, before.length);
  const after = await apos.doc.db.findOne({
    slug: '/about',
    aposMode: 'draft'
  });
  assert.equal(after.title, 'About us, edited');
  assert.equal(about.title, 'About us');
});

test('with replace, the page is put back to the import (for demo content only)', async () => {
  const result = await run({ replace: true });
  assert.ok(result.replaced.includes('/about'));
  assert.equal((await apos.doc.db.findOne({
    slug: '/about',
    aposMode: 'draft'
  })).title, 'About us');
  assert.equal((await imported()).length, 7);
});

test('the old menu becomes the site\'s menu once, and is never replaced unless asked', async () => {
  const menuPlan = {
    ...plan,
    nav: convertBundle(fixture.bundle(), fixture.site, { nav: fixture.siteNav() }).nav
  };
  const settings = async () => apos.doc.db.findOne({
    type: '@apostrophecms/global',
    aposMode: 'published'
  });
  assert.deepEqual((await settings()).navigation || [], []);
  const first = await run({ publish: true }, menuPlan);
  assert.ok(first.created.includes('the menu'));
  const saved = (await settings()).navigation;
  assert.deepEqual(saved.map(item => item.label), [ 'People', 'Media', 'Contact' ]);
  assert.deepEqual(saved[0].children.map(item => item.label), [ 'About us', 'Leaders' ]);
  assert.equal(saved[0].children[0].pageIds.length, 1);
  assert.equal(saved[2].url, '/contact');
  assert.equal(saved[1].children[3].url, 'https://elsewhere.example.test/');

  const html = await apos.http.get('/about', { parse: false });
  assert.match(html, /<details>\s*<summary class="has-current">People<\/summary>/);
  assert.match(html, /<a href="\/leaders">Leaders<\/a>/);

  // The office's own menu is not replaced by a later run
  const second = await run({ publish: true }, menuPlan);
  assert.ok(second.kept.includes('the menu'));
  const settingsDoc = await apos.global.findGlobal(apos.task.getReq({ mode: 'draft' }));
  const edited = await apos.global.update(apos.task.getReq({ mode: 'draft' }), {
    ...settingsDoc,
    navigation: [ {
      _id: apos.util.generateId(),
      label: 'Office\'s own',
      url: '/calendar',
      children: []
    } ]
  });
  await apos.global.publish(apos.task.getReq({ mode: 'draft' }), edited);
  const third = await run({ publish: true }, menuPlan);
  assert.ok(third.kept.includes('the menu'));
  assert.deepEqual((await settings()).navigation.map(item => item.label), [ 'Office\'s own' ]);
  const fourth = await run({
    publish: true,
    replace: true
  }, menuPlan);
  assert.ok(fourth.replaced.includes('the menu'));
  assert.deepEqual((await settings()).navigation.map(item => item.label), [ 'People', 'Media', 'Contact' ]);
});

test('a page whose address is another kind of page is refused, not overwritten', async () => {
  const req = apos.task.getReq({ mode: 'draft' });
  const home = await apos.page.find(req, { slug: '/' }).toObject();
  await apos.page.insert(req, home._id, 'lastChild', {
    ...apos.modules['church-site'].apos.modules['content-page'].newInstance(),
    title: 'Taken',
    slug: '/taken'
  });
  const result = await run({}, {
    ...plan,
    pages: [ {
      ...plan.pages[0],
      slug: '/taken',
      type: 'blog-page'
    } ],
    posts: [],
    pictures: []
  });
  assert.deepEqual(result.created, []);
  assert.match(result.failed[0], /^\/taken: already a content-page/);
});

test('a picture whose file is not the one scraped, or is outside the bundle, is refused; the page still imports', async () => {
  const good = plan.pictures[0];
  const result = await run({}, {
    ...plan,
    pages: [ {
      ...plan.pages.find(entry => entry.slug === '/photos'),
      slug: '/photos-two'
    } ],
    posts: [],
    pictures: [
      {
        ...good,
        sha256: 'f'.repeat(64)
      },
      {
        file: '../escape.png',
        sha256: 'e'.repeat(64),
        bytes: 1
      }
    ]
  });
  assert.deepEqual(result.created, [ '/photos-two' ]);
  assert.equal(result.failed.some(text => text.includes('is outside the bundle')), true);
  assert.equal(result.failed.some(text => text.includes('not the one the scrape recorded')), true);
  assert.equal(result.pictures, 0);
});
