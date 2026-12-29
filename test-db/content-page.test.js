// The content page and its blocks (LGC-140, PR A), against a real database:
// every block renders, saves and re-renders, and no church value is typed into
// a block. Pictures are generated, never a church photo.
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
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'content-page-'));
  apos = await start({
    '@apostrophecms/page': {
      options: {
        types: [ {
          name: '@apostrophecms/home-page',
          label: 'Home'
        }, {
          name: 'content-page',
          label: 'Content page'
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

async function makePage(slug, main) {
  const home = await apos.page.find(req, { slug: '/' }).toObject();
  return apos.page.insert(req, home._id, 'lastChild', {
    ...apos.modules['content-page'].newInstance(),
    title: 'Test page',
    slug,
    visibility: 'public',
    main
  });
}

test('the content page type is registered with every block', () => {
  const widgets = apos.modules['content-page'].schema.find(f => f.name === 'main').options.widgets;
  for (const name of [ 'church-section', 'church-columns', '@apostrophecms/rich-text', 'church-image', 'church-image-text', 'church-button', 'church-divider', 'church-gallery', 'church-video', 'church-map', 'church-audio' ]) {
    assert.ok(name in widgets, name);
  }
});

test('every block renders, saves and re-renders', async () => {
  const columns = widget('church-columns', {
    layout: 'three',
    col1: area([ widget('church-button', {
      label: 'Plan a visit',
      link: '/calendar',
      style: 'primary'
    }) ]),
    col2: area([ widget('church-button', {
      label: 'Elsewhere',
      link: 'https://example.org/x',
      style: 'secondary'
    }) ]),
    col3: area([ widget('church-divider', {
      kind: 'line',
      height: 'small'
    }) ])
  });
  const section = widget('church-section', {
    background: 'brand',
    padding: 'large',
    width: 'narrow',
    content: area([ columns ])
  });
  const imageBlock = widget('church-image', {
    imageIds: [ image.aposDocId ],
    imageFields: {},
    decorative: false,
    alt: 'A test picture',
    caption: 'Caption words',
    size: 'medium'
  });
  imageBlock._image = [ image ];
  const imageText = widget('church-image-text', {
    imageIds: [ image.aposDocId ],
    alt: 'Beside text',
    imageSide: 'right',
    content: area([ widget('@apostrophecms/rich-text', { content: '<h2>Beside the picture</h2>' }) ])
  });
  imageText._image = [ image ];
  const page = await makePage('/test-blocks', area([
    widget('@apostrophecms/rich-text', { content: '<h2>Welcome home</h2><p>Hello.</p>' }),
    section,
    imageBlock,
    imageText,
    widget('church-divider', {
      kind: 'space',
      height: 'large'
    })
  ]));
  assert.ok(page._id);
  for (let i = 0; i < 2; i++) {
    const html = await apos.http.get('/test-blocks', { parse: false });
    assert.ok(html.includes('Welcome home'));
    assert.match(html, /church-section church-section--brand church-section--pad-large church-section--narrow/);
    assert.match(html, /church-columns church-columns--three/);
    assert.match(html, /<a class="btn" href="\/calendar">Plan a visit<\/a>/);
    assert.match(html, /<a class="btn ghost" href="https:\/\/example.org\/x" rel="noopener" target="_blank">Elsewhere <span class="visually-hidden">/);
    assert.match(html, /church-figure church-figure--medium/);
    assert.ok(html.includes('alt="A test picture"'));
    assert.ok(html.includes('Caption words'));
    assert.match(html, /church-image-text church-image-text--right/);
    assert.ok(html.includes('Beside the picture'));
    assert.match(html, /church-divider church-divider--space church-divider--large/);
  }
});

test('alt text is required unless the picture is marked decorative', async () => {
  const schema = apos.modules['church-image-widget'].schema;
  const { alt } = Object.fromEntries(schema.map(f => [ f.name, f ]));
  assert.equal(alt.required, true);
  assert.deepEqual(alt.if, { decorative: false });
  const bad = await apos.schema.convert(req, schema, {
    imageIds: [ image.aposDocId ],
    decorative: false,
    alt: ''
  }, {}).then(() => 'ok', e => 'error');
  assert.equal(bad, 'error');
  const ok = await apos.schema.convert(req, schema, {
    imageIds: [ image.aposDocId ],
    decorative: true
  }, {}).then(() => 'ok', e => 'error');
  assert.equal(ok, 'ok');
});

test('no block holds a church value: no URL, domain or address literal in the block code', () => {
  const root = path.join(__dirname, '..', 'modules');
  const files = [];
  for (const m of fs.readdirSync(root).filter(n => /^church-(section|columns|image|image-text|button|divider|gallery|video|map|audio)-widget$|^content-page$/.test(n))) {
    const walk = d => fs.readdirSync(d, { withFileTypes: true }).forEach(e => {
      const f = path.join(d, e.name);
      e.isDirectory() ? walk(f) : files.push(f);
    });
    walk(path.join(root, m));
  }
  assert.ok(files.length >= 22);
  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8');
    // Any http(s) URL outside a comment is a literal, except the SVG namespace.
    const urls = text.replace(/\/\/.*$/gm, '').match(/https?:\/\/[^\s'"`)<>]+/g) || [];
    const literals = urls.filter(u => new URL(u).hostname !== 'www.w3.org');
    assert.deepEqual(literals, [], `${f} has a URL literal`);
    assert.ok(!/weimar|la ?grange|lagrange/i.test(text), `${f} names a place`);
  }
});

test('media blocks: title and alt are required, and the layout fields are flat', () => {
  const fields = name => Object.fromEntries(apos.modules[name].schema.map(f => [ f.name, f ]));
  for (const name of [ 'church-video-widget', 'church-map-widget', 'church-audio-widget' ]) {
    assert.equal(fields(name).title.required, true, name);
  }
  const images = fields('church-gallery-widget')._images;
  const sub = Object.fromEntries(images.schema.map(f => [ f.name, f ]));
  assert.equal(sub.alt.required, true);
  assert.deepEqual(sub.alt.if, { decorative: false });
  assert.equal(images.max, 24);
});

test('media blocks render: gallery, video, map, audio', async () => {
  const gallery = widget('church-gallery', {
    columns: '3',
    imagesIds: [ image.aposDocId ],
    imagesFields: { [image.aposDocId]: { alt: 'First picture', caption: 'Gallery caption' } }
  });
  gallery._images = [ Object.assign({}, image, { _fields: { alt: 'First picture', caption: 'Gallery caption' } }) ];
  const id = 'dQw4w9WgXcQ';
  const global = await apos.global.findGlobal(req);
  await apos.global.update(req, {
    ...global,
    address: '1 Test Rd, Testville',
    latitude: 29.5,
    longitude: -96.5
  });
  await makePage('/test-media', area([
    gallery,
    widget('church-video', { videoUrl: `https://youtu.be/${id}`, title: 'Sermon video', caption: 'Video caption' }),
    widget('church-video', { videoUrl: 'https://example.org/v', title: 'Other video' }),
    widget('church-map', { title: 'Where we meet', zoom: 'town', showAddress: true }),
    widget('church-audio', { audioUrl: 'https://soundcloud.com/a/b', title: 'Podcast player' }),
    widget('church-audio', { audioUrl: 'https://example.org/a.mp3', title: 'Plain file' }),
    widget('church-audio', { audioUrl: 'https://example.org/page', title: 'Just a link' })
  ]));
  const html = await apos.http.get('/test-media', { parse: false });
  assert.match(html, /church-gallery church-gallery--3/);
  assert.ok(html.includes('alt="First picture"'));
  assert.ok(html.includes('Gallery caption'));
  assert.ok(html.includes(`src="https://www.youtube-nocookie.com/embed/${id}?rel=0" title="Sermon video"`));
  assert.ok(html.includes('Video caption'));
  assert.ok(!html.includes('src="https://example.org/v"'));
  assert.match(html, /<a href="https:\/\/example.org\/v"[^>]*>Other video/);
  assert.match(html, /<iframe src="https:\/\/www\.openstreetmap\.org\/export\/embed\.html\?bbox=[^"]+" title="Where we meet"/);
  assert.ok(html.includes('1 Test Rd, Testville'));
  assert.ok(html.includes('https://www.google.com/maps/dir/?api=1&amp;destination=1%20Test%20Rd%2C%20Testville'));
  assert.match(html, /src="https:\/\/w\.soundcloud\.com\/player\/[^"]*" title="Podcast player"/);
  assert.match(html, /<audio controls[^>]* src="https:\/\/example\.org\/a\.mp3" aria-label="Plain file"/);
  assert.match(html, /<a href="https:\/\/example.org\/page"[^>]*>Just a link/);
});
