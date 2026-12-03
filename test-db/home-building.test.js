// The building strip above the home page footer (LGC-115), against a real
// database: nothing without an upload; with one, the picture and the address
// link from the site config. The picture is generated, never a church photo.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const site = require('../sites/la-grange/config.js');
const { placeholderPng } = require('./png.js');
const { start, destroy } = require('./helpers.js');

let apos;
let req;
let dir;

async function setBuilding(image) {
  const home = await apos.page.find(req, { slug: '/' }).toObject();
  await apos.page.update(req, {
    ...home,
    buildingImage: image,
    buildingAlt: image ? 'The church sign out front' : ''
  });
}

test.before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'building-test-'));
  apos = await start();
  req = apos.task.getReq();
});
test.after(async () => {
  await destroy(apos);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('no strip without an upload', async () => {
  const html = await apos.http.get('/', { parse: false });
  assert.ok(!html.includes('home-building'));
});

test('an uploaded picture shows as a strip with the address link from the site config', async () => {
  const file = path.join(dir, 'building.png');
  fs.writeFileSync(file, placeholderPng(1920, 564));
  const image = await apos.attachment.insert(req, { name: 'building.png', path: file });
  await setBuilding(image);
  const html = await apos.http.get('/', { parse: false });
  assert.match(html, /<section class="home-building"[^>]*>\s*<img src="[^"]+" alt="The church sign out front"/);
  const href = `https://maps.google.com/?q=${encodeURIComponent(site.address)}`;
  assert.ok(html.includes(`class="home-building-address" href="${href}"`));
});
