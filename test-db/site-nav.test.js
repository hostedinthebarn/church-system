// The site menu from the settings, and the contact page's hours and mailing address
// (LGC-142), against a real database.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start, destroy } = require('./helpers.js');

let apos;
let req;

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
  req = apos.task.getReq({ mode: 'draft' });
  const home = await apos.page.find(req, { slug: '/' }).toObject();
  for (const [ slug, title ] of [ [ '/youth', 'Youth' ], [ '/about', 'About us' ] ]) {
    const page = await apos.page.insert(req, home._id, 'lastChild', {
      ...apos.modules['content-page'].newInstance(),
      title,
      slug,
      visibility: 'public',
      main: {
        metaType: 'area',
        _id: apos.util.generateId(),
        items: []
      }
    });
    await apos.page.publish(req, page);
  }
});
test.after(async () => {
  await destroy(apos);
});

async function setMenu(navigation) {
  const settings = await apos.global.findGlobal(req);
  const saved = await apos.global.update(req, {
    ...settings,
    navigation
  });
  await apos.global.publish(req, saved);
}

const idOf = async slug => (await apos.page.find(req, { slug }).toObject()).aposDocId;
const page = async (slug, id) => ({
  _id: apos.util.generateId(),
  label: slug,
  pageIds: [ id ],
  pageFields: {}
});
const menuOf = html => {
  const start = html.indexOf('id="main-nav"');
  return html.slice(start, html.indexOf('</nav>', start));
};

test('with no menu set, the menu is Home, Calendar and Sign in, and nothing links to the old site', async () => {
  const html = menuOf(await apos.http.get('/youth', { parse: false }));
  assert.ok(html.includes('>Home</a>') && html.includes('>Calendar</a>'));
  assert.equal(html.includes('nav-legacy'), false);
  assert.equal(html.includes('<details'), false);
  assert.equal(html.includes(apos.modules['church-site'].options.site.currentSiteUrl), false);
});

test('pages, typed paths, addresses and headings are drawn from the settings, with the current page marked', async () => {
  const youth = await idOf('/youth');
  const about = await idOf('/about');
  await setMenu([
    {
      _id: apos.util.generateId(),
      label: 'Ministries',
      children: [ {
        ...await page('Youth', youth),
        label: 'Youth group'
      }, {
        _id: apos.util.generateId(),
        label: 'Elsewhere',
        url: 'https://elsewhere.example.test/a'
      } ]
    },
    {
      ...await page('About', about),
      label: 'About us',
      children: []
    },
    {
      _id: apos.util.generateId(),
      label: 'Write to us',
      url: '/contact',
      children: []
    }
  ]);
  const onYouth = menuOf(await apos.http.get('/youth', { parse: false }));
  assert.match(onYouth, /<li class="nav-folder">\s*<details>\s*<summary class="has-current">Ministries<\/summary>/);
  assert.match(onYouth, /<a href="\/youth" aria-current="page">Youth group<\/a>/);
  assert.match(onYouth, /<a href="https:\/\/elsewhere\.example\.test\/a" rel="noopener">Elsewhere<\/a>/);
  assert.match(onYouth, /<li><a href="\/about">About us<\/a><\/li>/);
  assert.match(onYouth, /<li><a href="\/contact">Write to us<\/a><\/li>/);

  const onAbout = menuOf(await apos.http.get('/about', { parse: false }));
  assert.match(onAbout, /<details>\s*<summary>Ministries<\/summary>/);
  assert.match(onAbout, /<a href="\/about" aria-current="page">About us<\/a>/);
  assert.equal(onAbout.includes('aria-current="page">Youth group'), false);
});

test('an item that cannot be a link is not drawn: a script address, a protocol-relative one, an empty heading', async () => {
  await setMenu([
    {
      _id: apos.util.generateId(),
      label: 'Bad script',
      url: 'javascript:alert(1)',
      children: []
    },
    {
      _id: apos.util.generateId(),
      label: 'Bad host',
      url: '//evil.example.test/x',
      children: []
    },
    {
      _id: apos.util.generateId(),
      label: 'Empty heading',
      children: [ {
        _id: apos.util.generateId(),
        label: 'Nothing',
        url: 'ftp://x.example.test'
      } ]
    },
    {
      _id: apos.util.generateId(),
      label: 'Fine',
      url: '/calendar',
      children: []
    }
  ]);
  const html = menuOf(await apos.http.get('/youth', { parse: false }));
  for (const bad of [ 'Bad script', 'Bad host', 'Empty heading', 'Nothing', 'javascript', 'evil.example' ]) {
    assert.equal(html.includes(bad), false, bad);
  }
  assert.ok(html.includes('>Fine</a>'));
});

test('the contact page shows the office hours and the mailing address, from the config or the settings, and nothing when there are neither', async () => {
  const site = apos.modules['church-site'].options.site;
  const was = {
    hours: site.officeHours,
    mail: site.mailingAddress
  };
  try {
    site.officeHours = 'Config hours';
    site.mailingAddress = 'Config box';
    let html = await apos.http.get('/contact', { parse: false });
    assert.ok(html.includes('Office hours: Config hours'));
    assert.ok(html.includes('Mailing address: Config box'));

    const settings = await apos.global.findGlobal(req);
    const saved = await apos.global.update(req, {
      ...settings,
      officeHours: 'Settings hours <b>',
      mailingAddress: ''
    });
    await apos.global.publish(req, saved);
    html = await apos.http.get('/contact', { parse: false });
    assert.ok(html.includes('Office hours: Settings hours &lt;b&gt;'));
    assert.ok(html.includes('Mailing address: Config box'));

    site.officeHours = '';
    site.mailingAddress = '';
    const again = await apos.global.update(req, {
      ...(await apos.global.findGlobal(req)),
      officeHours: '',
      mailingAddress: ''
    });
    await apos.global.publish(req, again);
    html = await apos.http.get('/contact', { parse: false });
    assert.equal(html.includes('Office hours'), false);
    assert.equal(html.includes('church-contact-details'), false);
  } finally {
    site.officeHours = was.hours;
    site.mailingAddress = was.mail;
  }
});
