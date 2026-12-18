// The standard Events block (LGC-141). Needs MongoDB at APOS_MONGODB_URI.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start, destroy } = require('./helpers.js');
const { addDays } = require('@church-system/calendar-logic/src/dates.js');
const { todayIn } = require('../lib/events-block.js');
const site = require('../sites/la-grange/config.js');

let apos;
let req;
const today = todayIn(site.timeZone);

async function addEvent(extra) {
  const piece = await apos.event.insert(req, {
    ...apos.event.newInstance(),
    title: 'Event',
    startDate: addDays(today, 5),
    startTime: '10:00:00',
    endTime: '11:00:00',
    dateType: 'single',
    ...extra
  });
  return apos.event.publish(req, piece);
}

const anon = () => apos.task.getReq({
  role: 'anon',
  mode: 'published'
});
const titles = async (options, viewer = anon()) =>
  (await apos.churchCalendar.eventsBlock(viewer, {
    mode: 'upcoming',
    ...options
  })).events.map(e => e.title);

let one;

test.before(async () => {
  apos = await start();
  req = apos.task.getReq({ mode: 'draft' });
  await addEvent({
    title: 'Youth night',
    forGroup: 'youth'
  });
  await addEvent({
    title: 'Pantry day',
    forGroup: 'pantry',
    startDate: addDays(today, 6),
    rsvp: true
  });
  await addEvent({
    title: 'Elders meeting',
    publicEvent: false,
    forGroup: 'youth'
  });
  await addEvent({
    title: 'Cancelled sing',
    status: 'cancelled',
    startDate: addDays(today, 7)
  });
  await addEvent({
    title: 'Sunday class',
    regularService: true,
    startDate: addDays(today, 8)
  });
  await addEvent({
    title: 'Cancelled class',
    regularService: true,
    status: 'cancelled',
    startDate: addDays(today, 9)
  });
  await addEvent({
    title: 'Far away',
    startDate: addDays(today, 100)
  });
  await addEvent({
    title: 'On the edge',
    startDate: addDays(today, 30)
  });
  await addEvent({
    title: 'Not announced',
    announceFrom: addDays(today, 3),
    startDate: addDays(today, 10)
  });
  await addEvent({
    title: 'Past thing',
    startDate: addDays(today, -3)
  });
  one = await addEvent({
    title: 'Picked members event',
    publicEvent: false,
    startDate: addDays(today, 11)
  });
});
test.after(async () => {
  await destroy(apos);
});

test('filters by group; a blank group shows everything public', async () => {
  assert.deepEqual(await titles({ group: 'youth' }), [ 'Youth night' ]);
  assert.deepEqual(await titles({ group: 'pantry' }), [ 'Pantry day' ]);
  assert.ok((await titles({})).includes('Pantry day'));
});

test('count and window', async () => {
  assert.equal((await titles({ limit: 2 })).length, 2);
  const within = await titles({
    daysAhead: 30,
    limit: 12
  });
  assert.ok(within.includes('On the edge'));
  assert.ok(!within.includes('Far away'));
  assert.ok(!(await titles({
    daysAhead: 29,
    limit: 12
  })).includes('On the edge'));
  assert.ok((await titles({
    daysAhead: 200,
    limit: 12
  })).includes('Far away'));
});

test('members-only events never show, for anyone, in either mode', async () => {
  const member = apos.task.getReq({
    role: 'admin',
    mode: 'published'
  });
  assert.ok(!(await titles({}, member)).includes('Elders meeting'));
  const picked = await apos.churchCalendar.eventsBlock(member, {
    mode: 'one',
    eventId: one.aposDocId
  });
  assert.deepEqual(picked.events, []);
  assert.deepEqual(picked.pieces, []);
});

test('cancelled events show as cancelled and can be left out', async () => {
  const block = await apos.churchCalendar.eventsBlock(anon(), { mode: 'upcoming' });
  const sing = block.events.find(e => e.title === 'Cancelled sing');
  assert.equal(sing.cancelled, true);
  assert.equal(sing.googleUrl, '');
  assert.ok(!(await titles({ includeCancelled: false })).includes('Cancelled sing'));
});

test('regular services are out unless asked for, but a cancelled one still shows', async () => {
  const list = await titles({});
  assert.ok(!list.includes('Sunday class'));
  assert.ok(list.includes('Cancelled class'));
  assert.ok((await titles({ includeRegular: true })).includes('Sunday class'));
});

test('announce-from, past events and drafts', async () => {
  const list = await titles({});
  assert.ok(!list.includes('Not announced'));
  assert.ok(!list.includes('Past thing'));
});

test('an event with an RSVP and a calendar link says so', async () => {
  const block = await apos.churchCalendar.eventsBlock(anon(), { mode: 'upcoming' });
  const pantry = block.events.find(e => e.title === 'Pantry day');
  assert.equal(pantry.rsvp, true);
  assert.match(pantry.googleUrl, /^https:\/\/calendar\.google\.com\/calendar\/render\?/);
});

test('one-event mode shows a picked public event, and a past one labelled', async () => {
  const past = (await apos.event.find(anon(), { title: 'Past thing' }).toArray())[0];
  const block = await apos.churchCalendar.eventsBlock(anon(), {
    mode: 'one',
    eventId: past.aposDocId
  });
  assert.equal(block.events.length, 1);
  assert.equal(block.events[0].past, true);
});

test('the partial renders: empty text, cancelled badge, no members-only text', async () => {
  const widgetReq = anon();
  const render = block => apos.template.renderForModule(widgetReq, 'widget.html', { widget: { block } }, apos.modules['church-events-widget']);
  const full = await apos.churchCalendar.eventsBlock(anon(), {
    mode: 'upcoming',
    limit: 12
  });
  const html = await render({
    ...full,
    layout: 'cards',
    showAddToCalendar: true,
    showCalendarLink: true,
    jsonLd: apos.modules['church-site'].eventJsonLd({ global: {} }, full.pieces)
  });
  assert.match(html, /Cancelled sing/);
  assert.match(html, /Cancelled/);
  assert.match(html, /Add to Google Calendar/);
  assert.match(html, /href="[^"]*\/calendar"/);
  assert.doesNotMatch(html, /Elders meeting|Picked members/);
  const ld = html.match(/<script type="application\/ld\+json">(.*?)<\/script>/s);
  assert.ok(ld);
  assert.doesNotMatch(ld[1], /Elders meeting|Picked members/);
  assert.match(ld[1], /EventCancelled/);
  const empty = await render({
    events: [],
    emptyText: 'Nothing planned yet'
  });
  assert.match(empty, /Nothing planned yet/);
  assert.match(await render({ events: [] }), /No upcoming events/);
});

test('the Events page address redirects to the calendar', async () => {
  const res = await apos.http.get('/events', {
    fullResponse: true,
    redirect: 'manual'
  }).catch(e => e);
  const status = res.status || res.statusCode;
  assert.equal(status, 301);
  assert.match(res.headers.location, /\/calendar$/);
});

test('the widget loads its block, public only, and writes each event\'s JSON-LD once per page', async () => {
  const widgetModule = apos.modules['church-events-widget'];
  const viewer = anon();
  viewer.data = {
    global: {},
    locale: 'en'
  };
  const first = {
    mode: 'upcoming',
    group: 'youth',
    limit: 3,
    daysAhead: 365,
    layout: 'cards'
  };
  const second = {
    ...first,
    layout: 'list'
  };
  await widgetModule.load(viewer, [ first, second ]);
  assert.deepEqual(first.block.events.map(e => e.title), [ 'Youth night' ]);
  assert.equal(first.block.layout, 'cards');
  assert.match(first.block.jsonLd, /Youth night/);
  assert.doesNotMatch(first.block.jsonLd, /Elders meeting/);
  assert.equal(second.block.events.length, 1);
  assert.equal(second.block.jsonLd, '');
  const choices = await widgetModule.groupChoices(anon());
  assert.equal(choices[0].value, '');
});

test('one-event mode: a picked public event shows, with its own address', async () => {
  const widgetModule = apos.modules['church-events-widget'];
  const pantry = (await apos.event.find(anon(), { title: 'Pantry day' }).toArray())[0];
  const viewer = anon();
  viewer.data = {
    global: {},
    locale: 'en'
  };
  const widget = {
    mode: 'one',
    eventIds: [ pantry.aposDocId ]
  };
  await widgetModule.load(viewer, [ widget ]);
  assert.deepEqual(widget.block.events.map(e => e.title), [ 'Pantry day' ]);
  assert.equal(widget.block.layout, 'one');
});
