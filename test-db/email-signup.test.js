// The email list sign-up block (LGC-193), against a real database: it shows
// when the form address is set (site config or site settings), links to exactly
// that address, and draws nothing when there is none.
const test = require('node:test');
const assert = require('node:assert/strict');
const site = require('../sites/la-grange/config.js');
const { start, destroy } = require('./helpers.js');

const widget = (id, extra = {}) => ({
  metaType: 'widget',
  type: 'email-signup',
  _id: id,
  aposPlaceholder: false,
  ...extra
});

async function placeBlock(apos, req, extra) {
  const home = await apos.page.find(req, { slug: '/' }).toObject();
  await apos.page.update(req, {
    ...home,
    moreContent: {
      metaType: 'area',
      _id: 'signupareaid',
      items: [ widget('signupwidgetid', extra) ]
    }
  });
}

const block = html => (html.match(/<section class="signup-block"[\s\S]*?<\/section>/) || [])[0];

test('the address from the site config: block shows, the link is that address', async () => {
  const apos = await start();
  try {
    const req = apos.task.getReq();
    await placeBlock(apos, req);
    const html = await apos.http.get('/', { parse: false });
    const found = block(html);
    assert.ok(found, 'block is on the page');
    assert.ok(found.includes(`href="${site.mailchimpUrl.replace(/&/g, '&amp;')}"`) || found.includes(`href="${site.mailchimpUrl}"`));
    assert.match(found, /Join our email list and receive weekly updates/);
    assert.match(found, /target="_blank"/);
    assert.match(found, /rel="noopener"/);
    assert.match(found, /\(opens in a new tab\)/);
    assert.match(found, /aria-labelledby="signup-widget-signupwidgetid"/);
  } finally {
    await destroy(apos);
  }
});

test('every string the block uses has English and Spanish', () => {
  const en = require('../modules/church-site/i18n/church/en.json');
  const es = require('../modules/church-site/i18n/church/es.json');
  for (const key of [ 'homeSignupTitle', 'homeSignupButton', 'opensNewTab', 'signupWidgetLabel', 'signupWidgetHeadingLabel', 'signupWidgetButtonLabel' ]) {
    assert.ok(en[key], `en ${key}`);
    assert.ok(es[key], `es ${key}`);
  }
});

test('the editor can change the words', async () => {
  const apos = await start();
  try {
    const req = apos.task.getReq();
    await placeBlock(apos, req, { heading: 'Stay in touch', buttonLabel: 'Join' });
    const html = await apos.http.get('/', { parse: false });
    assert.match(block(html), />Stay in touch</);
    assert.match(block(html), />Join /);
  } finally {
    await destroy(apos);
  }
});

test('no address anywhere: the block draws nothing', async () => {
  const apos = await start({
    'church-site': { options: { site: { ...site, mailchimpUrl: '' } } }
  });
  try {
    const req = apos.task.getReq();
    await placeBlock(apos, req);
    const html = await apos.http.get('/', { parse: false });
    assert.equal(block(html), undefined);
    assert.ok(!html.includes('signup-block'));
    assert.ok(!html.includes('home-signup'));
  } finally {
    await destroy(apos);
  }
});

test('an address in the site settings wins over the config', async () => {
  const apos = await start();
  try {
    const req = apos.task.getReq();
    const global = await apos.global.findGlobal(req);
    await apos.doc.db.updateOne({ _id: global._id }, { $set: { mailchimpUrl: 'https://example.test/join' } });
    await placeBlock(apos, req);
    const html = await apos.http.get('/', { parse: false });
    assert.ok(block(html).includes('href="https://example.test/join"'));
  } finally {
    await destroy(apos);
  }
});
