// LGC-140 (PR A): the content page's blocks in a real browser. An admin signs
// in, the editor offers every block by its plain-language name, a page built
// from every block shows publicly, axe is clean at three widths, and a phone
// screenshot is taken. The picture is generated, never a church photo.
const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { placeholderPng } = require('../test-db/png.js');
const AxeBuilder = require('@axe-core/playwright').default;

const PASSWORD = process.env.E2E_ADMIN_PASSWORD || 'e2e-only-password';
const AXE_TAGS = [ 'wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa' ];
const SLUG = '/e2e-blocks';
const MEDIA_SLUG = '/e2e-media';
test.describe.configure({ mode: 'serial' });
test.setTimeout(120_000);

let widgetId = 0;
const id = () => `e2e${String(++widgetId).padStart(6, '0')}`;
const w = (type, extra = {}) => ({
  metaType: 'widget',
  type,
  _id: id(),
  aposPlaceholder: false,
  ...extra
});
const area = items => ({
  metaType: 'area',
  _id: id(),
  items
});
const text = html => w('@apostrophecms/rich-text', { content: html });

// Apostrophe wants its CSRF cookie echoed in a header on every write.
async function csrf(page) {
  const cookies = await page.context().cookies();
  const c = cookies.find(x => x.name.endsWith('.csrf'));
  return { 'x-xsrf-token': c ? c.value : '' };
}

async function signIn(page) {
  await page.goto('/login');
  await page.locator('input[name="username"], input[type="text"]').first().fill('e2e-admin');
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.keyboard.press('Enter');
  await page.waitForURL(url => !url.pathname.startsWith('/login'));
}

test('a page built from every block shows, passes axe at three widths and fits a phone', async ({ page }) => {
  await signIn(page);
  // A generated picture, uploaded as the admin.
  const png = placeholderPng(800, 600);
  await page.goto('/');
  const headers = await csrf(page);
  const upload = await page.request.post('/api/v1/@apostrophecms/attachment/upload', {
    headers,
    multipart: {
      file: {
        name: 'e2e.png',
        mimeType: 'image/png',
        buffer: png
      }
    }
  });
  expect(upload.ok(), upload.status() + ' ' + await upload.text()).toBeTruthy();
  const attachment = await upload.json();
  const img = await page.request.post('/api/v1/@apostrophecms/image', {
    headers,
    data: {
      title: 'E2E picture',
      attachment,
      _alt: 'E2E picture'
    }
  });
  expect(img.ok(), await img.text()).toBeTruthy();
  const image = await img.json();
  const picture = {
    _image: [ image ],
    alt: 'A plain test picture',
    caption: 'A caption',
    decorative: false
  };
  const main = area([
    text('<h2>Welcome</h2><p>Plain words.</p>'),
    w('church-section', {
      background: 'brand',
      padding: 'medium',
      width: 'standard',
      content: area([ w('church-columns', {
        layout: 'two',
        col1: area([ text('<h2>Left</h2><p>One.</p>') ]),
        col2: area([ w('church-button', {
          label: 'Main',
          link: '/calendar',
          style: 'primary'
        }), w('church-button', {
          label: 'Other',
          link: 'https://example.org/',
          style: 'secondary'
        }) ])
      }) ])
    }),
    w('church-section', {
      background: 'panel',
      padding: 'small',
      width: 'narrow',
      content: area([ w('church-image', {
        ...picture,
        size: 'small'
      }) ])
    }),
    w('church-image-text', {
      ...picture,
      imageSide: 'right',
      content: area([ text('<h2>Beside</h2><p>Words.</p>') ])
    }),
    w('church-divider', {
      kind: 'line',
      height: 'medium'
    }),
    w('church-divider', {
      kind: 'space',
      height: 'small'
    })
  ]);
  const home = await (await page.request.get('/api/v1/@apostrophecms/page?flat=0')).json();
  const homeId = home._id || (home.results && home.results[0]._id);
  const made = await page.request.post('/api/v1/@apostrophecms/page', {
    headers,
    data: {
      _targetId: homeId,
      _position: 'lastChild',
      type: 'content-page',
      title: 'E2E blocks',
      slug: SLUG,
      visibility: 'public',
      main
    }
  });
  expect(made.ok(), await made.text()).toBeTruthy();

  // The media blocks (LGC-216) on a page of their own.
  const media = await page.request.post('/api/v1/@apostrophecms/page', {
    headers,
    data: {
      _targetId: homeId,
      _position: 'lastChild',
      type: 'content-page',
      title: 'E2E media',
      slug: MEDIA_SLUG,
      visibility: 'public',
      main: area([
        text('<h2>Media</h2>'),
        w('church-gallery', {
          columns: '3',
          _images: [ {
            ...image,
            _fields: {
              alt: 'A plain test picture',
              caption: 'Gallery caption'
            }
          } ],
          imagesIds: [ image.aposDocId ],
          imagesFields: { [image.aposDocId]: {
            alt: 'A plain test picture',
            caption: 'Gallery caption'
          } }
        }),
        w('church-video', {
          videoUrl: 'https://youtu.be/dQw4w9WgXcQ',
          title: 'A test video',
          caption: 'Video caption'
        }),
        w('church-map', {
          title: 'A test map',
          zoom: 'town',
          showAddress: true
        }),
        w('church-audio', {
          audioUrl: 'https://example.org/test.mp3',
          title: 'A test recording'
        })
      ])
    }
  });
  expect(media.ok(), await media.text()).toBeTruthy();

  // The public view, signed out.
  const pub = await page.context().browser().newContext({ baseURL: page.url().split('/').slice(0, 3).join('/') });
  const visitor = await pub.newPage();
  for (const width of [ 1280, 640, 320 ]) {
    await visitor.setViewportSize({
      width,
      height: 900
    });
    const res = await visitor.goto(SLUG);
    expect(res.status()).toBe(200);
    const results = await new AxeBuilder({ page: visitor }).withTags(AXE_TAGS).analyze();
    expect(results.violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(' ')).join(' | ')}`), `axe at ${width}`).toEqual([]);
    const sideways = await visitor.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(sideways, `sideways scroll at ${width}`).toBeLessThanOrEqual(0);
    // The media page: the same two checks, and every frame is named.
    const mediaRes = await visitor.goto(MEDIA_SLUG);
    expect(mediaRes.status()).toBe(200);
    const mediaAxe = await new AxeBuilder({ page: visitor }).withTags(AXE_TAGS).analyze();
    expect(mediaAxe.violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(' ')).join(' | ')}`), `media axe at ${width}`).toEqual([]);
    const mediaSideways = await visitor.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(mediaSideways, `media sideways scroll at ${width}`).toBeLessThanOrEqual(0);
    const unnamed = await visitor.locator('iframe:not([title])').count();
    expect(unnamed, 'every iframe has a title').toBe(0);
  }
  await visitor.setViewportSize({
    width: 390,
    height: 844
  });
  await visitor.goto(SLUG);
  fs.mkdirSync('/tmp/lgc140', { recursive: true });
  await visitor.screenshot({
    path: path.join('/tmp/lgc140', 'phone.png'),
    fullPage: true
  });
  await expect(visitor.locator('.church-columns')).toBeVisible();
  await expect(visitor.getByRole('link', { name: /Other/ })).toHaveAttribute('target', '_blank');
  await pub.close();

  // The editor: the add-content menu offers every block by its plain name.
  await page.goto(`${SLUG}?aposMode=draft`);
  await page.getByRole('button', {
    name: 'Edit',
    exact: true
  }).click();
  await page.locator('.apos-area-widget-wrapper').first().hover();
  await page.locator('.apos-area-widget-controls--add--top .apos-area-menu button').first().click();
  const names = [ 'Section', 'Columns', 'Image', 'Image and text', 'Button', 'Line or space' ];
  for (const name of names) {
    await expect(page.getByText(name, { exact: true }).first(), name).toBeVisible({ timeout: 15_000 });
  }
});
