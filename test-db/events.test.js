// Needs a database: run with MongoDB at APOS_MONGODB_URI (CI does).
const test = require('node:test');
const assert = require('node:assert/strict');
const { start, destroy } = require('./helpers.js');

let apos;
let req;
let event;

test.before(async () => {
  apos = await start();
  req = apos.task.getReq({ mode: 'draft' });
  event = apos.event;
});
test.after(async () => {
  await destroy(apos);
});

const base = {
  title: 'Test',
  startDate: '2027-01-03',
  startTime: '10:00:00',
  endTime: '11:00:00',
  dateType: 'single'
};

test('boots with the church fields and the module is aliased', async () => {
  assert.ok(event);
  assert.ok(event.schema.find(f => f.name === 'regularService'));
  assert.ok(!event.schema.find(f => f.name === 'repeatInterval'));
  assert.equal(apos.i18n.namespaces.church.browser, true);
});

test('a single event: Chicago time, public by default', async () => {
  const piece = await event.insert(req, {
    ...event.newInstance(),
    ...base
  });
  // 10:00 in Chicago in January is 16:00Z, whatever the server's time zone.
  assert.equal(piece.start.toISOString(), '2027-01-03T16:00:00.000Z');
  assert.equal(piece.end.toISOString(), '2027-01-03T17:00:00.000Z');
  assert.equal(piece.visibility, 'public');
  assert.equal(piece.status, 'scheduled');
});

async function all(group, mode = 'draft') {
  return apos.doc.db.find({
    type: '@apostrophecms/event',
    aposMode: mode,
    eventGroupId: group
  }).sort({ start: 1 }).toArray();
}

test('a weekly series of 4 is four records, with the group link, and publishes together', async () => {
  const parent = await event.insert(req, {
    ...event.newInstance(),
    ...base,
    title: 'Weekly',
    dateType: 'repeat',
    repeatPattern: 'weekly',
    repeatEnds: 'count',
    repeatCount: 4
  });
  assert.ok(parent.eventGroupId);
  const drafts = await all(parent.eventGroupId);
  assert.deepEqual(drafts.map(d => d.startDate), [ '2027-01-03', '2027-01-10', '2027-01-17', '2027-01-24' ]);
  assert.deepEqual(drafts.map(d => Boolean(d.isClone)), [ false, true, true, true ]);
  // 10:00 stays 10:00 across the March change: not in this range, so check one in summer below.
  await event.publish(req, parent);
  const published = await all(parent.eventGroupId, 'published');
  assert.equal(published.length, 4);
  assert.ok(published.every(p => p.eventGroupId === parent.eventGroupId), 'group link survives publishing');
  assert.equal(published.filter(p => p.isClone).length, 3);
});

test('monthly on the nth weekday: the first Sunday, and the last one', async () => {
  const first = await event.insert(req, {
    ...event.newInstance(),
    ...base,
    title: 'First Sunday meal',
    startDate: '2027-01-03',
    dateType: 'repeat',
    repeatPattern: 'nth-weekday',
    repeatEnds: 'count',
    repeatCount: 3
  });
  assert.deepEqual((await all(first.eventGroupId)).map(d => d.startDate), [ '2027-01-03', '2027-02-07', '2027-03-07' ]);
  // 2027-01-31 is a 5th Sunday: it means the last Sunday.
  const last = await event.insert(req, {
    ...event.newInstance(),
    ...base,
    title: 'Last Sunday',
    startDate: '2027-01-31',
    dateType: 'repeat',
    repeatPattern: 'nth-weekday',
    repeatEnds: 'count',
    repeatCount: 3
  });
  assert.deepEqual((await all(last.eventGroupId)).map(d => d.startDate), [ '2027-01-31', '2027-02-28', '2027-03-28' ]);
});

test('wall-clock time holds across daylight saving', async () => {
  const parent = await event.insert(req, {
    ...event.newInstance(),
    ...base,
    title: 'Over the clocks',
    startDate: '2027-03-07',
    dateType: 'repeat',
    repeatPattern: 'weekly',
    repeatEnds: 'count',
    repeatCount: 2
  });
  // Clocks went forward on 14 March 2027.
  assert.deepEqual((await all(parent.eventGroupId)).map(d => d.start.toISOString()), [
    '2027-03-07T16:00:00.000Z',
    '2027-03-14T15:00:00.000Z'
  ]);
});

test('an event with an end date makes a series that stops on it', async () => {
  const parent = await event.insert(req, {
    ...event.newInstance(),
    ...base,
    title: 'Until',
    dateType: 'repeat',
    repeatPattern: 'weekly',
    repeatEnds: 'until',
    repeatUntil: '2027-01-17'
  });
  assert.equal((await all(parent.eventGroupId)).length, 3);
});

test('an open-ended series is filled a year ahead, and the top-up is safe to repeat', async () => {
  const parent = await event.insert(req, {
    ...event.newInstance(),
    ...base,
    title: 'Sunday worship',
    startDate: '2027-01-03',
    dateType: 'repeat',
    repeatPattern: 'weekly',
    repeatEnds: 'never',
    regularService: true
  });
  await event.publish(req, parent);
  const before = (await all(parent.eventGroupId)).length;
  assert.ok(before >= 40, `filled ahead: ${before}`);
  assert.equal(await event.topUpSeries(req, { today: rulesToday() }), 0, 'already filled');
  // A month later the series needs another month's Sundays.
  const later = addDaysIso(rulesToday(), 35);
  const created = await event.topUpSeries(req, { today: later });
  assert.ok(created >= 4 && created <= 6, `created ${created}`);
  assert.equal(await event.topUpSeries(req, { today: later }), 0, 'second run creates nothing');
  const published = await all(parent.eventGroupId, 'published');
  assert.equal(published.length, before + created, 'new occurrences are published with the series');
  assert.ok(published.every(p => p.regularService === true));
});

function rulesToday() {
  return require('../lib/rules.js').todayIso();
}
function addDaysIso(date, n) {
  return require('@church-system/calendar-logic/src/dates.js').addDays(date, n);
}

test('a cancelled or moved occurrence is not made again by the top-up', async () => {
  const parent = await event.insert(req, {
    ...event.newInstance(),
    ...base,
    title: 'Wednesday class',
    startDate: '2027-01-06',
    dateType: 'repeat',
    repeatPattern: 'weekly',
    repeatEnds: 'never'
  });
  const drafts = await all(parent.eventGroupId);
  await event.editSeries(req, drafts[3]._id, 'this', { status: 'cancelled' });
  await event.editSeries(req, drafts[4]._id, 'this', { startDate: '2027-02-04' });
  const moved = (await all(parent.eventGroupId)).find(d => d._id === drafts[4]._id);
  assert.equal(moved.status, 'changed');
  assert.equal(moved.ruleDate, drafts[4].ruleDate, 'keeps the date the rule gave it');
  const count = (await all(parent.eventGroupId)).length;
  await event.topUpSeries(req, { today: rulesToday() });
  assert.equal((await all(parent.eventGroupId)).length, count);
});

test('"this one only" and "this and all after"', async () => {
  const parent = await event.insert(req, {
    ...event.newInstance(),
    ...base,
    title: 'Class',
    dateType: 'repeat',
    repeatPattern: 'weekly',
    repeatEnds: 'count',
    repeatCount: 5
  });
  const drafts = await all(parent.eventGroupId);
  // One only: the third gets a new place.
  await event.editSeries(req, drafts[2]._id, 'this', { place: 'Fellowship hall' });
  let now = await all(parent.eventGroupId);
  assert.deepEqual(now.map(d => d.place || ''), [ '', '', 'Fellowship hall', '', '' ]);
  assert.equal(now[2].status, 'changed');
  // This and all after: from the third, a new title and a later time.
  await event.editSeries(req, drafts[2]._id, 'following', {
    title: 'Class (new time)',
    startTime: '10:30:00',
    endTime: '11:30:00',
    startDate: '2030-01-01'
  });
  now = await all(parent.eventGroupId);
  assert.deepEqual(now.map(d => d.title), [ 'Class', 'Class', 'Class (new time)', 'Class (new time)', 'Class (new time)' ]);
  assert.deepEqual(now.map(d => d.startDate), [ '2027-01-03', '2027-01-10', '2027-01-17', '2027-01-24', '2027-01-31' ], 'dates are never moved for a whole series');
  assert.equal(now[3].start.toISOString(), '2027-01-24T16:30:00.000Z');
  assert.equal(JSON.parse(now[4].seriesRule).time, '10:30');
  assert.equal(JSON.parse(now[0].seriesRule).time, '10:00');
});

test('a members-only event is login-required and hidden from anonymous queries', async () => {
  const piece = await event.insert(req, {
    ...event.newInstance(),
    ...base,
    title: 'Members night',
    publicEvent: false
  });
  await event.publish(req, piece);
  const anon = apos.task.getAnonReq({ mode: 'published' });
  const guest = apos.task.getReq({
    role: 'guest',
    mode: 'published'
  });
  assert.equal(await event.find(anon, { title: 'Members night' }).toCount(), 0);
  assert.equal(await event.find(guest, { title: 'Members night' }).toCount(), 1);
});

test('the edit-series API route needs an editor and works for "this and all after"', async () => {
  const parent = await event.insert(req, {
    ...event.newInstance(),
    ...base,
    title: 'API series',
    dateType: 'repeat',
    repeatPattern: 'weekly',
    repeatEnds: 'count',
    repeatCount: 3
  });
  const drafts = await all(parent.eventGroupId);
  const url = id => `/api/v1/@apostrophecms/event/${id}/edit-series`;
  // Not signed in: refused.
  await assert.rejects(
    apos.http.post(url(drafts[1]._id), {
      body: {
        scope: 'following',
        changes: { title: 'X' }
      }
    }),
    e => e.status === 403 || e.status === 401
  );
  await apos.user.insert(req, {
    ...apos.user.newInstance(),
    title: 'Office',
    username: 'office-admin',
    email: 'office@example.com',
    role: 'admin',
    password: 'a-long-test-password-2'
  });
  const jar = apos.http.jar();
  await apos.http.post('/api/v1/@apostrophecms/login/login', {
    jar,
    body: {
      username: 'office-admin',
      password: 'a-long-test-password-2',
      session: true
    }
  });
  // A page view sets the CSRF cookie, as it does for a browser.
  await apos.http.get('/', { jar }).catch(() => null);
  const result = await apos.http.post(url(drafts[1]._id), {
    jar,
    body: {
      scope: 'following',
      changes: {
        title: 'API series (renamed)',
        // Ignored: not an editable field.
        slug: 'hacked'
      }
    }
  });
  assert.equal(result.changed.length, 2);
  const now = await all(parent.eventGroupId);
  assert.deepEqual(now.map(d => d.title), [ 'API series', 'API series (renamed)', 'API series (renamed)' ]);
  assert.ok(now.every(d => d.slug !== 'hacked'));
});

test('the contact person\'s name is kept on the event for members to see', async () => {
  const { makeHousehold, makePerson } = require('./helpers.js');
  const household = await makeHousehold(apos, req);
  const person = await makePerson(apos, req, household, {
    firstName: 'Ruth',
    lastName: 'Jones',
    preferredName: 'Ruthie'
  });
  const piece = await event.insert(req, {
    ...event.newInstance(),
    ...base,
    title: 'With contact',
    _contact: [ person ]
  });
  assert.equal(piece.contactName, 'Ruthie Jones');
  const cleared = await event.update(req, {
    ...piece,
    _contact: []
  });
  assert.equal(cleared.contactName, '');
});

test('a "this one only" edit of the newest occurrence is not copied by the top-up', async () => {
  const parent = await event.insert(req, {
    ...event.newInstance(),
    ...base,
    title: 'Wednesday class',
    place: 'Auditorium',
    startDate: '2027-01-06',
    dateType: 'repeat',
    repeatPattern: 'weekly',
    repeatEnds: 'never'
  });
  const before = await all(parent.eventGroupId);
  const newest = before.sort((a, b) => (a.ruleDate < b.ruleDate ? 1 : -1))[0];
  await event.editSeries(req, newest._id, 'this', {
    place: 'Fellowship hall',
    title: 'Wednesday class: guest teacher'
  });
  // The count covers every series in the database, so count this one's own.
  await event.topUpSeries(req, { today: addDaysIso(rulesToday(), 35) });
  const after = await all(parent.eventGroupId);
  const fresh = after.filter(o => o.ruleDate > newest.ruleDate);
  assert.ok(fresh.length >= 4, `created ${fresh.length}`);
  assert.equal(after.length, before.length + fresh.length);
  for (const o of fresh) {
    assert.equal(o.place, 'Auditorium', `${o.ruleDate} keeps the series' place`);
    assert.equal(o.title, 'Wednesday class', `${o.ruleDate} keeps the series' title`);
    assert.notEqual(o.seriesException, true);
  }
  const edited = after.find(o => o._id === newest._id);
  assert.equal(edited.seriesException, true);
  assert.equal(edited.place, 'Fellowship hall');
});

const SERIES_LINK = [ 'eventGroupId', 'isClone', 'seriesException', 'ruleDate', 'seriesRule' ];

function pick(doc, names) {
  return Object.fromEntries(names.map(name => [ name, doc[name] ]));
}

// A weekly series whose second occurrence has been edited on its own, so every
// series field on it holds a value worth losing.
async function editedOccurrence() {
  const parent = await event.insert(req, {
    ...event.newInstance(),
    ...base,
    title: 'Series link',
    slug: `series-link-${apos.util.generateId()}`,
    dateType: 'repeat',
    repeatPattern: 'weekly',
    repeatEnds: 'never'
  });
  const [ , second ] = await all(parent.eventGroupId);
  await event.editSeries(req, second._id, 'this', { place: 'Fellowship hall' });
  return apos.doc.db.findOne({ _id: second._id });
}

// What an API client or script sends: the event's fields without the series link.
function clientFields(draft) {
  const input = {};
  for (const field of event.schema) {
    if (!SERIES_LINK.includes(field.name) && !field.name.startsWith('_') && draft[field.name] !== undefined) {
      input[field.name] = draft[field.name];
    }
  }
  return input;
}

async function saveThroughConvert(draft, input) {
  const piece = await event.findOneForEditing(req, { _id: draft._id });
  await event.convert(req, input, piece);
  await event.update(req, piece);
  return apos.doc.db.findOne({ _id: draft._id });
}

test('a save that leaves out the series fields keeps them', async () => {
  const draft = await editedOccurrence();
  assert.equal(draft.isClone, true);
  assert.equal(draft.seriesException, true);
  const input = {
    ...clientFields(draft),
    place: 'Sanctuary'
  };
  const saved = await saveThroughConvert(draft, input);
  assert.equal(saved.place, 'Sanctuary');
  assert.deepEqual(pick(saved, SERIES_LINK), pick(draft, SERIES_LINK));
});

test('series fields sent by a client are ignored', async () => {
  const draft = await editedOccurrence();
  const saved = await saveThroughConvert(draft, {
    ...clientFields(draft),
    eventGroupId: 'another-series',
    isClone: false,
    seriesException: false,
    ruleDate: '2030-01-01',
    seriesRule: '{}'
  });
  assert.deepEqual(pick(saved, SERIES_LINK), pick(draft, SERIES_LINK));
});

test('the demo seed makes an Events page and events, so the feeds are not empty (LGC-70)', async () => {
  const demo = require('../lib/demo-data.js');
  const result = await demo.seed(apos, {
    reset: true,
    today: '2026-11-19'
  });
  assert.ok(result.events >= 4);
  const page = await apos.doc.db.findOne({
    type: '@apostrophecms/event-page',
    aposMode: 'published'
  });
  assert.ok(page, 'an Events page exists');
  const worship = await apos.doc.db.findOne({
    type: '@apostrophecms/event',
    aposMode: 'published',
    title: 'Sunday worship',
    isClone: { $ne: true }
  });
  assert.equal(worship.startDate, '2026-11-22');
  assert.equal(worship.start.toISOString(), '2026-11-22T16:00:00.000Z');
  const ics = (await apos.http.get('/calendar/public.ics', { fullResponse: true })).body;
  assert.match(ics, /SUMMARY:Sunday worship/);
  assert.match(ics, /SUMMARY:CANCELLED: Singing night/);
  assert.doesNotMatch(ics, /Elders' meeting/);
  // Seeding again with a reset leaves one page, not two.
  await demo.seed(apos, {
    reset: true,
    today: '2026-11-19'
  });
  assert.equal(await apos.doc.db.countDocuments({
    type: '@apostrophecms/event-page',
    aposMode: 'published'
  }), 1);
});

test('an unknown address gets Apostrophe\'s 404 page, not a template error (LGC-49)', async () => {
  const res = await apos.http.get('/no-such-page', {
    fullResponse: true,
    originalResponse: true
  }).catch(e => e);
  assert.equal(res.status, 404);
  const body = res.body && typeof res.body.getReader === 'function' ? await new Response(res.body).text() : String(res.body);
  assert.match(body, /noindex/, 'the 404 page is the site layout, so it is noindexed like the rest');
});

// LGC-64: the admin editor saves one occurrence with a plain PUT, so the event
// module decides from the save itself (and ?seriesScope=) what it was.
async function newestOf(group) {
  return (await all(group)).sort((a, b) => (a.ruleDate < b.ruleDate ? 1 : -1))[0];
}

async function openSeries(title) {
  const parent = await event.insert(req, {
    ...event.newInstance(),
    ...base,
    title,
    place: 'Auditorium',
    startDate: '2027-01-06',
    dateType: 'repeat',
    repeatPattern: 'weekly',
    repeatEnds: 'never'
  });
  return parent.eventGroupId;
}

test('a direct save of a series occurrence with no scope is "this one only" (the top-up skips it)', async () => {
  const group = await openSeries('Direct save');
  const newest = await newestOf(group);
  const draft = await event.findOneForEditing(req, { _id: newest._id });
  draft.place = 'Fellowship hall';
  draft.title = 'Direct save: guest';
  await event.update(req, draft);
  await event.topUpSeries(req, { today: addDaysIso(rulesToday(), 35) });
  const after = await all(group);
  const fresh = after.filter(o => o.ruleDate > newest.ruleDate);
  assert.ok(fresh.length >= 4);
  for (const o of fresh) {
    assert.equal(o.place, 'Auditorium');
    assert.equal(o.title, 'Direct save');
  }
  const edited = after.find(o => o._id === newest._id);
  assert.equal(edited.seriesException, true);
  assert.equal(edited.place, 'Fellowship hall');
});

test('a direct save that changes nothing, and a save of a single event, set no exception', async () => {
  const group = await openSeries('No change');
  const [ first ] = await all(group);
  const draft = await event.findOneForEditing(req, { _id: first._id });
  await event.update(req, draft);
  assert.notEqual((await apos.doc.db.findOne({ _id: first._id })).seriesException, true);
  const single = await event.insert(req, {
    ...event.newInstance(),
    ...base,
    title: 'Just once'
  });
  single.place = 'Elsewhere';
  await event.update(req, single);
  assert.notEqual((await apos.doc.db.findOne({ _id: single._id })).seriesException, true);
});

test('?seriesScope=following saves this occurrence and the ones after it, with no exception', async () => {
  const group = await openSeries('Following save');
  const before = await all(group);
  const second = before[1];
  const draft = await event.findOneForEditing(req, { _id: second._id });
  draft.place = 'Chapel';
  await event.update(req.clone({ query: { seriesScope: 'following' } }), draft);
  const after = await all(group);
  assert.equal(after[0].place, 'Auditorium', 'earlier occurrences keep theirs');
  for (const o of after.slice(1)) {
    assert.equal(o.place, 'Chapel', o.ruleDate);
    assert.notEqual(o.seriesException, true, o.ruleDate);
  }
});

// A direct save, as the admin form makes it. The form's prompt sends the choice
// as `_seriesScope`; without one a content change is a one-off (LGC-64).
async function weeklySeries(title) {
  return event.insert(req, {
    ...event.newInstance(),
    ...base,
    title,
    startDate: '2027-01-06',
    dateType: 'repeat',
    repeatPattern: 'weekly',
    repeatEnds: 'never'
  });
}
function saveReq(scope) {
  const r = apos.task.getReq({ mode: 'draft' });
  r.body = scope ? { _seriesScope: scope } : {};
  return r;
}

test('a direct save of a series occurrence with no choice is a one-off, so the top-up skips it', async () => {
  const parent = await weeklySeries('Direct guard');
  const newest = await newestOf(parent.eventGroupId);
  await event.update(saveReq(null), {
    ...newest,
    place: 'Parking lot'
  });
  assert.equal((await newestOf(parent.eventGroupId)).seriesException, true);
  await event.topUpSeries(req, { today: addDaysIso(rulesToday(), 35) });
  const fresh = (await all(parent.eventGroupId)).filter(o => o.ruleDate > newest.ruleDate);
  assert.ok(fresh.length >= 4);
  assert.ok(fresh.every(o => o.place !== 'Parking lot' && !o.seriesException));
});

test('a direct save with "this one only" is a one-off; "this and all after" reaches the later ones', async () => {
  const parent = await weeklySeries('Scoped saves');
  const drafts = (await all(parent.eventGroupId)).sort((a, b) => (a.ruleDate < b.ruleDate ? -1 : 1));
  const second = drafts[1];
  await event.update(saveReq('this'), {
    ...second,
    place: 'Only here'
  });
  let now = (await all(parent.eventGroupId)).sort((a, b) => (a.ruleDate < b.ruleDate ? -1 : 1));
  assert.equal(now[1].place, 'Only here');
  assert.equal(now[1].seriesException, true);
  assert.notEqual(now[2].place, 'Only here');

  const third = now[2];
  await event.update(saveReq('following'), {
    ...third,
    place: 'From now on'
  });
  now = (await all(parent.eventGroupId)).sort((a, b) => (a.ruleDate < b.ruleDate ? -1 : 1));
  assert.notEqual(now[2].seriesException, true);
  assert.equal(now[2].place, 'From now on');
  assert.equal(now[now.length - 1].place, 'From now on');
  assert.notEqual(now[1].place, 'From now on', 'earlier ones are left alone');
});

// LGC-92: through the REST path, a field left out takes its schema default,
// so an API caller (the planned MCP server) can't make a hidden event by
// sending only what it means to set. An explicit value still wins.
test('an API insert with only title and date is public and scheduled', async () => {
  const piece = await event.convertInsertAndRefresh(req, {
    ...base,
    title: 'Fellowship meal'
  });
  assert.equal(piece.publicEvent, true);
  assert.equal(piece.status, 'scheduled');
  assert.notEqual(piece.visibility, 'loginRequired');

  const hidden = await event.convertInsertAndRefresh(req, {
    ...base,
    title: 'Elders only',
    publicEvent: false
  });
  assert.equal(hidden.publicEvent, false, 'what the caller sends is kept');
});

test('other piece types get their defaults the same way (household)', async () => {
  const household = await apos.household.convertInsertAndRefresh(req, { title: 'Apicaller' });
  assert.equal(household.autoName, true);
  assert.equal(household.directoryOptOut, false);
});

// LGC-102: a published move is remembered.
async function publishedEvent(extra = {}) {
  const draft = await event.insert(req, {
    ...event.newInstance(),
    ...base,
    title: 'Moves',
    slug: `moves-${apos.util.generateId()}`,
    ...extra
  });
  await event.publish(req, draft);
  return draft;
}
async function editAndPublish(id, changes, { publish = true } = {}) {
  const draft = await event.findOneForEditing(req, { _id: id });
  Object.assign(draft, changes);
  event.denormalizeDatesAndTimes(draft);
  await event.update(req, draft);
  if (publish) {
    await event.publish(req, await event.findOneForEditing(req, { _id: id }));
  }
}
const publishedOf = id => apos.doc.db.findOne({ _id: id.replace(':draft', ':published') });

test('a detail edit records no move; a draft edit and a first publish record none either', async () => {
  const draft = await publishedEvent();
  await editAndPublish(draft._id, { description: 'Guest speaker: Kirk' });
  assert.deepEqual((await publishedOf(draft._id)).previousStartDates || [], []);
  // Moved in the draft only: the public copy hasn't moved, so nothing is kept.
  await editAndPublish(draft._id, {
    startTime: '11:00:00',
    endTime: '12:00:00'
  }, { publish: false });
  assert.deepEqual((await publishedOf(draft._id)).previousStartDates || [], []);
  const unpublished = await event.insert(req, {
    ...event.newInstance(),
    ...base,
    slug: `never-${apos.util.generateId()}`
  });
  await editAndPublish(unpublished._id, { startDate: '2027-02-01' });
  assert.deepEqual((await publishedOf(unpublished._id)).previousStartDates || [], []);
});

test('moving a published event keeps the old start, once per published move', async () => {
  const draft = await publishedEvent();
  // Two draft edits, one publish: one move.
  await editAndPublish(draft._id, {
    startTime: '11:00:00',
    endTime: '12:00:00'
  }, { publish: false });
  await editAndPublish(draft._id, {
    startTime: '12:00:00',
    endTime: '13:00:00'
  });
  let now = await publishedOf(draft._id);
  assert.deepEqual(now.previousStartDates.map(p => p.at), [ '2027-01-03T16:00:00.000Z' ]);
  // A second move, to another date; re-publishing unchanged adds nothing.
  await editAndPublish(draft._id, { startDate: '2027-01-10' });
  await event.publish(req, await event.findOneForEditing(req, { _id: draft._id }));
  now = await publishedOf(draft._id);
  assert.deepEqual(now.previousStartDates.map(p => p.at), [ '2027-01-03T16:00:00.000Z', '2027-01-03T18:00:00.000Z' ]);
  assert.equal(now.start.toISOString(), '2027-01-10T18:00:00.000Z');
});

test('a whole-day event moves by date, and a regular service is never recorded', async () => {
  const day = await publishedEvent({ allDay: true });
  await editAndPublish(day._id, { startDate: '2027-01-04' });
  const moved = await publishedOf(day._id);
  assert.equal(moved.previousStartDates.length, 1);
  assert.equal(moved.previousStartDates[0].allDay, true);
  const service = await publishedEvent({ regularService: true });
  await editAndPublish(service._id, {
    startTime: '11:00:00',
    endTime: '12:00:00'
  });
  assert.deepEqual((await publishedOf(service._id)).previousStartDates || [], []);
});

test('a client cannot set previousStartDates', async () => {
  const draft = await publishedEvent();
  const saved = await saveThroughConvert(draft, {
    ...clientFields(draft),
    previousStartDates: [ { at: '2020-01-01T00:00:00.000Z' } ]
  });
  assert.deepEqual(saved.previousStartDates || [], []);
});

test('the visitor text says where a moved event was, and nothing for a cancelled one', async () => {
  const draft = await publishedEvent();
  await editAndPublish(draft._id, { startDate: '2027-01-10' });
  const now = await publishedOf(draft._id);
  assert.equal(event.movedFromText(now, 'en'), 'Sun, Jan 3');
  assert.match(event.movedFromText(now, 'es'), /3/);
  assert.equal(event.movedFromText({
    ...now,
    status: 'cancelled'
  }, 'en'), '');
  assert.equal(event.movedFromText({ start: now.start }, 'en'), '');
  // Same day, new time: the old time is shown too.
  await editAndPublish(draft._id, {
    startTime: '14:00:00',
    endTime: '15:00:00'
  });
  assert.equal(event.movedFromText(await publishedOf(draft._id), 'en'), 'Sun, Jan 10, 10:00 AM');
});

// LGC-191: a bad date is refused as `invalid`, naming the field, and nothing is saved.
const BAD_DATES = {
  missing: undefined,
  null: null,
  empty: '',
  impossible: '2027-02-31',
  timestamp: '2027-01-16T10:00:00Z'
};

function invalidOn(field) {
  return err => err.name === 'invalid' && err.data && err.data.field === field;
}

test('creating an event with a bad date is refused as invalid and saves nothing', async () => {
  for (const [ kind, startDate ] of Object.entries(BAD_DATES)) {
    const title = `Bad create ${kind}`;
    await assert.rejects(event.insert(req, {
      ...event.newInstance(),
      ...base,
      title,
      startDate
    }), invalidOn('startDate'), kind);
    assert.equal(await apos.doc.db.countDocuments({ title }), 0, kind);
  }
});

test('a bad date on a new repeating event is refused the same way', async () => {
  await assert.rejects(event.insert(req, {
    ...event.newInstance(),
    ...base,
    title: 'Bad series',
    dateType: 'repeat',
    repeatPattern: 'weekly',
    repeatEnds: 'count',
    repeatCount: 3,
    startDate: '2027-02-31'
  }), invalidOn('startDate'));
  assert.equal(await apos.doc.db.countDocuments({ title: 'Bad series' }), 0);
});

test('a bad last day on a several-day event names endDate', async () => {
  await assert.rejects(event.insert(req, {
    ...event.newInstance(),
    ...base,
    title: 'Bad last day',
    dateType: 'consecutive',
    endDate: '2027-13-01'
  }), invalidOn('endDate'));
});

test('updating an event to a bad date is refused and the stored date stays', async () => {
  const piece = await event.insert(req, {
    ...event.newInstance(),
    ...base,
    title: 'Keeps its date'
  });
  for (const [ kind, startDate ] of Object.entries(BAD_DATES)) {
    await assert.rejects(event.update(req, {
      ...piece,
      startDate
    }), invalidOn('startDate'), kind);
  }
  const stored = await apos.doc.db.findOne({ _id: piece._id });
  assert.equal(stored.startDate, '2027-01-03');
  assert.equal(stored.start.toISOString(), '2027-01-03T16:00:00.000Z');
});

test('a good date still saves, and so does a series', async () => {
  const one = await event.insert(req, {
    ...event.newInstance(),
    ...base,
    title: 'Good date',
    startDate: '2027-01-16'
  });
  assert.equal(one.startDate, '2027-01-16');
  const parent = await event.insert(req, {
    ...event.newInstance(),
    ...base,
    title: 'Good series',
    dateType: 'repeat',
    repeatPattern: 'weekly',
    repeatEnds: 'count',
    repeatCount: 3
  });
  assert.ok(parent.eventGroupId);
  const rows = await apos.doc.db.find({
    type: '@apostrophecms/event',
    aposMode: 'draft',
    eventGroupId: parent.eventGroupId
  }).toArray();
  assert.equal(rows.length, 3);
});

test('an event can\'t end before it starts, however it is saved (LGC-192)', async () => {
  const bad = {
    ...event.newInstance(),
    ...base,
    title: 'Backwards',
    startTime: '15:00:00',
    endTime: '09:00:00'
  };
  await assert.rejects(event.insert(req, bad), error => error.name === 'invalid' && /end time/.test(error.data.message || error.message));
  // Same time for both follows the office screen: refused.
  await assert.rejects(event.insert(req, {
    ...bad,
    endTime: '15:00:00'
  }), /end time/);
  // Update: a good event moved to end before it starts.
  const good = await event.insert(req, {
    ...event.newInstance(),
    ...base,
    title: 'Fine'
  });
  good.endTime = '09:30:00';
  assert.equal(good.startTime, '10:00:00');
  await assert.rejects(event.update(req, good), /end time/);
  // Multi-day with the last day before the first.
  await assert.rejects(event.insert(req, {
    ...event.newInstance(),
    ...base,
    title: 'Camp',
    dateType: 'consecutive',
    endDate: '2027-01-01'
  }), /last day/);
});

test('multi-day, all-day and series events still save (LGC-192)', async () => {
  // Multi-day: the end time may be earlier than the start time on a later day.
  const camp = await event.insert(req, {
    ...event.newInstance(),
    ...base,
    title: 'Camp',
    dateType: 'consecutive',
    endDate: '2027-01-05',
    endTime: '09:00:00',
    startTime: '15:00:00'
  });
  assert.equal(camp.endDate, '2027-01-05');
  const allDay = await event.insert(req, {
    ...event.newInstance(),
    ...base,
    title: 'Day',
    allDay: true,
    startTime: null,
    endTime: null
  });
  assert.equal(allDay.allDay, true);
  const series = await event.insert(req, {
    ...event.newInstance(),
    ...base,
    title: 'Series',
    dateType: 'repeat',
    repeatPattern: 'weekly',
    repeatEnds: 'count',
    repeatCount: 3
  });
  assert.ok(series.eventGroupId);
});

test('an event already stored with a bad end can still take an unrelated edit (LGC-192)', async () => {
  const piece = await event.insert(req, {
    ...event.newInstance(),
    ...base,
    title: 'Old bad'
  });
  await apos.doc.db.updateOne({ _id: piece._id }, { $set: { endTime: '08:00:00' } });
  const stored = await event.findOneForEditing(req, { _id: piece._id });
  stored.title = 'Old bad, renamed';
  await event.update(req, stored);
  stored.endTime = '07:00:00';
  await assert.rejects(event.update(req, stored), /end time/);
});

// LGC-135: the "More information" link. Runs after the demo seed above, which
// makes the Events page that gives an event its own page.
test('a more-information link is checked on every save, and a bad one is refused', async () => {
  await assert.rejects(event.insert(req, {
    ...event.newInstance(),
    ...base,
    title: 'Bad link',
    moreInfoUrl: 'javascript:alert(1)'
  }), err => err.name === 'invalid' && err.data.field === 'moreInfoUrl');
  assert.equal(await apos.doc.db.countDocuments({ title: 'Bad link' }), 0);
  const piece = await event.insert(req, {
    ...event.newInstance(),
    ...base,
    title: 'Good link',
    moreInfoUrl: '  https://example.com/retreat  '
  });
  assert.equal(piece.moreInfoUrl, 'https://example.com/retreat');
  piece.moreInfoUrl = 'data:text/html,hi';
  await assert.rejects(event.update(req, piece), err => err.data.field === 'moreInfoUrl');
  assert.equal((await apos.doc.db.findOne({ _id: piece._id })).moreInfoUrl, 'https://example.com/retreat');
});

test('the event page shows the link: a link out opens a new tab and says so, an own-site link doesn\'t', async () => {
  const site = apos.modules['church-site'].options.site;
  const own = new URL('/about', site.currentSiteUrl).href;
  const cases = [
    { title: 'Link out', moreInfoUrl: 'https://example.com/retreat', external: true },
    { title: 'Own link', moreInfoUrl: own, external: false },
    { title: 'No link', moreInfoUrl: '', external: null }
  ];
  for (const c of cases) {
    const draft = await event.insert(req, {
      ...event.newInstance(),
      ...base,
      title: c.title,
      moreInfoUrl: c.moreInfoUrl
    });
    await event.publish(req, draft);
    const published = await event.find(apos.task.getAnonReq(), { title: c.title }).toObject();
    assert.ok(published && published._url, `${c.title} has a page`);
    const html = await apos.http.get(published._url, { parse: false });
    const link = html.match(/<p class="event-more-info"><a ([^>]*)>([\s\S]*?)<\/a><\/p>/);
    if (c.external === null) {
      assert.equal(link, null, 'no empty link or heading');
      continue;
    }
    assert.ok(link, `${c.title}: the link is on the page`);
    assert.ok(link[1].includes(`href="${c.moreInfoUrl}"`));
    assert.equal(/target="_blank"/.test(link[1]), c.external);
    assert.equal(/rel="noopener noreferrer"/.test(link[1]), c.external);
    assert.equal(/visually-hidden/.test(link[2]), c.external);
  }
});
