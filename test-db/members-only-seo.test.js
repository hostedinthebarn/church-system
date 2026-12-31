// Needs a database: run with MongoDB at APOS_MONGODB_URI (CI does).
// LGC-235: a members-only event is never offered to search engines. Anonymous
// visitors (which is what Googlebot is) get a 404 for its page, no Event
// JSON-LD anywhere, and no sitemap entry; a signed-in member sees the page,
// but it carries no structured data either. The same checks run against the
// real site from outside: see docs/members-only-seo.md.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  start, destroy, makeHousehold, makePerson
} = require('./helpers.js');

const TITLE = 'Elders private planning';
const CANCELLED_TITLE = 'Elders cancelled retreat';
let apos;
let req;
let member;
const memberName = `seo-member-${Date.now()}`;
const urls = {};

async function addEvent(extra) {
  const piece = await apos.event.insert(req, {
    ...apos.event.newInstance(),
    title: 'Event',
    startDate: '2031-05-10',
    startTime: '10:00:00',
    endTime: '11:00:00',
    dateType: 'single',
    ...extra
  });
  return apos.event.publish(req, piece);
}

async function get(path, options = {}) {
  return apos.http.get(path, {
    fullResponse: true,
    originalResponse: true,
    ...options
  }).catch(e => e);
}

// The status and the whole body text of a response, even a 404's.
async function fetched(path, options) {
  const res = await get(path, options);
  const body = res.body && typeof res.body.getReader === 'function'
    ? await new Response(res.body).text()
    : String(res.body ?? '');
  return {
    status: res.status,
    body
  };
}

// Every JSON-LD block in a page, as text.
const ldBlocks = html => [ ...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs) ].map(m => m[1]);

test.before(async () => {
  apos = await start();
  req = apos.task.getReq({ mode: 'draft' });
  await apos.doc.db.deleteMany({ type: '@apostrophecms/event' });
  const eventsPage = await apos.page.insert(req, '_home', 'lastChild', {
    ...apos.modules['@apostrophecms/event-page'].newInstance(),
    title: 'Events',
    slug: '/events'
  });
  await apos.page.publish(req, eventsPage);
  await addEvent({
    title: 'Public picnic',
    startDate: '2031-05-10'
  });
  await addEvent({
    title: TITLE,
    publicEvent: false,
    startDate: '2031-05-11'
  });
  // A cancelled public event is marked up (EventCancelled); a cancelled
  // members-only one must still not be.
  await addEvent({
    title: CANCELLED_TITLE,
    publicEvent: false,
    status: 'cancelled',
    startDate: '2031-05-12'
  });
  const guest = apos.task.getReq({
    role: 'guest',
    mode: 'published'
  });
  for (const [ key, title ] of [ [ 'members', TITLE ], [ 'cancelled', CANCELLED_TITLE ], [ 'picnic', 'Public picnic' ] ]) {
    const piece = await apos.event.find(guest, { title }).toObject();
    assert.ok(piece && piece._url, `${title} has a page address for a member`);
    urls[key] = piece._url;
  }
  const household = await makeHousehold(apos, req);
  const person = await makePerson(apos, req, household, { email: `seo-${Date.now()}@example.com` });
  await apos.user.insert(req, {
    ...apos.user.newInstance(),
    title: person.title,
    username: memberName,
    email: person.email,
    role: 'guest',
    password: 'a-long-test-password-1',
    personId: person._id
  });
  member = apos.http.jar();
  await apos.http.post('/api/v1/@apostrophecms/login/login', {
    jar: member,
    body: {
      username: memberName,
      password: 'a-long-test-password-1',
      session: true
    }
  });
});
test.after(async () => {
  await destroy(apos);
});

test('the probe works: a public event page answers 200 and carries its Event', async () => {
  // A check that can only say "nothing found" proves nothing, so first show
  // that it finds what is there.
  const { status, body } = await fetched(urls.picnic);
  assert.equal(status, 200);
  const blocks = ldBlocks(body);
  assert.equal(blocks.length, 1);
  assert.match(blocks[0], /"@type":"Event"/);
  assert.match(blocks[0], /Public picnic/);
});

test('an anonymous visitor gets a 404 for a members-only event page, with no JSON-LD and no title', async () => {
  for (const [ key, title ] of [ [ 'members', TITLE ], [ 'cancelled', CANCELLED_TITLE ] ]) {
    const { status, body } = await fetched(urls[key]);
    assert.equal(status, 404, urls[key]);
    assert.deepEqual(ldBlocks(body), [], `${key}: no JSON-LD on the 404 page`);
    assert.doesNotMatch(body, /"@type":\s*"Event"/);
    assert.ok(!body.includes(title), `${key}: the title is not on the 404 page`);
    assert.match(body, /noindex/, `${key}: the 404 page is noindexed`);
  }
});

test('no public page carries the title of a members-only event, in markup or JSON-LD', async () => {
  const pages = [ '/', '/calendar?month=2031-05', urls.picnic ];
  for (const path of pages) {
    const { status, body } = await fetched(path);
    assert.equal(status, 200, path);
    assert.ok(!body.includes(TITLE), `${path} leaks the members-only title`);
    assert.ok(!body.includes(CANCELLED_TITLE), `${path} leaks the cancelled members-only title`);
    for (const block of ldBlocks(body)) {
      assert.ok(!block.includes('Elders'), `${path}: JSON-LD names a members-only event`);
    }
  }
  // The month page marks up the public event and nothing of the others.
  const month = await fetched('/calendar?month=2031-05');
  assert.match(ldBlocks(month.body).join(''), /Public picnic/);
});

test('no sitemap lists it: the site has none, and if one is ever added it must not name the event', async () => {
  const slugs = [ urls.members, urls.cancelled ].map(url => new URL(url, 'http://local.test').pathname);
  assert.ok(slugs.every(slug => slug.length > '/events/'.length), 'the slugs are real');
  for (const path of [ '/sitemap.xml', '/sitemap_index.xml', '/sitemap-index.xml', '/sitemap.xml.gz', '/sitemaps/sitemap.xml' ]) {
    const { status, body } = await fetched(path);
    if (status === 404) {
      continue;
    }
    // A sitemap now exists: it may list public events and nothing members-only.
    assert.equal(status, 200, path);
    for (const slug of slugs) {
      assert.ok(!body.includes(slug), `${path} lists ${slug}`);
    }
    assert.ok(!body.includes(TITLE));
  }
  // And the church's own robots.txt, which the sitemap would be named in,
  // names none.
  const robots = await fetched('/robots.txt');
  assert.equal(robots.status, 200);
  assert.doesNotMatch(robots.body, /sitemap/i);
});

test('a signed-in member can open the members-only page, and it carries no structured data', async () => {
  const { status, body } = await fetched(urls.members, { jar: member });
  assert.equal(status, 200);
  assert.ok(body.includes(TITLE));
  assert.deepEqual(ldBlocks(body), []);
  const cancelled = await fetched(urls.cancelled, { jar: member });
  assert.equal(cancelled.status, 200);
  assert.deepEqual(ldBlocks(cancelled.body), []);
});

test('a signed-in member\'s calendar marks up the public event and not the members-only ones', async () => {
  const { status, body } = await fetched('/calendar?month=2031-05', { jar: member });
  assert.equal(status, 200);
  assert.ok(body.includes(TITLE), 'the member sees the members-only event in the list');
  const marked = ldBlocks(body).join('');
  assert.match(marked, /Public picnic/);
  assert.ok(!marked.includes(TITLE));
  assert.ok(!marked.includes(CANCELLED_TITLE));
});
