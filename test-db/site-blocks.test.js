// The site-aware blocks (LGC-217, LGC-140 PR C), against a real database: the
// Give button, the follow-us links and the email-list block read their
// addresses from the site settings, else the site config; none is typed into
// a block. The cards block takes an optional link on each card. A missing
// address draws nothing.
const test = require('node:test');
const assert = require('node:assert/strict');
const site = require('../sites/la-grange/config.js');
const { start, destroy } = require('./helpers.js');

const widget = (type, id, extra = {}) => ({
  metaType: 'widget',
  type,
  _id: id,
  aposPlaceholder: false,
  ...extra
});
const esc = s => s.replace(/&/g, '&amp;');

async function place(apos, req, items, settings) {
  const home = await apos.page.find(req, { slug: '/' }).toObject();
  await apos.page.update(req, {
    ...home,
    moreContent: {
      metaType: 'area',
      _id: 'siteblocksarea',
      items
    }
  });
  if (settings) {
    const global = await apos.global.findGlobal(req);
    await apos.doc.db.updateOne({ _id: global._id }, { $set: settings });
  }
}

const all = [
  widget('church-give-button', 'giveblock0001'),
  widget('church-social-links', 'socialblock001'),
  widget('email-signup', 'signupblock001'),
  widget('church-cards', 'cardsblock0001', {
    items: [
      {
        _id: 'card1',
        title: 'Sunday school',
        text: 'For every age.',
        link: '/calendar',
        linkLabel: ''
      },
      {
        _id: 'card2',
        title: 'Elsewhere',
        text: '',
        link: 'https://example.org/x',
        linkLabel: 'Read it'
      },
      {
        _id: 'card3',
        title: 'No link',
        text: 'Just words.'
      }
    ]
  })
];
const section = (html, re) => (html.match(re) || [])[0];

test('from the site config: Give, follow-us and email-list read the config addresses', async () => {
  const apos = await start();
  try {
    const req = apos.task.getReq();
    await place(apos, req, all);
    const html = await apos.http.get('/', { parse: false });
    const give = section(html, /<p class="church-button"><a class="btn"[^>]*>Give[\s\S]*?<\/a><\/p>/);
    assert.ok(give, 'give button is on the page');
    assert.ok(give.includes(`href="${esc(site.giveUrl)}"`) || give.includes(`href="${site.giveUrl}"`));
    assert.match(give, /rel="noopener"/);
    const social = section(html, /<section class="social-block"[\s\S]*?<\/section>/);
    assert.ok(social, 'follow-us block is on the page');
    assert.match(social, /aria-labelledby="social-widget-socialblock001"/);
    assert.match(social, /Follow us/);
    for (const url of Object.values(site.social)) {
      assert.ok(social.includes(`href="${esc(url)}"`) || social.includes(`href="${url}"`), url);
    }
    const signup = section(html, /<section class="signup-block"[\s\S]*?<\/section>/);
    assert.ok(signup, 'email-list block is on the page');
    assert.ok(signup.includes(esc(site.mailchimpUrl)) || signup.includes(site.mailchimpUrl));
  } finally {
    await destroy(apos);
  }
});

test('the site settings win over the config', async () => {
  const apos = await start();
  try {
    const req = apos.task.getReq();
    await place(apos, req, all, {
      giveUrl: 'https://example.test/give',
      facebookUrl: 'https://example.test/fb',
      mailchimpUrl: 'https://example.test/list'
    });
    const html = await apos.http.get('/', { parse: false });
    assert.match(html, /<a class="btn" href="https:\/\/example.test\/give"/);
    assert.ok(html.includes('href="https://example.test/fb"'));
    assert.ok(html.includes('href="https://example.test/list"'));
  } finally {
    await destroy(apos);
  }
});

test('the cards block: an optional link on each card, an outside link opens in a new tab, no link means no anchor', async () => {
  const apos = await start();
  try {
    const req = apos.task.getReq();
    await place(apos, req, all);
    const html = await apos.http.get('/', { parse: false });
    const list = section(html, /<ul class="church-cards-list">[\s\S]*?<\/ul>/);
    assert.ok(list, 'card list is on the page');
    assert.equal((list.match(/<li class="church-card">/g) || []).length, 3);
    assert.match(list, /<h2>Sunday school<\/h2>/);
    assert.match(list, /<a href="\/calendar">Learn more<\/a>/);
    assert.match(list, /<a href="https:\/\/example.org\/x" rel="noopener" target="_blank">Read it <span class="visually-hidden">\(opens in a new tab\)/);
    const third = list.split('<li class="church-card">')[3];
    assert.ok(!third.includes('<a '), 'a card with no link has no anchor');
  } finally {
    await destroy(apos);
  }
});

test('with no address anywhere the blocks draw nothing', async () => {
  const bare = {
    ...site,
    giveUrl: '',
    mailchimpUrl: '',
    social: {},
    podcastUrl: ''
  };
  const apos = await start({ 'church-site': { options: { site: bare } } });
  try {
    const req = apos.task.getReq();
    await place(apos, req, all.slice(0, 3));
    const html = await apos.http.get('/', { parse: false });
    assert.ok(!html.includes('giveblock0001'));
    assert.ok(!/<section class="social-block"/.test(html));
    assert.ok(!/<section class="signup-block"/.test(html));
    assert.ok(!/<p class="church-button"><a class="btn"[^>]*>Give/.test(html));
  } finally {
    await destroy(apos);
  }
});
