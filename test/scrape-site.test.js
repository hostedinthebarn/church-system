const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { extractPage } = require('../scripts/scrape-site/extract');
const {
  parseArgs, isInside, sitemapLocs, blocked, slug, countTypes
} = require('../scripts/scrape-site/scrape');

// A local fixture shaped like a Squarespace 7.1 page. Nothing here touches a live site.
const FIXTURE = `<!doctype html><html><head><title>Fixture page</title>
<meta name="description" content="A fixture."><link rel="canonical" href="https://example.test/fixture">
<style>
.fluid-engine{display:grid;grid-template-columns:repeat(24,1fr)}
.fe-block-a{grid-area:2/2/4/14}.fe-block-b{grid-area:2/14/4/24}
</style></head><body>
<header><a href="/one">One</a><a href="/two">Two</a></header>
<main><section class="page-section" data-section-id="s1" data-section-theme="white" data-sqsp-section="fluid-engine">
<div class="section-border"><div class="section-background"><img data-src="https://images.example.test/banner.jpg" data-image-dimensions="2048x1536" alt="banner.jpg" src="data:image/gif;base64,AAAA"></div></div>
<div class="fluid-engine">
<div class="fe-block fe-block-a"><div class="sqs-block html-block sqs-block-html" id="block-a"><div class="sqs-block-content">
<h2>Hello</h2><p>Some <b>bold</b>&nbsp;and <span style="x">plain</span> text <a href="/two">link</a>.</p><script>alert(1)</script></div></div></div>
<div class="fe-block fe-block-b"><div class="sqs-block image-block sqs-block-image" id="block-b"><div class="sqs-block-content">
<figure><img data-src="https://images.example.test/a.jpg?format=500w" alt="A dog" src="data:image/gif;base64,AAAA"><figcaption>Rex</figcaption></figure></div></div></div>
<div class="fe-block fe-block-c"><div class="sqs-block form-block sqs-block-form" id="block-c"><div class="sqs-block-content">
<form action="/api/form" method="post"><input name="email" type="email" required><button>Join</button></form></div></div></div>
<div class="fe-block fe-block-d"><div class="sqs-block mystery-block" id="block-d"><div class="sqs-block-content">?</div></div></div>
</div></section></main>
<footer><a href="https://social.example.test/x">Social</a></footer></body></html>`;

async function extract() {
  let browser;
  try {
    // Where only Playwright's own Chromium is installed, SCRAPE_BROWSER_CHANNEL= (empty) uses it
    const channel = process.env.SCRAPE_BROWSER_CHANNEL ?? 'chrome';
    browser = await chromium.launch(channel ? { channel } : {});
  } catch (e) {
    return null;
  }
  try {
    const page = await browser.newPage({
      viewport: {
        width: 1440,
        height: 900
      }
    });
    await page.setContent(FIXTURE);
    return await page.evaluate(extractPage);
  } finally {
    await browser.close();
  }
}

test('extractPage returns blocks in page order, with types, widths and clean text', async t => {
  const d = await extract();
  if (!d) {
    t.skip('Google Chrome is not available here');
    return;
  }
  assert.equal(d.title, 'Fixture page');
  assert.equal(d.metaDescription, 'A fixture.');
  assert.equal(d.canonical, 'https://example.test/fixture');
  const [ s ] = d.sections;
  assert.equal(s.id, 's1');
  // The picture behind the section is kept apart from its blocks
  assert.equal(s.background.src, 'https://images.example.test/banner.jpg');
  assert.equal(s.background.width, 2048);
  assert.equal(s.blocks.some(block => block.images.some(image => image.src.includes('banner'))), false);
  assert.deepEqual(s.blocks.map(b => b.type), [ 'text', 'image', 'form', 'unknown' ]);
  const [ text, image, form, unknown ] = s.blocks;
  assert.equal(text.placement.widthCols, 12);
  assert.equal(image.placement.colStart, 14);
  assert.equal(image.placement.widthCols, 10);
  // about:blank has no base URL, so a relative link stays as written
  assert.equal(text.html, '<h2>Hello</h2><p>Some <strong>bold</strong> and plain text <a href="/two">link</a>.</p>');
  assert.ok(!/script|alert/.test(text.html));
  assert.equal(image.images[0].alt, 'A dog');
  assert.equal(image.images[0].caption, 'Rex');
  assert.equal(image.images[0].src, 'https://images.example.test/a.jpg?format=500w');
  assert.equal(form.form.method, 'post');
  assert.equal(form.form.fields[0].name, 'email');
  assert.ok(unknown.rawHtml.includes('mystery-block'));
  assert.deepEqual(d.chrome.nav.map(n => n.text), [ 'One', 'Two' ]);
  assert.equal(d.features.forms.length, 1);
  assert.deepEqual(countTypes([ d ]), {
    form: 1,
    image: 1,
    text: 1,
    unknown: 1
  });
});

test('scraper helpers', () => {
  assert.deepEqual(parseArgs([ '--out', '/x', '--only', '/a', '--flag' ]), {
    out: '/x',
    only: '/a',
    flag: true
  });
  assert.ok(isInside('/repo/a/b', '/repo'));
  assert.ok(!isInside('/other', '/repo'));
  assert.ok(!isInside('/repository', '/repo'));
  assert.deepEqual(sitemapLocs('<urlset><url><loc> https://x.test/a?b=1&amp;c=2 </loc></url></urlset>'), [ 'https://x.test/a?b=1&c=2' ]);
  assert.equal(slug('https://x.test/'), 'home');
  assert.equal(slug('https://x.test/blog/a-b'), 'blog_a-b');
});

test('the scraper never visits search, api, config or the directory', () => {
  for (const p of [ '/search', '/search?q=a', '/api/form', '/config', '/directory', '/directory/x' ]) {
    assert.ok(blocked('https://x.test' + p), p);
  }
  for (const p of [ '/', '/blog', '/directory-info-not' ]) {
    assert.ok(!blocked('https://x.test' + p), p);
  }
});
