// The content page's gallery, video, map, audio and list blocks, the blog and the
// page description (LGC-142), against a real database. Pictures are generated.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { placeholderPng } = require('./png.js');
const { start, destroy } = require('./helpers.js');

let apos;
let req;
let dir;
let image;

const widget = (type, extra = {}) => ({
  metaType: 'widget',
  type,
  _id: apos.util.generateId(),
  ...extra
});
const area = items => ({
  metaType: 'area',
  _id: apos.util.generateId(),
  items
});

test.before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'content-blocks-'));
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
  const file = path.join(dir, 'pic.png');
  fs.writeFileSync(file, placeholderPng(800, 600));
  const attachment = await apos.attachment.insert(req, {
    name: 'pic.png',
    path: file
  });
  image = await apos.image.insert(req, {
    ...apos.image.newInstance(),
    title: 'Test picture',
    attachment
  });
});
test.after(async () => {
  await destroy(apos);
  fs.rmSync(dir, {
    recursive: true,
    force: true
  });
});

async function makePage(type, slug, extra) {
  const home = await apos.page.find(req, { slug: '/' }).toObject();
  return apos.page.insert(req, home._id, 'lastChild', {
    ...apos.modules[type].newInstance(),
    title: 'Test page',
    slug,
    visibility: 'public',
    ...extra
  });
}

test('every new block is offered on a content page, in a section and in columns', () => {
  const names = [ 'church-gallery', 'church-video', 'church-map', 'church-audio', 'church-cards', 'email-signup', 'church-events' ];
  const main = apos.modules['content-page'].schema.find(f => f.name === 'main').options.widgets;
  const section = apos.modules['church-section-widget'].schema.find(f => f.name === 'content').options.widgets;
  const columns = apos.modules['church-columns-widget'].schema.find(f => f.name === 'col1').options.widgets;
  for (const name of names) {
    assert.ok(name in section, `section: ${name}`);
    assert.ok(name in columns, `columns: ${name}`);
  }
  assert.ok('church-section' in main);
});

test('the gallery, video, map, audio and list blocks render, save and re-render', async () => {
  const item = (alt, caption) => ({
    _id: apos.util.generateId(),
    imageIds: [ image.aposDocId ],
    _image: [ image ],
    decorative: false,
    alt,
    caption
  });
  const page = await makePage('content-page', '/test-embeds', {
    main: area([
      widget('church-gallery', {
        heading: 'Gallery heading',
        items: [ item('First photo', 'First caption'), item('Second photo', '') ]
      }),
      widget('church-video', {
        url: 'https://www.youtube.com/watch?v=OZ6ARcuD20A',
        videoTitle: 'Test video',
        caption: 'Video caption'
      }),
      widget('church-map', {
        mapTitle: 'Test map',
        zoom: 'close'
      }),
      widget('church-audio', {
        url: 'https://soundcloud.com/a-user/sets/a-set',
        audioTitle: 'Test audio'
      }),
      widget('church-cards', {
        heading: 'Cards heading',
        items: [ {
          _id: apos.util.generateId(),
          title: 'Card one',
          text: 'Card one text'
        }, {
          _id: apos.util.generateId(),
          title: 'Card two',
          text: ''
        } ]
      })
    ])
  });
  assert.ok(page._id);
  for (let i = 0; i < 2; i++) {
    const html = await apos.http.get('/test-embeds', { parse: false });
    assert.match(html, /<h2 id="gallery-[^"]+">Gallery heading<\/h2>/);
    assert.equal((html.match(/class="church-picture"/g) || []).length, 2);
    assert.ok(html.includes('alt="First photo"') && html.includes('alt="Second photo"'));
    assert.ok(html.includes('<figcaption>First caption</figcaption>'));
    assert.match(html, /<iframe src="https:\/\/www\.youtube-nocookie\.com\/embed\/OZ6ARcuD20A" title="Test video"/);
    assert.ok(html.includes('Video caption'));
    // The map is the church's own, from the site config: the editor types no place
    assert.match(html, /<iframe src="https:\/\/www\.openstreetmap\.org\/export\/embed\.html\?bbox=[^"]*&amp;layer=mapnik&amp;marker=29\.908983%2C-96\.856752" title="Test map"/);
    assert.ok(html.includes('church-map-address">646 E Hwy 71 Business, La Grange, TX 78945<'));
    assert.match(html, /<a class="btn" href="https:\/\/www\.google\.com\/maps\/dir\/\?api=1&amp;destination=646%20E%20Hwy%2071%20Business%2C%20La%20Grange%2C%20TX%2078945" rel="noopener" target="_blank">Get directions/);
    assert.match(html, /<iframe src="https:\/\/w\.soundcloud\.com\/player\/\?url=https%3A%2F%2Fsoundcloud\.com%2Fa-user%2Fsets%2Fa-set&amp;visual=true" title="Test audio"/);
    assert.match(html, /<h3>Card one<\/h3>\s*<p>Card one text<\/p>/);
    assert.match(html, /<h3>Card two<\/h3>\s*<\/li>/);
  }
});

test('a video or audio address from another site draws no frame, and tells only signed-in editors', async () => {
  await makePage('content-page', '/test-bad-embeds', {
    main: area([
      widget('church-video', {
        url: 'https://evil.example/watch?v=OZ6ARcuD20A',
        videoTitle: 'Bad video'
      }),
      widget('church-audio', {
        url: 'https://evil.example/a/b',
        audioTitle: 'Bad audio'
      })
    ])
  });
  const html = await apos.http.get('/test-bad-embeds', { parse: false });
  assert.equal(html.includes('<iframe'), false);
  assert.equal(html.includes('evil.example'), false);
  assert.equal(html.includes('church-embed-problem'), false);
});

test('the map takes its place from the site settings, else the config, else shows only the address and directions', async () => {
  await makePage('content-page', '/test-map', {
    main: area([ widget('church-map', { mapTitle: 'Where we are' }) ])
  });
  const site = apos.modules['church-site'];
  const was = site.options.site;
  const global = await apos.global.findGlobal(apos.task.getReq());
  try {
    // Settings win over the config
    await apos.doc.db.updateOne({ _id: global._id }, { $set: {
      latitude: 30.5,
      longitude: -96.25
    } });
    let html = await apos.http.get('/test-map', { parse: false });
    assert.ok(html.includes('marker=30.500000%2C-96.250000'), 'the settings\' coordinates');
    // Neither settings nor config: no frame, but the address and the directions still show
    await apos.doc.db.updateOne({ _id: global._id }, { $unset: {
      latitude: '',
      longitude: ''
    } });
    site.options.site = {
      ...was,
      geo: undefined
    };
    html = await apos.http.get('/test-map', { parse: false });
    assert.equal(html.includes('<iframe'), false);
    assert.ok(html.includes('Get directions'));
    assert.ok(html.includes('church-map-address'));
    // Nothing at all to show
    site.options.site = {
      ...was,
      geo: undefined,
      address: ''
    };
    html = await apos.http.get('/test-map', { parse: false });
    assert.equal(html.includes('church-embed--map'), false);
  } finally {
    site.options.site = was;
    await apos.doc.db.updateOne({ _id: global._id }, { $unset: {
      latitude: '',
      longitude: ''
    } });
  }
});

test('alt text is required on every gallery picture unless it is marked decorative', async () => {
  const schema = apos.modules['church-gallery-widget'].schema;
  const items = schema.find(f => f.name === 'items');
  const alt = items.schema.find(f => f.name === 'alt');
  assert.equal(alt.required, true);
  assert.deepEqual(alt.if, { decorative: false });
  const convert = items => apos.schema.convert(req, schema, { items }, {}).then(() => 'ok', () => 'error');
  assert.equal(await convert([ {
    imageIds: [ image.aposDocId ],
    decorative: false,
    alt: ''
  } ]), 'error');
  assert.equal(await convert([ {
    imageIds: [ image.aposDocId ],
    decorative: false,
    alt: 'A real description'
  } ]), 'ok');
});

test('the page description is in the page head, and absent when empty', async () => {
  await makePage('content-page', '/test-described', {
    metaDescription: 'What this page is, for search results.',
    main: area([])
  });
  await makePage('content-page', '/test-undescribed', { main: area([]) });
  const described = await apos.http.get('/test-described', { parse: false });
  assert.ok(described.includes('<meta name="description" content="What this page is, for search results.">'));
  const plain = await apos.http.get('/test-undescribed', { parse: false });
  assert.equal(plain.includes('name="description"'), false);
});

test('the blog lists posts newest first, each post has its own page, and its summary is the description', async () => {
  const blog = await makePage('blog-page', '/blog', {
    title: 'Blog',
    type: 'blog-page'
  });
  assert.ok(blog._id);
  const post = (title, publishedOn, summary) => apos.modules['blog-post'].insert(req, {
    ...apos.modules['blog-post'].newInstance(),
    title,
    publishedOn,
    summary,
    visibility: 'public',
    body: area([ widget('@apostrophecms/rich-text', { content: `<p>Body of ${title}</p>` }) ])
  });
  await post('Older post', '2023-09-19', 'About the older post.');
  await post('Newer post', '2024-03-02', 'About the newer post.');
  const list = await apos.http.get('/blog', { parse: false });
  assert.ok(list.indexOf('Newer post') < list.indexOf('Older post'));
  assert.ok(list.includes('About the older post.'));
  assert.ok(list.includes('<time datetime="2024-03-02">'));
  assert.ok(list.includes('href="/blog/newer-post"'));
  const page = await apos.http.get('/blog/older-post', { parse: false });
  assert.ok(page.includes('Body of Older post'));
  assert.ok(page.includes('<meta name="description" content="About the older post.">'));
  assert.ok(page.includes('<time datetime="2023-09-19">'));
});

test('a blog post needs a title and a date, and takes only the blocks a post should have', async () => {
  const schema = apos.modules['blog-post'].schema;
  assert.equal(schema.find(f => f.name === 'publishedOn').required, true);
  const body = schema.find(f => f.name === 'body').options.widgets;
  assert.deepEqual(Object.keys(body).sort(), [ '@apostrophecms/rich-text', 'church-button', 'church-divider', 'church-gallery', 'church-image', 'church-video' ]);
});

test('no new block or blog code holds a church value: no URL literal outside lib/embeds.js, no place name', () => {
  const root = path.join(__dirname, '..', 'modules');
  const files = [];
  for (const m of fs.readdirSync(root).filter(n => /^church-(gallery|video|map|audio|cards)-widget$|^blog-(post|page)$/.test(n))) {
    const walk = d => fs.readdirSync(d, { withFileTypes: true }).forEach(e => {
      const f = path.join(d, e.name);
      e.isDirectory() ? walk(f) : files.push(f);
    });
    walk(path.join(root, m));
  }
  assert.ok(files.length >= 14, files.length);
  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8');
    const urls = text.replace(/\/\/.*$/gm, '').match(/https?:\/\/[^\s'"`)<>]+/g) || [];
    assert.deepEqual(urls, [], `${f} has a URL literal`);
    assert.ok(!/weimar|la ?grange|lagrange/i.test(text), `${f} names a place`);
  }
});
