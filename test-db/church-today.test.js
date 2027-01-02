// Needs a database: run with MongoDB at APOS_MONGODB_URI (CI does).
//
// LGC-214: "today" is the church's date. These run with the clock at 7pm on a winter
// evening in Chicago, when UTC is already the next day (and the next month and year),
// so anything still asking UTC is a day ahead.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  start, destroy, makeHousehold, makePerson
} = require('./helpers.js');

// 2026-12-31 7pm CST; in UTC it is 2027-01-01
const EVENING = Date.parse('2027-01-01T01:00:00Z');
// 2027-01-01 1am CST: the church's next day has begun
const MORNING = Date.parse('2027-01-01T07:00:00Z');

let apos;
let req;

// Run `work` with the clock at `at`, then put it back
async function atTime(at, work) {
  const RealDate = Date;
  global.Date = class extends RealDate {
    constructor(...args) {
      super(...(args.length ? args : [ at ]));
    }

    static now() {
      return at;
    }
  };
  try {
    return await work();
  } finally {
    global.Date = RealDate;
  }
}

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
});
test.after(async () => {
  await destroy(apos);
});

test('the calendar opens on the church\'s month and marks the church\'s day', async () => {
  const piece = await apos.event.insert(req, {
    ...apos.event.newInstance(),
    title: 'New Year\'s Eve supper',
    startDate: '2026-12-31',
    startTime: '17:00:00',
    endTime: '19:00:00',
    dateType: 'single'
  });
  await apos.event.publish(req, piece);
  const html = await atTime(EVENING, () => apos.http.get('/calendar'));
  assert.match(html, /December 2026/);
  assert.doesNotMatch(html, /January 2027/);
  assert.match(html, /aria-current="date">\s*<h3>Thursday, December 31 <span class="tag">/);
});

test('an away date that ends on the church\'s today is still listed, and gone the next day', async () => {
  const home = await makeHousehold(apos, req);
  const person = await makePerson(apos, req, home, { firstName: 'Pat' });
  const guest = { user: { role: 'guest', personId: person._id } };
  await apos.awayDate.add(guest, home._id, {
    person: person._id,
    startDate: '2026-12-28',
    endDate: '2026-12-31'
  });
  assert.equal((await atTime(EVENING, () => apos.awayDate.upcoming(home._id))).spans.length, 1);
  assert.deepEqual((await atTime(MORNING, () => apos.awayDate.upcoming(home._id))).spans, []);
});

test('the series top-up reaches a year from the church\'s date, not from UTC\'s', async () => {
  // Weekly on Saturdays. A year from the church's 2026-12-31 is 2027-12-31; from UTC's
  // 2027-01-01 it would reach Saturday 2028-01-01.
  // Created at the same pretend time: inserting builds the series a year on from today, so
  // with the real clock this failed every day from 2027-01-01.
  const parent = await atTime(EVENING, () => apos.event.insert(req, {
    ...apos.event.newInstance(),
    title: 'Saturday work day',
    startDate: '2027-01-02',
    startTime: '08:00:00',
    endTime: '10:00:00',
    dateType: 'repeat',
    repeatPattern: 'weekly',
    repeatEnds: 'never'
  }));
  const dates = async () => (await apos.doc.db.find({
    type: '@apostrophecms/event',
    aposMode: 'draft',
    eventGroupId: parent.eventGroupId
  }).toArray()).map(piece => piece.ruleDate).sort();
  await atTime(EVENING, () => apos.event.topUpSeries(req));
  const have = await dates();
  assert.equal(have.includes('2027-12-25'), true);
  assert.equal(have.includes('2028-01-01'), false);
  // The church's own date asks for nothing more
  assert.equal(await apos.event.topUpSeries(req, { today: '2026-12-31' }), 0);
});
